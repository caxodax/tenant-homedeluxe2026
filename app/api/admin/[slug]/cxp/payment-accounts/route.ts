import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';
const VAULT_SCOPES = new Set(['STORE_SAFE_VAULT', 'STORE_PETTY_CASH']);

const paymentAccountSchema = z.object({
  name: z.string().trim().min(2, 'Nombre de la cuenta requerido'),
  type: z.enum(['BANK', 'ZELLE', 'BINANCE', 'CASH', 'PAGO_MOVIL', 'OTHER']),
  details: z.record(z.string(), z.any()).default({}),
  is_default: z.boolean().default(false),
  sort_order: z.number().int().default(0),
  store_id: z.string().uuid().optional().nullable(),
  account_scope: z
    .enum(['STORE_SAFE_VAULT', 'STORE_PETTY_CASH', 'CORPORATE_BANK', 'DIGITAL_WALLET'])
    .default('CORPORATE_BANK'),
  currency: z.string().trim().min(2).max(10).optional(),
  opening_balance_original: z.coerce.number().min(0).optional(),
  opening_balance_primary: z.coerce.number().min(0).optional(),
  exchange_rate_applied: z.coerce.number().positive().optional(),
});

const ledgerAdjustSchema = z.object({
  account_id: z.string().uuid('account_id inválido'),
  entry_type: z.enum(['OPENING_BALANCE', 'MANUAL_ADJUSTMENT']).default('OPENING_BALANCE'),
  delta_original: z.coerce.number().refine((v) => v !== 0, 'El monto debe ser distinto de 0'),
  delta_primary: z.coerce.number().optional(),
  exchange_rate_applied: z.coerce.number().positive().optional(),
  notes: z.string().trim().min(2, 'Motivo requerido').max(300),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance');
    const scope = await resolveAccessibleStoreScope(ctx, request.nextUrl.searchParams.get('store_id'));

    return await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const storeFilter = scope.storeIds !== null ? 'AND (pa.store_id IS NULL OR pa.store_id = ANY($1::uuid[]))' : '';
      const qParams = scope.storeIds !== null ? [scope.storeIds] : [];
      const res = await client.query(
        `SELECT pa.id, pa.name, pa.type, pa.details, pa.is_default, pa.is_active, pa.sort_order,
                pa.store_id, st.name AS store_name, pa.account_scope, pa.currency,
                pa.track_running_balance, pa.current_balance_original, pa.current_balance_primary,
                pa.created_at, pa.updated_at
         FROM cxp_payment_accounts pa
         LEFT JOIN stores st ON st.id = pa.store_id
         WHERE pa.is_active = true ${storeFilter}
         ORDER BY pa.is_default DESC, pa.sort_order ASC, pa.name ASC`,
        qParams
      );

      return NextResponse.json({ success: true, accounts: res.rows });
    });
  } catch (err: unknown) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error al listar cuentas de tesorería' },
      { status: 500 }
    );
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
    const data = paymentAccountSchema.parse(body);

    const storeId = VAULT_SCOPES.has(data.account_scope)
      ? await resolveOperationalStoreId(ctx, data.store_id ?? null)
      : data.store_id
        ? await resolveOperationalStoreId(ctx, data.store_id)
        : null;

    return await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const setRes = await client.query(
        `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
                COALESCE(NULLIF(secondary_currency, ''), 'VES') AS secondary_currency,
                COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate
         FROM settings WHERE key = 'general' LIMIT 1`
      );
      const pCur = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
      const sCur = String(setRes.rows[0]?.secondary_currency || 'VES').toUpperCase();
      const rate = Math.max(Number(data.exchange_rate_applied || setRes.rows[0]?.exchange_rate || 1), 0.0001);
      const currency = (data.currency || (data.type === 'PAGO_MOVIL' ? sCur : pCur)).toUpperCase();

      if (data.is_default) {
        await client.query(
          `UPDATE cxp_payment_accounts
           SET is_default = false
           WHERE is_default = true
             AND COALESCE(store_id, $1::uuid) = COALESCE($2::uuid, $1::uuid)
             AND account_scope = $3`,
          [ZERO_UUID, storeId, data.account_scope]
        );
      }

      const trackRunning = VAULT_SCOPES.has(data.account_scope);
      const ins = await client.query(
        `INSERT INTO cxp_payment_accounts (
           name, type, details, is_default, sort_order, store_id, account_scope, currency, track_running_balance
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [
          data.name,
          data.type,
          JSON.stringify(data.details),
          data.is_default,
          data.sort_order,
          storeId,
          data.account_scope,
          currency,
          trackRunning,
        ]
      );
      let account = ins.rows[0];

      const openOrig = Number((data.opening_balance_original || 0).toFixed(2));
      if (openOrig > 0) {
        const isSec = currency !== pCur && sCur !== pCur;
        const openPri = Number(
          (data.opening_balance_primary ?? (isSec && rate > 0 ? openOrig / rate : openOrig)).toFixed(2)
        );
        await client.query(
          `SELECT platform.rpc_treasury_append_ledger_entry($1, $2, 'OPENING_BALANCE', $3, $4, $5, 'opening_balance', $2, 'Saldo inicial de cuenta', $6, true)`,
          [ctx.tenant.db_schema_name, account.id, openOrig, openPri, rate, ctx.staffProfileId]
        );
        const refreshed = await client.query(`SELECT * FROM cxp_payment_accounts WHERE id = $1`, [account.id]);
        account = refreshed.rows[0];
      }

      return NextResponse.json({ success: true, account }, { status: 201 });
    });
  } catch (err: unknown) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error al crear cuenta de tesorería' },
      { status: 400 }
    );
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
    const data = ledgerAdjustSchema.parse(body);

    return await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const [accRes, setRes] = await Promise.all([
        client.query(`SELECT * FROM cxp_payment_accounts WHERE id = $1 AND is_active = true LIMIT 1`, [
          data.account_id,
        ]),
        client.query(
          `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
                  COALESCE(NULLIF(secondary_currency, ''), 'VES') AS secondary_currency,
                  COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate
           FROM settings WHERE key = 'general' LIMIT 1`
        ),
      ]);
      if (accRes.rowCount === 0) {
        throw new TenantAuthError('Cuenta de tesorería no encontrada', 404);
      }
      const acc = accRes.rows[0];
      if (acc.store_id) {
        await resolveOperationalStoreId(ctx, acc.store_id);
      }

      const pCur = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
      const sCur = String(setRes.rows[0]?.secondary_currency || 'VES').toUpperCase();
      const rate = Math.max(Number(data.exchange_rate_applied || setRes.rows[0]?.exchange_rate || 1), 0.0001);
      const cur = String(acc.currency || pCur).toUpperCase();
      const deltaOrig = Number(data.delta_original.toFixed(2));
      const isSec = cur !== pCur && sCur !== pCur;
      const deltaPri = Number(
        (data.delta_primary ?? (isSec && rate > 0 ? deltaOrig / rate : deltaOrig)).toFixed(2)
      );

      const rpcRes = await client.query(
        `SELECT platform.rpc_treasury_append_ledger_entry($1, $2, $3, $4, $5, $6, 'manual_adjustment', $2, $7, $8, true) AS res`,
        [
          ctx.tenant.db_schema_name,
          acc.id,
          data.entry_type,
          deltaOrig,
          deltaPri,
          rate,
          data.notes,
          ctx.staffProfileId,
        ]
      );

      return NextResponse.json({ success: true, ledger_result: rpcRes.rows[0]?.res });
    });
  } catch (err: unknown) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error al ajustar cuenta de tesorería' },
      { status: 400 }
    );
  }
}
