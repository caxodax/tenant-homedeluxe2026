import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  readPersistedAdminStoreId,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { buildPendingOrdersUnionSql, countPendingOrders } from '@/lib/admin/nav-badges';
import { resolveTenantSecondaryCurrency } from '@/lib/currency';

export const dynamic = 'force-dynamic';

const ORDERS_SORT_ALLOWLIST = {
  order: 'o.order_number',
  customer: 'o.customer_name',
  total: 'o.total_primary',
  status: 'o.status',
  date: 'o.created_at',
} as const;

type OrdersSortKey = keyof typeof ORDERS_SORT_ALLOWLIST;

function resolveOrdersOrderBy(sortByRaw: string | null, sortDirRaw: string | null): string {
  const key = (sortByRaw || '').trim().toLowerCase() as OrdersSortKey;
  const col = ORDERS_SORT_ALLOWLIST[key] ?? 'o.created_at';
  const dir = (sortDirRaw || '').trim().toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
  return `${col} ${dir}, o.id ${dir}`;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'orders');
    const { tenant } = ctx;
    const sp = request.nextUrl.searchParams;
    const effectiveStoreParam = await readPersistedAdminStoreId(ctx, sp.get('store_id'));
    const scope = await resolveAccessibleStoreScope(ctx, effectiveStoreParam, {
      allowConsolidated: true,
    });
    const storeParams = scope.storeIds !== null ? [scope.storeIds] : [];

    // PERF-04: `?summary=1` usa UNION indexado por estados en vez de escaneo LATERAL de todo el historial
    if (sp.get('summary') === '1') {
      const pendingCount = await withTenantDb(tenant.db_schema_name, null, (client) =>
        countPendingOrders(client, scope.storeIds, true)
      );
      return NextResponse.json(
        { pendingCount },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const q = (sp.get('q') || '').trim();
    const status = (sp.get('status') || 'ALL').trim().toUpperCase();
    const paymentStatus = (sp.get('payment_status') || 'ALL').trim().toUpperCase();
    const skipMetrics = sp.get('skip_metrics') === '1';
    const orderByClause = resolveOrdersOrderBy(sp.get('sort_by'), sp.get('sort_dir'));
    const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '25', 10) || 25));
    const offset = (page - 1) * limit;

    const payload = await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const conditions: string[] = [];
      const values: unknown[] = [];

      if (scope.storeIds !== null) {
        values.push(scope.storeIds);
        conditions.push(`o.store_id = ANY($${values.length}::uuid[])`);
      }

      if (status === 'IN_PROGRESS') {
        conditions.push(`o.status IN ('CREATED', 'CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'EN_ROUTE')`);
      } else if (status && status !== 'ALL') {
        values.push(status);
        conditions.push(`o.status = $${values.length}`);
      }

      if (paymentStatus === 'NONE') {
        conditions.push(`o.latest_payment_status IS NULL`);
      } else if (paymentStatus && paymentStatus !== 'ALL') {
        values.push(paymentStatus);
        conditions.push(`o.latest_payment_status = $${values.length}`);
      }

      if (q) {
        values.push(`%${q}%`);
        const pIdx = values.length;
        conditions.push(
          `(o.order_number ILIKE $${pIdx}
            OR o.customer_name ILIKE $${pIdx}
            OR o.customer_phone ILIKE $${pIdx}
            OR o.latest_payment_reference ILIKE $${pIdx}
            OR o.latest_payment_method ILIKE $${pIdx})`
        );
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const limitIdx = values.length + 1;
      const offsetIdx = values.length + 2;
      const listValues = [...values, limit, offset];

      const listSql = `
        WITH paged_orders AS (
          SELECT
            o.id, o.order_number, o.store_id, o.customer_name, o.customer_phone,
            o.status, o.delivery_type, o.total_primary, o.subtotal_primary,
            o.discount_primary, o.total_secondary, o.exchange_rate_applied,
            o.is_offline_sale, o.offline_ticket_ref,
            o.latest_payment_status, o.latest_payment_method,
            o.latest_payment_reference, o.latest_payment_proof_url,
            o.created_at, o.updated_at,
            COUNT(*) OVER()::int AS _total_count
          FROM orders o
          ${whereSql}
          ORDER BY ${orderByClause}
          LIMIT $${limitIdx} OFFSET $${offsetIdx}
        )
        SELECT
          o.id,
          o.order_number,
          o.store_id,
          s.name AS store_name,
          o.customer_name,
          o.customer_phone,
          o.status,
          o.delivery_type,
          o.total_primary,
          o.total_primary AS total_usd,
          o.subtotal_primary,
          o.subtotal_primary AS subtotal_usd,
          COALESCE(o.discount_primary, 0) AS discount_primary,
          COALESCE(o.discount_primary, 0) AS discount_usd,
          o.total_secondary,
          o.exchange_rate_applied,
          o.is_offline_sale,
          o.offline_ticket_ref,
          o.created_at,
          o.updated_at,
          o.latest_payment_method AS payment_method,
          o.latest_payment_status AS payment_status,
          o.latest_payment_reference AS payment_reference,
          o.latest_payment_proof_url AS payment_proof_url,
          (SELECT COUNT(*)::int FROM order_items oi WHERE oi.order_id = o.id) AS items_count,
          o._total_count
        FROM paged_orders o
        LEFT JOIN stores s ON s.id = o.store_id
        ORDER BY ${orderByClause}
      `;

      const listRes = await client.query(listSql, listValues);

      let total = Number(listRes.rows[0]?._total_count ?? 0);
      if (page > 1 && listRes.rows.length === 0) {
        const countRes = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM orders o ${whereSql}`,
          values
        );
        total = Number(countRes.rows[0]?.total ?? 0);
      }

      const orders = listRes.rows.map((row: Record<string, unknown>) => {
        const rest = { ...row };
        delete rest._total_count;
        return rest;
      });

      const pagination = {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };

      const settingsRes = await client.query<{
        primary_currency: string | null;
        secondary_currency: string | null;
      }>(
        `SELECT primary_currency, secondary_currency
         FROM settings
         WHERE key = 'general'
         LIMIT 1`
      );
      const primaryCurrency = (settingsRes.rows[0]?.primary_currency || 'USD').toUpperCase();
      const secondaryCurrency = resolveTenantSecondaryCurrency(
        settingsRes.rows[0]?.secondary_currency,
        primaryCurrency,
        ctx.activePlugins.includes('local_venezuela')
      );

      if (skipMetrics) {
        return {
          orders,
          pagination,
          primaryCurrency,
          secondaryCurrency,
        };
      }

      const storeParamIdx = scope.storeIds !== null ? 1 : undefined;
      const metricsRes = await client.query<{
        total: number;
        in_progress: number;
        delivered: number;
        pending_count: number;
        pending_payments: number;
      }>(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE o.status IN ('CREATED', 'CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'EN_ROUTE'))::int AS in_progress,
           COUNT(*) FILTER (WHERE o.status = 'DELIVERED')::int AS delivered,
           (SELECT COUNT(*)::int FROM (${buildPendingOrdersUnionSql(storeParamIdx, true)}) pc) AS pending_count,
           (SELECT COUNT(*)::int FROM (${buildPendingOrdersUnionSql(storeParamIdx, false)}) pp) AS pending_payments
         FROM orders o
         ${scope.storeIds !== null ? 'WHERE o.store_id = ANY($1::uuid[])' : ''}`,
        storeParams
      );

      const m = metricsRes.rows[0];

      return {
        orders,
        pendingCount: Number(m?.pending_count || 0),
        pagination,
        primaryCurrency,
        secondaryCurrency,
        metrics: {
          total: Number(m?.total || 0),
          pendingPayments: Number(m?.pending_payments || 0),
          inProgress: Number(m?.in_progress || 0),
          delivered: Number(m?.delivered || 0),
        },
      };
    });

    return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error listing orders:', error);
    return NextResponse.json({ error: 'Error al listar pedidos' }, { status: 500 });
  }
}
