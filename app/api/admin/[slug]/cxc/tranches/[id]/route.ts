import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const settleTrancheSchema = z
  .object({
    settled_amount_primary: z.number().positive('El monto liquidado debe ser mayor a 0').optional(),
    settled_amount_usd: z.number().positive('El monto liquidado debe ser mayor a 0').optional(),
    fee_amount_primary: z.number().min(0).optional(),
    fee_amount_usd: z.number().min(0).optional(),
    settlement_reference: z.string().trim().min(2, 'Referencia de liquidación requerida'),
    shift_id: z.string().uuid().optional().nullable(),
    notes: z.string().trim().optional().nullable(),
    idempotency_key: z.string().trim().max(120).optional().nullable(),
  })
  .refine((d) => (d.settled_amount_primary ?? d.settled_amount_usd) !== undefined, {
    message: 'El monto liquidado es requerido',
    path: ['settled_amount_primary'],
  });

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    const ctx = await requireTenantStaffApi(slug, 'cxc', 'credit_cxc');
    const scope = await resolveAccessibleStoreScope(ctx);
    const { tenant, staff } = ctx;
    const staffProfileId = ctx.isSuperAdmin ? null : staff.id;
    const body = await request.json();
    const headerKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const parsed = settleTrancheSchema.safeParse({
      ...body,
      idempotency_key: headerKey ?? body?.idempotency_key,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const settledAmountPrimary = Number((data.settled_amount_primary ?? data.settled_amount_usd ?? 0).toFixed(2));
    const feeAmountPrimary = Number((data.fee_amount_primary ?? data.fee_amount_usd ?? 0).toFixed(2));
    const idempKey = data.idempotency_key ?? headerKey ?? null;

    return await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      if (data.shift_id) {
        const shiftRes = await client.query(
          `SELECT cs.status, cr.store_id
           FROM cash_shifts cs
           JOIN cash_registers cr ON cr.id = cs.register_id
           WHERE cs.id = $1 LIMIT 1`,
          [data.shift_id]
        );
        if (shiftRes.rowCount === 0 || shiftRes.rows[0].status !== 'OPEN') {
          throw new TenantAuthError('El turno de caja seleccionado no existe o ya cerró.', 400);
        }
        await resolveOperationalStoreId(ctx, shiftRes.rows[0].store_id, { client });
      }

      const trancheRes = await client.query<{
        account_id: string;
        tranche_name: string | null;
        resolved_store_id: string | null;
        primary_currency: string | null;
      }>(
        `SELECT t.account_id, t.tranche_name,
                COALESCE(o.store_id, sp.assigned_store_id) AS resolved_store_id,
                (SELECT COALESCE(NULLIF(upper(trim(primary_currency)), ''), 'USD') FROM settings WHERE key = 'general' LIMIT 1) AS primary_currency
         FROM cxc_financing_tranches t
         JOIN cxc_accounts a ON a.id = t.account_id
         LEFT JOIN orders o ON o.id = a.order_id
         LEFT JOIN staff_profiles sp ON sp.id = COALESCE(a.seller_id, a.opened_by)
         WHERE t.id = $1
         LIMIT 1`,
        [id]
      );

      if (trancheRes.rows.length === 0) {
        throw new TenantAuthError('Bloque financiero no encontrado', 404);
      }

      const tranche = trancheRes.rows[0];
      assertStoreInScope(scope, tranche.resolved_store_id, 'cuota por cobrar', {
        allowNullForGlobalOnly: true,
      });

      const primaryCurrency = String(tranche.primary_currency || 'USD').toUpperCase();
      const notes =
        data.notes?.trim() ||
        `Liquidación BNPL (${tranche.tranche_name || id}) - Retención fee: ${feeAmountPrimary} ${primaryCurrency}`;

      let rpcRes: { rows: Array<{ res?: Record<string, unknown> }> };
      try {
        rpcRes = await client.query(
          `SELECT platform.rpc_cxc_record_payment($1::text, $2::jsonb, $3::uuid) AS res`,
          [
            tenant.db_schema_name,
            JSON.stringify({
              account_id: tranche.account_id,
              tranche_id: id,
              shift_id: data.shift_id || null,
              amount_primary: settledAmountPrimary,
              fee_amount_primary: feeAmountPrimary,
              payment_method: 'CASHEA_SETTLEMENT',
              currency: primaryCurrency,
              reference: data.settlement_reference,
              notes,
              idempotency_key: idempKey,
            }),
            staffProfileId,
          ]
        );
      } catch (rpcErr: unknown) {
        const msg = rpcErr instanceof Error ? rpcErr.message : String(rpcErr || '');
        if (/CXC_TRANCHE_OVERPAYMENT|CXC_OVERPAYMENT/.test(msg)) {
          throw new TenantAuthError(msg.replace(/^CXC_[A-Z_]+:\s*/, ''), 409);
        }
        if (/CXC_TRANCHE_NOT_FOUND|CXC_ACCOUNT_NOT_FOUND/.test(msg)) {
          throw new TenantAuthError(msg.replace(/^CXC_[A-Z_]+:\s*/, ''), 404);
        }
        if (/CXC_/.test(msg)) {
          throw new TenantAuthError(msg.replace(/^CXC_[A-Z_]+:\s*/, ''), 400);
        }
        throw rpcErr;
      }

      const result = (rpcRes.rows[0]?.res || {}) as {
        receipt_number?: string;
        idempotent?: boolean;
        payment?: { receipt_number?: string };
      };

      return NextResponse.json({
        success: true,
        message: 'Bloque liquidado exitosamente',
        receipt_number: result.receipt_number || result.payment?.receipt_number || null,
        ...(result.idempotent ? { idempotent: true } : {}),
      });
    });
  } catch (error) {
    return safeApiErrorResponse(error, 'Error al liquidar bloque', {
      defaultStatus: 500,
      logLabel: '[cxc/tranches/id PATCH]',
    });
  }
}
