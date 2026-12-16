import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  readPersistedAdminStoreId,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
} from '@/lib/auth/tenant-guard';
import { zonedDateRangeToUtc } from '@/lib/reports/date-range';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'reports', 'sales_team');
    const { tenant } = ctx;
    const { searchParams } = new URL(request.url);

    const from = searchParams.get('from') || null;
    const to = searchParams.get('to') || null;
    const requestedStoreId = await readPersistedAdminStoreId(ctx, searchParams.get('store_id'));
    const scope = await resolveAccessibleStoreScope(ctx, requestedStoreId);

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      if (scope.storeIds === null) {
        const res = await client.query(
          `SELECT platform.rpc_st_intel_report($1, $2, $3) AS result`,
          [tenant.db_schema_name, from, to]
        );
        return NextResponse.json({ report: res.rows[0]?.result || [] });
      }

      const tzRes = await client.query<{ timezone: string | null }>(
        `SELECT timezone FROM stores WHERE is_active = true AND id = ANY($1::uuid[]) ORDER BY is_default DESC, created_at ASC LIMIT 1`,
        [scope.storeIds]
      );
      const { startUtc, endExclUtc } = zonedDateRangeToUtc(
        from || '',
        to || '',
        tzRes.rows[0]?.timezone
      );

      const res = await client.query(
        `
        WITH rep_orders AS (
          SELECT
            COALESCE(o.sales_rep_id, o.seller_id) AS sales_rep_id,
            COUNT(o.id) AS total_orders,
            COALESCE(SUM(o.total_primary), 0.00) AS total_revenue_primary,
            COALESCE(AVG(o.total_primary), 0.00) AS avg_ticket_primary,
            COALESCE(SUM(o.subtotal_primary - o.discount_primary), 0.00) AS commission_base_primary
          FROM orders o
          WHERE o.status != 'CANCELLED'
            AND o.store_id = ANY($3::uuid[])
            AND ($1::timestamptz IS NULL OR o.created_at >= $1::timestamptz)
            AND ($2::timestamptz IS NULL OR o.created_at < $2::timestamptz)
          GROUP BY COALESCE(o.sales_rep_id, o.seller_id)
        ),
        rep_quotes AS (
          SELECT
            q.sales_rep_id,
            COUNT(q.id) AS quotes_count,
            COUNT(q.id) FILTER (WHERE q.status = 'CONVERTED') AS quotes_converted
          FROM sales_quotes q
          LEFT JOIN orders qo ON qo.id = q.converted_order_id
          LEFT JOIN staff_profiles qsp ON qsp.id = q.sales_rep_id
          WHERE ($1::timestamptz IS NULL OR q.created_at >= $1::timestamptz)
            AND ($2::timestamptz IS NULL OR q.created_at < $2::timestamptz)
            AND (
              qo.store_id = ANY($3::uuid[])
              OR (
                qo.id IS NULL
                AND (qsp.assigned_store_id = ANY($3::uuid[]) OR COALESCE(qsp.accessible_store_ids, '{}'::uuid[]) && $3::uuid[])
              )
            )
          GROUP BY q.sales_rep_id
        ),
        rep_commissions AS (
          SELECT
            sc.rep_id AS sales_rep_id,
            COALESCE(SUM(sc.commission_amount_primary), 0.00) AS total_commissions_earned,
            COALESCE(SUM(sc.commission_amount_primary) FILTER (WHERE sc.status = 'PENDING'), 0.00) AS commissions_pending,
            COALESCE(SUM(sc.commission_amount_primary) FILTER (WHERE sc.status = 'SETTLED'), 0.00) AS commissions_settled
          FROM sales_commissions sc
          JOIN orders o ON o.id = sc.order_id
          WHERE o.store_id = ANY($3::uuid[])
            AND o.status != 'CANCELLED'
            AND ($1::timestamptz IS NULL OR sc.created_at >= $1::timestamptz)
            AND ($2::timestamptz IS NULL OR sc.created_at < $2::timestamptz)
          GROUP BY sc.rep_id
        )
        SELECT COALESCE(jsonb_agg(
          jsonb_build_object(
            'sales_rep_id', sp.id,
            'sales_rep_name', COALESCE(sp.full_name, 'Venta Directa / Caja'),
            'email', sp.email,
            'phone', sp.phone,
            'zone_or_route', srp.zone_or_route,
            'default_commission_percent', COALESCE(srp.default_commission_percent, 0.00),
            'total_orders', COALESCE(ro.total_orders, 0),
            'total_revenue_primary', COALESCE(ro.total_revenue_primary, 0.00),
            'avg_ticket_primary', round(COALESCE(ro.avg_ticket_primary, 0.00), 2),
            'commission_base_primary', COALESCE(ro.commission_base_primary, 0.00),
            'quotes_count', COALESCE(rq.quotes_count, 0),
            'quotes_converted', COALESCE(rq.quotes_converted, 0),
            'conversion_rate_percent', CASE
              WHEN COALESCE(rq.quotes_count, 0) > 0 THEN round((rq.quotes_converted::numeric / rq.quotes_count::numeric) * 100.0, 1)
              ELSE 0.0
            END,
            'total_commissions_earned', COALESCE(rc.total_commissions_earned, 0.00),
            'commissions_pending', COALESCE(rc.commissions_pending, 0.00),
            'commissions_settled', COALESCE(rc.commissions_settled, 0.00)
          ) ORDER BY COALESCE(ro.total_revenue_primary, 0.00) DESC
        ), '[]'::jsonb) AS result
        FROM staff_profiles sp
        LEFT JOIN sales_rep_profiles srp ON srp.staff_id = sp.id
        LEFT JOIN rep_orders ro ON ro.sales_rep_id = sp.id
        LEFT JOIN rep_quotes rq ON rq.sales_rep_id = sp.id
        LEFT JOIN rep_commissions rc ON rc.sales_rep_id = sp.id
        WHERE (
          sp.role = 'SALES_REP'
          AND (sp.assigned_store_id = ANY($3::uuid[]) OR COALESCE(sp.accessible_store_ids, '{}'::uuid[]) && $3::uuid[])
        ) OR ro.total_orders IS NOT NULL
        `,
        [startUtc?.toISOString() || null, endExclUtc?.toISOString() || null, scope.storeIds]
      );
      return NextResponse.json({ report: res.rows[0]?.result || [] });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error al obtener reporte de ventas', {
      defaultStatus: 500,
      logLabel: '[sales/reports GET]',
    });
  }
}
