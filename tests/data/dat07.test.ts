import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-dat07-test-key';

const SLUG = 'garagechilling53';
const SCHEMA = 'tenant_garagechilling53';

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

async function getGarageContext() {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');

  const [tenantRes, staffRes, storesRes, quotaRes] = await Promise.all([
    pool.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`, [SLUG]),
    pool.query<{
      id: string;
      email: string;
      full_name: string;
      role: string;
      token_version: number;
    }>(
      `SELECT id, email, full_name, role, COALESCE(token_version, 1)::int AS token_version
       FROM "${SCHEMA}".staff_profiles
       WHERE is_active = true AND role = 'OWNER'
       LIMIT 1`
    ),
    pool.query<{ id: string; code: string }>(
      `SELECT id, code FROM "${SCHEMA}".stores WHERE is_active = true ORDER BY is_default DESC, code ASC`
    ),
    pool.query<{ orders_this_month: number }>(
      `SELECT orders_this_month FROM platform.tenant_quota_usage
       WHERE tenant_id = (SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1)`,
      [SLUG]
    ),
  ]);

  assert.ok((storesRes.rowCount || 0) >= 2, `${SLUG} debe tener al menos 2 sucursales activas`);
  const staff = staffRes.rows[0];
  const token = createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: staff.id,
    email: staff.email,
    fullName: staff.full_name,
    role: staff.role,
    tenantSlug: SLUG,
    schemaName: SCHEMA,
    ver: staff.token_version,
  });

  return {
    pool,
    tenantId: tenantRes.rows[0].id,
    staff,
    storeAId: storesRes.rows[0].id,
    storeBId: storesRes.rows[1].id,
    ordersThisMonthBefore: Number(quotaRes.rows[0]?.orders_this_month || 0),
    cookie: `${STAFF_SESSION_COOKIE}=${token}`,
  };
}

async function cleanupProducts(
  pool: Awaited<ReturnType<typeof getGarageContext>>['pool'],
  productIds: string[],
  orderIds: string[],
  customerPhones: string[]
) {
  if (orderIds.length > 0) {
    await pool.query(`DELETE FROM "${SCHEMA}".audit_logs WHERE entity = 'order' AND entity_id = ANY($1::uuid[])`, [orderIds]).catch(() => {});
    await pool.query(`DELETE FROM "${SCHEMA}".payments WHERE order_id = ANY($1::uuid[])`, [orderIds]).catch(() => {});
    await pool.query(`DELETE FROM "${SCHEMA}".order_items WHERE order_id = ANY($1::uuid[])`, [orderIds]).catch(() => {});
    await pool.query(`DELETE FROM "${SCHEMA}".orders WHERE id = ANY($1::uuid[])`, [orderIds]).catch(() => {});
  }
  if (customerPhones.length > 0) {
    await pool.query(`DELETE FROM "${SCHEMA}".customers WHERE phone = ANY($1::text[])`, [customerPhones]).catch(() => {});
  }
  if (productIds.length > 0) {
    await pool.query(`DELETE FROM "${SCHEMA}".inventory_movements WHERE product_id = ANY($1::uuid[])`, [productIds]).catch(() => {});
    await pool.query(`DELETE FROM "${SCHEMA}".inventory WHERE product_id = ANY($1::uuid[])`, [productIds]).catch(() => {});
    await pool.query(`DELETE FROM "${SCHEMA}".product_variants WHERE product_id = ANY($1::uuid[])`, [productIds]).catch(() => {});
    await pool.query(`DELETE FROM "${SCHEMA}".products WHERE id = ANY($1::uuid[])`, [productIds]).catch(() => {});
  }
}

test('DAT-07 (1): Kardex E2E (POST/PATCH/Bulk/Venta/Cancelación), bloqueo CANCELLED y rpc_core_recalculate_stock delta 0', async () => {
  const { pool, tenantId, storeAId, ordersThisMonthBefore, cookie } = await getGarageContext();
  const { POST: productsPost } = await import('@/app/api/admin/[slug]/products/route');
  const { PATCH: productPatch } = await import('@/app/api/admin/[slug]/products/[id]/route');
  const { POST: bulkPost } = await import('@/app/api/admin/[slug]/products/bulk/route');
  const { PATCH: orderPatch } = await import('@/app/api/admin/[slug]/orders/[id]/route');

  const suffix = `${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const phone = `0414${String(Date.now()).slice(-7)}`;
  const createdProductIds: string[] = [];
  const createdOrderIds: string[] = [];

  try {
    // 1. Crear producto simple con 10 uds
    const createReq = new NextRequest(`http://localhost/api/admin/${SLUG}/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Producto Kardex DAT07 ${suffix}`,
        price_primary: 10,
        cost_price: 5,
        current_stock: 10,
        min_stock_alert: 2,
        track_inventory: true,
        store_id: storeAId,
      }),
    });
    const createRes = await withNextRequestCookies(
      cookie,
      () => productsPost(createReq, { params: Promise.resolve({ slug: SLUG }) }),
      `/api/admin/${SLUG}/products`
    );
    assert.equal(createRes.status, 200);
    const createJson = (await createRes.json()) as { success: boolean; product: { id: string } };
    assert.equal(createJson.success, true);
    const prodId = createJson.product.id;
    createdProductIds.push(prodId);

    const mvInit = await pool.query<{ movement_type: string; quantity_change: string }>(
      `SELECT movement_type, quantity_change FROM "${SCHEMA}".inventory_movements
       WHERE store_id = $1 AND product_id = $2 ORDER BY created_at ASC`,
      [storeAId, prodId]
    );
    assert.equal(mvInit.rowCount, 1);
    assert.equal(mvInit.rows[0].movement_type, 'INITIAL_STOCK');
    assert.equal(Number(mvInit.rows[0].quantity_change), 10);

    // 2. Editar stock a 15 (+5 MANUAL_ADJUSTMENT) y luego a 20 (+5 MANUAL_ADJUSTMENT)
    for (const nextQty of [15, 20]) {
      const patchReq = new NextRequest(`http://localhost/api/admin/${SLUG}/products/${prodId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ current_stock: nextQty, store_id: storeAId }),
      });
      const patchRes = await withNextRequestCookies(
        cookie,
        () => productPatch(patchReq, { params: Promise.resolve({ slug: SLUG, id: prodId }) }),
        `/api/admin/${SLUG}/products/${prodId}`
      );
      assert.equal(patchRes.status, 200);
    }

    const mvAfterEdit = await pool.query<{ movement_type: string; quantity_change: string }>(
      `SELECT movement_type, quantity_change FROM "${SCHEMA}".inventory_movements
       WHERE store_id = $1 AND product_id = $2 ORDER BY created_at ASC`,
      [storeAId, prodId]
    );
    assert.deepEqual(
      mvAfterEdit.rows.map((r) => [r.movement_type, Number(r.quantity_change)]),
      [
        ['INITIAL_STOCK', 10],
        ['MANUAL_ADJUSTMENT', 5],
        ['MANUAL_ADJUSTMENT', 5],
      ]
    );

    // 3. Bulk import (+5) y validar Kardex tras recalc
    const bulkProdName = `Producto Bulk DAT07 ${suffix}`;
    const bulkReq = new NextRequest(`http://localhost/api/admin/${SLUG}/products/bulk`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        store_id: storeAId,
        products: [{ name: bulkProdName, price_primary: 8, current_stock: 5 }],
      }),
    });
    const bulkRes = await withNextRequestCookies(
      cookie,
      () => bulkPost(bulkReq, { params: Promise.resolve({ slug: SLUG }) }),
      `/api/admin/${SLUG}/products/bulk`
    );
    assert.equal(bulkRes.status, 200);

    const bulkProdRes = await pool.query<{ id: string }>(
      `SELECT id FROM "${SCHEMA}".products WHERE name = $1 LIMIT 1`,
      [bulkProdName]
    );
    const bulkProdId = bulkProdRes.rows[0].id;
    createdProductIds.push(bulkProdId);

    await pool.query(`SELECT platform.rpc_core_recalculate_stock($1, $2, $3)`, [SCHEMA, bulkProdId, storeAId]);
    const bulkVerify = await pool.query<{ inv_qty: string; kardex_sum: string; mv_type: string }>(
      `SELECT
         (SELECT quantity FROM "${SCHEMA}".inventory WHERE store_id = $1 AND product_id = $2) AS inv_qty,
         (SELECT COALESCE(SUM(quantity_change), 0) FROM "${SCHEMA}".inventory_movements WHERE store_id = $1 AND product_id = $2) AS kardex_sum,
         (SELECT movement_type FROM "${SCHEMA}".inventory_movements WHERE store_id = $1 AND product_id = $2 LIMIT 1) AS mv_type`,
      [storeAId, bulkProdId]
    );
    assert.equal(bulkVerify.rows[0].mv_type, 'INITIAL_STOCK');
    assert.equal(Number(bulkVerify.rows[0].inv_qty), 5);
    assert.equal(Number(bulkVerify.rows[0].kardex_sum), 5);

    // 4. Vender 3 unidades mediante rpc_core_create_order
    const ordRes = await pool.query<{ res: { success: boolean; order_id: string } }>(
      `SELECT platform.rpc_core_create_order($1, $2::jsonb) AS res`,
      [
        SCHEMA,
        JSON.stringify({
          store_id: storeAId,
          customer_name: 'Cliente Kardex DAT07',
          customer_phone: phone,
          delivery_type: 'PICKUP',
          subtotal_primary: 30,
          total_primary: 30,
          items: [
            {
              product_id: prodId,
              product_name: `Producto Kardex DAT07 ${suffix}`,
              quantity: 3,
              unit_price_primary: 10,
              total_price_primary: 30,
            },
          ],
        }),
      ]
    );
    assert.equal(ordRes.rows[0].res.success, true);
    const orderId = ordRes.rows[0].res.order_id;
    createdOrderIds.push(orderId);

    // 5. Cancelar orden y comprobar reintegro + bloqueo terminal CANCELLED
    const cancelReq = new NextRequest(`http://localhost/api/admin/${SLUG}/orders/${orderId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'UPDATE_STATUS', status: 'CANCELLED', note: 'Prueba cancelación DAT07' }),
    });
    const cancelRes = await withNextRequestCookies(
      cookie,
      () => orderPatch(cancelReq, { params: Promise.resolve({ slug: SLUG, id: orderId }) }),
      `/api/admin/${SLUG}/orders/${orderId}`
    );
    assert.equal(cancelRes.status, 200);

    // 6. Intentar pasar CANCELLED -> CONFIRMED via API (400) y vía SQL directo (CANCELLED_ORDER_IMMUTABLE)
    const reactivateReq = new NextRequest(`http://localhost/api/admin/${SLUG}/orders/${orderId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'UPDATE_STATUS', status: 'CONFIRMED' }),
    });
    const reactivateRes = await withNextRequestCookies(
      cookie,
      () => orderPatch(reactivateReq, { params: Promise.resolve({ slug: SLUG, id: orderId }) }),
      `/api/admin/${SLUG}/orders/${orderId}`
    );
    assert.equal(reactivateRes.status, 400);

    await assert.rejects(
      pool.query(`UPDATE "${SCHEMA}".orders SET status = 'CONFIRMED' WHERE id = $1`, [orderId]),
      /CANCELLED_ORDER_IMMUTABLE/
    );

    // 7. Recalcular stock y comprobar delta 0 (inventory === SUM(inventory_movements) === products.current_stock === 20)
    await pool.query(`SELECT platform.rpc_core_recalculate_stock($1, $2, $3)`, [SCHEMA, prodId, storeAId]);
    const finalCheck = await pool.query<{ inv_qty: string; kardex_sum: string; prod_stock: string }>(
      `SELECT
         (SELECT quantity FROM "${SCHEMA}".inventory WHERE store_id = $1 AND product_id = $2 AND variant_id IS NULL) AS inv_qty,
         (SELECT SUM(quantity_change) FROM "${SCHEMA}".inventory_movements WHERE store_id = $1 AND product_id = $2) AS kardex_sum,
         (SELECT current_stock FROM "${SCHEMA}".products WHERE id = $2) AS prod_stock`,
      [storeAId, prodId]
    );
    assert.equal(Number(finalCheck.rows[0].inv_qty), 20);
    assert.equal(Number(finalCheck.rows[0].kardex_sum), 20);
    assert.equal(Number(finalCheck.rows[0].prod_stock), 20);
  } finally {
    await cleanupProducts(pool, createdProductIds, createdOrderIds, [phone]);
    await pool.query(
      `UPDATE platform.tenant_quota_usage SET orders_this_month = $2 WHERE tenant_id = $1`,
      [tenantId, ordersThisMonthBefore]
    ).catch(() => {});
  }
});

