import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  readPersistedAdminStoreId,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { writeTenantAuditLog } from '@/lib/payment-methods';
import { isValidTenantPublicMediaUrl } from '@/lib/r2';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { extractIdempotencyKey } from '@/lib/idempotency';
import {
  convertCurrencyAmount,
  fetchLatestCrossRates,
  resolveTenantSecondaryCurrency,
} from '@/lib/currency';
import { invalidateTenantCache } from '@/lib/tenant';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const createTransferSchema = z
  .object({
    transfer_kind: z.enum(['SHIFT_TO_VAULT', 'VAULT_TO_BANK', 'VAULT_TO_VAULT', 'BANK_TO_BANK', 'FX_EXCHANGE']),
    source_account_id: z.string().uuid().optional().nullable(),
    source_shift_id: z.string().uuid().optional().nullable(),
    destination_account_id: z.string().uuid('Cuenta destino requerida'),
    sent_amount_original: z.coerce.number().positive('El monto enviado debe ser mayor a 0'),
    sent_amount_primary: z.coerce.number().positive().optional(),
    sent_currency: z.string().trim().min(2).max(10).optional(),
    received_currency: z.string().trim().min(2).max(10).optional(),
    received_amount_original: z.coerce.number().min(0).optional(),
    received_amount_primary: z.coerce.number().min(0).optional(),
    exchange_rate_applied: z.coerce.number().positive().optional(),
    fee_amount_original: z.coerce.number().min(0).default(0),
    fee_amount_primary: z.coerce.number().min(0).optional(),
    external_reference: z.string().trim().max(120).optional().nullable(),
    proof_image_url: z.string().trim().max(600).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable(),
    auto_confirm: z.boolean().default(false),
    idempotency_key: z.string().trim().max(120).optional().nullable(),
  })
  .refine((d) => d.transfer_kind === 'SHIFT_TO_VAULT' || Boolean(d.source_account_id), {
    message: 'Cuenta origen requerida para este tipo de traslado',
    path: ['source_account_id'],
  })
  .refine((d) => d.transfer_kind !== 'SHIFT_TO_VAULT' || Boolean(d.source_shift_id), {
    message: 'Turno de caja origen (source_shift_id) requerido para traslado a bóveda',
    path: ['source_shift_id'],
  });

const confirmTransferSchema = z.object({
  transfer_id: z.string().uuid('transfer_id inválido'),
  received_amount_original: z.coerce.number().min(0).optional(),
  received_amount_primary: z.coerce.number().min(0).optional(),
  notes: z.string().trim().max(500).optional().nullable(),
  idempotency_key: z.string().trim().max(120).optional().nullable(),
});

