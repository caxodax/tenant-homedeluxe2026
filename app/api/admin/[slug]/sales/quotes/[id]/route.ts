import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertCanAccessSalesQuote,
  assertQuoteStoreScope,
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
} from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    assertValidUuid(id, 'quote_id');
    const ctx = await requireTenantStaffApi(slug, 'quotes', 'sales_team');
    const { tenant, staff } = ctx;
    const scope = await resolveAccessibleStoreScope(ctx);

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const qRes = await client.query(`
        SELECT 
          q.*,
          sp.full_name AS sales_rep_name,
          o.order_number AS converted_order_number
        FROM "${tenant.db_schema_name}".sales_quotes q
        LEFT JOIN "${tenant.db_schema_name}".staff_profiles sp ON sp.id = q.sales_rep_id
        LEFT JOIN "${tenant.db_schema_name}".orders o ON o.id = q.converted_order_id
        WHERE q.id = $1
      `, [id]);

      if (qRes.rows.length === 0) {
        return NextResponse.json({ error: 'Cotización no encontrada' }, { status: 404 });
      }

      const quote = qRes.rows[0];
      await assertQuoteStoreScope(client, scope, quote);
      await assertCanAccessSalesQuote(client, staff, quote.sales_rep_id, 'view');

      const itemsRes = await client.query(`
        SELECT 
          i.*,
          p.sku,
          p.image_url
        FROM ${tenant.db_schema_name}.sales_quote_items i
        LEFT JOIN ${tenant.db_schema_name}.products p ON p.id = i.product_id
        WHERE i.quote_id = $1
        ORDER BY i.sort_order ASC
      `, [id]);

      return NextResponse.json({
        quote,
        items: itemsRes.rows,
      });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error al obtener la cotización', {
      defaultStatus: 500,
      logLabel: '[sales/quotes/id GET]',
    });
  }
}
