import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import {
  assertCanAccessSalesQuote,
  assertQuoteStoreScope,
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
} from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { invalidateTenantCache } from '@/lib/tenant';

export const dynamic = 'force-dynamic';

const convertExtrasSchema = z.object({
  store_id: z.string().uuid().optional().nullable(),
  delivery_type: z.enum(['PICKUP', 'DELIVERY', 'POS_DESK']).optional(),
  delivery_address: z.string().trim().max(400).optional().nullable(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    assertValidUuid(id, 'quote_id');
    const ctx = await requireTenantStaffApi(slug, 'quotes', 'sales_team');
    const { tenant, staff, staffProfileId } = ctx;

    const rawExtras = await request.json().catch(() => ({}));
    const parsedExtras = convertExtrasSchema.safeParse(rawExtras ?? {});
    if (!parsedExtras.success) {
      return NextResponse.json({ error: 'Datos de conversión inválidos' }, { status: 400 });
    }
    const scope = await resolveAccessibleStoreScope(ctx);
    const resolvedStoreId = await resolveOperationalStoreId(ctx, parsedExtras.data.store_id);
    const sanitizedExtras = {
      ...parsedExtras.data,
      store_id: resolvedStoreId || undefined,
    };

    const out = await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      const curQuote = await client.query(
        `SELECT sales_rep_id, converted_order_id FROM "${tenant.db_schema_name}".sales_quotes WHERE id = $1 LIMIT 1`,
        [id]
      );
      if ((curQuote.rowCount || 0) === 0) {
        return { notFound: true as const };
      }
      await assertQuoteStoreScope(client, scope, curQuote.rows[0]);
      await assertCanAccessSalesQuote(client, staff, curQuote.rows[0].sales_rep_id, 'edit');
      const res = await client.query(
        `SELECT platform.rpc_st_convert_quote($1, $2, $3, $4, $5) AS result`,
        [tenant.db_schema_name, id, staffProfileId, staff.role, JSON.stringify(sanitizedExtras)]
      );
      return { notFound: false as const, result: res.rows[0]?.result };
    });

    if (out.notFound) {
      return NextResponse.json({ error: 'Cotización no encontrada' }, { status: 404 });
    }

    invalidateTenantCache(slug, 'overlay', 'immediate', resolvedStoreId);

    return NextResponse.json(out.result);
  } catch (err) {
    return safeApiErrorResponse(err, 'Error al convertir cotización en pedido', {
      defaultStatus: 400,
      logLabel: '[sales/quotes/convert POST]',
    });
  }
}
