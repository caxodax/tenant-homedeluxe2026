import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import {
  convertCurrencyAmount,
  fetchLatestCrossRates,
  resolveTenantSecondaryCurrency,
} from '@/lib/currency';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const advanceSchema = z.object({
  employee_id: z.string().uuid('ID de empleado requerido'),
  requested_amount_primary: z.number().positive('El monto solicitado debe ser mayor a 0'),
  approved_amount_primary: z.number().positive('El monto aprobado debe ser mayor a 0'),
  reason: z.string().trim().min(3, 'El motivo es requerido'),
  installments_total: z.number().int().min(1, 'Mínimo 1 cuota').default(1),
  account_id: z.string().uuid().optional().nullable(),
  exchange_rate_snapshot: z.number().min(0.0001).default(1.0000),
  idempotency_key: z.string().trim().uuid().optional().nullable(),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payroll_hr');
    assertGlobalStoreAccess(ctx, 'nómina corporativa');
    const { tenant } = ctx;

    const sp = new URL(request.url).searchParams;
    const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
    const limit = Math.min(500, Math.max(1, parseInt(sp.get('limit') || '200', 10) || 200));
    const offset = (page - 1) * limit;

    return await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const query = `
        SELECT 
          a.*,
          e.first_name,
          e.last_name,
          e.id_document,
          e.job_title,
          e.department,
          sp_req.full_name as requested_by_name,
          sp_app.full_name as approved_by_name,
          COUNT(*) OVER()::int AS _total_count
        FROM ${tenant.db_schema_name}.pay_advances a
        JOIN ${tenant.db_schema_name}.pay_employees e ON e.id = a.employee_id
        LEFT JOIN ${tenant.db_schema_name}.staff_profiles sp_req ON sp_req.id = a.requested_by
        LEFT JOIN ${tenant.db_schema_name}.staff_profiles sp_app ON sp_app.id = a.approved_by
        ORDER BY a.created_at DESC
        LIMIT $1 OFFSET $2;
      `;
      const res = await client.query(query, [limit, offset]);
      let total = Number(res.rows[0]?._total_count ?? 0);
      if (page > 1 && res.rows.length === 0) {
        const cnt = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM ${tenant.db_schema_name}.pay_advances`
        );
        total = Number(cnt.rows[0]?.total ?? 0);
      }

      return NextResponse.json({
        success: true,
        advances: res.rows.map((row) => {
          const rest = { ...row };
          delete rest._total_count;
          return {
            ...rest,
            requested_amount_primary: parseFloat(row.requested_amount_primary || '0'),
            approved_amount_primary: parseFloat(row.approved_amount_primary || '0'),
            pending_amount_primary: parseFloat(row.pending_amount_primary || '0'),
            exchange_rate_snapshot: parseFloat(row.exchange_rate_snapshot || '1'),
            installments_total: parseInt(row.installments_total || '1', 10),
            installments_remaining: parseInt(row.installments_remaining || '1', 10),
          };
        }),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    });
  } catch (error: unknown) {
    return safeApiErrorResponse(error, 'Error al listar adelantos', {
      defaultStatus: 500,
      logLabel: '[payroll/advances GET]',
    });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payroll_hr');
    assertGlobalStoreAccess(ctx, 'nómina corporativa');
    const { tenant, staffProfileId } = ctx;

    const body = await request.json();
    const validated = advanceSchema.parse(body);
    const idempotencyKey = extractIdempotencyKey(validated.idempotency_key, request.headers) ?? null;
    const scope = validated.account_id ? await resolveAccessibleStoreScope(ctx) : null;

    return await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      if (idempotencyKey) {
        const existingRes = await client.query(
          `SELECT * FROM ${tenant.db_schema_name}.pay_advances WHERE idempotency_key = $1 LIMIT 1`,
          [idempotencyKey]
        );
        if ((existingRes.rowCount || 0) > 0) {
          return NextResponse.json(
            { success: true, idempotent: true, advance: existingRes.rows[0] },
            { status: 200 }
          );
        }
      }

      const empRes = await client.query<{ id: string; is_active: boolean }>(
        `SELECT id, is_active FROM ${tenant.db_schema_name}.pay_employees WHERE id = $1 LIMIT 1`,
        [validated.employee_id]
      );
      if ((empRes.rowCount || 0) === 0) {
        throw new TenantAuthError('El colaborador seleccionado no existe.', 404);
      }
      if (!empRes.rows[0].is_active) {
        throw new TenantAuthError('El colaborador seleccionado no está activo.', 400);
      }

      const setRes = await client.query<{
        primary_currency: string | null;
        secondary_currency: string | null;
        exchange_rate: string | number | null;
      }>(
        `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
                NULLIF(upper(trim(secondary_currency)), '') AS secondary_currency,
                COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate
         FROM ${tenant.db_schema_name}.settings
         WHERE key = 'general'
         LIMIT 1`
      );
      const priCur = (setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
      const secCur = resolveTenantSecondaryCurrency(
        setRes.rows[0]?.secondary_currency,
        priCur,
        ctx.activePlugins.includes('local_venezuela')
      );
      const settingsRate = Number(setRes.rows[0]?.exchange_rate || 1);
      const effectiveRate =
        validated.exchange_rate_snapshot !== 1
          ? validated.exchange_rate_snapshot
          : settingsRate > 0
            ? settingsRate
            : 1.0;

      let acc: {
        id: string;
        store_id: string | null;
        currency: string | null;
        is_active: boolean;
        has_ledger: boolean;
      } | null = null;

      if (validated.account_id) {
        const accRes = await client.query<{
          id: string;
          store_id: string | null;
          currency: string | null;
          is_active: boolean;
          has_ledger: boolean;
        }>(
          `SELECT id, store_id, currency, is_active, (to_regclass($2) IS NOT NULL) AS has_ledger
           FROM ${tenant.db_schema_name}.cxp_payment_accounts
           WHERE id = $1
           LIMIT 1
           FOR UPDATE`,
          [validated.account_id, `${tenant.db_schema_name}.treasury_account_ledger`]
        );
        if ((accRes.rowCount || 0) === 0 || !accRes.rows[0].is_active) {
          throw new TenantAuthError('La cuenta de tesorería no existe o está inactiva.', 404);
        }
        assertStoreInScope(scope!, accRes.rows[0].store_id, 'cuenta de tesorería', {
          allowNullForGlobalOnly: true,
        });
        acc = accRes.rows[0];
      }

      // Generar correlativo ADV-YYYYMM-###### en zona horaria local de la sede
      const seqRes = await client.query(
        `SELECT 'ADV-' || platform.fn_store_local_yyyymm($1::text, $2::uuid) || '-' || lpad(nextval('${tenant.db_schema_name}.pay_advance_seq')::text, 6, '0') as advance_number`,
        [tenant.db_schema_name, acc?.store_id ?? null]
      );
      const advance_number = seqRes.rows[0].advance_number;

      const insertQuery = `
        INSERT INTO ${tenant.db_schema_name}.pay_advances (
          advance_number, employee_id, requested_amount_primary, approved_amount_primary,
          pending_amount_primary, exchange_rate_snapshot, reason,
          installments_total, installments_remaining, status,
          requested_by, approved_by, approved_at,
          account_id, idempotency_key
        ) VALUES (
          $1, $2, $3, $4,
          $4, $5, $6,
          $7, $7, 'APPROVED',
          $8, $8, now(),
          $9, $10
        )
        ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
        RETURNING *;
      `;

      const values = [
        advance_number,
        validated.employee_id,
        validated.requested_amount_primary,
        validated.approved_amount_primary,
        effectiveRate,
        validated.reason,
        validated.installments_total,
        staffProfileId,
        validated.account_id || null,
        idempotencyKey,
      ];

      const res = await client.query(insertQuery, values);
      if ((res.rowCount || 0) === 0 && idempotencyKey) {
        const replayRes = await client.query(
          `SELECT * FROM ${tenant.db_schema_name}.pay_advances WHERE idempotency_key = $1 LIMIT 1`,
          [idempotencyKey]
        );
        return NextResponse.json(
          { success: true, idempotent: true, advance: replayRes.rows[0] },
          { status: 200 }
        );
      }

      const advance = res.rows[0];

      if (acc && acc.has_ledger) {
        const accCur = (acc.currency || priCur).toUpperCase();
        const deltaPrimary = -Math.round(validated.approved_amount_primary * 100) / 100;
        let deltaOriginal = deltaPrimary;
        if (accCur === secCur && secCur !== priCur) {
          deltaOriginal = -Math.round(validated.approved_amount_primary * effectiveRate * 100) / 100;
        } else if (accCur !== priCur) {
          const crossRates = await fetchLatestCrossRates(client);
          try {
            deltaOriginal = -convertCurrencyAmount({
              amount: validated.approved_amount_primary,
              fromCurrency: priCur,
              toCurrency: accCur,
              primaryCurrency: priCur,
              secondaryCurrency: secCur,
              exchangeRate: effectiveRate,
              rateVesUsd: crossRates?.rateVesUsd,
              rateEurUsd: crossRates?.rateEurUsd,
              strict: true,
            });
          } catch {
            throw new TenantAuthError(
              `No existe tasa cruzada BCV autorizada para convertir ${priCur} a ${accCur}.`,
              400
            );
          }
        }

        await client.query(
          `SELECT platform.rpc_treasury_append_ledger_entry($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            tenant.db_schema_name,
            acc.id,
            'PLUGIN_OUT',
            deltaOriginal,
            deltaPrimary,
            effectiveRate,
            'pay_advance',
            advance.id,
            `Adelanto de nómina ${advance.advance_number}`,
            staffProfileId,
            false,
          ]
        );
      }

      return NextResponse.json({ success: true, advance }, { status: 201 });
    });
  } catch (error: unknown) {
    return safeApiErrorResponse(error, 'Error al emitir adelanto', {
      defaultStatus: 500,
      logLabel: '[payroll/advances POST]',
    });
  }
}
