import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const applyAdvanceSchema = z.object({
  advance_id: z.string().uuid('ID de anticipo requerido'),
  bill_id: z.string().uuid('ID de factura requerido'),
  amount_primary: z.number().positive('El monto a aplicar debe ser mayor a 0').optional(),
  amount_usd: z.number().positive().optional(),
  idempotency_key: z.string().trim().max(120).optional().nullable(),
}).refine(data => data.amount_primary !== undefined || data.amount_usd !== undefined, {
  message: 'El monto a aplicar debe ser mayor a 0',
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payables_cxp');
    const { tenant, staffProfileId } = ctx;
    const scope = await resolveAccessibleStoreScope(ctx);
    const body = await request.json();
    const headerKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const data = applyAdvanceSchema.parse({
      ...body,
      idempotency_key: headerKey ?? body?.idempotency_key,
    });
    const idempKey = data.idempotency_key ?? headerKey ?? null;
    const amountPrimary = data.amount_primary ?? data.amount_usd!;

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      if (scope.storeIds !== null) {
        const advScopeRes = await client.query<{ store_id: string | null }>(
          `SELECT pa.store_id
           FROM cxp_advances a
           JOIN cxp_payment_accounts pa ON pa.id = a.account_id
           WHERE a.id = $1 LIMIT 1`,
          [data.advance_id]
        );
        const billScopeRes = await client.query<{ store_id: string | null }>(
          `SELECT gr.store_id
           FROM cxp_bills b
           LEFT JOIN cxp_goods_receipts gr ON gr.id = b.goods_receipt_id
           WHERE b.id = $1 LIMIT 1`,
          [data.bill_id]
        );
        if ((advScopeRes.rowCount || 0) === 0) {
          return NextResponse.json({ error: 'Anticipo CxP no encontrado' }, { status: 404 });
        }
        if ((billScopeRes.rowCount || 0) === 0) {
          return NextResponse.json({ error: 'Factura CxP no encontrada' }, { status: 404 });
        }
        assertStoreInScope(scope, advScopeRes.rows[0].store_id, 'anticipo CxP', {
          allowNullForGlobalOnly: true,
        });
        assertStoreInScope(scope, billScopeRes.rows[0].store_id, 'factura CxP', {
          allowNullForGlobalOnly: true,
        });
      }

      const res = await client.query(`
        SELECT platform.rpc_cxp_apply_advance($1, $2, $3, $4, $5, $6) as result;
      `, [
        tenant.db_schema_name,
        data.advance_id,
        data.bill_id,
        amountPrimary,
        staffProfileId,
        idempKey,
      ]);

      const result = res.rows[0]?.result;
      if (!result?.success) {
        throw new TenantAuthError(
          result?.message || 'Error al aplicar el anticipo a la factura',
          400
        );
      }

      return NextResponse.json({
        success: true,
        application: result,
      });
    });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al aplicar anticipo', {
      defaultStatus: 500,
      logLabel: '[cxp/advances/apply POST]',
    });
  }
}
