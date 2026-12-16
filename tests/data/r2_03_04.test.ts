import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-r203-04-test-key';

type ExplainNode = {
  'Node Type'?: string;
  'Index Name'?: string;
  Plans?: ExplainNode[];
};

function collectPlanNodes(node: ExplainNode | undefined, out: Array<{ type: string; index: string }> = []) {
  if (!node) return out;
  if (node['Node Type']) {
    out.push({ type: node['Node Type'], index: node['Index Name'] || '' });
  }
  if (Array.isArray(node.Plans)) {
    for (const child of node.Plans) {
      collectPlanNodes(child, out);
    }
  }
  return out;
}

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('R2-03: índices críticos existen en pg_indexes y EXPLAIN usa Index Scan / Bitmap Index Scan en order_items y payments(PENDING)', async () => {
  const { pool } = await import('@/lib/db');
  const schema = 'tenant_homedeluxe2026';
  const short = 'homedeluxe2026';

  const expectedCoreAndCxp = [
    `idx_${short}_order_items_order`,
    `idx_${short}_order_items_product`,
    `idx_${short}_payments_pending`,
    `idx_${short}_inv_movements_store_prod_date`,
    `idx_${short}_orders_created_id_desc`,
    `idx_${short}_customers_created_desc`,
    `idx_${short}_cd_created_id_desc`,
    `idx_${short}_edi_entity_created`,
    `idx_${short}_cxp_bills_issue_active`,
    `idx_${short}_cxp_payments_paid_at`,
  ];

  const idxRes = await pool.query<{ indexname: string }>(
    `SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname = ANY($2::text[])`,
    [schema, expectedCoreAndCxp]
  );
  const foundSet = new Set(idxRes.rows.map((r) => r.indexname));
  for (const name of expectedCoreAndCxp) {
    assert.ok(foundSet.has(name), `Falta índice crítico ${name} en ${schema}`);
  }

  // Verificar índices Food Service inversos en un esquema que tenga food_service activo
  const fsSchemaRes = await pool.query<{ db_schema_name: string }>(
    `SELECT db_schema_name
     FROM platform.tenants
     WHERE to_regclass(db_schema_name || '.fs_ticket_orders') IS NOT NULL
     ORDER BY created_at ASC
     LIMIT 1`
  );
  const fsSchema = fsSchemaRes.rows[0]?.db_schema_name;
  assert.ok(fsSchema, 'Debe existir al menos 1 esquema con food_service para validar índices FS');
  const fsShort = fsSchema.replace(/^tenant_/, '');
  const expectedFs = [
    `idx_${fsShort}_fs_to_order`,
    `idx_${fsShort}_fs_pg_group`,
    `idx_${fsShort}_fs_gm_product`,
    `idx_${fsShort}_fs_ri_raw_material`,
  ];
  const fsIdxRes = await pool.query<{ indexname: string }>(
    `SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname = ANY($2::text[])`,
    [fsSchema, expectedFs]
  );
  const fsFound = new Set(fsIdxRes.rows.map((r) => r.indexname));
  for (const name of expectedFs) {
    assert.ok(fsFound.has(name), `Falta índice Food Service ${name} en ${fsSchema}`);
  }

  // Verificar EXPLAIN (FORMAT JSON) con Index Scan / Bitmap Index Scan
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${schema}", platform, public, pg_temp`);
    await client.query(`SET LOCAL enable_seqscan = off`);

    const exOrderItems = await client.query<{ 'QUERY PLAN': Array<{ Plan: ExplainNode }> }>(
      `EXPLAIN (FORMAT JSON) SELECT id, product_id, quantity FROM order_items WHERE order_id = $1`,
      [crypto.randomUUID()]
    );
    const oiNodes = collectPlanNodes(exOrderItems.rows[0]['QUERY PLAN'][0].Plan);
    assert.ok(
      oiNodes.some(
        (n) =>
          (n.type === 'Index Scan' || n.type === 'Index Only Scan' || n.type === 'Bitmap Index Scan') &&
          n.index === `idx_${short}_order_items_order`
      ),
      `Se esperaba uso de idx_${short}_order_items_order, plan obtenido: ${JSON.stringify(oiNodes)}`
    );

    const exPendingPay = await client.query<{ 'QUERY PLAN': Array<{ Plan: ExplainNode }> }>(
      `EXPLAIN (FORMAT JSON) SELECT order_id FROM payments WHERE status = 'PENDING' ORDER BY order_id, created_at DESC`
    );
    const payNodes = collectPlanNodes(exPendingPay.rows[0]['QUERY PLAN'][0].Plan);
    assert.ok(
      payNodes.some(
        (n) =>
          (n.type === 'Index Scan' || n.type === 'Index Only Scan' || n.type === 'Bitmap Index Scan') &&
          n.index === `idx_${short}_payments_pending`
      ),
      `Se esperaba uso de idx_${short}_payments_pending, plan obtenido: ${JSON.stringify(payNodes)}`
    );
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test('R2-04 API + BD: retención WITHHOLDING_CERT amortiza cuenta CxC CURRENT, propaga idempotency_key y no duplica en reenvío', async () => {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, hashPassword, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { POST: cxcPayPost } = await import('@/app/api/admin/[slug]/cxc/payments/route');

  const schema = 'tenant_homedeluxe2026';
  const ts = Date.now();
  const idemKey = crypto.randomUUID();
  const certNumber = `RET-R204-${ts}`;

  const storeRes = await pool.query<{ id: string }>(
    `SELECT id FROM "${schema}".stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
  );
  const storeId = storeRes.rows[0]?.id;
  assert.ok(storeId, 'Debe existir sucursal activa');

  const passHash = await hashPassword('OwnerR204!2026');
  const staffRes = await pool.query<{ id: string; email: string; full_name: string }>(
    `INSERT INTO "${schema}".staff_profiles (full_name, email, role, password_hash, assigned_store_id, accessible_store_ids, is_active)
     VALUES ('Owner R204', $1, 'OWNER', $2, $3, ARRAY[$3]::uuid[], true)
     RETURNING id, email, full_name`,
    [`owner-r204-${ts}@test.local`, passHash, storeId]
  );
  const staff = staffRes.rows[0];

  const custRes = await pool.query<{ id: string }>(
    `INSERT INTO "${schema}".customers (name, phone, tax_id_type, tax_id_number)
     VALUES ('Cliente Retención R204', $1, 'J', '312345678')
     RETURNING id`,
    [`0414${String(ts).slice(-7)}`]
  );
  const customerId = custRes.rows[0].id;

  const ordRes = await pool.query<{ id: string }>(
    `INSERT INTO "${schema}".orders (order_number, store_id, customer_id, customer_name, customer_phone, status, subtotal_primary, tax_primary, total_primary)
     VALUES ($1, $2, $3, 'Cliente Retención R204', $4, 'CONFIRMED', 100.00, 16.00, 116.00)
     RETURNING id`,
    [`ORD-R204-${ts}`, storeId, customerId, `0414${String(ts).slice(-7)}`]
  );
  const orderId = ordRes.rows[0].id;

  const uniqueSeq = 900000000 + Math.floor(Math.random() * 90000000);
  const docRes = await pool.query<{ id: string }>(
    `INSERT INTO "${schema}".commercial_documents (
       direction, document_type, store_id, sequence_number, document_number,
       payment_condition, source_order_id, party_id, party_name, party_tax_id_type, party_tax_id_number,
       currency, exchange_rate_applied, subtotal_taxable_primary, line_tax_total_primary,
       total_primary, balance_due_primary, status, issued_by
     ) VALUES (
       'SALE', 'INVOICE', $1, $2, $3,
       'CREDIT', $4, $5, 'Cliente Retención R204', 'J', '312345678',
       'USD', 1.0000, 100.00, 16.00,
       116.00, 116.00, 'ISSUED', $6
     ) RETURNING id`,
    [storeId, uniqueSeq, `FAC-R204-${ts}`, orderId, customerId, staff.id]
  );
  const docId = docRes.rows[0].id;

  const accRes = await pool.query<{ id: string }>(
    `INSERT INTO "${schema}".cxc_accounts (
       account_number, order_id, customer_id, seller_id, account_type, document_type,
       original_amount_primary, original_amount_usd,
       financed_amount_primary, financed_amount_usd,
       balance_primary, balance_usd, term_days, due_date, status, opened_by
     ) VALUES (
       $1, $2, $3, $4, 'DIRECT_CREDIT', 'FISCAL_INVOICE',
       116.00, 116.00,
       116.00, 116.00,
       116.00, 116.00, 15, CURRENT_DATE + 15, 'CURRENT', $4
     ) RETURNING id`,
    [`CXC-R204-${ts}`, orderId, customerId, staff.id]
  );
  const accountId = accRes.rows[0].id;

  const token = createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: staff.id,
    email: staff.email,
    fullName: staff.full_name,
    role: 'OWNER',
    tenantSlug: 'homedeluxe2026',
    schemaName: schema,
    ver: 1,
  });

  try {
    const mkReq = () =>
      new NextRequest('http://localhost/api/admin/homedeluxe2026/cxc/payments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          account_id: accountId,
          amount_primary: 16.0,
          payment_method: 'WITHHOLDING_CERT',
          idempotency_key: idemKey,
          withholding: {
            certificate_number: certNumber,
            document_id: docId,
          },
        }),
      });

    // 1. Primera llamada amortiza cuenta CxC 'CURRENT' de 116 -> 100
    const res1 = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      cxcPayPost(mkReq(), { params: Promise.resolve({ slug: 'homedeluxe2026' }) })
    );
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.balance_before_primary, 116);
    assert.equal(body1.balance_after_primary, 100);

    const dbAcc1 = await pool.query<{ balance_primary: string; total_paid_primary: string; status: string }>(
      `SELECT balance_primary, total_paid_primary, status FROM "${schema}".cxc_accounts WHERE id = $1`,
      [accountId]
    );
    assert.equal(Number(dbAcc1.rows[0]?.balance_primary), 100);
    assert.equal(Number(dbAcc1.rows[0]?.total_paid_primary), 16);
    assert.equal(dbAcc1.rows[0]?.status, 'CURRENT');

    const dbPay1 = await pool.query<{ payment_method: string; amount_primary: string; idempotency_key: string }>(
      `SELECT payment_method, amount_primary, idempotency_key FROM "${schema}".cxc_payments WHERE account_id = $1`,
      [accountId]
    );
    assert.equal(dbPay1.rowCount, 1);
    assert.equal(dbPay1.rows[0]?.payment_method, 'WITHHOLDING_CERT');
    assert.equal(Number(dbPay1.rows[0]?.amount_primary), 16);
    assert.equal(dbPay1.rows[0]?.idempotency_key, `wht:${idemKey}:${accountId}`);

    const dbDoc1 = await pool.query<{ withheld_total_primary: string; balance_due_primary: string }>(
      `SELECT withheld_total_primary, balance_due_primary FROM "${schema}".commercial_documents WHERE id = $1`,
      [docId]
    );
    assert.equal(Number(dbDoc1.rows[0]?.withheld_total_primary), 16);
    assert.equal(Number(dbDoc1.rows[0]?.balance_due_primary), 100);

    // 2. Reenvío con mismo idempotency_key -> idempotent_replay, sin doble descuento ni recibo duplicado
    const res2 = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      cxcPayPost(mkReq(), { params: Promise.resolve({ slug: 'homedeluxe2026' }) })
    );
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.withholding?.idempotent_replay, true);
    assert.equal(body2.balance_after_primary, 100);

    const dbPayCount = await pool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM "${schema}".cxc_payments WHERE account_id = $1`,
      [accountId]
    );
    assert.equal(dbPayCount.rows[0]?.cnt, 1);

    const dbWhtCount = await pool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM "${schema}".tax_withholding_vouchers WHERE idempotency_key = $1`,
      [idemKey]
    );
    assert.equal(dbWhtCount.rows[0]?.cnt, 1);
  } finally {
    await pool.query(`DELETE FROM "${schema}".cxc_payments WHERE account_id = $1`, [accountId]).catch(() => {});
    await pool.query(`DELETE FROM "${schema}".tax_withholding_lines WHERE document_id = $1`, [docId]).catch(() => {});
    await pool.query(`DELETE FROM "${schema}".tax_withholding_vouchers WHERE certificate_number = $1`, [certNumber]).catch(() => {});
    await pool.query(`DELETE FROM "${schema}".cxc_accounts WHERE id = $1`, [accountId]).catch(() => {});
    await pool.query(`DELETE FROM "${schema}".commercial_documents WHERE id = $1`, [docId]).catch(() => {});
    await pool.query(`DELETE FROM "${schema}".payments WHERE order_id = $1`, [orderId]).catch(() => {});
    await pool.query(`DELETE FROM "${schema}".orders WHERE id = $1`, [orderId]).catch(() => {});
    await pool.query(`DELETE FROM "${schema}".customers WHERE id = $1`, [customerId]).catch(() => {});
    await pool.query(`DELETE FROM "${schema}".staff_profiles WHERE id = $1`, [staff.id]).catch(() => {});
  }
});

test('R2-04 SQL: bloquea retención > total documento, > saldo CxC CURRENT, CxP VOID y > saldo CxP (ROLLBACK)', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();
  const schema = 'tenant_homedeluxe2026';

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${schema}", platform, public, pg_temp`);

    const seed = await client.query<{ store_id: string; staff_id: string }>(
      `SELECT s.id AS store_id, sp.id AS staff_id
       FROM stores s CROSS JOIN staff_profiles sp
       WHERE s.is_active = true AND sp.is_active = true
       LIMIT 1`
    );
    const { store_id: storeId, staff_id: staffId } = seed.rows[0];
    assert.ok(storeId && staffId);

    const cust = await client.query<{ id: string }>(
      `INSERT INTO customers (name, phone) VALUES ('Cust SQL R204', '04129998877') RETURNING id`
    );
    const custId = cust.rows[0].id;

    const ord = await client.query<{ id: string }>(
      `INSERT INTO orders (order_number, store_id, customer_id, customer_name, customer_phone, status, subtotal_primary, tax_primary, total_primary)
       VALUES ('ORD-SQL-R204', $1, $2, 'Cust SQL R204', '04129998877', 'CONFIRMED', 100.00, 16.00, 116.00) RETURNING id`,
      [storeId, custId]
    );
    const ordId = ord.rows[0].id;

    const doc = await client.query<{ id: string }>(
      `INSERT INTO commercial_documents (
         direction, document_type, store_id, sequence_number, document_number,
         payment_condition, source_order_id, party_id, party_name, party_tax_id_type, party_tax_id_number,
         currency, exchange_rate_applied, subtotal_taxable_primary, line_tax_total_primary,
         total_primary, balance_due_primary, status, issued_by
       ) VALUES (
         'SALE', 'INVOICE', $1, 987654321, 'FAC-SQL-R204',
         'CREDIT', $2, $3, 'Cust SQL R204', 'J', '300000001',
         'USD', 1.0000, 100.00, 16.00,
         116.00, 116.00, 'ISSUED', $4
       ) RETURNING id`,
      [storeId, ordId, custId, staffId]
    );
    const saleDocId = doc.rows[0].id;

    await client.query(
      `INSERT INTO cxc_accounts (
         account_number, order_id, customer_id, seller_id, account_type, document_type,
         original_amount_primary, original_amount_usd, financed_amount_primary, financed_amount_usd,
         balance_primary, balance_usd, term_days, due_date, status, opened_by
       ) VALUES (
         'CXC-SQL-R204', $1, $2, $3, 'DIRECT_CREDIT', 'FISCAL_INVOICE',
         116.00, 116.00, 116.00, 116.00,
         5.00, 5.00, 15, CURRENT_DATE + 15, 'CURRENT', $3
       )`,
      [ordId, custId, staffId]
    );

    // 1. Retención > total del documento (200 sobre total 116) -> WITHHOLDING_EXCEEDS_DOCUMENT_TOTAL
    await client.query('SAVEPOINT sp_exceed_doc');
    await assert.rejects(
      () =>
        client.query(`SELECT platform.rpc_core_record_withholding($1, $2::jsonb, $3)`, [
          schema,
          JSON.stringify({
            direction: 'INBOUND_SALE',
            certificate_number: 'RET-EXCEED-DOC',
            lines: [
              {
                document_id: saleDocId,
                taxable_base_primary: 200,
                withholding_rate_percent: 100,
              },
            ],
          }),
          staffId,
        ]),
      /WITHHOLDING_EXCEEDS_DOCUMENT_TOTAL/
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_exceed_doc');
    await client.query('RELEASE SAVEPOINT sp_exceed_doc');

    // 2. Retención 16.00 válida contra doc (116) pero > saldo pendiente CxC 'CURRENT' (5.00) -> WITHHOLDING_EXCEEDS_CXC_BALANCE
    await client.query('SAVEPOINT sp_exceed_cxc');
    await assert.rejects(
      () =>
        client.query(`SELECT platform.rpc_core_record_withholding($1, $2::jsonb, $3)`, [
          schema,
          JSON.stringify({
            direction: 'INBOUND_SALE',
            certificate_number: 'RET-EXCEED-CXC',
            lines: [
              {
                document_id: saleDocId,
                taxable_base_primary: 16,
                withholding_rate_percent: 100,
              },
            ],
          }),
          staffId,
        ]),
      /WITHHOLDING_EXCEEDS_CXC_BALANCE/
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_exceed_cxc');
    await client.query('RELEASE SAVEPOINT sp_exceed_cxc');

    // Preparar serie PURCHASE + WITHHOLDING_CERT y proveedor/facturas CxP
    await client.query(
      `INSERT INTO document_series (store_id, channel, document_type, code, prefix, next_number, is_default, is_active)
       VALUES ($1, 'PURCHASE', 'WITHHOLDING_CERT', 'RET-R204', 'RET-', 1, true, true)
       ON CONFLICT (store_id, channel, document_type, code) DO NOTHING`,
      [storeId]
    );
    const sup = await client.query<{ id: string }>(
      `INSERT INTO cxp_suppliers (name, tax_id, phone) VALUES ('Prov R204', 'J-9990001', '04145556677') RETURNING id`
    );
    const supId = sup.rows[0].id;

    const voidBill = await client.query<{ id: string }>(
      `INSERT INTO cxp_bills (internal_number, supplier_id, issue_date, due_date, total_primary, total_usd, balance_primary, balance_usd, status)
       VALUES ('CXP-VOID-R204', $1, CURRENT_DATE, CURRENT_DATE + 15, 116.00, 116.00, 116.00, 116.00, 'VOID') RETURNING id`,
      [supId]
    );
    const voidDoc = await client.query<{ id: string }>(
      `INSERT INTO commercial_documents (
         direction, document_type, store_id, sequence_number, document_number,
         source_cxp_bill_id, party_id, party_name, party_tax_id_type, party_tax_id_number,
         currency, exchange_rate_applied, subtotal_taxable_primary, line_tax_total_primary,
         total_primary, balance_due_primary, status, issued_by
       ) VALUES (
         'PURCHASE', 'INVOICE', $1, 987654322, 'COMP-VOID-R204',
         $2, $3, 'Prov R204', 'J', '9990001',
         'USD', 1.0000, 100.00, 16.00,
         116.00, 116.00, 'ISSUED', $4
       ) RETURNING id`,
      [storeId, voidBill.rows[0].id, supId, staffId]
    );

    // 3. CxP VOID -> CXP_BILL_VOID
    await client.query('SAVEPOINT sp_cxp_void');
    await assert.rejects(
      () =>
        client.query(`SELECT platform.rpc_core_record_withholding($1, $2::jsonb, $3)`, [
          schema,
          JSON.stringify({
            direction: 'OUTBOUND_PURCHASE',
            lines: [
              {
                document_id: voidDoc.rows[0].id,
                taxable_base_primary: 16,
                withholding_rate_percent: 100,
              },
            ],
          }),
          staffId,
        ]),
      /CXP_BILL_VOID/
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_cxp_void');
    await client.query('RELEASE SAVEPOINT sp_cxp_void');

    // 4. CxP balance 5.00 < retención 16.00 -> WITHHOLDING_EXCEEDS_CXP_BALANCE
    const lowBalBill = await client.query<{ id: string }>(
      `INSERT INTO cxp_bills (internal_number, supplier_id, issue_date, due_date, total_primary, total_usd, balance_primary, balance_usd, status)
       VALUES ('CXP-LOW-R204', $1, CURRENT_DATE, CURRENT_DATE + 15, 116.00, 116.00, 5.00, 5.00, 'PARTIAL') RETURNING id`,
      [supId]
    );
    const lowBalDoc = await client.query<{ id: string }>(
      `INSERT INTO commercial_documents (
         direction, document_type, store_id, sequence_number, document_number,
         source_cxp_bill_id, party_id, party_name, party_tax_id_type, party_tax_id_number,
         currency, exchange_rate_applied, subtotal_taxable_primary, line_tax_total_primary,
         total_primary, balance_due_primary, status, issued_by
       ) VALUES (
         'PURCHASE', 'INVOICE', $1, 987654323, 'COMP-LOW-R204',
         $2, $3, 'Prov R204', 'J', '9990001',
         'USD', 1.0000, 100.00, 16.00,
         116.00, 116.00, 'ISSUED', $4
       ) RETURNING id`,
      [storeId, lowBalBill.rows[0].id, supId, staffId]
    );

    await client.query('SAVEPOINT sp_cxp_exceed');
    await assert.rejects(
      () =>
        client.query(`SELECT platform.rpc_core_record_withholding($1, $2::jsonb, $3)`, [
          schema,
          JSON.stringify({
            direction: 'OUTBOUND_PURCHASE',
            lines: [
              {
                document_id: lowBalDoc.rows[0].id,
                taxable_base_primary: 16,
                withholding_rate_percent: 100,
              },
            ],
          }),
          staffId,
        ]),
      /WITHHOLDING_EXCEEDS_CXP_BALANCE/
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_cxp_exceed');
    await client.query('RELEASE SAVEPOINT sp_cxp_exceed');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});