test('DAT-07 (2): Trigger unificado fn_product_total_stock excluye variantes desactivadas igual que rpc_core_recalculate_stock', async () => {
  const { pool, storeAId, cookie } = await getGarageContext();
  const { POST: productsPost } = await import('@/app/api/admin/[slug]/products/route');
  const { PATCH: productPatch } = await import('@/app/api/admin/[slug]/products/[id]/route');

  const suffix = `${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const createdProductIds: string[] = [];

  try {
    const createReq = new NextRequest(`http://localhost/api/admin/${SLUG}/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Plato Variantes DAT07 ${suffix}`,
        price_primary: 12,
        track_inventory: true,
        is_dish: true,
        stock_control_mode: 'SIMPLE',
        store_id: storeAId,
        variants: [
          { name: 'Regular', price: 12, stock: 6, is_default: true },
          { name: 'Grande', price: 16, stock: 4, is_default: false },
        ],
      }),
    });
    const createRes = await withNextRequestCookies(
      cookie,
      () => productsPost(createReq, { params: Promise.resolve({ slug: SLUG }) }),
      `/api/admin/${SLUG}/products`
    );
    assert.equal(createRes.status, 200);
    const createJson = (await createRes.json()) as { product: { id: string; current_stock: string } };
    const prodId = createJson.product.id;
    createdProductIds.push(prodId);
    assert.equal(Number(createJson.product.current_stock), 10);

    const varsRes = await pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM "${SCHEMA}".product_variants WHERE product_id = $1 ORDER BY name ASC`,
      [prodId]
    );
    const varRegular = varsRes.rows.find((v) => v.name === 'Regular');
    assert.ok(varRegular);

    // Desactivar variante "Grande" y ajustar "Regular" de 6 -> 8
    const patchReq = new NextRequest(`http://localhost/api/admin/${SLUG}/products/${prodId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        store_id: storeAId,
        is_dish: true,
        stock_control_mode: 'SIMPLE',
        variants: [{ id: varRegular.id, name: 'Regular', price: 12, stock: 8, is_default: true }],
      }),
    });
    const patchRes = await withNextRequestCookies(
      cookie,
      () => productPatch(patchReq, { params: Promise.resolve({ slug: SLUG, id: prodId }) }),
      `/api/admin/${SLUG}/products/${prodId}`
    );
    assert.equal(patchRes.status, 200);

    const beforeRecalc = await pool.query<{ prod_stock: string; var_stock: string; mv_sum: string }>(
      `SELECT
         (SELECT current_stock FROM "${SCHEMA}".products WHERE id = $1) AS prod_stock,
         (SELECT current_stock FROM "${SCHEMA}".product_variants WHERE id = $2) AS var_stock,
         (SELECT SUM(quantity_change) FROM "${SCHEMA}".inventory_movements WHERE store_id = $3 AND variant_id = $2) AS mv_sum`,
      [prodId, varRegular.id, storeAId]
    );
    assert.equal(Number(beforeRecalc.rows[0].prod_stock), 8);
    assert.equal(Number(beforeRecalc.rows[0].var_stock), 8);
    assert.equal(Number(beforeRecalc.rows[0].mv_sum), 8);

    await pool.query(`SELECT platform.rpc_core_recalculate_stock($1, $2, NULL)`, [SCHEMA, prodId]);
    const afterRecalc = await pool.query<{ current_stock: string }>(
      `SELECT current_stock FROM "${SCHEMA}".products WHERE id = $1`,
      [prodId]
    );
    assert.equal(Number(afterRecalc.rows[0].current_stock), 8);
  } finally {
    await cleanupProducts(pool, createdProductIds, [], []);
  }
});

