import type { PoolClient } from 'pg';

export interface AdminNavBadgeCounts {
  pendingOrders: number;
  lowStockCount: number;
  kdsActiveCount: number;
  deliveryPendingCount: number;
}

export interface AdminNavBadgeOptions {
  canOrders: boolean;
  canInventory: boolean;
  canKds: boolean;
  canDelivery: boolean;
  storeIds: string[] | null;
}

export interface SqlScopeOptions {
  nullableParam?: boolean;
  schemaPrefix?: string;
}

function buildStoreFilterClause(
  columnExpr: string,
  storeFilterParamIdx?: number,
  nullableParam = false
): string {
  if (!storeFilterParamIdx) return '';
  return nullableParam
    ? `AND ($${storeFilterParamIdx}::uuid[] IS NULL OR ${columnExpr} = ANY($${storeFilterParamIdx}::uuid[]))`
    : `AND ${columnExpr} = ANY($${storeFilterParamIdx}::uuid[])`;
}

/**
 * Construye una consulta UNION amigable con índices (`idx_*_orders_status` + `payments`)
 * evitando un LEFT JOIN LATERAL completo sobre todo el historial de `orders`.
 */
export function buildPendingOrdersUnionSql(
  storeFilterParamIdx?: number,
  includeCreated = true,
  options?: SqlScopeOptions
): string {
  const p = options?.schemaPrefix || '';
  const storeClause = buildStoreFilterClause(
    'o.store_id',
    storeFilterParamIdx,
    Boolean(options?.nullableParam)
  );
  const statusList = includeCreated
    ? `('CREATED', 'PREORDER_PENDING_REVIEW', 'PENDING_PAYMENT_VERIFICATION')`
    : `('PENDING_PAYMENT_VERIFICATION')`;

  return `
    SELECT o.id
    FROM ${p}orders o
    WHERE o.status IN ${statusList}
      ${storeClause}
    UNION
    SELECT o.id
    FROM ${p}orders o
    WHERE o.latest_payment_status = 'PENDING'
      AND o.status <> 'CANCELLED'
      ${storeClause}
  `;
}

/**
 * Cuenta filas de inventario activo bajo umbral mínimo, filtrando variantes activas.
 */
export function buildLowStockCountSql(
  storeFilterParamIdx?: number,
  options?: SqlScopeOptions
): string {
  const p = options?.schemaPrefix || '';
  const storeClause = buildStoreFilterClause(
    'inv.store_id',
    storeFilterParamIdx,
    Boolean(options?.nullableParam)
  );

  return `SELECT COUNT(*)::int
    FROM ${p}inventory inv
    JOIN ${p}products p ON p.id = inv.product_id
    JOIN ${p}stores s ON s.id = inv.store_id
    LEFT JOIN ${p}product_variants pv ON pv.id = inv.variant_id
    WHERE s.is_active = true
      ${storeClause}
      AND p.is_active = true
      AND p.deleted_at IS NULL
      AND p.track_inventory = true
      AND (inv.variant_id IS NULL OR pv.is_active = true)
      AND (inv.quantity + inv.in_transit_quantity) <= inv.min_quantity`;
}

/**
 * Cuenta pedidos pendientes en O(pendientes) sin escaneo LATERAL completo.
 */
export async function countPendingOrders(
  client: PoolClient,
  storeIds: string[] | null,
  includeCreated = true
): Promise<number> {
  const params = storeIds !== null ? [storeIds] : [];
  const unionSql = buildPendingOrdersUnionSql(storeIds !== null ? 1 : undefined, includeCreated);
  const res = await client.query<{ pending_count: number }>(
    `SELECT COUNT(*)::int AS pending_count FROM (${unionSql}) pending_ids`,
    params
  );
  return Number(res.rows[0]?.pending_count || 0);
}

/**
 * PERF-03: Obtiene los 4 contadores de badges Admin en UNA sola sentencia SQL,
 * respetando permisos RBAC, plugins activos y alcance de sucursal.
 */
export async function fetchAdminNavBadges(
  client: PoolClient,
  opts: AdminNavBadgeOptions
): Promise<AdminNavBadgeCounts> {
  const { canOrders, canInventory, canKds, canDelivery, storeIds } = opts;

  if (!canOrders && !canInventory && !canKds && !canDelivery) {
    return {
      pendingOrders: 0,
      lowStockCount: 0,
      kdsActiveCount: 0,
      deliveryPendingCount: 0,
    };
  }

  const paramIdx = storeIds !== null ? 1 : undefined;
  const params = storeIds !== null ? [storeIds] : [];

  const pendingSql = canOrders
    ? `(SELECT COUNT(*)::int FROM (${buildPendingOrdersUnionSql(paramIdx, true)}) p_ids)`
    : '0::int';

  const lowStockSql = canInventory
    ? `(${buildLowStockCountSql(paramIdx)})`
    : '0::int';

  const kdsSql = canKds
    ? `(SELECT COUNT(*)::int
        FROM fs_kitchen_tickets kt
        WHERE kt.status IN ('PENDING', 'FIRED', 'PREPARING')
          ${paramIdx ? `AND kt.store_id = ANY($${paramIdx}::uuid[])` : ''})`
    : '0::int';

  const deliverySql = canDelivery
    ? `(SELECT COUNT(*)::int
        FROM df_dispatch_routes r
        LEFT JOIN orders o ON o.id = r.order_id
        WHERE r.status = 'PENDING'
          ${paramIdx ? `AND o.store_id = ANY($${paramIdx}::uuid[])` : ''})`
    : '0::int';

  const res = await client.query<{
    pending_orders: number;
    low_stock_count: number;
    kds_active_count: number;
    delivery_pending_count: number;
  }>(
    `SELECT
       ${pendingSql} AS pending_orders,
       ${lowStockSql} AS low_stock_count,
       ${kdsSql} AS kds_active_count,
       ${deliverySql} AS delivery_pending_count`,
    params
  );

  const row = res.rows[0];
  return {
    pendingOrders: Number(row?.pending_orders || 0),
    lowStockCount: Number(row?.low_stock_count || 0),
    kdsActiveCount: Number(row?.kds_active_count || 0),
    deliveryPendingCount: Number(row?.delivery_pending_count || 0),
  };
}
