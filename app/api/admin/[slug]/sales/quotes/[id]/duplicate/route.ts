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

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    assertValidUuid(id, 'quote_id');
    const ctx = await requireTenantStaffApi(slug, 'quotes', 'sales_team');
    const { tenant, staff, staffProfileId } = ctx;
    const scope = await resolveAccessibleStoreScope(ctx);

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const curQuote = await client.query(
        `SELECT sales_rep_id, converted_order_id FROM "${tenant.db_schema_name}".sales_quotes WHERE id = $1 LIMIT 1`,
        [id]
      );
      if ((curQuote.rowCount || 0) === 0) {
        return NextResponse.json({ error: 'Cotización no encontrada' }, { status: 404 });
      }
      await assertQuoteStoreScope(client, scope, curQuote.rows[0]);
      await assertCanAccessSalesQuote(client, staff, curQuote.rows[0].sales_rep_id, 'view');
      const res = await client.query(
        `SELECT platform.rpc_st_duplicate_quote($1, $2, $3, $4) AS result`,
        [tenant.db_schema_name, id, staffProfileId, staff.role]
      );
      return NextResponse.json(res.rows[0]?.result);
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error al duplicar cotización', {
      defaultStatus: 400,
      logLabel: '[sales/quotes/duplicate POST]',
    });
  }
}
