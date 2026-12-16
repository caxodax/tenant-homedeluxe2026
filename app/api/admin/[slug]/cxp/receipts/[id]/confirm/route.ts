import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { invalidateTenantCache } from '@/lib/tenant';

export const dynamic = 'force-dynamic';

const confirmReceiptSchema = z.object({
  supplier_bill_number: z.string().trim().max(80).optional().nullable(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id: receiptId } = await params;
    assertValidUuid(receiptId, 'receipt_id');
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payables_cxp');
    const { tenant, staff, staffProfileId } = ctx;
    const scope = await resolveAccessibleStoreScope(ctx);
    const rawBody = await request.json().catch(() => ({}));
    const parsed = confirmReceiptSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return NextResponse.json({ error: 'Datos de confirmación inválidos' }, { status: 400 });
    }
    const supplierBillNumber = parsed.data.supplier_bill_number || null;

    const out = await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      const recRes = await client.query<{ store_id: string; with_stock_entry: boolean }>(
        `SELECT store_id, with_stock_entry FROM cxp_goods_receipts WHERE id = $1 FOR UPDATE`,
        [receiptId]
      );
      if ((recRes.rowCount || 0) === 0) {
        return { notFound: true as const };
      }
      const receipt = recRes.rows[0];
      assertStoreInScope(scope, receipt.store_id, 'recepción CxP');

      const confRes = await client.query(`
        SELECT platform.rpc_cxp_confirm_goods_receipt($1, $2, $3, $4, $5) as result;
      `, [
        tenant.db_schema_name,
        receiptId,
        staffProfileId,
        staff.role,
        supplierBillNumber,
      ]);

      const result = confRes.rows[0]?.result;
      if (!result?.success) {
        throw new TenantAuthError(result?.message || 'Error al confirmar la recepción', 400);
      }

      return {
        notFound: false as const,
        storeId: receipt.store_id,
        withStockEntry: Boolean(receipt.with_stock_entry),
        result,
      };
    });

    if (out.notFound) {
      return NextResponse.json({ error: 'Recepción de mercancía no encontrada' }, { status: 404 });
    }

    if (out.withStockEntry) {
      invalidateTenantCache(slug, 'overlay', 'immediate', out.storeId);
    }

    return NextResponse.json({
      success: true,
      confirmation: out.result,
    });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al confirmar recepción', {
      defaultStatus: 500,
      logLabel: '[cxp/receipts/confirm POST]',
    });
  }
}
