import { assertValidTenantSchema, withTenantDb } from '@/lib/db';
import { buildLowStockCountSql, buildPendingOrdersUnionSql } from './nav-badges';
import { resolveSafeTimeZone } from '@/lib/reports/date-range';
import type { TrendItem } from '@/app/t/[slug]/(admin)/admin/components/sales-chart';

export interface RecentOrderSnapshotRow {
  id: string;
  order_number: string;
  customer_name: string | null;
  total_usd: string;
  total_secondary: string | null;
  exchange_rate_applied: string | null;
  status: string;
  created_at: string | Date;
}

export interface AdminDashboardSnapshot {
  metrics: {
    todaySales: number;
    todaySecondary: number;
    primaryCurrency: string;
    secondaryCurrency: string;
    exchangeRate: number;
    todayOrders: number;
    pendingOrders: number;
    lowStock: number;
    totalProducts: number;
    totalCustomers: number;
  };
  trend: TrendItem[];
  stores: Array<{ id: string; name: string }>;
  recentOrders: RecentOrderSnapshotRow[];
  timeZone: string;
}

/**
 * PERF-02 / R3-09 / R3-11: Ejecuta toda la lectura del Dashboard Admin y Actividad Reciente
 * en 1 solo CTE SQL bajo `withTenantDb` (role scoped + lock_timeout), respetando timezone de sede.
 */
