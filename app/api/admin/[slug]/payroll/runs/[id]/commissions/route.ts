import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { assertGlobalStoreAccess, requireTenantStaffApi } from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payroll_hr');
    assertGlobalStoreAccess(ctx, 'nómina corporativa');
    const { tenant, staffProfileId } = ctx;

    return await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const res = await client.query(
        'SELECT platform.rpc_pay_import_sales_commissions($1, $2, $3) as result',
        [tenant.db_schema_name, id, staffProfileId]
      );

      const result = res.rows[0]?.result;
      return NextResponse.json(result);
    });
  } catch (error: unknown) {
    return safeApiErrorResponse(error, 'Error al importar comisiones', {
      defaultStatus: 500,
      logLabel: '[payroll/runs/commissions POST]',
    });
  }
}
