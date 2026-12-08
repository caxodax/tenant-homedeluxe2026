import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { writeTenantAuditLog } from '@/lib/payment-methods';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const createTransferSchema = z
  .object({
    transfer_kind: z.enum(['SHIFT_TO_VAULT', 'VAULT_TO_BANK', 'VAULT_TO_VAULT', 'BANK_TO_BANK', 'FX_EXCHANGE']),
    source_account_id: z.string().uuid().optional().nullable(),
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
  })
  .refine((d) => d.transfer_kind === 'SHIFT_TO_VAULT' || Boolean(d.source_account_id), {
    message: 'Cuenta origen requerida para este tipo de traslado',
    path: ['source_account_id'],
  });

const confirmTransferSchema = z.object({
  transfer_id: z.string().uuid('transfer_id inválido'),
  received_amount_original: z.coerce.number().min(0).optional(),
  received_amount_primary: z.coerce.number().min(0).optional(),
  notes: z.string().trim().max(500).optional().nullable(),
});

function toPrimary(orig: number, cur: string, priCur: string, secCur: string, rate: number): number {
  const isSec = cur.toUpperCase() !== priCur && secCur !== priCur;
  return Number((isSec && rate > 0 ? orig / rate : orig).toFixed(2));
}

function handleError(err: unknown) {
  if (err instanceof TenantAuthError) {
    return NextResponse.json({ error: err.message }, { status: err.statusCode });
  }
  console.error('Treasury transfers API error:', err);
  return NextResponse.json(
    { error: err instanceof Error ? err.message : 'Error en operación de tesorería' },
    { status: 400 }
  );
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance');
    const sp = request.nextUrl.searchParams;
    const scope = await resolveAccessibleStoreScope(ctx, sp.get('store_id'));
    const allowedIds = getStaffAllowedStoreIds(ctx);
    const isGlobal = isGlobalStoreAccess(ctx, allowedIds);
    const statusFilter = sp.get('status') || 'ALL';
    const ledgerAccountId = sp.get('ledger_account_id');

    const payload = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const accStoreFilter = scope.storeIds !== null ? 'AND (pa.store_id IS NULL OR pa.store_id = ANY($1::uuid[]))' : '';
      const accParams = scope.storeIds !== null ? [scope.storeIds] : [];
      const storesFilter = !isGlobal && allowedIds.length > 0 ? 'AND id = ANY($1::uuid[])' : '';
      const storesParams = !isGlobal && allowedIds.length > 0 ? [allowedIds] : [];

      const txParams: unknown[] = [];
      const txConds = ['1=1'];
      if (scope.storeIds !== null) {
        txParams.push(scope.storeIds);
        txConds.push(
          `(t.source_store_id IS NULL OR t.source_store_id = ANY($${txParams.length}::uuid[]) OR t.destination_store_id = ANY($${txParams.length}::uuid[]))`
        );
      }
      if (statusFilter !== 'ALL') {
        txParams.push(statusFilter);
        txConds.push(`t.status = $${txParams.length}`);
      }

      const kpiParams = scope.storeIds !== null ? [scope.storeIds] : [];
      const kpiAccFilter = scope.storeIds !== null ? 'AND (store_id IS NULL OR store_id = ANY($1::uuid[]))' : '';
      const kpiTxFilter =
        scope.storeIds !== null
          ? 'AND (destination_store_id IS NULL OR destination_store_id = ANY($1::uuid[]) OR source_store_id = ANY($1::uuid[]))'
          : '';
      const kpiLedFilter = scope.storeIds !== null ? 'AND (store_id IS NULL OR store_id = ANY($1::uuid[]))' : '';

      const validLedgerUuid = ledgerAccountId && z.string().uuid().safeParse(ledgerAccountId).success;

      const [setRes, storesRes, accRes, txRes, kpiRes, ledgerRes] = await Promise.all([
        client.query(
          `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
                  NULLIF(secondary_currency, '') AS secondary_currency,
                  COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate
           FROM settings WHERE key = 'general' LIMIT 1`
        ),
        client.query(
          `SELECT id, name, store_type FROM stores WHERE is_active = true ${storesFilter} ORDER BY is_default DESC, name ASC`,
          storesParams
        ),
        client.query(
          `SELECT pa.*, st.name AS store_name
           FROM cxp_payment_accounts pa
           LEFT JOIN stores st ON st.id = pa.store_id
           WHERE pa.is_active = true ${accStoreFilter}
           ORDER BY pa.account_scope ASC, pa.is_default DESC, pa.name ASC`,
          accParams
        ),
        client.query(
          `SELECT t.*,
                  sa.name AS source_account_name,
                  da.name AS destination_account_name,
                  ss.name AS source_store_name,
                  ds.name AS destination_store_name
           FROM treasury_internal_transfers t
           LEFT JOIN cxp_payment_accounts sa ON sa.id = t.source_account_id
           JOIN cxp_payment_accounts da ON da.id = t.destination_account_id
           LEFT JOIN stores ss ON ss.id = t.source_store_id
           LEFT JOIN stores ds ON ds.id = t.destination_store_id
           WHERE ${txConds.join(' AND ')}
           ORDER BY CASE WHEN t.status = 'IN_TRANSIT' THEN 0 ELSE 1 END, t.created_at DESC
           LIMIT 100`,
          txParams
        ),
        client.query(
          `SELECT
             (SELECT COALESCE(SUM(current_balance_primary), 0) FROM cxp_payment_accounts WHERE is_active = true AND account_scope IN ('STORE_SAFE_VAULT', 'STORE_PETTY_CASH') ${kpiAccFilter})::numeric(14,2) AS vault_balance_primary,
             (SELECT COUNT(*)::int FROM treasury_internal_transfers WHERE status = 'IN_TRANSIT' ${kpiTxFilter}) AS in_transit_count,
             (SELECT COALESCE(SUM(sent_amount_primary), 0) FROM treasury_internal_transfers WHERE status = 'IN_TRANSIT' ${kpiTxFilter})::numeric(14,2) AS in_transit_primary,
             (SELECT COALESCE(SUM(fee_amount_primary), 0) FROM treasury_internal_transfers WHERE status <> 'CANCELLED' AND created_at >= date_trunc('month', now()) ${kpiTxFilter})::numeric(14,2) AS month_fees_primary,
             (SELECT COALESCE(SUM(ABS(delta_primary)), 0) FROM treasury_account_ledger WHERE entry_type = 'CUSTODY_SHORTAGE' AND created_at >= date_trunc('month', now()) ${kpiLedFilter})::numeric(14,2) AS month_shortages_primary`,
          kpiParams
        ),
        validLedgerUuid
          ? client.query(
              `SELECT l.*
               FROM treasury_account_ledger l
               JOIN cxp_payment_accounts pa ON pa.id = l.account_id
               WHERE l.account_id = $1 ${scope.storeIds !== null ? 'AND (pa.store_id IS NULL OR pa.store_id = ANY($2::uuid[]))' : ''}
               ORDER BY l.created_at DESC LIMIT 50`,
              scope.storeIds !== null ? [ledgerAccountId, scope.storeIds] : [ledgerAccountId]
            )
          : Promise.resolve({ rows: [] }),
      ]);

      return {
        settings: setRes.rows[0] || { primary_currency: 'USD', secondary_currency: null, exchange_rate: 1 },
        stores: storesRes.rows,
        accounts: accRes.rows,
        transfers: txRes.rows,
        summary: kpiRes.rows[0] || {},
        ledger: ledgerRes.rows,
        canSelectStore: (isGlobal && storesRes.rows.length > 1) || allowedIds.length > 1,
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
    const body = await request.json();
    const d = createTransferSchema.parse(body);

    const transfer = await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const [accRes, setRes] = await Promise.all([
        client.query(`SELECT id, store_id, currency FROM cxp_payment_accounts WHERE id IN ($1, $2) AND is_active = true`, [
          d.source_account_id || null,
          d.destination_account_id,
        ]),
        client.query(
          `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
                  COALESCE(NULLIF(secondary_currency, ''), 'VES') AS secondary_currency,
                  COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate
           FROM settings WHERE key = 'general' LIMIT 1`
        ),
      ]);

      const accMap = new Map(accRes.rows.map((r) => [String(r.id), r]));
      const srcAcc = d.source_account_id ? accMap.get(d.source_account_id) : null;
      const dstAcc = accMap.get(d.destination_account_id);
      if (!dstAcc) throw new TenantAuthError('Cuenta destino no encontrada', 404);
      if (d.source_account_id && !srcAcc) throw new TenantAuthError('Cuenta origen no encontrada', 404);
      if (srcAcc?.store_id) await resolveOperationalStoreId(ctx, srcAcc.store_id);
      if (dstAcc.store_id) await resolveOperationalStoreId(ctx, dstAcc.store_id);

      const pCur = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
      const sCur = String(setRes.rows[0]?.secondary_currency || 'VES').toUpperCase();
      const rate = Math.max(Number(d.exchange_rate_applied || setRes.rows[0]?.exchange_rate || 1), 0.0001);
      const sentCur = (d.sent_currency || srcAcc?.currency || pCur).toUpperCase();
      const recCur = (d.received_currency || dstAcc.currency || pCur).toUpperCase();
      const sentOrig = Number(d.sent_amount_original.toFixed(2));
      const sentPri = Number((d.sent_amount_primary ?? toPrimary(sentOrig, sentCur, pCur, sCur, rate)).toFixed(2));
      const feeOrig = Number((d.fee_amount_original || 0).toFixed(2));
      const feePri = Number((d.fee_amount_primary ?? toPrimary(feeOrig, sentCur, pCur, sCur, rate)).toFixed(2));
      const recOrig = d.received_amount_original !== undefined ? Number(d.received_amount_original.toFixed(2)) : undefined;
      const recPri =
        d.received_amount_primary !== undefined
          ? Number(d.received_amount_primary.toFixed(2))
          : recOrig !== undefined
            ? toPrimary(recOrig, recCur, pCur, sCur, rate)
            : undefined;

      const rpcRes = await client.query(
        `SELECT platform.rpc_treasury_create_internal_transfer($1::text, $2::jsonb, $3::uuid) AS res`,
        [
          ctx.tenant.db_schema_name,
          JSON.stringify({
            ...d,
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

      await writeTenantAuditLog(client, {
        actorId: ctx.staffProfileId,
        actorName: ctx.staff.full_name,
        actorRole: ctx.staff.role,
        action: 'TREASURY_TRANSFER_CREATED',
        entity: 'treasury_transfer',
        entityId: result?.transfer_id || d.destination_account_id,
        newData: { transfer_kind: d.transfer_kind, sent_amount_primary: sentPri, auto_confirm: d.auto_confirm },
      });

      return result;
    });

    return NextResponse.json({ success: true, result: transfer }, { status: 201 });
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
    const body = await request.json();
    const d = confirmTransferSchema.parse(body);

    const result = await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const [txRes, setRes] = await Promise.all([
        client.query(`SELECT * FROM treasury_internal_transfers WHERE id = $1 LIMIT 1`, [d.transfer_id]),
        client.query(
          `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
                  COALESCE(NULLIF(secondary_currency, ''), 'VES') AS secondary_currency
           FROM settings WHERE key = 'general' LIMIT 1`
        ),
      ]);
      if (txRes.rowCount === 0) throw new TenantAuthError('Transferencia no encontrada', 404);
      const tx = txRes.rows[0];
      if (tx.destination_store_id) await resolveOperationalStoreId(ctx, tx.destination_store_id);

      const pCur = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
      const sCur = String(setRes.rows[0]?.secondary_currency || 'VES').toUpperCase();
      const recOrig =
        d.received_amount_original !== undefined ? Number(d.received_amount_original.toFixed(2)) : null;
      const recPri =
        d.received_amount_primary !== undefined
          ? Number(d.received_amount_primary.toFixed(2))
          : recOrig !== null
            ? toPrimary(recOrig, String(tx.received_currency || pCur), pCur, sCur, Number(tx.exchange_rate_applied || 1))
            : null;

      const rpcRes = await client.query(
        `SELECT platform.rpc_treasury_confirm_transfer($1::text, $2::uuid, $3::numeric, $4::numeric, $5::uuid, $6::text) AS res`,
        [ctx.tenant.db_schema_name, d.transfer_id, recOrig, recPri, ctx.staffProfileId, d.notes || null]
      );
      const res = rpcRes.rows[0]?.res;
      if (!res?.success) {
        throw new Error(res?.error || 'No se pudo confirmar la transferencia');
      }

      await writeTenantAuditLog(client, {
        actorId: ctx.staffProfileId,
        actorName: ctx.staff.full_name,
        actorRole: ctx.staff.role,
        action: 'TREASURY_TRANSFER_CONFIRMED',
        entity: 'treasury_transfer',
        entityId: d.transfer_id,
        newData: res,
      });

      return res;
    });

    return NextResponse.json({ success: true, result });
  } catch (err) {
    return handleError(err);
  }
}