test('DAT-07 (3): rpc_core_receive_transfer distribuye merma proporcional multi-lote y recalcula costo promedio ponderado', async () => {
  const { pool, storeAId, storeBId, staff } = await getGarageContext();

  const hasBatches = await pool.query<{ tbl: string | null }>(
    `SELECT to_regclass('${SCHEMA}.ib_transfer_item_batches')::text AS tbl`
  );
  if (!hasBatches.rows[0]?.tbl) {
    await pool.query(`SELECT platform.rpc_install_plugin_tables($1, 'inventory_batches')`, [SCHEMA]);
  }

  const suffix = `${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const lotACode = `LOTA-${suffix}`;
  const lotBCode = `LOTB-${suffix}`;
  let prodId: string | null = null;
  let transferId: string | null = null;

  try {
    const prodRes = await pool.query<{ id: string }>(
      `INSERT INTO "${SCHEMA}".products (name, slug, price_primary, cost_price, track_inventory, is_active)
       VALUES ('Producto Lotes DAT07', $1, 30.00, 10.00, true, true)
       RETURNING id`,
      [`prod-lotes-dat07-${suffix}`]
    );
    prodId = prodRes.rows[0].id;

    // 1. Lotes origen: LOT-A (6 @ 10.0000) y LOT-B (4 @ 20.0000); Destino ya posee LOT-A (2 @ 15.0000)
    const lotAOrig = await pool.query<{ res: { batch: { id: string } } }>(
      `SELECT platform.rpc_ib_create_manual_batch($1, $2::jsonb, $3) AS res`,
      [
        SCHEMA,
        JSON.stringify({
          store_id: storeAId,
          product_id: prodId,
          batch_number: lotACode,
          origin_type: 'MANUAL',
          quantity: 6,
          cost_primary: 10.0,
          exchange_rate_applied: 50.0,
          entry_date: '2026-01-01',
          dispatch_strategy: 'FIFO',
          adjust_inventory: true,
        }),
        staff.id,
      ]
    );
    const srcLotAId = lotAOrig.rows[0].res.batch.id;

    const lotBOrig = await pool.query<{ res: { batch: { id: string } } }>(
      `SELECT platform.rpc_ib_create_manual_batch($1, $2::jsonb, $3) AS res`,
      [
        SCHEMA,
        JSON.stringify({
          store_id: storeAId,
          product_id: prodId,
          batch_number: lotBCode,
          origin_type: 'MANUAL',
          quantity: 4,
          cost_primary: 20.0,
          exchange_rate_applied: 50.0,
          entry_date: '2026-01-02',
          dispatch_strategy: 'FIFO',
          adjust_inventory: true,
        }),
        staff.id,
      ]
    );
    const srcLotBId = lotBOrig.rows[0].res.batch.id;

    await pool.query(
      `SELECT platform.rpc_ib_create_manual_batch($1, $2::jsonb, $3)`,
      [
        SCHEMA,
        JSON.stringify({
          store_id: storeBId,
          product_id: prodId,
          batch_number: lotACode,
          origin_type: 'MANUAL',
          quantity: 2,
          cost_primary: 15.0,
          exchange_rate_applied: 50.0,
          entry_date: '2026-01-01',
          dispatch_strategy: 'FIFO',
          adjust_inventory: true,
        }),
        staff.id,
      ]
    );

    // 2. Solicitar y despachar 10 uds origen -> destino
    const reqRes = await pool.query<{ res: { success: boolean; transfer_id: string } }>(
      `SELECT platform.rpc_core_request_transfer($1, $2, $3, $4::jsonb, $5, 'Traslado DAT07', 'MANUAL', 'REQUESTED', NULL, NULL) AS res`,
      [SCHEMA, storeAId, storeBId, JSON.stringify([{ product_id: prodId, variant_id: null, quantity: 10 }]), staff.id]
    );
    assert.equal(reqRes.rows[0].res.success, true);
    transferId = reqRes.rows[0].res.transfer_id;

    const dispRes = await pool.query<{ res: { success: boolean; status: string } }>(
      `SELECT platform.rpc_core_dispatch_transfer($1, $2, $3) AS res`,
      [SCHEMA, transferId, staff.id]
    );
    assert.equal(dispRes.rows[0].res.success, true);
    assert.equal(dispRes.rows[0].res.status, 'DISPATCHED');

    const itemRes = await pool.query<{ id: string }>(
      `SELECT id FROM "${SCHEMA}".stock_transfer_items WHERE transfer_id = $1 LIMIT 1`,
      [transferId]
    );
    const transferItemId = itemRes.rows[0].id;

    // 3. Recibir 5 uds con merma de 5 uds sobre los 2 lotes (LOT-A: 3 recv / 3 merma; LOT-B: 2 recv / 2 merma)
    const recvRes = await pool.query<{ res: { success: boolean; status: string } }>(
      `SELECT platform.rpc_core_receive_transfer($1, $2, $3::jsonb, $4) AS res`,
      [
        SCHEMA,
        transferId,
        JSON.stringify([
          {
            item_id: transferItemId,
            quantity_received: 5,
            discrepancy_resolution: 'SHRINKAGE',
            discrepancy_reason: 'Rotura en tránsito',
          },
        ]),
        staff.id,
      ]
    );
    assert.equal(recvRes.rows[0].res.success, true);
    assert.equal(recvRes.rows[0].res.status, 'RECEIVED');

    const shrinkRes = await pool.query<{ batch_id: string; quantity: string; unit_cost_primary: string; total_cost_primary: string }>(
      `SELECT batch_id, quantity, unit_cost_primary, total_cost_primary
       FROM "${SCHEMA}".stock_shrinkages
       WHERE transfer_id = $1
       ORDER BY quantity DESC`,
      [transferId]
    );
    assert.equal(shrinkRes.rowCount, 2, 'Deben existir 2 registros de merma proporcional por cada lote origen');
    assert.equal(shrinkRes.rows[0].batch_id, srcLotAId);
    assert.equal(Number(shrinkRes.rows[0].quantity), 3);
    assert.equal(Number(shrinkRes.rows[0].unit_cost_primary), 10);
    assert.equal(Number(shrinkRes.rows[0].total_cost_primary), 30);
    assert.equal(shrinkRes.rows[1].batch_id, srcLotBId);
    assert.equal(Number(shrinkRes.rows[1].quantity), 2);
    assert.equal(Number(shrinkRes.rows[1].unit_cost_primary), 20);
    assert.equal(Number(shrinkRes.rows[1].total_cost_primary), 40);

    const destBatches = await pool.query<{ batch_number: string; current_quantity: string; cost_primary: string }>(
      `SELECT batch_number, current_quantity, cost_primary
       FROM "${SCHEMA}".inventory_batches
       WHERE store_id = $1 AND product_id = $2
       ORDER BY batch_number ASC`,
      [storeBId, prodId]
    );
    const destA = destBatches.rows.find((b) => b.batch_number === lotACode);
    const destB = destBatches.rows.find((b) => b.batch_number === lotBCode);
    assert.ok(destA && destB);
    assert.equal(Number(destA.current_quantity), 5, 'LOT-A destino: 2 previas + 3 recibidas = 5');
    assert.equal(Number(destA.cost_primary), 12, 'Costo ponderado LOT-A: (2*15 + 3*10)/5 = 12.0000');
    assert.equal(Number(destB.current_quantity), 2, 'LOT-B destino creado con 2 recibidas');
    assert.equal(Number(destB.cost_primary), 20);
  } finally {
    if (transferId) {
      await pool.query(`DELETE FROM "${SCHEMA}".stock_shrinkages WHERE transfer_id = $1`, [transferId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".ib_transfer_item_batches WHERE transfer_id = $1`, [transferId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".stock_transfer_items WHERE transfer_id = $1`, [transferId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".stock_transfers WHERE id = $1`, [transferId]).catch(() => {});
    }
    if (prodId) {
      await pool.query(`DELETE FROM "${SCHEMA}".inventory_batches WHERE product_id = $1`, [prodId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".ib_product_settings WHERE product_id = $1`, [prodId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".inventory_movements WHERE product_id = $1`, [prodId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".inventory WHERE product_id = $1`, [prodId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".products WHERE id = $1`, [prodId]).catch(() => {});
    }
  }
});
