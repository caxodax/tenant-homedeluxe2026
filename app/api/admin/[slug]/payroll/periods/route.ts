import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { assertGlobalStoreAccess, requireTenantStaffApi } from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const periodSchema = z.object({
  period_code: z.string().trim().min(3, 'Código de período requerido'),
  start_date: z.string().min(10, 'Fecha de inicio requerida'),
  end_date: z.string().min(10, 'Fecha de fin requerida'),
  payment_frequency: z.enum(['WEEKLY', 'BIWEEKLY', 'MONTHLY']).default('BIWEEKLY'),
  notes: z.string().trim().optional().nullable(),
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
          p.*,
          r.id as run_id,
          r.run_number,
          r.status as run_status,
          r.total_net_primary,
          r.total_net_secondary,
          r.exchange_rate_snapshot,
          r.total_base_primary,
          r.total_commissions_primary,
          r.total_deductions_primary,
          (SELECT COUNT(*) FROM ${tenant.db_schema_name}.pay_run_lines rl WHERE rl.run_id = r.id) as employees_in_run,
          COUNT(*) OVER()::int AS _total_count
        FROM ${tenant.db_schema_name}.pay_periods p
        LEFT JOIN ${tenant.db_schema_name}.pay_runs r ON r.period_id = p.id
        ORDER BY p.start_date DESC
        LIMIT $1 OFFSET $2;
      `;
      const res = await client.query(query, [limit, offset]);
      let total = Number(res.rows[0]?._total_count ?? 0);
      if (page > 1 && res.rows.length === 0) {
        const cnt = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM ${tenant.db_schema_name}.pay_periods`
        );
        total = Number(cnt.rows[0]?.total ?? 0);
      }

      return NextResponse.json({
        success: true,
        periods: res.rows.map((row) => {
          const rest = { ...row };
          delete rest._total_count;
          return {
            ...rest,
            total_net_primary: parseFloat(row.total_net_primary || '0'),
            total_net_secondary: parseFloat(row.total_net_secondary || '0'),
            total_base_primary: parseFloat(row.total_base_primary || '0'),
            total_commissions_primary: parseFloat(row.total_commissions_primary || '0'),
            total_deductions_primary: parseFloat(row.total_deductions_primary || '0'),
            exchange_rate_snapshot: parseFloat(row.exchange_rate_snapshot || '1'),
            employees_in_run: parseInt(row.employees_in_run || '0', 10),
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
    return safeApiErrorResponse(error, 'Error al listar períodos', {
      defaultStatus: 500,
      logLabel: '[payroll/periods GET]',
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
    const { tenant } = ctx;

    const body = await request.json();
    const validated = periodSchema.parse(body);

    return await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const query = `
        INSERT INTO ${tenant.db_schema_name}.pay_periods (
          period_code, start_date, end_date, payment_frequency, status, notes
        ) VALUES (
          $1, $2, $3, $4, 'DRAFT', $5
        )
        RETURNING *;
      `;

      const values = [
        validated.period_code,
        validated.start_date,
        validated.end_date,
        validated.payment_frequency,
        validated.notes || null,
      ];

      const res = await client.query(query, values);
      return NextResponse.json({ success: true, period: res.rows[0] }, { status: 201 });
    });
  } catch (error: unknown) {
    return safeApiErrorResponse(error, 'Error al crear período', {
      defaultStatus: 500,
      logLabel: '[payroll/periods POST]',
    });
  }
}
