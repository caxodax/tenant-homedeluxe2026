import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  readPersistedAdminStoreId,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { formatIsoDateInTimeZone, zonedDateRangeToUtc } from '@/lib/reports/date-range';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'reports', 'delivery_fleet');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;

    const url = new URL(request.url);
    const fromParam = url.searchParams.get('from');
    const toParam = url.searchParams.get('to');
    const requestedStoreId = await readPersistedAdminStoreId(ctx, url.searchParams.get('store_id'));
    const scope = await resolveAccessibleStoreScope(ctx, requestedStoreId);

    let fromDate = fromParam || '';
    let toDate = toParam || '';

    const report = await withTenantDb(schema, null, async (client) => {
      const tzRes = await client.query<{ timezone: string | null }>(
        scope.storeIds !== null
          ? `SELECT timezone FROM stores WHERE is_active = true AND id = ANY($1::uuid[]) ORDER BY is_default DESC, created_at ASC LIMIT 1`
          : `SELECT timezone FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`,
        scope.storeIds !== null ? [scope.storeIds] : []
      );
      const storeTz = tzRes.rows[0]?.timezone || 'America/Caracas';
      const localToday = formatIsoDateInTimeZone(new Date(), storeTz);
      const [yy, mm] = localToday.split('-').map(Number);
      const firstDay = `${localToday.slice(0, 7)}-01`;
      const lastDom = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
      const lastDay = `${localToday.slice(0, 7)}-${String(lastDom).padStart(2, '0')}`;
      fromDate = fromParam || firstDay;
      toDate = toParam || lastDay;

      if (scope.storeIds === null) {
        const res = await client.query(
          `SELECT platform.rpc_df_intel_report($1, $2::date, $3::date) AS report`,
          [schema, fromDate, toDate]
        );
        return res.rows[0]?.report || {};
      }

      const { startUtc, endExclUtc } = zonedDateRangeToUtc(fromDate, toDate, storeTz);

      const res = await client.query(
        `
        WITH completed_deliveries AS (
          SELECT
            r.id,
            r.zone_rate_snapshot_primary,
            r.zone_name_snapshot,
            r.driver_id,
            r.assigned_at,
            r.completed_at,
            EXTRACT(EPOCH FROM (r.completed_at - r.assigned_at)) / 60.0 AS duration_minutes
          FROM df_dispatch_routes r
          JOIN orders o ON o.id = r.order_id
          WHERE r.status = 'COMPLETED'
            AND o.store_id = ANY($3::uuid[])
            AND ($1::timestamptz IS NULL OR r.completed_at >= $1::timestamptz)
            AND ($2::timestamptz IS NULL OR r.completed_at < $2::timestamptz)
        ),
        all_period_deliveries AS (
          SELECT r.status, r.zone_name_snapshot, r.driver_id, r.failure_reason
          FROM df_dispatch_routes r
          JOIN orders o ON o.id = r.order_id
          WHERE o.store_id = ANY($3::uuid[])
            AND ($1::timestamptz IS NULL OR r.created_at >= $1::timestamptz)
            AND ($2::timestamptz IS NULL OR r.created_at < $2::timestamptz)
        )
        SELECT jsonb_build_object(
          'delivery_revenue_primary', COALESCE((SELECT sum(zone_rate_snapshot_primary) FROM completed_deliveries), 0.00),
          'delivery_revenue_usd', COALESCE((SELECT sum(zone_rate_snapshot_primary) FROM completed_deliveries), 0.00),
          'total_deliveries', (SELECT count(*) FROM all_period_deliveries),
          'completed_deliveries', (SELECT count(*) FROM completed_deliveries),
          'failed_deliveries', (SELECT count(*) FROM all_period_deliveries WHERE status = 'FAILED'),
          'avg_delivery_minutes', COALESCE((SELECT round(avg(duration_minutes)::numeric, 1) FROM completed_deliveries WHERE duration_minutes >= 0), 0),
          'zones_top_revenue', COALESCE((
            SELECT jsonb_agg(z)
            FROM (
              SELECT zone_name_snapshot AS zone_name, count(*) AS count, sum(zone_rate_snapshot_primary) AS total_primary
              FROM completed_deliveries
              GROUP BY zone_name_snapshot
              ORDER BY total_primary DESC
              LIMIT 5
            ) z
          ), '[]'::jsonb),
          'drivers_performance', COALESCE((
            SELECT jsonb_agg(d)
            FROM (
              SELECT
                drv.full_name AS driver_name,
                drv.license_plate,
                count(cd.id) AS completed_count,
                coalesce(round(avg(cd.duration_minutes)::numeric, 1), 0) AS avg_minutes
              FROM df_drivers drv
              LEFT JOIN completed_deliveries cd ON cd.driver_id = drv.id
              WHERE drv.is_active = true
              GROUP BY drv.id, drv.full_name, drv.license_plate
              ORDER BY completed_count DESC
              LIMIT 10
            ) d
          ), '[]'::jsonb)
        ) AS report
        `,
        [startUtc?.toISOString() || null, endExclUtc?.toISOString() || null, scope.storeIds]
      );
      return res.rows[0]?.report || {};
    });

    return NextResponse.json({
      success: true,
      from: fromDate,
      to: toDate,
      report,
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching delivery report:', error);
    return NextResponse.json({ error: 'Error al generar reporte de delivery' }, { status: 500 });
  }
}
