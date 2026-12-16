import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { assertGlobalStoreAccess, requireTenantStaffApi } from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'reports', 'payroll_hr');
    assertGlobalStoreAccess(ctx, 'nómina corporativa');
    const { tenant } = ctx;

    const { searchParams } = new URL(request.url);
    const from = searchParams.get('from') || null;
    const to = searchParams.get('to') || null;

    return await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const res = await client.query(
        'SELECT platform.rpc_pay_intel_report($1, $2, $3) as result',
        [tenant.db_schema_name, from, to]
      );

      const result = res.rows[0]?.result;
      return NextResponse.json(result);
    });
  } catch (error: unknown) {
    return safeApiErrorResponse(error, 'Error al obtener reporte de nómina', {
      defaultStatus: 500,
      logLabel: '[payroll/reports GET]',
    });
  }
}
