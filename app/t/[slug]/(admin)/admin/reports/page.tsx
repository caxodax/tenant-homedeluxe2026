import {
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  readPersistedAdminStoreId,
  requireTenantStaff,
  resolveAccessibleStoreScope,
} from '@/lib/auth/tenant-guard';
import { queryOptionalWithSavepoint, withTenantDb } from '@/lib/db';
import { fetchLatestCrossRates } from '@/lib/currency';
import {
  formatIsoDateInTimeZone,
  getReportDateRange,
  resolveSafeTimeZone,
} from '@/lib/reports/date-range';
import { ReportsClientView, type ReportDataPayload } from './ReportsClientView';

export const dynamic = 'force-dynamic';

interface SinglePassReportRow {
  total_orders: number;
  total_revenue_primary: string;
  avg_ticket_primary: string;
  total_discounts_primary: string;
  shrinkages_count: number;
  shrinkages_cost_primary: string;
  inventory_in_transit_units: string;
  inventory_in_transit_value_primary: string;
  petty_cash_expenses_count: number;
  petty_cash_expenses_primary: string;
  treasury_fees_primary: string;
  treasury_fx_variance_primary: string;
  cash_in_transit_primary: string;
  custody_shortage_primary: string;
  tracked_revenue: string;
  tracked_cost: string;
  channels: Array<{ channel: string; orders_count: number; total_primary: string | number }>;
  methods: Array<{
    method: string;
    method_name: string;
    tx_count: number;
    total_primary: string | number;
    total_secondary: string | number;
  }>;
  top_products: Array<{
    product_id: string | null;
    name: string;
    sku: string;
    units_sold: string | number;
    revenue_primary: string | number;
  }>;
  trend: Array<{ day: string; revenue: string | number; orders: number }>;
}

