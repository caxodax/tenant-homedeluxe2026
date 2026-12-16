import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';

test('DAT-01: queryOptionalWithSavepoint rechaza nombres de savepoint inseguros y evita aborto 25P02 ante tablas de plugin ausentes', async () => {
  const { pool, queryOptionalWithSavepoint } = await import('@/lib/db');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "tenant_shopmarket", platform, public, pg_temp`);

    await assert.rejects(
      () => queryOptionalWithSavepoint(client, 'sp; DROP TABLE orders', 'SELECT 1'),
      /Nombre de SAVEPOINT inválido/
    );

    const storeRes = await client.query<{ id: string }>(
      `SELECT id FROM stores WHERE is_active = true LIMIT 1`
    );
    let storeId = storeRes.rows[0]?.id;
    if (!storeId) {
      const createdStore = await client.query<{ id: string }>(
        `INSERT INTO stores (name, code, is_active) VALUES ('Sede DAT01', 'DAT01', true) RETURNING id`
      );
      storeId = createdStore.rows[0].id;
    }

    // Simular tenant con delivery_fleet inactivo (df_dispatch_routes ausente dentro de la misma TX)
    await client.query(`DROP TABLE IF EXISTS df_dispatch_routes CASCADE`);

    const orderInsert = await client.query<{ id: string; order_number: string }>(
      `INSERT INTO orders (order_number, store_id, customer_name, customer_phone, status, delivery_type, total_primary)
       VALUES ($1, $2, 'Cliente DAT01', '04141234567', 'READY_FOR_PICKUP', 'DELIVERY', 25.00)
       RETURNING id, order_number`,
      ['DAT01-TEST-001', storeId]
    );
    const orderId = orderInsert.rows[0].id;

    await client.query(
      `INSERT INTO commercial_documents (
         direction, document_type, store_id, sequence_number, document_number,
         source_order_id, party_name, party_tax_id_number, currency, total_primary
       ) VALUES (
         'SALE', 'INVOICE', $1, 998801, 'FAC-DAT01-001',
         $2, 'Cliente DAT01', 'V-12345678', 'USD', 25.00
       )`,
      [storeId, orderId]
    );

    // 1. Lectura tipo loadFullOrderDetail: query faltante falla aislada en SAVEPOINT -> NO aborta lectura de facturas
    const dispatchRes = await queryOptionalWithSavepoint(
      client,
      'sp_order_dispatch',
      `SELECT * FROM df_dispatch_routes WHERE order_id = $1 LIMIT 1`,
      [orderId]
    );
    assert.equal(dispatchRes, null);

    const docsRes = await queryOptionalWithSavepoint<{ id: string; document_number: string }>(
      client,
      'sp_order_fiscal_docs',
      `SELECT id, document_number FROM commercial_documents WHERE source_order_id = $1`,
      [orderId]
    );
    assert.ok(docsRes !== null);
    assert.equal(docsRes.rows.length, 1);
    assert.equal(docsRes.rows[0].document_number, 'FAC-DAT01-001');

    // 2. Transición PATCH EN_ROUTE -> query faltante df_dispatch_routes -> audit_logs en la misma TX (cero 25P02)
    await client.query(`UPDATE orders SET status = 'EN_ROUTE' WHERE id = $1`, [orderId]);
    const syncEnRoute = await queryOptionalWithSavepoint(
      client,
      'sp_sync_df_route_en_route',
      `UPDATE df_dispatch_routes SET status = 'EN_ROUTE' WHERE order_id = $1`,
      [orderId]
    );
    assert.equal(syncEnRoute, null);
    await client.query(
      `INSERT INTO audit_logs (action, entity, entity_id, new_data)
       VALUES ('ORDER_STATUS_UPDATED', 'order', $1, $2::jsonb)`,
      [orderId, JSON.stringify({ status: 'EN_ROUTE' })]
    );

    // 3. Transición DELIVERED -> query faltante -> audit_logs + lectura final de estado
    await client.query(`UPDATE orders SET status = 'DELIVERED' WHERE id = $1`, [orderId]);
    const syncDelivered = await queryOptionalWithSavepoint(
      client,
      'sp_sync_df_route_delivered',
      `UPDATE df_dispatch_routes SET status = 'COMPLETED' WHERE order_id = $1`,
      [orderId]
    );
    assert.equal(syncDelivered, null);
    await client.query(
      `INSERT INTO audit_logs (action, entity, entity_id, new_data)
       VALUES ('ORDER_STATUS_UPDATED', 'order', $1, $2::jsonb)`,
      [orderId, JSON.stringify({ status: 'DELIVERED' })]
    );

    const finalOrder = await client.query<{ status: string }>(
      `SELECT status FROM orders WHERE id = $1`,
      [orderId]
    );
    const auditCount = await client.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM audit_logs WHERE entity = 'order' AND entity_id = $1`,
      [orderId]
    );
    assert.equal(finalOrder.rows[0]?.status, 'DELIVERED');
    assert.equal(Number(auditCount.rows[0]?.cnt), 2);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    await pool.end();
  }
});
