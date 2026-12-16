import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { assertGlobalStoreAccess, requireTenantStaffApi } from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const approveSchema = z.object({
  exchange_rate: z.number().positive('La tasa de cambio debe ser mayor a cero'),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payroll_hr');
    assertGlobalStoreAccess(ctx, 'nómina corporativa');
    const { tenant, staffProfileId } = ctx;

    const body = await request.json();
    const { exchange_rate } = approveSchema.parse(body);

    return await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const res = await client.query(
        'SELECT platform.rpc_pay_approve_run($1, $2, $3, $4) as result',
        [tenant.db_schema_name, id, exchange_rate, staffProfileId]
      );

      const result = res.rows[0]?.result;
      return NextResponse.json(result);
    });
  } catch (error: unknown) {
    return safeApiErrorResponse(error, 'Error al aprobar corrida', {
      defaultStatus: 500,
      logLabel: '[payroll/runs/approve POST]',
    });
  }
}