export default async function ReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ preset?: string; from?: string; to?: string; store_id?: string }>;
}) {
  const { slug } = await params;
  const sParams = searchParams ? await searchParams : {};
  const activePreset = sParams.preset || '7d';
  const activeFrom = sParams.from;
  const activeTo = sParams.to;

  const ctx = await requireTenantStaff(slug, 'reports');
  const { tenant } = ctx;
  const effectiveStoreParam = await readPersistedAdminStoreId(ctx, sParams.store_id);
  const scope = await resolveAccessibleStoreScope(ctx, effectiveStoreParam);
  const allowedIds = getStaffAllowedStoreIds(ctx);
  const isGlobal = isGlobalStoreAccess(ctx, allowedIds);

  const ordStoreClause = scope.storeIds !== null ? 'AND store_id = ANY($9::uuid[])' : '';
  const invStoreClause = scope.storeIds !== null ? 'AND inv.store_id = ANY($9::uuid[])' : '';
  const trStoreClause =
    scope.storeIds !== null
      ? 'AND (source_store_id = ANY($9::uuid[]) OR destination_store_id = ANY($9::uuid[]))'
      : '';

  const reportData = await withTenantDb(tenant.db_schema_name, null, async (client) => {
    const metaRes = await client.query<{
      stores: Array<{ id: string; name: string; timezone?: string | null }>;
      default_timezone: string | null;
      primary_currency: string | null;
      secondary_currency: string | null;
      exchange_rate: string | number | null;
    }>(
      `SELECT
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'timezone', s.timezone) ORDER BY s.is_default DESC, s.name ASC)
           FROM stores s
           WHERE s.is_active = true
             ${!isGlobal && allowedIds.length > 0 ? 'AND s.id = ANY($1::uuid[])' : ''}
         ), '[]'::jsonb) AS stores,
         (
           SELECT s2.timezone
           FROM stores s2
           WHERE s2.is_active = true
           ORDER BY s2.is_default DESC, s2.created_at ASC
           LIMIT 1
         ) AS default_timezone,
         st.primary_currency,
         st.secondary_currency,
         st.exchange_rate
       FROM (SELECT 1) _seed
       LEFT JOIN settings st ON st.key = 'general'`,
      !isGlobal && allowedIds.length > 0 ? [allowedIds] : []
    );

    const metaRow = metaRes.rows[0];
    const allStoresWithTz = metaRow?.stores || [];
    const targetStoreId =
      scope.storeIds !== null && scope.storeIds.length === 1 ? scope.storeIds[0] : null;
    const rawTimezone =
      (targetStoreId
        ? allStoresWithTz.find((s) => s.id === targetStoreId)?.timezone
        : allStoresWithTz[0]?.timezone) ?? metaRow?.default_timezone;
    const effectiveTimezone = resolveSafeTimeZone(rawTimezone);

    const { start, end, label: rangeLabel } = getReportDateRange(
      activePreset,
      activeFrom,
      activeTo,
      effectiveTimezone
    );
    const startIso = start.toISOString();
    const endIso = end.toISOString();

    const crossRates = await fetchLatestCrossRates(client);
    const primaryCurrency = String(metaRow?.primary_currency || '').trim().toUpperCase();
    const secondaryCurrency = metaRow?.secondary_currency
      ? String(metaRow.secondary_currency).trim().toUpperCase()
      : null;
    const secCurParam = secondaryCurrency || primaryCurrency || 'USD';
    const rate = metaRow?.exchange_rate ? parseFloat(String(metaRow.exchange_rate || '0')) : 0;

    const singlePassParams =
      scope.storeIds !== null
        ? [
            startIso,
            endIso,
            primaryCurrency,
            effectiveTimezone,
            secCurParam,
            crossRates?.rateVesUsd ?? null,
            crossRates?.rateEurUsd ?? null,
            rate > 0 ? rate : 0,
            scope.storeIds,
          ]
        : [
            startIso,
            endIso,
            primaryCurrency,
            effectiveTimezone,
            secCurParam,
            crossRates?.rateVesUsd ?? null,
            crossRates?.rateEurUsd ?? null,
            rate > 0 ? rate : 0,
          ];

    // R2-23: Una sola pasada CTE sobre orders, order_items, transfers, mermas, inventario y caja
    const singlePassRes = await client.query<SinglePassReportRow>(
      `WITH filtered_orders AS MATERIALIZED (
         SELECT id, store_id, total_primary, discount_primary, is_offline_sale, delivery_type, created_at
         FROM orders
         WHERE status != 'CANCELLED'
           AND created_at >= $1::timestamptz
           AND created_at <= $2::timestamptz
           ${ordStoreClause}
       ),
       order_kpis AS (
         SELECT
           COUNT(*)::int AS total_orders,
           COALESCE(SUM(total_primary), 0) AS total_revenue_primary,
           COALESCE(AVG(total_primary), 0) AS avg_ticket_primary,
           COALESCE(SUM(discount_primary), 0) AS total_discounts_primary
         FROM filtered_orders
       ),
       channel_agg AS (
         SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'channel', ch.channel,
           'orders_count', ch.orders_count,
           'total_primary', ch.total_primary
         ) ORDER BY ch.total_primary DESC), '[]'::jsonb) AS rows
         FROM (
           SELECT
             CASE
               WHEN is_offline_sale = true OR delivery_type = 'POS_DESK' THEN 'POS_DESK'
               ELSE delivery_type
             END AS channel,
             COUNT(*)::int AS orders_count,
             COALESCE(SUM(total_primary), 0) AS total_primary
           FROM filtered_orders
           GROUP BY 1
         ) ch
       ),
       method_agg AS (
         SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'method', m.method,
           'method_name', m.method_name,
           'tx_count', m.tx_count,
           'total_primary', m.total_primary,
           'total_secondary', m.total_secondary
         ) ORDER BY m.total_primary DESC), '[]'::jsonb) AS rows
         FROM (
           SELECT
             py.method,
             COALESCE(pm.name, py.method) AS method_name,
             COUNT(*)::int AS tx_count,
             COALESCE(SUM(
               platform.fn_convert_currency(
                 py.amount,
                 COALESCE(NULLIF(trim(py.currency), ''), CASE
                   WHEN py.method = 'CASH_EUR' THEN 'EUR'
                   WHEN py.method = 'CASH_USD' THEN 'USD'
                   WHEN py.method IN ('PAGO_MOVIL', 'CASH_LOCAL') THEN $5::text
                   ELSE $3::text
                 END),
                 $3::text,
                 $3::text,
                 $5::text,
                 CASE WHEN COALESCE(py.exchange_rate, 0) > 0 AND py.exchange_rate <> 1 THEN py.exchange_rate ELSE COALESCE(NULLIF($8::numeric, 0), NULLIF(py.exchange_rate, 0)) END,
                 $6::numeric,
                 $7::numeric,
                 false
               )
             ), 0) AS total_primary,
             COALESCE(SUM(
               CASE
                 WHEN $5::text = $3::text OR (COALESCE(py.exchange_rate, 0) <= 0 AND $8::numeric <= 0 AND COALESCE($6::numeric, 0) <= 0) THEN 0
                 ELSE platform.fn_convert_currency(
                   py.amount,
                   COALESCE(NULLIF(trim(py.currency), ''), CASE
                     WHEN py.method = 'CASH_EUR' THEN 'EUR'
                     WHEN py.method = 'CASH_USD' THEN 'USD'
                     WHEN py.method IN ('PAGO_MOVIL', 'CASH_LOCAL') THEN $5::text
                     ELSE $3::text
                   END),
                   $5::text,
                   $3::text,
                   $5::text,
                   CASE WHEN COALESCE(py.exchange_rate, 0) > 0 AND py.exchange_rate <> 1 THEN py.exchange_rate ELSE COALESCE(NULLIF($8::numeric, 0), NULLIF(py.exchange_rate, 0)) END,
                   $6::numeric,
                   $7::numeric,
                   false
                 )
               END
             ), 0) AS total_secondary
           FROM filtered_orders fo
           JOIN payments py ON py.order_id = fo.id
           LEFT JOIN payment_methods pm ON pm.code = py.method
           WHERE py.status != 'REJECTED'
           GROUP BY py.method, pm.name
         ) m
       ),
       daily_agg AS (
         SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'day', d.day,
           'revenue', d.revenue,
           'orders', d.orders
         ) ORDER BY d.raw_day ASC), '[]'::jsonb) AS rows
         FROM (
           SELECT
             to_char(date_trunc('day', created_at AT TIME ZONE $4), 'DD/MM') AS day,
             date_trunc('day', created_at AT TIME ZONE $4) AS raw_day,
             COALESCE(SUM(total_primary), 0) AS revenue,
             COUNT(*)::int AS orders
           FROM filtered_orders
           GROUP BY 1, 2
         ) d
       ),
       item_joined AS MATERIALIZED (
         SELECT
           oi.product_id,
           COALESCE(p.name, oi.product_name) AS name,
           COALESCE(p.sku, 'SIN-SKU') AS sku,
           oi.quantity,
           oi.total_price_primary,
           COALESCE(oi.unit_cost_primary, p.cost_price) AS cost_price
         FROM filtered_orders fo
         JOIN order_items oi ON oi.order_id = fo.id
         LEFT JOIN products p ON p.id = oi.product_id
       ),
       top_products_agg AS (
         SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'product_id', tp.product_id,
           'name', tp.name,
           'sku', tp.sku,
           'units_sold', tp.units_sold,
           'revenue_primary', tp.revenue_primary
         ) ORDER BY tp.revenue_primary DESC), '[]'::jsonb) AS rows
         FROM (
           SELECT
             product_id,
             name,
             sku,
             SUM(quantity) AS units_sold,
             SUM(total_price_primary) AS revenue_primary
           FROM item_joined
           GROUP BY product_id, name, sku
           ORDER BY revenue_primary DESC
           LIMIT 8
         ) tp
       ),
       margin_agg AS (
         SELECT
           COALESCE(SUM(total_price_primary), 0) AS tracked_revenue,
           COALESCE(SUM(quantity * cost_price), 0) AS tracked_cost
         FROM item_joined
         WHERE cost_price IS NOT NULL AND cost_price > 0
       ),
       shrinkage_kpis AS (
         SELECT
           COUNT(*)::int AS shrinkages_count,
           COALESCE(SUM(total_cost_primary), 0) AS shrinkages_cost_primary
         FROM stock_shrinkages
         WHERE status = 'POSTED'
           AND created_at >= $1::timestamptz
           AND created_at <= $2::timestamptz
           ${ordStoreClause}
       ),
       inv_kpis AS (
         SELECT
           COALESCE(SUM(inv.in_transit_quantity), 0) AS inventory_in_transit_units,
           COALESCE(SUM(inv.in_transit_quantity * COALESCE(p.cost_price, 0)), 0) AS inventory_in_transit_value_primary
         FROM inventory inv
         LEFT JOIN products p ON p.id = inv.product_id
         WHERE inv.in_transit_quantity > 0
           ${invStoreClause}
       ),
       petty_kpis AS (
         SELECT
           COUNT(*)::int AS petty_cash_expenses_count,
           COALESCE(SUM(amount_primary), 0) AS petty_cash_expenses_primary
         FROM cash_shift_movements
         WHERE movement_type = 'CASH_OUT_EXPENSE'
           AND created_at >= $1::timestamptz
           AND created_at <= $2::timestamptz
           ${ordStoreClause}
       ),
       transfer_kpis AS (
         SELECT
           COALESCE(SUM(fee_amount_primary) FILTER (WHERE status <> 'CANCELLED' AND created_at >= $1::timestamptz AND created_at <= $2::timestamptz), 0) AS treasury_fees_primary,
           COALESCE(SUM(fx_variance_primary) FILTER (WHERE status IN ('CONFIRMED', 'DISCREPANCY') AND created_at >= $1::timestamptz AND created_at <= $2::timestamptz), 0) AS treasury_fx_variance_primary,
           COALESCE(SUM(sent_amount_primary) FILTER (WHERE status = 'IN_TRANSIT'), 0) AS cash_in_transit_primary
         FROM treasury_internal_transfers
         WHERE 1 = 1
           ${trStoreClause}
       ),
       shortage_kpis AS (
         SELECT
           COALESCE(SUM(ABS(delta_primary)), 0) AS custody_shortage_primary
         FROM treasury_account_ledger
         WHERE entry_type = 'CUSTODY_SHORTAGE'
           AND created_at >= $1::timestamptz
           AND created_at <= $2::timestamptz
           ${ordStoreClause}
       )
       SELECT
         ok.total_orders,
         ok.total_revenue_primary,
         ok.avg_ticket_primary,
         ok.total_discounts_primary,
         sk.shrinkages_count,
         sk.shrinkages_cost_primary,
         ik.inventory_in_transit_units,
         ik.inventory_in_transit_value_primary,
         pk.petty_cash_expenses_count,
         pk.petty_cash_expenses_primary,
         tk.treasury_fees_primary,
         tk.treasury_fx_variance_primary,
         tk.cash_in_transit_primary,
         shk.custody_shortage_primary,
         ma.tracked_revenue,
         ma.tracked_cost,
         ca.rows AS channels,
         mta.rows AS methods,
         tpa.rows AS top_products,
         da.rows AS trend
       FROM order_kpis ok
       CROSS JOIN shrinkage_kpis sk
       CROSS JOIN inv_kpis ik
       CROSS JOIN petty_kpis pk
       CROSS JOIN transfer_kpis tk
       CROSS JOIN shortage_kpis shk
       CROSS JOIN margin_agg ma
       CROSS JOIN channel_agg ca
       CROSS JOIN method_agg mta
       CROSS JOIN top_products_agg tpa
       CROSS JOIN daily_agg da`,
      singlePassParams
    );

    const row = singlePassRes.rows[0];
    const trackedRev = parseFloat(row?.tracked_revenue || '0');
    const trackedCost = parseFloat(row?.tracked_cost || '0');
    const grossMarginPct =
      trackedRev > 0 ? (((trackedRev - trackedCost) / trackedRev) * 100).toFixed(1) : null;

    const isDeliveryActive = ctx.activePlugins.includes('delivery_fleet');
    let deliveryReport: ReportDataPayload['deliveryReport'] = null;
    if (isDeliveryActive) {
      const drRes = await queryOptionalWithSavepoint<{ report: ReportDataPayload['deliveryReport'] }>(
        client,
        'sp_reports_df_intel',
        `SELECT platform.rpc_df_intel_report($1, $2::date, $3::date) AS report`,
        [
          tenant.db_schema_name,
          formatIsoDateInTimeZone(start, effectiveTimezone),
          formatIsoDateInTimeZone(end, effectiveTimezone),
        ]
      );
      deliveryReport = drRes?.rows[0]?.report ?? null;
    }

    const storesList = allStoresWithTz.map(({ id, name }) => ({ id, name }));
    const payload: ReportDataPayload = {
      primaryCurrency,
      secondaryCurrency,
      summary: {
        total_orders: Number(row?.total_orders || 0),
        total_revenue_primary: parseFloat(row?.total_revenue_primary || '0'),
        avg_ticket_primary: parseFloat(row?.avg_ticket_primary || '0'),
        total_discounts_primary: parseFloat(row?.total_discounts_primary || '0'),
      },
      operationsMetrics: {
        shrinkages_count: Number(row?.shrinkages_count || 0),
        shrinkages_cost_primary: parseFloat(row?.shrinkages_cost_primary || '0'),
        inventory_in_transit_units: parseFloat(row?.inventory_in_transit_units || '0'),
        inventory_in_transit_value_primary: parseFloat(row?.inventory_in_transit_value_primary || '0'),
        petty_cash_expenses_count: Number(row?.petty_cash_expenses_count || 0),
        petty_cash_expenses_primary: parseFloat(row?.petty_cash_expenses_primary || '0'),
        treasury_fees_primary: parseFloat(row?.treasury_fees_primary || '0'),
        treasury_fx_variance_primary: parseFloat(row?.treasury_fx_variance_primary || '0'),
        cash_in_transit_primary: parseFloat(row?.cash_in_transit_primary || '0'),
        custody_shortage_primary: parseFloat(row?.custody_shortage_primary || '0'),
      },
      deliveryReport,
      channels: (row?.channels || []).map((c) => ({
        channel: c.channel,
        orders_count: Number(c.orders_count),
        total_primary: parseFloat(String(c.total_primary)),
      })),
      methods: (row?.methods || []).map((m) => ({
        method: m.method,
        method_name: m.method_name,
        tx_count: Number(m.tx_count),
        total_primary: parseFloat(String(m.total_primary)),
        total_secondary: parseFloat(String(m.total_secondary)),
      })),
      topProducts: (row?.top_products || []).map((p) => ({
        product_id: p.product_id || p.sku,
        name: p.name,
        sku: p.sku,
        units_sold: parseFloat(String(p.units_sold)),
        revenue_primary: parseFloat(String(p.revenue_primary)),
      })),
      trend: (row?.trend || []).map((r) => ({
        day: r.day,
        revenue: parseFloat(String(r.revenue)),
        orders: Number(r.orders),
      })),
      grossMarginPct,
      exchangeRate: rate,
      activePreset,
      activeFrom,
      activeTo,
      rangeLabel,
      tenantSlug: tenant.slug,
      businessName: tenant.name,
      stores: storesList,
      activeStoreId: scope.mode === 'SINGLE' && scope.storeIds ? scope.storeIds[0] : null,
      canSelectStore: (isGlobal && storesList.length > 1) || allowedIds.length > 1,
      timeZone: effectiveTimezone,
    };

    return payload;
  });

  return <ReportsClientView data={reportData} />;
}
