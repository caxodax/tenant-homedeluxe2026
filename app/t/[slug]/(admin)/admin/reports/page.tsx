import {
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  requireTenantStaff,
  resolveAccessibleStoreScope,
} from '@/lib/auth/tenant-guard';
import { withTenantDb } from '@/lib/db';
import { ReportsClientView, type ReportDataPayload, type ExportOrderItem } from './ReportsClientView';

export const dynamic = 'force-dynamic';

function getDateRange(preset: string = '7d', customFrom?: string, customTo?: string) {
  const now = new Date();

  if (preset === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { start, end, label: 'Hoy' };
  }

  if (preset === 'yesterday') {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    const start = new Date(y.getFullYear(), y.getMonth(), y.getDate(), 0, 0, 0);
    const end = new Date(y.getFullYear(), y.getMonth(), y.getDate(), 23, 59, 59, 999);
    return { start, end, label: 'Ayer' };
  }

  if (preset === '30d') {
    const start = new Date(now);
    start.setDate(start.getDate() - 30);
    start.setHours(0, 0, 0, 0);
    return { start, end: now, label: 'Últimos 30 días' };
  }

  if (preset === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
    return { start, end: now, label: 'Este mes' };
  }

  if (preset === 'custom' && customFrom) {
    const start = new Date(`${customFrom}T00:00:00`);
    const end = customTo ? new Date(`${customTo}T23:59:59.999`) : now;
    return { start, end, label: `${customFrom} a ${customTo || 'hoy'}` };
  }

  const start = new Date(now);
  start.setDate(start.getDate() - 7);
  start.setHours(0, 0, 0, 0);
  return { start, end: now, label: 'Últimos 7 días' };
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

  const { start, end, label: rangeLabel } = getDateRange(activePreset, activeFrom, activeTo);
  const startIso = start.toISOString();
  const endIso = end.toISOString();

  const ctx = await requireTenantStaff(slug, 'reports');
  const { tenant } = ctx;
  const scope = await resolveAccessibleStoreScope(ctx, sParams.store_id);
  const allowedIds = getStaffAllowedStoreIds(ctx);
  const isGlobal = isGlobalStoreAccess(ctx, allowedIds);
  const queryParams = scope.storeIds !== null ? [startIso, endIso, scope.storeIds] : [startIso, endIso];
  const storeClause = scope.storeIds !== null ? 'AND store_id = ANY($3::uuid[])' : '';
  const ordStoreClause = scope.storeIds !== null ? 'AND o.store_id = ANY($3::uuid[])' : '';

  const reportData = await withTenantDb(tenant.db_schema_name, null, async (client) => {
    const [storesRes, settingsRes] = await Promise.all([
      client.query(
        `SELECT id, name FROM stores WHERE is_active = true ${!isGlobal && allowedIds.length > 0 ? 'AND id = ANY($1::uuid[])' : ''} ORDER BY is_default DESC, name ASC`,
        !isGlobal && allowedIds.length > 0 ? [allowedIds] : []
      ),
      client.query(`SELECT primary_currency, secondary_currency, exchange_rate FROM settings WHERE key = 'general' LIMIT 1`),
    ]);

    const settingsRow = settingsRes.rows[0];
    const primaryCurrency = String(settingsRow?.primary_currency || '').trim().toUpperCase();
    const secondaryCurrency = settingsRow?.secondary_currency
      ? String(settingsRow.secondary_currency).trim().toUpperCase()
      : null;
    const rate = settingsRow ? parseFloat(settingsRow.exchange_rate || '0') : 0;

    const methodParams = scope.storeIds !== null
      ? [startIso, endIso, primaryCurrency, scope.storeIds]
      : [startIso, endIso, primaryCurrency];

    const [
      summaryRes,
      salesByChannel,
      salesByMethod,
      topProducts,
      trendRes,
      marginRes,
      exportOrdersRes,
      shrinkagesRes,
      transitStockRes,
      pettyExpensesRes,
      treasuryRes,
    ] = await Promise.all([
      client.query(
        `SELECT
           COUNT(*)::int AS total_orders,
           COALESCE(SUM(total_primary), 0) AS total_revenue_primary,
           COALESCE(AVG(total_primary), 0) AS avg_ticket_primary,
           COALESCE(SUM(discount_primary), 0) AS total_discounts_primary
         FROM orders
         WHERE status != 'CANCELLED'
           AND created_at >= $1 AND created_at <= $2 ${storeClause}`,
        queryParams
      ),
      client.query(
        `SELECT
           CASE
             WHEN is_offline_sale = true OR delivery_type = 'POS_DESK' THEN 'POS_DESK'
             ELSE delivery_type
           END AS channel,
           COUNT(*)::int AS orders_count,
           COALESCE(SUM(total_primary), 0) AS total_primary
         FROM orders
         WHERE status != 'CANCELLED'
           AND created_at >= $1 AND created_at <= $2 ${storeClause}
         GROUP BY 1
         ORDER BY total_primary DESC`,
        queryParams
      ),
      client.query(
        `SELECT
           py.method,
           COALESCE(pm.name, py.method) AS method_name,
           COUNT(*)::int AS tx_count,
           COALESCE(SUM(
             CASE
               WHEN upper(COALESCE(py.currency, $3)) = $3 THEN py.amount
               WHEN py.exchange_rate > 0 THEN py.amount / py.exchange_rate
               ELSE py.amount
             END
           ), 0) AS total_primary,
           COALESCE(SUM(
             CASE
               WHEN upper(COALESCE(py.currency, $3)) <> $3 THEN py.amount
               WHEN py.exchange_rate > 1 THEN py.amount * py.exchange_rate
               ELSE 0
             END
           ), 0) AS total_secondary
         FROM payments py
         JOIN orders o ON o.id = py.order_id
         LEFT JOIN payment_methods pm ON pm.code = py.method
         WHERE o.status != 'CANCELLED' AND py.status != 'REJECTED'
           AND o.created_at >= $1 AND o.created_at <= $2
           ${scope.storeIds !== null ? 'AND o.store_id = ANY($4::uuid[])' : ''}
         GROUP BY py.method, pm.name
         ORDER BY total_primary DESC`,
        methodParams
      ),
      client.query(
        `SELECT
           oi.product_id,
           COALESCE(p.name, oi.product_name) AS name,
           COALESCE(p.sku, 'SIN-SKU') AS sku,
           SUM(oi.quantity) AS units_sold,
           SUM(oi.total_price_primary) AS revenue_primary
         FROM order_items oi
         JOIN orders o ON oi.order_id = o.id
         LEFT JOIN products p ON oi.product_id = p.id
         WHERE o.status != 'CANCELLED'
           AND o.created_at >= $1 AND o.created_at <= $2 ${ordStoreClause}
         GROUP BY oi.product_id, COALESCE(p.name, oi.product_name), p.sku
         ORDER BY revenue_primary DESC
         LIMIT 8`,
        queryParams
      ),
      client.query(
        `SELECT
           to_char(date_trunc('day', created_at), 'DD/MM') AS day,
           date_trunc('day', created_at) AS raw_day,
           COALESCE(SUM(total_primary), 0) AS revenue,
           COUNT(*)::int AS orders
         FROM orders
         WHERE status != 'CANCELLED'
           AND created_at >= $1 AND created_at <= $2 ${storeClause}
         GROUP BY 1, 2
         ORDER BY 2 ASC`,
        queryParams
      ),
      client.query(
        `SELECT
           COALESCE(SUM(oi.total_price_primary), 0) AS tracked_revenue,
           COALESCE(SUM(oi.quantity * p.cost_price), 0) AS tracked_cost
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         JOIN products p ON p.id = oi.product_id
         WHERE o.status != 'CANCELLED' AND p.cost_price IS NOT NULL AND p.cost_price > 0
           AND o.created_at >= $1 AND o.created_at <= $2 ${ordStoreClause}`,
        queryParams
      ),
      client.query(
        `SELECT
           o.order_number,
           o.created_at,
           COALESCE(o.customer_name, 'Cliente Mostrador') AS customer_name,
           COALESCE(o.customer_phone, '-') AS customer_phone,
           CASE
             WHEN o.is_offline_sale = true OR o.delivery_type = 'POS_DESK' THEN 'Mostrador POS'
             ELSE 'Vitrina Web'
           END AS channel,
           o.total_primary,
           o.total_secondary,
           COALESCE(o.discount_primary, 0) AS discount_primary,
           o.exchange_rate_applied,
           o.status,
           COALESCE(
             (SELECT py.method FROM payments py WHERE py.order_id = o.id ORDER BY py.created_at DESC LIMIT 1),
             'EFECTIVO'
           ) AS payment_method
         FROM orders o
         WHERE o.status != 'CANCELLED'
           AND o.created_at >= $1 AND o.created_at <= $2 ${ordStoreClause}
         ORDER BY o.created_at DESC
         LIMIT 1000`,
        queryParams
      ),
      client.query(
        `SELECT COUNT(*)::int AS shrinkages_count,
                COALESCE(SUM(total_cost_primary), 0) AS shrinkages_cost_primary
         FROM stock_shrinkages
         WHERE status = 'POSTED' AND created_at >= $1 AND created_at <= $2 ${storeClause}`,
        queryParams
      ),
      client.query(
        `SELECT COALESCE(SUM(inv.in_transit_quantity), 0) AS inventory_in_transit_units,
                COALESCE(SUM(inv.in_transit_quantity * COALESCE(p.cost_price, 0)), 0) AS inventory_in_transit_value_primary
         FROM inventory inv
         JOIN products p ON p.id = inv.product_id
         WHERE inv.in_transit_quantity > 0 ${scope.storeIds !== null ? 'AND inv.store_id = ANY($1::uuid[])' : ''}`,
        scope.storeIds !== null ? [scope.storeIds] : []
      ),
      client.query(
        `SELECT COUNT(*)::int AS petty_cash_expenses_count,
                COALESCE(SUM(amount_primary), 0) AS petty_cash_expenses_primary
         FROM cash_shift_movements
         WHERE movement_type = 'CASH_OUT_EXPENSE'
           AND created_at >= $1 AND created_at <= $2 ${storeClause}`,
        queryParams
      ),
      client.query(
        `SELECT
           (SELECT COALESCE(SUM(fee_amount_primary), 0)
            FROM treasury_internal_transfers
            WHERE status <> 'CANCELLED' AND created_at >= $1 AND created_at <= $2
              ${scope.storeIds !== null ? 'AND (source_store_id = ANY($3::uuid[]) OR destination_store_id = ANY($3::uuid[]))' : ''}) AS treasury_fees_primary,
           (SELECT COALESCE(SUM(fx_variance_primary), 0)
            FROM treasury_internal_transfers
            WHERE status IN ('CONFIRMED', 'DISCREPANCY') AND created_at >= $1 AND created_at <= $2
              ${scope.storeIds !== null ? 'AND (source_store_id = ANY($3::uuid[]) OR destination_store_id = ANY($3::uuid[]))' : ''}) AS treasury_fx_variance_primary,
           (SELECT COALESCE(SUM(sent_amount_primary), 0)
            FROM treasury_internal_transfers
            WHERE status = 'IN_TRANSIT'
              ${scope.storeIds !== null ? 'AND (source_store_id = ANY($3::uuid[]) OR destination_store_id = ANY($3::uuid[]))' : ''}) AS cash_in_transit_primary,
           (SELECT COALESCE(SUM(ABS(delta_primary)), 0)
            FROM treasury_account_ledger
            WHERE entry_type = 'CUSTODY_SHORTAGE' AND created_at >= $1 AND created_at <= $2 ${storeClause}) AS custody_shortage_primary`,
        queryParams
      ),
    ]);

    const summary = summaryRes.rows[0];
    const margin = marginRes.rows[0];
    const trackedRev = parseFloat(margin?.tracked_revenue || '0');
    const trackedCost = parseFloat(margin?.tracked_cost || '0');
    const grossMarginPct =
      trackedRev > 0 ? (((trackedRev - trackedCost) / trackedRev) * 100).toFixed(1) : null;

    const exportOrders: ExportOrderItem[] = exportOrdersRes.rows.map((r: any) => ({
      order_number: r.order_number,
      created_at: r.created_at,
      customer_name: r.customer_name,
      customer_phone: r.customer_phone,
      channel: r.channel,
      total_primary: parseFloat(r.total_primary || '0'),
      total_secondary: parseFloat(r.total_secondary || '0'),
      discount_primary: parseFloat(r.discount_primary || '0'),
      exchange_rate_applied: parseFloat(r.exchange_rate_applied || '0'),
      status: r.status,
      payment_method: r.payment_method,
    }));

    const isDeliveryActive = ctx.activePlugins.includes('delivery_fleet');
    let deliveryReport = null;
    if (isDeliveryActive) {
      const drRes = await client
        .query(`SELECT platform.rpc_df_intel_report($1, $2::date, $3::date) AS report`, [
          tenant.db_schema_name,
          startIso.slice(0, 10),
          endIso.slice(0, 10),
        ])
        .catch(() => ({ rows: [] }));
      deliveryReport = drRes.rows[0]?.report || null;
    }

    const shRow = shrinkagesRes.rows[0] || {};
    const trStockRow = transitStockRes.rows[0] || {};
    const pettyRow = pettyExpensesRes.rows[0] || {};
    const tresRow = treasuryRes.rows[0] || {};

    const payload: ReportDataPayload = {
      primaryCurrency,
      secondaryCurrency,
      summary: {
        total_orders: Number(summary?.total_orders || 0),
        total_revenue_primary: parseFloat(summary?.total_revenue_primary || '0'),
        avg_ticket_primary: parseFloat(summary?.avg_ticket_primary || '0'),
        total_discounts_primary: parseFloat(summary?.total_discounts_primary || '0'),
      },
      operationsMetrics: {
        shrinkages_count: Number(shRow.shrinkages_count || 0),
        shrinkages_cost_primary: parseFloat(shRow.shrinkages_cost_primary || '0'),
        inventory_in_transit_units: parseFloat(trStockRow.inventory_in_transit_units || '0'),
        inventory_in_transit_value_primary: parseFloat(trStockRow.inventory_in_transit_value_primary || '0'),
        petty_cash_expenses_count: Number(pettyRow.petty_cash_expenses_count || 0),
        petty_cash_expenses_primary: parseFloat(pettyRow.petty_cash_expenses_primary || '0'),
        treasury_fees_primary: parseFloat(tresRow.treasury_fees_primary || '0'),
        treasury_fx_variance_primary: parseFloat(tresRow.treasury_fx_variance_primary || '0'),
        cash_in_transit_primary: parseFloat(tresRow.cash_in_transit_primary || '0'),
        custody_shortage_primary: parseFloat(tresRow.custody_shortage_primary || '0'),
      },
      deliveryReport,
      channels: salesByChannel.rows.map((c: any) => ({
        channel: c.channel,
        orders_count: Number(c.orders_count),
        total_primary: parseFloat(c.total_primary),
      })),
      methods: salesByMethod.rows.map((m: any) => ({
        method: m.method,
        method_name: m.method_name,
        tx_count: Number(m.tx_count),
        total_primary: parseFloat(m.total_primary),
        total_secondary: parseFloat(m.total_secondary),
      })),
      topProducts: topProducts.rows.map((p: any) => ({
        product_id: p.product_id || p.sku,
        name: p.name,
        sku: p.sku,
        units_sold: parseFloat(p.units_sold),
        revenue_primary: parseFloat(p.revenue_primary),
      })),
      trend: trendRes.rows.map((r: any) => ({
        day: r.day,
        revenue: parseFloat(r.revenue),
        orders: Number(r.orders),
      })),
      grossMarginPct,
      exchangeRate: rate,
      activePreset,
      activeFrom,
      activeTo,
      rangeLabel,
      exportOrders,
      tenantSlug: tenant.slug,
      businessName: tenant.name,
      stores: storesRes.rows,
      activeStoreId: scope.mode === 'SINGLE' && scope.storeIds ? scope.storeIds[0] : null,
      canSelectStore: (isGlobal && storesRes.rows.length > 1) || allowedIds.length > 1,
    };

    return payload;
  });

  return <ReportsClientView data={reportData} />;
}