export async function getAdminDashboardSnapshot(
  schema: string,
  storeIds: string[] | null,
  allowedIds: string[],
  isGlobal: boolean
): Promise<AdminDashboardSnapshot> {
  const safeSchema = assertValidTenantSchema(schema);
  const storeScopeIds = storeIds && storeIds.length > 0 ? storeIds : null;
  const selectableStoreIds = !isGlobal && allowedIds.length > 0 ? allowedIds : null;

  const res = await withTenantDb(safeSchema, null, (client) =>
    client.query<{ snapshot: Record<string, unknown> }>(
      `WITH
       tz AS (
         SELECT platform.fn_resolve_timezone(
           COALESCE(
             (
               SELECT NULLIF(trim(timezone), '')
               FROM "${safeSchema}".stores
               WHERE is_active = true
                 AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[]))
               ORDER BY is_default DESC, created_at ASC
               LIMIT 1
             ),
             (
               SELECT NULLIF(trim(timezone), '')
               FROM "${safeSchema}".stores
               WHERE is_active = true
               ORDER BY is_default DESC, created_at ASC
               LIMIT 1
             )
           )
         ) AS name
       ),
       bounds AS (
         SELECT
           tz.name AS tz_name,
           (date_trunc('day', now() AT TIME ZONE tz.name) AT TIME ZONE tz.name) AS today_start,
           ((date_trunc('day', now() AT TIME ZONE tz.name) - interval '6 days') AT TIME ZONE tz.name) AS trend_start
         FROM tz
       ),
       today_sales AS (
         SELECT
           COALESCE(SUM(o.total_primary), 0)::numeric(14,2) AS total,
           COALESCE(SUM(o.total_secondary), 0)::numeric(14,2) AS total_sec,
           COUNT(*)::int AS count
         FROM "${safeSchema}".orders o, bounds b
         WHERE o.status != 'CANCELLED'
           AND o.created_at >= b.today_start
           AND ($1::uuid[] IS NULL OR o.store_id = ANY($1::uuid[]))
       ),
       pending_orders AS (
         SELECT COUNT(*)::int AS count
         FROM (${buildPendingOrdersUnionSql(1, true, { nullableParam: true, schemaPrefix: `"${safeSchema}".` })}) pending_ids
       ),
       low_stock AS (
         SELECT (${buildLowStockCountSql(1, { nullableParam: true, schemaPrefix: `"${safeSchema}".` })}) AS count
       ),
       prod_cnt AS (
         SELECT COUNT(*)::int AS count
         FROM "${safeSchema}".products
         WHERE is_active = true AND deleted_at IS NULL
       ),
       cust_cnt AS (
         SELECT COUNT(*)::int AS count
         FROM "${safeSchema}".customers
       ),
       gen_settings AS (
         SELECT primary_currency, secondary_currency, exchange_rate
         FROM "${safeSchema}".settings
         WHERE key = 'general'
         LIMIT 1
       ),
       trend_rows AS (
         SELECT
           date_trunc('day', o.created_at AT TIME ZONE b.tz_name)::date AS day,
           SUM(o.total_primary)::numeric(14,2) AS revenue,
           COUNT(*)::int AS orders
         FROM "${safeSchema}".orders o, bounds b
         WHERE o.status != 'CANCELLED'
           AND o.created_at >= b.trend_start
           AND ($1::uuid[] IS NULL OR o.store_id = ANY($1::uuid[]))
         GROUP BY 1
         ORDER BY 1
       ),
       stores_rows AS (
         SELECT id, name
         FROM "${safeSchema}".stores
         WHERE is_active = true
           AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))
         ORDER BY is_default DESC, name ASC
       ),
       recent_rows AS (
         SELECT id, order_number, customer_name, total_primary AS total_usd,
                total_secondary, exchange_rate_applied, status, created_at
         FROM "${safeSchema}".orders
         WHERE ($1::uuid[] IS NULL OR store_id = ANY($1::uuid[]))
         ORDER BY created_at DESC
         LIMIT 6
       )
     SELECT jsonb_build_object(
       'time_zone', (SELECT name FROM tz),
       'today', (SELECT row_to_json(ts) FROM today_sales ts),
       'pending_orders', (SELECT count FROM pending_orders),
       'low_stock', (SELECT count FROM low_stock),
       'total_products', (SELECT count FROM prod_cnt),
       'total_customers', (SELECT count FROM cust_cnt),
       'settings', (SELECT row_to_json(gs) FROM gen_settings gs),
       'trend', COALESCE((SELECT jsonb_agg(tr) FROM trend_rows tr), '[]'::jsonb),
       'stores', COALESCE((SELECT jsonb_agg(sr) FROM stores_rows sr), '[]'::jsonb),
       'recent_orders', COALESCE((SELECT jsonb_agg(rr) FROM recent_rows rr), '[]'::jsonb)
     ) AS snapshot`,
      [storeScopeIds, selectableStoreIds]
    )
  );

  const raw = res.rows[0]?.snapshot || {};
  const todayObj = (raw.today as { total?: unknown; total_sec?: unknown; count?: unknown } | null) ?? {};
  const settingsObj = (raw.settings as {
    primary_currency?: string;
    secondary_currency?: string;
    exchange_rate?: unknown;
  } | null) ?? {};

  const primaryCurrency = (settingsObj.primary_currency || 'USD').trim().toUpperCase();
  const rawSecondary = (settingsObj.secondary_currency || '').trim().toUpperCase();
  const hasSecondary = Boolean(rawSecondary && rawSecondary !== primaryCurrency);
  const secondaryCurrency = hasSecondary ? rawSecondary : '';
  const exchangeRate = hasSecondary ? (Number.parseFloat(String(settingsObj.exchange_rate ?? '0')) || 0) : 0;

  const todayPrimary = Number.parseFloat(String(todayObj.total ?? '0')) || 0;
  let todaySec = hasSecondary ? (Number.parseFloat(String(todayObj.total_sec ?? '0')) || 0) : 0;
  if (hasSecondary && todaySec <= 0 && todayPrimary > 0 && exchangeRate > 0) {
    todaySec = todayPrimary * exchangeRate;
  }

  const trendRaw = Array.isArray(raw.trend)
    ? (raw.trend as Array<{ day: string; revenue: unknown; orders: unknown }>)
    : [];

  return {
    metrics: {
      todaySales: todayPrimary,
      todaySecondary: todaySec,
      primaryCurrency,
      secondaryCurrency,
      exchangeRate,
      todayOrders: Number(todayObj.count ?? 0),
      pendingOrders: Number(raw.pending_orders ?? 0),
      lowStock: Number(raw.low_stock ?? 0),
      totalProducts: Number(raw.total_products ?? 0),
      totalCustomers: Number(raw.total_customers ?? 0),
    },
    trend: trendRaw.map((r) => ({
      day: new Date(`${String(r.day).slice(0, 10)}T12:00:00Z`).toLocaleDateString('es', {
        weekday: 'short',
        timeZone: 'UTC',
      }),
      revenue: Number.parseFloat(String(r.revenue ?? 0)) || 0,
      orders: Number(r.orders ?? 0),
    })),
    stores: Array.isArray(raw.stores) ? (raw.stores as Array<{ id: string; name: string }>) : [],
    recentOrders: Array.isArray(raw.recent_orders)
      ? (raw.recent_orders as RecentOrderSnapshotRow[])
      : [],
    timeZone: resolveSafeTimeZone(typeof raw.time_zone === 'string' ? raw.time_zone : null),
  };
}
