import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { assertGlobalStoreAccess, requireTenantStaffApi } from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const generateRunSchema = z.object({
  period_id: z.string().uuid('ID de período inválido'),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payroll_hr');
    assertGlobalStoreAccess(ctx, 'nómina corporativa');
    const { tenant } = ctx;

    const sp = new URL(request.url).searchParams;
    const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(sp.get('limit') || '100', 10) || 100));
    const offset = (page - 1) * limit;

    return await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const query = `
        SELECT 
          r.*,
          p.period_code,
          p.start_date,
          p.end_date,
          p.payment_frequency,
          sp_app.full_name as approved_by_name,
          sp_dis.full_name as disbursed_by_name,
          (SELECT COUNT(*) FROM ${tenant.db_schema_name}.pay_run_lines rl WHERE rl.run_id = r.id) as lines_count,
          COUNT(*) OVER()::int AS _total_count
        FROM ${tenant.db_schema_name}.pay_runs r
        JOIN ${tenant.db_schema_name}.pay_periods p ON p.id = r.period_id
        LEFT JOIN ${tenant.db_schema_name}.staff_profiles sp_app ON sp_app.id = r.approved_by
        LEFT JOIN ${tenant.db_schema_name}.staff_profiles sp_dis ON sp_dis.id = r.disbursed_by
        ORDER BY r.created_at DESC
        LIMIT $1 OFFSET $2;
      `;
      const res = await client.query(query, [limit, offset]);
      let total = Number(res.rows[0]?._total_count ?? 0);
      if (page > 1 && res.rows.length === 0) {
        const cnt = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM ${tenant.db_schema_name}.pay_runs`
        );
        total = Number(cnt.rows[0]?.total ?? 0);
      }

      return NextResponse.json({
        success: true,
        runs: res.rows.map((row) => {
          const rest = { ...row };
          delete rest._total_count;
          return {
            ...rest,
            total_base_primary: parseFloat(row.total_base_primary || '0'),
            total_commissions_primary: parseFloat(row.total_commissions_primary || '0'),
            total_allowances_primary: parseFloat(row.total_allowances_primary || '0'),
            total_deductions_primary: parseFloat(row.total_deductions_primary || '0'),
            total_net_primary: parseFloat(row.total_net_primary || '0'),
            total_net_secondary: parseFloat(row.total_net_secondary || '0'),
            exchange_rate_snapshot: parseFloat(row.exchange_rate_snapshot || '1'),
            lines_count: parseInt(row.lines_count || '0', 10),
          };
        }),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    });
  } catch (error: unknown) {
    return safeApiErrorResponse(error, 'Error al listar corridas', {
      defaultStatus: 500,
      logLabel: '[payroll/runs GET]',
    });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payroll_hr');
    assertGlobalStoreAccess(ctx, 'nómina corporativa');
    const { tenant, staffProfileId } = ctx;

    const body = await request.json();
    const { period_id } = generateRunSchema.parse(body);

    return await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const res = await client.query(
        'SELECT platform.rpc_pay_generate_run($1, $2, $3) as result',
        [tenant.db_schema_name, period_id, staffProfileId]
      );

      const result = res.rows[0]?.result;
      return NextResponse.json(result, { status: 201 });
    });
  } catch (error: unknown) {
    return safeApiErrorResponse(error, 'Error al generar corrida', {
      defaultStatus: 500,
      logLabel: '[payroll/runs POST]',
    });
  }
}