function handleError(err: unknown) {
  return safeApiErrorResponse(err, 'Error en operación de tesorería', {
    defaultStatus: 400,
    logLabel: '[treasury/transfers]',
  });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance');
    const sp = request.nextUrl.searchParams;
    const effectiveStoreParam = await readPersistedAdminStoreId(ctx, sp.get('store_id'));
    const scope = await resolveAccessibleStoreScope(ctx, effectiveStoreParam);
    const allowedIds = getStaffAllowedStoreIds(ctx);
    const isGlobal = isGlobalStoreAccess(ctx, allowedIds);
    const statusFilter = sp.get('status') || 'ALL';
    const ledgerAccountId = sp.get('ledger_account_id');
    const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '25', 10) || 25));
    const offset = (page - 1) * limit;
    const sortBy = (sp.get('sort_by') || '').trim().toLowerCase();
    const sortDir = sp.get('sort_dir') === 'desc' ? 'DESC' : 'ASC';
    const txOrderMap: Record<string, string> = {
      folio: `t.transfer_number ${sortDir}, t.id ${sortDir}`,
      route: `COALESCE(sa.name, ss.name, 'Caja POS') ${sortDir}, da.name ${sortDir}, t.id ASC`,
      sent: `t.sent_amount_original ${sortDir}, t.id ASC`,
      received: `t.received_amount_original ${sortDir} NULLS LAST, t.id ASC`,
      status: `t.status ${sortDir}, t.created_at DESC, t.id DESC`,
    };
    const txOrderBy =
      txOrderMap[sortBy] ||
      `CASE WHEN t.status = 'IN_TRANSIT' THEN 0 ELSE 1 END, t.created_at DESC, t.id DESC`;

    const payload = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const accStoreFilter = scope.storeIds !== null ? 'AND pa.store_id = ANY($1::uuid[])' : '';
      const accParams = scope.storeIds !== null ? [scope.storeIds] : [];
      const storesFilter = !isGlobal && allowedIds.length > 0 ? 'AND id = ANY($1::uuid[])' : '';
      const storesParams = !isGlobal && allowedIds.length > 0 ? [allowedIds] : [];

      const txParams: unknown[] = [];
      const txConds = ['1=1'];
      if (scope.storeIds !== null) {
        txParams.push(scope.storeIds);
        txConds.push(
          `(t.source_store_id = ANY($${txParams.length}::uuid[]) OR t.destination_store_id = ANY($${txParams.length}::uuid[]))`
        );
      }
      if (statusFilter !== 'ALL') {
        txParams.push(statusFilter);
        txConds.push(`t.status = $${txParams.length}`);
      }

      const kpiAccFilter = scope.storeIds !== null ? 'AND store_id = ANY($1::uuid[])' : '';
      const kpiTxFilter =
        scope.storeIds !== null
          ? 'AND (destination_store_id = ANY($1::uuid[]) OR source_store_id = ANY($1::uuid[]))'
          : '';
      const kpiLedFilter = scope.storeIds !== null ? 'AND store_id = ANY($1::uuid[])' : '';

      const validLedgerUuid = ledgerAccountId && z.string().uuid().safeParse(ledgerAccountId).success;

      const setRes = await client.query(
        `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
                NULLIF(secondary_currency, '') AS secondary_currency,
                COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate
         FROM settings WHERE key = 'general' LIMIT 1`
      );
      const storesRes = await client.query(
        `SELECT id, name, store_type, timezone FROM stores WHERE is_active = true ${storesFilter} ORDER BY is_default DESC, name ASC`,
        storesParams
      );
      const accRes = await client.query(
        `SELECT pa.id, pa.name, pa.type, pa.store_id, pa.account_scope, pa.currency,
                pa.track_running_balance, pa.current_balance_original, pa.current_balance_primary,
                pa.is_default, pa.is_active, st.name AS store_name
         FROM cxp_payment_accounts pa
         LEFT JOIN stores st ON st.id = pa.store_id
         WHERE pa.is_active = true ${accStoreFilter}
         ORDER BY pa.account_scope ASC, pa.is_default DESC, pa.name ASC`,
        accParams
      );
      const txLimitIdx = txParams.length + 1;
      const txOffsetIdx = txParams.length + 2;
      const txRes = await client.query(
        `SELECT t.id, t.transfer_number, t.transfer_kind, t.source_account_id, t.source_shift_id,
                t.destination_account_id, t.source_store_id, t.destination_store_id,
                t.sent_currency, t.sent_amount_original, t.sent_amount_primary,
                t.received_currency, t.received_amount_original, t.received_amount_primary,
                t.fee_amount_original, t.fee_amount_primary, t.fx_variance_primary,
                t.exchange_rate_applied, t.external_reference, t.proof_image_url, t.status, t.notes, t.created_at,
                sa.name AS source_account_name,
                da.name AS destination_account_name,
                ss.name AS source_store_name,
                ds.name AS destination_store_name,
                COUNT(*) OVER()::int AS _total_count
         FROM treasury_internal_transfers t
         LEFT JOIN cxp_payment_accounts sa ON sa.id = t.source_account_id
         JOIN cxp_payment_accounts da ON da.id = t.destination_account_id
         LEFT JOIN stores ss ON ss.id = t.source_store_id
         LEFT JOIN stores ds ON ds.id = t.destination_store_id
         WHERE ${txConds.join(' AND ')}
         ORDER BY ${txOrderBy}
         LIMIT $${txLimitIdx} OFFSET $${txOffsetIdx}`,
        [...txParams, limit, offset]
      );
      let txTotal = Number(txRes.rows[0]?._total_count ?? 0);
      if (page > 1 && txRes.rows.length === 0) {
        const cnt = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM treasury_internal_transfers t WHERE ${txConds.join(' AND ')}`,
          txParams
        );
        txTotal = Number(cnt.rows[0]?.total ?? 0);
      }
      const transfers = txRes.rows.map((r: Record<string, unknown>) => {
        const rest = { ...r };
        delete rest._total_count;
        return rest;
      });
      const storeTz = (storesRes.rows[0]?.timezone as string | null | undefined) || 'America/Caracas';
      const kpiParams = [...(scope.storeIds !== null ? [scope.storeIds] : []), storeTz];
      const tzIdx = kpiParams.length;
      const kpiRes = await client.query(
        `SELECT
           (SELECT COALESCE(SUM(current_balance_primary), 0) FROM cxp_payment_accounts WHERE is_active = true AND account_scope IN ('STORE_SAFE_VAULT', 'STORE_PETTY_CASH') ${kpiAccFilter})::numeric(14,2) AS vault_balance_primary,
           (SELECT COUNT(*)::int FROM treasury_internal_transfers WHERE status = 'IN_TRANSIT' ${kpiTxFilter}) AS in_transit_count,
           (SELECT COALESCE(SUM(sent_amount_primary), 0) FROM treasury_internal_transfers WHERE status = 'IN_TRANSIT' ${kpiTxFilter})::numeric(14,2) AS in_transit_primary,
           (SELECT COALESCE(SUM(fee_amount_primary), 0) FROM treasury_internal_transfers WHERE status <> 'CANCELLED' AND created_at >= (date_trunc('month', platform.fn_store_local_date($${tzIdx}))::timestamp AT TIME ZONE platform.fn_resolve_timezone($${tzIdx})) ${kpiTxFilter})::numeric(14,2) AS month_fees_primary,
           (SELECT COALESCE(SUM(ABS(delta_primary)), 0) FROM treasury_account_ledger WHERE entry_type = 'CUSTODY_SHORTAGE' AND created_at >= (date_trunc('month', platform.fn_store_local_date($${tzIdx}))::timestamp AT TIME ZONE platform.fn_resolve_timezone($${tzIdx})) ${kpiLedFilter})::numeric(14,2) AS month_shortages_primary`,
        kpiParams
      );
      const ledgerRes = validLedgerUuid
        ? await client.query(
            `SELECT l.*
             FROM treasury_account_ledger l
             JOIN cxp_payment_accounts pa ON pa.id = l.account_id
             WHERE l.account_id = $1 ${scope.storeIds !== null ? 'AND pa.store_id = ANY($2::uuid[])' : ''}
             ORDER BY l.created_at DESC LIMIT 50`,
            scope.storeIds !== null ? [ledgerAccountId, scope.storeIds] : [ledgerAccountId]
          )
        : { rows: [] };

      return {
        settings: setRes.rows[0] || { primary_currency: 'USD', secondary_currency: null, exchange_rate: 1 },
        stores: storesRes.rows,
        accounts: accRes.rows,
        transfers,
        pagination: {
          page,
          limit,
          total: txTotal,
          totalPages: Math.max(1, Math.ceil(txTotal / limit)),
        },
        summary: kpiRes.rows[0] || {},
        ledger: ledgerRes.rows,
        canSelectStore: (isGlobal && storesRes.rows.length > 1) || allowedIds.length > 1,
        activeStoreId: scope.mode === 'SINGLE' && scope.storeIds ? scope.storeIds[0] : 'ALL',
      };
    });

    return NextResponse.json({ success: true, ...payload });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance');
    const scope = await resolveAccessibleStoreScope(ctx);
    const body = await request.json();
    const headerKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const d = createTransferSchema.parse({
      ...body,
      idempotency_key: headerKey ?? body?.idempotency_key,
    });
    const idempKey = d.idempotency_key ?? headerKey ?? null;

    if (
      d.proof_image_url &&
      d.proof_image_url.trim().length > 0 &&
      !isValidTenantPublicMediaUrl(d.proof_image_url, slug, ['treasury', 'proofs', 'payment-proofs'])
    ) {
      return NextResponse.json(
        { error: 'URL de comprobante inválida. Usa una imagen del comercio en treasury/proofs o HTTPS público.' },
        { status: 400 }
      );
    }

    const transfer = await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const accRes = await client.query(
        `SELECT id, store_id, currency FROM cxp_payment_accounts WHERE id IN ($1, $2) AND is_active = true`,
        [d.source_account_id || null, d.destination_account_id]
      );
      const setRes = await client.query(
        `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
                NULLIF(upper(trim(secondary_currency)), '') AS secondary_currency,
                COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate
         FROM settings WHERE key = 'general' LIMIT 1`
      );

      const accMap = new Map(accRes.rows.map((r) => [String(r.id), r]));
      const srcAcc = d.source_account_id ? accMap.get(d.source_account_id) : null;
      const dstAcc = accMap.get(d.destination_account_id);
      if (!dstAcc) throw new TenantAuthError('Cuenta destino no encontrada', 404);
      if (d.source_account_id && !srcAcc) throw new TenantAuthError('Cuenta origen no encontrada', 404);
      if (srcAcc) assertStoreInScope(scope, srcAcc.store_id, 'cuenta origen', { allowNullForGlobalOnly: true });
      if (d.transfer_kind === 'SHIFT_TO_VAULT') {
        const shiftRes = await client.query(
          `SELECT cs.id, cr.store_id, cs.status
           FROM cash_shifts cs
           JOIN cash_registers cr ON cr.id = cs.register_id
           WHERE cs.id = $1
           LIMIT 1`,
          [d.source_shift_id]
        );
        if ((shiftRes.rowCount || 0) === 0) {
          throw new TenantAuthError('Turno de caja origen no encontrado', 404);
        }
        assertStoreInScope(scope, shiftRes.rows[0].store_id, 'turno de caja origen');
      }
      assertStoreInScope(scope, dstAcc.store_id, 'cuenta destino', { allowNullForGlobalOnly: true });

      const pCur = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
      const sCur = resolveTenantSecondaryCurrency(
        setRes.rows[0]?.secondary_currency,
        pCur,
        ctx.activePlugins.includes('local_venezuela')
      );
      const rate = Math.max(Number(d.exchange_rate_applied || setRes.rows[0]?.exchange_rate || 1), 0.0001);
      const sentCur = (d.sent_currency || srcAcc?.currency || pCur).toUpperCase();
      const recCur = (d.received_currency || dstAcc.currency || pCur).toUpperCase();
      const needsCross =
        (sentCur !== pCur && sentCur !== sCur) || (recCur !== pCur && recCur !== sCur);
      const crossRates =
        needsCross && ctx.activePlugins.includes('local_venezuela') ? await fetchLatestCrossRates(client) : null;
      const toPri = (orig: number, cur: string) =>
        convertCurrencyAmount({
          amount: orig,
          fromCurrency: cur,
          toCurrency: pCur,
          primaryCurrency: pCur,
          secondaryCurrency: sCur,
          exchangeRate: rate,
          rateVesUsd: crossRates?.rateVesUsd,
          rateEurUsd: crossRates?.rateEurUsd,
          strict: true,
        });

      const sentOrig = Number(d.sent_amount_original.toFixed(2));
      const sentPri = Number((d.sent_amount_primary ?? toPri(sentOrig, sentCur)).toFixed(2));
      const feeOrig = Number((d.fee_amount_original || 0).toFixed(2));
      const feePri = Number((d.fee_amount_primary ?? toPri(feeOrig, sentCur)).toFixed(2));
      const recOrig = d.received_amount_original !== undefined ? Number(d.received_amount_original.toFixed(2)) : undefined;
      const recPri =
        d.received_amount_primary !== undefined
          ? Number(d.received_amount_primary.toFixed(2))
          : recOrig !== undefined
            ? toPri(recOrig, recCur)
            : undefined;

      const rpcRes = await client.query(
        `SELECT platform.rpc_treasury_create_internal_transfer($1::text, $2::jsonb, $3::uuid) AS res`,
        [
          ctx.tenant.db_schema_name,
          JSON.stringify({
            ...d,
            idempotency_key: idempKey,
            sent_currency: sentCur,
            received_currency: recCur,
            sent_amount_original: sentOrig,
            sent_amount_primary: sentPri,
            fee_amount_original: feeOrig,
            fee_amount_primary: feePri,
            received_amount_original: recOrig,
            received_amount_primary: recPri,
            exchange_rate_applied: rate,
          }),
          ctx.staffProfileId,
        ]
      );
      const result = rpcRes.rows[0]?.res;

      if (!result?.idempotent) {
        await writeTenantAuditLog(client, {
          actorId: ctx.staffProfileId,
          actorName: ctx.staff.full_name,
          actorRole: ctx.staff.role,
          action: 'TREASURY_TRANSFER_CREATED',
          entity: 'treasury_transfer',
          entityId: result?.transfer_id || d.destination_account_id,
          newData: { transfer_kind: d.transfer_kind, sent_amount_primary: sentPri, auto_confirm: d.auto_confirm },
        });
      }

      return result;
    });

    if (!transfer?.idempotent) {
      invalidateTenantCache(slug, 'settings');
    }

    return NextResponse.json({ success: true, result: transfer }, { status: transfer?.idempotent ? 200 : 201 });
  } catch (err) {
    return handleError(err);
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance');
    const scope = await resolveAccessibleStoreScope(ctx);
    const body = await request.json();
    const headerKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const d = confirmTransferSchema.parse({
      ...body,
      idempotency_key: headerKey ?? body?.idempotency_key,
    });
    const idempKey = d.idempotency_key ?? headerKey ?? null;

    const result = await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const txRes = await client.query(`SELECT * FROM treasury_internal_transfers WHERE id = $1 LIMIT 1`, [d.transfer_id]);
      const setRes = await client.query(
        `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
                NULLIF(upper(trim(secondary_currency)), '') AS secondary_currency
         FROM settings WHERE key = 'general' LIMIT 1`
      );
      if (txRes.rowCount === 0) throw new TenantAuthError('Transferencia no encontrada', 404);
      const tx = txRes.rows[0];
      assertStoreInScope(scope, tx.destination_store_id, 'transferencia destino', {
        allowNullForGlobalOnly: true,
      });

      const pCur = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
      const sCur = resolveTenantSecondaryCurrency(
        setRes.rows[0]?.secondary_currency,
        pCur,
        ctx.activePlugins.includes('local_venezuela')
      );
      const recCur = String(tx.received_currency || pCur).toUpperCase();
      const crossRates =
        recCur !== pCur && recCur !== sCur && ctx.activePlugins.includes('local_venezuela')
          ? await fetchLatestCrossRates(client)
          : null;
      const recOrig =
        d.received_amount_original !== undefined ? Number(d.received_amount_original.toFixed(2)) : null;
      const recPri =
        d.received_amount_primary !== undefined
          ? Number(d.received_amount_primary.toFixed(2))
          : recOrig !== null
            ? convertCurrencyAmount({
                amount: recOrig,
                fromCurrency: recCur,
                toCurrency: pCur,
                primaryCurrency: pCur,
                secondaryCurrency: sCur,
                exchangeRate: Number(tx.exchange_rate_applied || 1),
                rateVesUsd: crossRates?.rateVesUsd,
                rateEurUsd: crossRates?.rateEurUsd,
              })
            : null;

      const rpcRes = await client.query(
        `SELECT platform.rpc_treasury_confirm_transfer($1::text, $2::uuid, $3::numeric, $4::numeric, $5::uuid, $6::text, $7::text) AS res`,
        [ctx.tenant.db_schema_name, d.transfer_id, recOrig, recPri, ctx.staffProfileId, d.notes || null, idempKey]
      );
      const res = rpcRes.rows[0]?.res;
      if (!res?.success) {
        throw new TenantAuthError(res?.error || 'No se pudo confirmar la transferencia', 400);
      }

      if (!res?.idempotent) {
        await writeTenantAuditLog(client, {
          actorId: ctx.staffProfileId,
          actorName: ctx.staff.full_name,
          actorRole: ctx.staff.role,
          action: 'TREASURY_TRANSFER_CONFIRMED',
          entity: 'treasury_transfer',
          entityId: d.transfer_id,
          newData: res,
        });
      }

      return res;
    });

    if (!result?.idempotent) {
      invalidateTenantCache(slug, 'settings');
    }

    return NextResponse.json({ success: true, result });
  } catch (err) {
    return handleError(err);
  }
}
