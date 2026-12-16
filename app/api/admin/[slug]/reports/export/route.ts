import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { assertValidTenantSchema, pool } from '@/lib/db';
import {
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import {
  formatIsoDateInTimeZone,
  getReportDateRange,
  resolveSafeTimeZone,
} from '@/lib/reports/date-range';
import { sanitizeCsvCell } from '@/lib/plugins/local-venezuela';

export const dynamic = 'force-dynamic';

const BATCH_SIZE = 500;
const MAX_EXPORT_ROWS = 50_000;
const MAX_CONCURRENT_EXPORTS_PER_TENANT = 1;
const MAX_CONCURRENT_EXPORTS_GLOBAL = 2;
const EXPORT_LEASE_TTL_MS = 60_000;
const STREAM_SAFETY_TIMEOUT_MS = 25_000;

interface ExportLease {
  slug: string;
  expiresAt: number;
}

const activeExportLeases = new Map<string, ExportLease>();

function acquireExportSlot(slug: string): (() => void) | null {
  const now = Date.now();
  let tenantCount = 0;
  for (const [token, lease] of activeExportLeases.entries()) {
    if (lease.expiresAt <= now) {
      activeExportLeases.delete(token);
      continue;
    }
    if (lease.slug === slug) tenantCount += 1;
  }
  if (
    activeExportLeases.size >= MAX_CONCURRENT_EXPORTS_GLOBAL ||
    tenantCount >= MAX_CONCURRENT_EXPORTS_PER_TENANT
  ) {
    return null;
  }
  const token = crypto.randomUUID();
  activeExportLeases.set(token, { slug, expiresAt: now + EXPORT_LEASE_TTL_MS });
  return () => {
    activeExportLeases.delete(token);
  };
}

interface ExportRow {
  id: string;
  order_number: string;
  created_at: Date | string;
  customer_name: string;
  customer_phone: string;
  channel: string;
  total_primary: string | number;
  total_secondary: string | number;
  exchange_rate_applied: string | number;
  status: string;
  payment_method: string;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  let releaseResources: ((commit: boolean) => Promise<void>) | null = null;
  let releaseExportSlot: (() => void) | null = null;
  let txHandedOffToStream = false;

  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'reports');
    const sp = request.nextUrl.searchParams;
    const preset = sp.get('preset') || '7d';
    const customFrom = sp.get('from') || undefined;
    const customTo = sp.get('to') || undefined;
    const scope = await resolveAccessibleStoreScope(ctx, sp.get('store_id'));
    const safeSchema = assertValidTenantSchema(ctx.tenant.db_schema_name);

    releaseExportSlot = acquireExportSlot(ctx.tenant.slug);
    if (!releaseExportSlot) {
      return NextResponse.json(
        { error: 'Ya hay una exportación CSV en progreso. Espera unos segundos e intenta de nuevo.' },
        { status: 429, headers: { 'Retry-After': '5', 'Cache-Control': 'no-store' } }
      );
    }

    const client = await pool.connect();
    let resourcesReleased = false;
    let destroyClient = false;
    let safetyTimer: ReturnType<typeof setTimeout> | null = null;
    let inFlightQuery: Promise<unknown> | null = null;
    let releasePromise: Promise<void> | null = null;
    const onRequestAbort = () => {
      if (releaseResources) void releaseResources(false);
    };

    releaseResources = (commit: boolean) => {
      if (releasePromise) return releasePromise;
      releasePromise = (async () => {
        resourcesReleased = true;
        if (safetyTimer) {
          clearTimeout(safetyTimer);
          safetyTimer = null;
        }
        request.signal?.removeEventListener('abort', onRequestAbort);
        if (inFlightQuery) {
          destroyClient = true;
          await inFlightQuery.catch(() => {});
        }
        try {
          await client.query(commit && !destroyClient ? 'COMMIT' : 'ROLLBACK');
        } catch {
          destroyClient = true;
        } finally {
          client.release(destroyClient);
          releaseExportSlot?.();
        }
      })();
      return releasePromise;
    };

    safetyTimer = setTimeout(() => {
      if (releaseResources) void releaseResources(false);
    }, STREAM_SAFETY_TIMEOUT_MS);
    request.signal?.addEventListener('abort', onRequestAbort, { once: true });

    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const baseSet =
      process.env.DISABLE_TENANT_SET_ROLE === 'true'
        ? `SET LOCAL search_path TO "${safeSchema}", platform, public, pg_temp`
        : `SET LOCAL search_path TO "${safeSchema}", platform, public, pg_temp; SET LOCAL ROLE "role_${safeSchema}"`;
    const setupSql = `${baseSet}; SET LOCAL lock_timeout = '5s'; SET LOCAL idle_in_transaction_session_timeout = '30s'`;
    await client.query(setupSql);

    const targetStoreId =
      scope.storeIds !== null && scope.storeIds.length === 1 ? scope.storeIds[0] : null;
    const metaRes = await client.query<{
      primary_currency?: string;
      secondary_currency?: string | null;
      effective_timezone?: string | null;
    }>(
      `SELECT
         st.primary_currency,
         st.secondary_currency,
         COALESCE(
           CASE WHEN $1::uuid IS NOT NULL THEN (SELECT timezone FROM stores WHERE id = $1::uuid LIMIT 1) END,
           (SELECT timezone FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1),
           'America/Caracas'
         ) AS effective_timezone
       FROM (SELECT 1) _seed
       LEFT JOIN settings st ON st.key = 'general'`,
      [targetStoreId]
    );
    const metaRow = metaRes.rows[0] || {};
    const effectiveTz = resolveSafeTimeZone(metaRow.effective_timezone);
    const { start, end } = getReportDateRange(preset, customFrom, customTo, effectiveTz);
    const startIso = start.toISOString();
    const endIso = end.toISOString();

    const primaryCur = String(metaRow.primary_currency || 'USD').trim().toUpperCase();
    const secondaryCur = metaRow.secondary_currency
      ? String(metaRow.secondary_currency).trim().toUpperCase()
      : null;

    const secHeader =
      secondaryCur && secondaryCur !== primaryCur ? `Total ${secondaryCur}` : 'Total Secundario';
    const rateHeader =
      secondaryCur && secondaryCur !== primaryCur
        ? `Tasa (${secondaryCur}/${primaryCur})`
        : 'Tasa Aplicada';
    const headers = [
      'Numero de Orden',
      'Fecha y Hora',
      'Cliente',
      'Telefono',
      'Canal',
      `Total ${primaryCur}`,
      secHeader,
      rateHeader,
      'Metodo de Pago',
      'Estado',
    ];

    const encoder = new TextEncoder();
    let cursorCreatedAt: string | null = null;
    let cursorId: string | null = null;
    let totalEmitted = 0;

    const batchSqlValuesPrefix: unknown[] = [startIso, endIso];
    let storeSql = '';
    if (scope.storeIds !== null) {
      batchSqlValuesPrefix.push(scope.storeIds);
      storeSql = `AND o.store_id = ANY($${batchSqlValuesPrefix.length}::uuid[])`;
    }

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('\uFEFF' + headers.join(';') + '\r\n'));
      },
      async pull(controller) {
        try {
          if (resourcesReleased) {
            controller.error(new Error('EXPORT_STREAM_TIMEOUT_OR_CLOSED'));
            return;
          }
          if (request.signal?.aborted) {
            await releaseResources?.(false);
            controller.close();
            return;
          }
          if (totalEmitted >= MAX_EXPORT_ROWS) {
            await releaseResources?.(true);
            controller.close();
            return;
          }

          const remaining = MAX_EXPORT_ROWS - totalEmitted;
          const batchLimit = Math.min(BATCH_SIZE, remaining);
          const values: unknown[] = [...batchSqlValuesPrefix];
          let cursorSql = '';
          if (cursorCreatedAt && cursorId) {
            values.push(cursorCreatedAt, cursorId);
            const tsIdx = values.length - 1;
            const idIdx = values.length;
            cursorSql = `AND (o.created_at, o.id) < ($${tsIdx}::timestamptz, $${idIdx}::uuid)`;
          }
          values.push(batchLimit);
          const limitIdx = values.length;

          const batchQuery = client.query<ExportRow>(
            `SELECT
               o.id,
               o.order_number,
               o.created_at,
               COALESCE(o.customer_name, 'Cliente Mostrador') AS customer_name,
               COALESCE(o.customer_phone, '-') AS customer_phone,
               CASE
                 WHEN o.is_offline_sale = true OR o.delivery_type = 'POS_DESK' THEN 'Mostrador POS'
                 ELSE 'Vitrina Web'
               END AS channel,
               o.total_primary,
               o.total_secondary,
               o.exchange_rate_applied,
               o.status,
               COALESCE(o.latest_payment_method, 'EFECTIVO') AS payment_method
             FROM orders o
             WHERE o.status != 'CANCELLED'
               AND o.created_at >= $1::timestamptz
               AND o.created_at <= $2::timestamptz
               ${storeSql}
               ${cursorSql}
             ORDER BY o.created_at DESC, o.id DESC
             LIMIT $${limitIdx}`,
            values
          );
          inFlightQuery = batchQuery;
          let res;
          try {
            res = await batchQuery;
          } finally {
            if (inFlightQuery === batchQuery) inFlightQuery = null;
          }
          if (resourcesReleased) {
            controller.close();
            return;
          }
          const rows = res.rows;
          if (rows.length === 0) {
            await releaseResources?.(true);
            controller.close();
            return;
          }

          const lines: string[] = [];
          for (const r of rows) {
            const totalPrimary = Number(r.total_primary || 0);
            const rate = Number(r.exchange_rate_applied || 0);
            const totalSecondaryRaw = Number(r.total_secondary || 0);
            const displaySec =
              totalSecondaryRaw > 0 ? totalSecondaryRaw : rate > 0 ? totalPrimary * rate : 0;
            const createdIso =
              r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at);
            const formattedDate = new Date(createdIso).toLocaleString('es-ES', {
              timeZone: effectiveTz,
            });

            lines.push(
              [
                sanitizeCsvCell(r.order_number),
                sanitizeCsvCell(formattedDate),
                sanitizeCsvCell(r.customer_name || 'Cliente mostrador'),
                sanitizeCsvCell(r.customer_phone || '-'),
                sanitizeCsvCell(r.channel),
                totalPrimary.toFixed(2),
                displaySec.toFixed(2),
                rate.toFixed(4),
                sanitizeCsvCell(r.payment_method),
                sanitizeCsvCell(r.status),
              ].join(';')
            );
          }

          controller.enqueue(encoder.encode(lines.join('\r\n') + '\r\n'));
          totalEmitted += rows.length;
          const last = rows[rows.length - 1];
          cursorCreatedAt =
            last.created_at instanceof Date ? last.created_at.toISOString() : String(last.created_at);
          cursorId = last.id;

          if (rows.length < batchLimit || totalEmitted >= MAX_EXPORT_ROWS) {
            await releaseResources?.(true);
            controller.close();
          }
        } catch (pullErr) {
          await releaseResources?.(false);
          controller.error(pullErr);
        }
      },
      async cancel() {
        await releaseResources?.(false);
      },
    });
    txHandedOffToStream = true;

    const safeSlug = ctx.tenant.slug.replace(/[^a-zA-Z0-9_-]/g, '');
    const safePreset = preset.replace(/[^a-zA-Z0-9_-]/g, '');
    const todayStr = formatIsoDateInTimeZone(new Date(), effectiveTz);

    return new NextResponse(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="Reporte_Ventas_${safeSlug}_${safePreset}_${todayStr}.csv"`,
        'Cache-Control': 'private, no-store, max-age=0',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
      },
    });
  } catch (error) {
    if (!txHandedOffToStream) {
      if (releaseResources) {
        await releaseResources(false);
      } else {
        releaseExportSlot?.();
      }
    }
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error exporting reports CSV:', error);
    return NextResponse.json({ error: 'Error al exportar reporte CSV' }, { status: 500 });
  }
}
