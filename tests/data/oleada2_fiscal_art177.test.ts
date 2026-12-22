import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-oleada2-test-key';

const TENANT_SLUG = 'homedeluxe2026';
const SCHEMA = 'tenant_homedeluxe2026';

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

function parseZipEntries(zipBuf: Buffer): Map<string, Buffer> {
  assert.equal(zipBuf.subarray(0, 4).toString('binary'), 'PK\x03\x04', 'Firma ZIP PK\\x03\\x04 inválida');
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const method = zipBuf.readUInt16LE(offset + 8);
    const compSize = zipBuf.readUInt32LE(offset + 18);
    const nameLen = zipBuf.readUInt16LE(offset + 26);
    const extraLen = zipBuf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = zipBuf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const dataStart = nameStart + nameLen + extraLen;
    const compressed = zipBuf.subarray(dataStart, dataStart + compSize);
    const data = method === 8 ? zlib.inflateRawSync(compressed) : compressed;
    entries.set(name, data);
    offset = dataStart + compSize;
  }
  return entries;
}

test('ART177-01: rpc_core_inventory_valuation_ledger continuidad Final(M)==Inicial(M+1), drenaje CLI-05 a 0.00, autoconsumo vs mermas y consolidado vs sucursal (ROLLBACK)', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    // Verificar SECURITY INVOKER + privilegios CLI-02 en catálogo PG
    const procRes = await client.query<{
      prosecdef: boolean;
      public_exec: boolean;
      runtime_exec: boolean;
    }>(
      `SELECT p.prosecdef,
              has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
              has_function_privilege('marketos_tenant_runtime', p.oid, 'EXECUTE') AS runtime_exec
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'platform'
         AND p.proname = 'rpc_core_inventory_valuation_ledger'
       LIMIT 1`
    );
    assert.equal(procRes.rowCount, 1);
    assert.equal(procRes.rows[0].prosecdef, false, 'rpc_core_inventory_valuation_ledger debe ser SECURITY INVOKER');
    assert.equal(procRes.rows[0].public_exec, false, 'PUBLIC no debe tener EXECUTE sobre rpc_core_inventory_valuation_ledger');
    assert.equal(procRes.rows[0].runtime_exec, true, 'marketos_tenant_runtime debe tener EXECUTE');

    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${SCHEMA}", platform, public, pg_temp`);

    const ts = Date.now();
    const storeARes = await client.query<{ id: string }>(
      `INSERT INTO stores (name, code, address, timezone, is_active, is_default)
       VALUES ($1, $2, 'Sede A Art177', 'America/Caracas', true, false) RETURNING id`,
      [`Sede A Art177 ${ts}`, `A177-${ts}`]
    );
    const storeBRes = await client.query<{ id: string }>(
      `INSERT INTO stores (name, code, address, timezone, is_active, is_default)
       VALUES ($1, $2, 'Sede B Art177', 'America/Caracas', true, false) RETURNING id`,
      [`Sede B Art177 ${ts}`, `B177-${ts}`]
    );
    const storeA = storeARes.rows[0].id;
    const storeB = storeBRes.rows[0].id;

    // Usar un mes lejano futuro para aislar completamente de datos existentes del tenant
    const periodM1 = '2098-01';
    const periodM2 = '2098-02';

    // Producto 1: Drenaje exacto CLI-05 (3 unidades por 100.00 Bs -> salen 1 + 1 + 1 => cierre exacto 0.00 Bs)
    const prodDrainRes = await client.query<{ id: string; sku: string }>(
      `INSERT INTO products (name, slug, sku, price_primary, cost_price, track_inventory, current_stock, is_active)
       VALUES ($1, $2, $3, 50.00, 3.3333, true, 0.000, true) RETURNING id, sku`,
      [`Prod Drain CLI05 ${ts}`, `prod-drain-${ts}`, `SKU-DRN-${ts}`]
    );
    const prodDrainId = prodDrainRes.rows[0].id;

    // Producto 2: Continuidad M1->M2 + Ventas + Autoconsumo + Merma + Traslado inter-sucursal (LI-02/LI-03)
    const prodFlowRes = await client.query<{ id: string; sku: string }>(
      `INSERT INTO products (name, slug, sku, price_primary, cost_price, track_inventory, current_stock, is_active)
       VALUES ($1, $2, $3, 20.00, 10.0000, true, 0.000, true) RETURNING id, sku`,
      [`Prod Flow Art177 ${ts}`, `prod-flow-${ts}`, `SKU-FLW-${ts}`]
    );
    const prodFlowId = prodFlowRes.rows[0].id;

    // Movimientos en 2098-01 (M1) en America/Caracas:
    // Prod 1 (Drain): compra 3 uds @ cost_pri=1.0000, rate=33.3333 => 3 * 33.3333 = 100.00 Bs exactos; luego salen 1, 1, 1
    await client.query(
      `INSERT INTO inventory_movements
         (store_id, product_id, quantity_change, previous_quantity, new_quantity, movement_type,
          reference_id, notes, unit_cost_primary, exchange_rate_applied, created_at)
       VALUES
         ($1, $2,  3.000, 0.000, 3.000, 'PURCHASE_IN', 'COMP-DRN-1', 'Compra drain', 1.0000, 33.3333, '2098-01-05T14:00:00-04:00'),
         ($1, $2, -1.000, 3.000, 2.000, 'SALE_OUT',    'VTA-DRN-1',  'Venta 1',      NULL,   NULL,    '2098-01-06T14:00:00-04:00'),
         ($1, $2, -1.000, 2.000, 1.000, 'SALE_OUT',    'VTA-DRN-2',  'Venta 2',      NULL,   NULL,    '2098-01-07T14:00:00-04:00'),
         ($1, $2, -1.000, 1.000, 0.000, 'SALE_OUT',    'VTA-DRN-3',  'Venta 3',      NULL,   NULL,    '2098-01-08T14:00:00-04:00')`,
      [storeA, prodDrainId]
    );

    // Prod 2 (Flow) en Store A (2098-01):
    // +10 PURCHASE_IN @ 10.00 USD * 40.00 Bs = 4000.00 Bs (400 Bs/u)
    // -2 SALE_OUT -> 800.00 Bs
    // -1 INTERNAL_USE -> 400.00 Bs (Autoconsumo)
    // -1 SHRINKAGE (con reason_code DAMAGED en stock_shrinkages? o movimiento SHRINKAGE directo) -> 400.00 Bs (Merma)
    // Traslado A -> B de 3 uds (TRANSFER_OUT en A, TRANSFER_IN en B) en 2098-01
    // Saldo fin M1: Store A = 3 uds (1200.00 Bs), Store B = 3 uds (1200.00 Bs), Consolidado = 6 uds (2400.00 Bs)
    const trfNumber = `TRF-A177-${ts}`;
    const trfRes = await client.query<{ id: string }>(
      `INSERT INTO stock_transfers (transfer_number, origin_store_id, destination_store_id, status, exchange_rate_applied)
       VALUES ($1, $2, $3, 'RECEIVED', 40.0000) RETURNING id`,
      [trfNumber, storeA, storeB]
    );
    await client.query(
      `INSERT INTO stock_transfer_items (transfer_id, product_id, quantity_requested, quantity_dispatched, quantity_received, unit_cost_primary, unit_cost_secondary)
       VALUES ($1, $2, 3.000, 3.000, 3.000, 10.00, 400.00)`,
      [trfRes.rows[0].id, prodFlowId]
    );

    await client.query(
      `INSERT INTO inventory_movements
         (store_id, product_id, quantity_change, previous_quantity, new_quantity, movement_type,
          reference_id, notes, unit_cost_primary, exchange_rate_applied, created_at)
       VALUES
         ($1, $3, 10.000, 0.000, 10.000, 'PURCHASE_IN',  'COMP-FLW-1', 'Compra flow', 10.0000, 40.0000, '2098-01-05T12:00:00-04:00'),
         ($1, $3, -2.000, 10.000, 8.000, 'SALE_OUT',     'VTA-FLW-1',  'Venta flow',  NULL,    NULL,    '2098-01-10T12:00:00-04:00'),
         ($1, $3, -1.000,  8.000, 7.000, 'INTERNAL_USE', 'INT-FLW-1',  'Autoconsumo', NULL,    NULL,    '2098-01-11T12:00:00-04:00'),
         ($1, $3, -1.000,  7.000, 6.000, 'SHRINKAGE',    'MRM-FLW-1',  'Merma rota',  NULL,    NULL,    '2098-01-12T12:00:00-04:00'),
         ($1, $3, -3.000,  6.000, 3.000, 'TRANSFER_OUT', $4,           'Salida trf',  10.0000, 40.0000, '2098-01-15T12:00:00-04:00'),
         ($2, $3,  3.000,  0.000, 3.000, 'TRANSFER_IN',  $4,           'Entrada trf', 10.0000, 40.0000, '2098-01-15T13:00:00-04:00')`,
      [storeA, storeB, prodFlowId, trfNumber]
    );

    // En 2098-02 (M2): venta de 1 ud en Store A para forzar aparición en M2 y verificar continuidad Inicial(M2) == Final(M1)
    await client.query(
      `INSERT INTO inventory_movements
         (store_id, product_id, quantity_change, previous_quantity, new_quantity, movement_type,
          reference_id, notes, created_at)
       VALUES
         ($1, $2, -1.000, 3.000, 2.000, 'SALE_OUT', 'VTA-FLW-M2', 'Venta M2', '2098-02-03T10:00:00-04:00')`,
      [storeA, prodFlowId]
    );

    type LedgerLine = {
      product_id: string;
      opening_qty: number;
      opening_unit_cost_sec: number;
      opening_cost_sec: number;
      opening_cost_pri: number;
      purchase_in_qty: number;
      purchase_in_sec: number;
      sale_out_qty: number;
      sale_out_sec: number;
      internal_use_qty: number;
      internal_use_sec: number;
      shrinkage_qty: number;
      shrinkage_sec: number;
      adjustment_qty: number;
      adjustment_sec: number;
      closing_qty: number;
      closing_unit_cost_sec: number;
      closing_cost_sec: number;
      closing_cost_pri: number;
    };
    type LedgerRes = {
      success: boolean;
      period: string;
      is_consolidated: boolean;
      lines: LedgerLine[];
    };

    const m1A = (
      await client.query<{ l: LedgerRes }>(
        `SELECT platform.rpc_core_inventory_valuation_ledger($1, $2, $3::uuid[], false) AS l`,
        [SCHEMA, periodM1, [storeA]]
      )
    ).rows[0].l;
    const m1B = (
      await client.query<{ l: LedgerRes }>(
        `SELECT platform.rpc_core_inventory_valuation_ledger($1, $2, $3::uuid[], false) AS l`,
        [SCHEMA, periodM1, [storeB]]
      )
    ).rows[0].l;
    const m1Cons = (
      await client.query<{ l: LedgerRes }>(
        `SELECT platform.rpc_core_inventory_valuation_ledger($1, $2, $3::uuid[], false) AS l`,
        [SCHEMA, periodM1, [storeA, storeB]]
      )
    ).rows[0].l;
    const m1ConsNull = (
      await client.query<{ l: LedgerRes }>(
        `SELECT platform.rpc_core_inventory_valuation_ledger($1, $2, NULL::uuid[], false) AS l`,
        [SCHEMA, periodM1]
      )
    ).rows[0].l;
    const m2A = (
      await client.query<{ l: LedgerRes }>(
        `SELECT platform.rpc_core_inventory_valuation_ledger($1, $2, $3::uuid[], false) AS l`,
        [SCHEMA, periodM2, [storeA]]
      )
    ).rows[0].l;

    // 1. CLI-05: Drenaje exacto a 0.00 sin centavos huérfanos
    const drainLine = m1A.lines.find((x) => x.product_id === prodDrainId);
    assert.ok(drainLine, 'Prod Drain debe aparecer en M1');
    assert.equal(Number(drainLine.purchase_in_qty), 3);
    assert.equal(Number(drainLine.purchase_in_sec), 100);
    assert.equal(Number(drainLine.sale_out_qty), 3);
    assert.equal(Number(drainLine.sale_out_sec), 100, 'CLI-05: suma de salidas debe drenar exactamente los 100.00 Bs');
    assert.equal(Number(drainLine.closing_qty), 0);
    assert.equal(Number(drainLine.closing_cost_sec), 0, 'CLI-05: closing_cost_sec debe ser 0.00');
    assert.equal(Number(drainLine.closing_cost_pri), 0, 'CLI-05: closing_cost_pri debe ser 0.00');

    // 2. Separación ventas / autoconsumo / mermas en Store A M1
    const flowM1A = m1A.lines.find((x) => x.product_id === prodFlowId)!;
    assert.ok(flowM1A);
    assert.equal(Number(flowM1A.purchase_in_qty), 10);
    assert.equal(Number(flowM1A.purchase_in_sec), 4000);
    assert.equal(Number(flowM1A.sale_out_qty), 2);
    assert.equal(Number(flowM1A.sale_out_sec), 800);
    assert.equal(Number(flowM1A.internal_use_qty), 1);
    assert.equal(Number(flowM1A.internal_use_sec), 400);
    assert.equal(Number(flowM1A.shrinkage_qty), 1);
    assert.equal(Number(flowM1A.shrinkage_sec), 400);
    assert.equal(Number(flowM1A.adjustment_qty), -3, 'Sucursal A debe mostrar salida de traslado -3');
    assert.equal(Number(flowM1A.adjustment_sec), -1200);
    assert.equal(Number(flowM1A.closing_qty), 3);
    assert.equal(Number(flowM1A.closing_cost_sec), 1200);

    // 3. Sucursal B muestra entrada por traslado +3
    const flowM1B = m1B.lines.find((x) => x.product_id === prodFlowId)!;
    assert.ok(flowM1B);
    assert.equal(Number(flowM1B.adjustment_qty), 3, 'Sucursal B debe mostrar entrada de traslado +3');
    assert.equal(Number(flowM1B.adjustment_sec), 1200);
    assert.equal(Number(flowM1B.closing_qty), 3);
    assert.equal(Number(flowM1B.closing_cost_sec), 1200);

    // 4. LI-02 / LI-03: Consolidado (NULL y multi-sucursal [A, B]) excluye traslado interno entre A y B
    assert.equal(m1ConsNull.is_consolidated, true);
    const flowCons = m1Cons.lines.find((x) => x.product_id === prodFlowId)!;
    const flowConsNull = m1ConsNull.lines.find((x) => x.product_id === prodFlowId)!;
    assert.equal(Number(flowCons.adjustment_qty), 0, 'Traslado interno A->B debe netearse en alcance [A, B]');
    assert.equal(Number(flowConsNull.adjustment_qty), 0, 'Traslado interno debe excluirse en consolidado NULL');
    assert.equal(Number(flowCons.closing_qty), Number(flowM1A.closing_qty) + Number(flowM1B.closing_qty));
    assert.equal(Number(flowCons.closing_cost_sec), Number(flowM1A.closing_cost_sec) + Number(flowM1B.closing_cost_sec));

    // 5. Continuidad contable estricta: Final(M1) === Inicial(M2)
    const flowM2A = m2A.lines.find((x) => x.product_id === prodFlowId)!;
    assert.ok(flowM2A);
    assert.equal(Number(flowM2A.opening_qty), Number(flowM1A.closing_qty), 'Final(M).qty === Inicial(M+1).qty');
    assert.equal(Number(flowM2A.opening_cost_sec), Number(flowM1A.closing_cost_sec), 'Final(M).cost_sec === Inicial(M+1).cost_sec');
    assert.equal(Number(flowM2A.opening_unit_cost_sec), Number(flowM1A.closing_unit_cost_sec), 'Final(M).unit_cost_sec === Inicial(M+1).unit_cost_sec');
    assert.equal(Number(flowM2A.opening_cost_pri), Number(flowM1A.closing_cost_pri), 'Final(M).cost_pri === Inicial(M+1).cost_pri');
    assert.equal(Number(flowM2A.closing_qty), 2);
    assert.equal(Number(flowM2A.closing_cost_sec), 800);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test('LI-04: Nota de Crédito sobre factura PURCHASE rebaja inventario y cuarentena con PURCHASE_IN negativo (ROLLBACK)', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${SCHEMA}", platform, public, pg_temp`);

    const ts = Date.now();
    const storeId = (
      await client.query<{ id: string }>(
        `INSERT INTO stores (name, code, address, timezone, is_active, is_default)
         VALUES ($1, $2, 'Sede LI04', 'America/Caracas', true, false) RETURNING id`,
        [`Sede LI04 ${ts}`, `LI04-${ts}`]
      )
    ).rows[0].id;
    const staffId = (
      await client.query<{ id: string }>(`SELECT id FROM staff_profiles WHERE is_active = true LIMIT 1`)
    ).rows[0].id;

    const prodId = (
      await client.query<{ id: string }>(
        `INSERT INTO products (name, slug, sku, price_primary, cost_price, track_inventory, current_stock, is_active)
         VALUES ($1, $2, $3, 30.00, 12.00, true, 0.000, true) RETURNING id`,
        [`Prod LI04 ${ts}`, `prod-li04-${ts}`, `SKU-LI04-${ts}`]
      )
    ).rows[0].id;

    // Stock inicial: 10 disponibles + 5 en cuarentena
    await client.query(
      `INSERT INTO inventory (store_id, product_id, quantity, quarantine_quantity)
       VALUES ($1, $2, 10.000, 5.000)`,
      [storeId, prodId]
    );
    await client.query(
      `INSERT INTO inventory_movements
         (store_id, product_id, quantity_change, previous_quantity, new_quantity, movement_type,
          reference_id, notes, unit_cost_primary, exchange_rate_applied, created_at)
       VALUES ($1, $2, 10.000, 0.000, 10.000, 'PURCHASE_IN', $3, 'Entrada compra LI04', 12.0000, 50.0000, '2098-03-02T10:00:00-04:00')`,
      [storeId, prodId, `COMP-LI04-${ts}`]
    );

    // Emitir factura PURCHASE de 10 unidades @ $12.00 (tasa 50 Bs)
    const issueRes = await client.query<{ res: { document: { id: string } } }>(
      `SELECT platform.rpc_core_issue_document($1, $2::jsonb, $3) AS res`,
      [
        SCHEMA,
        JSON.stringify({
          direction: 'PURCHASE',
          document_type: 'INVOICE',
          store_id: storeId,
          document_number: `FAC-PROV-${ts}`,
          party_name: 'Proveedor LI04 CA',
          party_tax_id_type: 'J',
          party_tax_id_number: '50123456-7',
          exchange_rate_applied: 50.0,
          issue_date: '2098-03-02',
          lines: [
            {
              product_id: prodId,
              description: 'Item Compra LI04',
              quantity: 10,
              unit_price_primary: 12.0,
              is_exempt: true,
            },
          ],
        }),
        staffId,
      ]
    );
    const origDocId = issueRes.rows[0].res.document.id;

    // Obtener id de la línea original para acreditar parcialmente 3 de AVAILABLE y luego 2 de QUARANTINE
    const origLineId = (
      await client.query<{ id: string }>(
        `SELECT id FROM commercial_document_lines WHERE document_id = $1 LIMIT 1`,
        [origDocId]
      )
    ).rows[0].id;

    // 1. NC PURCHASE con restock_mode = 'AVAILABLE' (3 uds)
    const ncAvail = (
      await client.query<{
        res: { document: { id: string; document_number: string; direction: string; stock_effect: string } };
      }>(
        `SELECT platform.rpc_core_issue_credit_note($1, $2::jsonb, $3) AS res`,
        [
          SCHEMA,
          JSON.stringify({
            origin_document_id: origDocId,
            restock_mode: 'AVAILABLE',
            reason_notes: 'Devolución de inventario disponible al proveedor',
            issue_date: '2098-03-05',
            lines: [
              {
                origin_line_id: origLineId,
                product_id: prodId,
                description: 'Item Compra LI04',
                quantity: 3,
                unit_price_primary: 12.0,
                is_exempt: true,
              },
            ],
          }),
          staffId,
        ]
      )
    ).rows[0].res;

    assert.equal(ncAvail.document.direction, 'PURCHASE');
    assert.equal(ncAvail.document.stock_effect, 'OUT');

    const invAfterAvail = (
      await client.query<{ quantity: string; quarantine_quantity: string }>(
        `SELECT quantity, quarantine_quantity FROM inventory WHERE store_id = $1 AND product_id = $2`,
        [storeId, prodId]
      )
    ).rows[0];
    assert.equal(Number(invAfterAvail.quantity), 7, 'inventory.quantity debe rebajar de 10 a 7');
    assert.equal(Number(invAfterAvail.quarantine_quantity), 5);

    const movRes = await client.query<{
      movement_type: string;
      quantity_change: string;
      previous_quantity: string;
      new_quantity: string;
      unit_cost_primary: string;
      exchange_rate_applied: string;
    }>(
      `SELECT movement_type, quantity_change, previous_quantity, new_quantity, unit_cost_primary, exchange_rate_applied
       FROM inventory_movements
       WHERE store_id = $1 AND product_id = $2 AND reference_id = $3`,
      [storeId, prodId, ncAvail.document.document_number]
    );
    assert.equal(movRes.rowCount, 1);
    assert.equal(movRes.rows[0].movement_type, 'PURCHASE_IN');
    assert.equal(Number(movRes.rows[0].quantity_change), -3, 'LI-04: debe insertar PURCHASE_IN con quantity_change negativo');
    assert.equal(Number(movRes.rows[0].previous_quantity), 10);
    assert.equal(Number(movRes.rows[0].new_quantity), 7);
    assert.equal(Number(movRes.rows[0].unit_cost_primary), 12);
    assert.equal(Number(movRes.rows[0].exchange_rate_applied), 50);

    // 2. NC PURCHASE con restock_mode = 'QUARANTINE' (2 uds)
    const ncQuar = (
      await client.query<{
        res: { document: { id: string; stock_effect: string } };
      }>(
        `SELECT platform.rpc_core_issue_credit_note($1, $2::jsonb, $3) AS res`,
        [
          SCHEMA,
          JSON.stringify({
            origin_document_id: origDocId,
            restock_mode: 'QUARANTINE',
            reason_notes: 'Devolución de mercancía dañada en cuarentena',
            issue_date: '2098-03-06',
            lines: [
              {
                origin_line_id: origLineId,
                product_id: prodId,
                description: 'Item Compra LI04',
                quantity: 2,
                unit_price_primary: 12.0,
                is_exempt: true,
              },
            ],
          }),
          staffId,
        ]
      )
    ).rows[0].res;
    assert.equal(ncQuar.document.stock_effect, 'QUARANTINE');

    const invAfterQuar = (
      await client.query<{ quantity: string; quarantine_quantity: string }>(
        `SELECT quantity, quarantine_quantity FROM inventory WHERE store_id = $1 AND product_id = $2`,
        [storeId, prodId]
      )
    ).rows[0];
    assert.equal(Number(invAfterQuar.quantity), 7);
    assert.equal(Number(invAfterQuar.quarantine_quantity), 3, 'quarantine_quantity debe rebajar de 5 a 3');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test('LI-06: rpc_core_receive_transfer en BACKORDER reintegra +v_diff a origen con TRANSFER_IN antes del backorder (ROLLBACK)', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${SCHEMA}", platform, public, pg_temp`);

    const ts = Date.now();
    const originId = (
      await client.query<{ id: string }>(
        `INSERT INTO stores (name, code, address, timezone, is_active, is_default)
         VALUES ($1, $2, 'Origen LI06', 'America/Caracas', true, false) RETURNING id`,
        [`Origen LI06 ${ts}`, `OR06-${ts}`]
      )
    ).rows[0].id;
    const destId = (
      await client.query<{ id: string }>(
        `INSERT INTO stores (name, code, address, timezone, is_active, is_default)
         VALUES ($1, $2, 'Destino LI06', 'America/Caracas', true, false) RETURNING id`,
        [`Destino LI06 ${ts}`, `DS06-${ts}`]
      )
    ).rows[0].id;
    const staffId = (
      await client.query<{ id: string }>(`SELECT id FROM staff_profiles WHERE is_active = true LIMIT 1`)
    ).rows[0].id;

    const prodId = (
      await client.query<{ id: string }>(
        `INSERT INTO products (name, slug, sku, price_primary, cost_price, track_inventory, current_stock, is_active)
         VALUES ($1, $2, $3, 25.00, 14.50, true, 10.000, true) RETURNING id`,
        [`Prod LI06 ${ts}`, `prod-li06-${ts}`, `SKU-LI06-${ts}`]
      )
    ).rows[0].id;

    await client.query(
      `INSERT INTO inventory (store_id, product_id, quantity) VALUES ($1, $2, 10.000)`,
      [originId, prodId]
    );

    const reqRes = (
      await client.query<{ res: { success: boolean; transfer_id: string; transfer_number: string } }>(
        `SELECT platform.rpc_core_request_transfer($1, $2, $3, $4::jsonb, $5, 'Traslado LI06') AS res`,
        [SCHEMA, originId, destId, JSON.stringify([{ product_id: prodId, quantity: 6 }]), staffId]
      )
    ).rows[0].res;
    assert.equal(reqRes.success, true);
    const transferId = reqRes.transfer_id;

    const dispRes = (
      await client.query<{ res: { success: boolean } }>(
        `SELECT platform.rpc_core_dispatch_transfer($1, $2, $3) AS res`,
        [SCHEMA, transferId, staffId]
      )
    ).rows[0].res;
    assert.equal(dispRes.success, true);

    // Origen debe quedar en 4.000 tras despachar 6 de 10
    const origAfterDisp = (
      await client.query<{ quantity: string }>(
        `SELECT quantity FROM inventory WHERE store_id = $1 AND product_id = $2`,
        [originId, prodId]
      )
    ).rows[0];
    assert.equal(Number(origAfterDisp.quantity), 4);

    const itemId = (
      await client.query<{ id: string; unit_cost_primary: string }>(
        `SELECT id, unit_cost_primary FROM stock_transfer_items WHERE transfer_id = $1 LIMIT 1`,
        [transferId]
      )
    ).rows[0].id;

    // Recibir 4 de 6 con resolución BACKORDER (v_diff = 2)
    const recvRes = (
      await client.query<{
        res: {
          success: boolean;
          status: string;
          backorder_transfer?: { success: boolean; transfer_id: string; status: string };
        };
      }>(
        `SELECT platform.rpc_core_receive_transfer($1, $2, $3::jsonb, $4) AS res`,
        [
          SCHEMA,
          transferId,
          JSON.stringify([
            {
              item_id: itemId,
              quantity_received: 4,
              discrepancy_resolution: 'BACKORDER',
              discrepancy_reason: 'Faltaron 2 unidades en camión',
            },
          ]),
          staffId,
        ]
      )
    ).rows[0].res;

    assert.equal(recvRes.success, true);
    assert.equal(recvRes.status, 'RECEIVED_PARTIAL');
    assert.equal(recvRes.backorder_transfer?.success, true);
    assert.equal(recvRes.backorder_transfer?.status, 'REQUESTED');

    // Origen debe haber reintegrado +2 -> 4 + 2 = 6.000; Destino debe tener 4.000
    const origAfterRecv = (
      await client.query<{ quantity: string }>(
        `SELECT quantity FROM inventory WHERE store_id = $1 AND product_id = $2`,
        [originId, prodId]
      )
    ).rows[0];
    const destAfterRecv = (
      await client.query<{ quantity: string; in_transit_quantity: string }>(
        `SELECT quantity, in_transit_quantity FROM inventory WHERE store_id = $1 AND product_id = $2`,
        [destId, prodId]
      )
    ).rows[0];
    assert.equal(Number(origAfterRecv.quantity), 6, 'LI-06: origen debe reintegrar +v_diff (+2) a 6.000');
    assert.equal(Number(destAfterRecv.quantity), 4);
    assert.equal(Number(destAfterRecv.in_transit_quantity), 0);

    // Movimiento compensatorio TRANSFER_IN en origen con costo y tasa originales
    const compMov = await client.query<{
      quantity_change: string;
      unit_cost_primary: string;
      exchange_rate_applied: string;
    }>(
      `SELECT quantity_change, unit_cost_primary, exchange_rate_applied
       FROM inventory_movements
       WHERE store_id = $1 AND product_id = $2 AND movement_type = 'TRANSFER_IN' AND reference_id = $3`,
      [originId, prodId, reqRes.transfer_number]
    );
    assert.equal(compMov.rowCount, 1);
    assert.equal(Number(compMov.rows[0].quantity_change), 2);
    assert.ok(Number(compMov.rows[0].unit_cost_primary) > 0, 'TRANSFER_IN compensatorio debe preservar unit_cost_primary');
    assert.ok(Number(compMov.rows[0].exchange_rate_applied) > 0, 'TRANSFER_IN compensatorio debe preservar exchange_rate_applied');

    // El nuevo backorder debe ser por 2 unidades
    const boItem = (
      await client.query<{ quantity_requested: string }>(
        `SELECT quantity_requested FROM stock_transfer_items WHERE transfer_id = $1`,
        [recvRes.backorder_transfer!.transfer_id]
      )
    ).rows[0];
    assert.equal(Number(boItem.quantity_requested), 2);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test('CLI-06: sanitización CWE-1236 en local-venezuela.ts y xlsx-lite.ts, y firma ZIP PK\\x03\\x04 válida en .xlsx', async () => {
  const { sanitizeCsvCell, generateLedgerCsvFromCommercialDocs, generateInventoryArt177Csv } = await import(
    '@/lib/plugins/local-venezuela'
  );
  const { sanitizeXlsxCellText, buildArt177InventoryXlsx } = await import('@/lib/fiscal/xlsx-lite');

  // 1. CWE-1236 en ambos módulos
  for (const payload of ['=CMD()', '+SUM(1,2)', '-1+1', '@IMPORTXML("x")', '\t=1+1', '  =EVIL()']) {
    const csvOut = sanitizeCsvCell(payload);
    assert.ok(csvOut.startsWith(`"'`), `CSV debe anteponer comilla simple a "${payload}": ${csvOut}`);
    const xlsxOut = sanitizeXlsxCellText(payload);
    assert.ok(xlsxOut.startsWith(`&apos;`), `XLSX XML debe anteponer apóstrofe escapado a "${payload}": ${xlsxOut}`);
  }

  // 2. Verificar CSV SNAT/2026/00093 + Art. 177 CSV
  const salesCsv = generateLedgerCsvFromCommercialDocs({
    direction: 'SALE',
    businessName: '=MALICIOUS()',
    rif: 'J-50123456-7',
    periodLabel: '2026-12',
    docs: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        direction: 'SALE',
        document_type: 'INVOICE',
        document_number: 'FAC-001',
        control_code: '+00-123',
        issue_date: '2026-12-10',
        status: 'ISSUED',
        party_name: '@Client',
        party_tax_id_type: 'J',
        party_tax_id_number: '12345678-9',
        is_contingency: true,
        exchange_rate_applied: 50,
        subtotal_exempt_primary: 10,
        subtotal_taxable_primary: 100,
        line_tax_total_primary: 16,
        payment_surcharge_tax_primary: 3,
        total_primary: 129,
      },
    ],
  });
  assert.match(salesCsv, /SNAT\/2026\/00093/);
  assert.match(salesCsv, /CONTINGENCIA/);
  assert.match(salesCsv, /"'=MALICIOUS\(\)"/);
  assert.match(salesCsv, /"'\+00-123"/);
  assert.match(salesCsv, /"'@Client"/);

  const ledgerMock = {
    success: true,
    period: '2026-12',
    is_consolidated: false,
    store_ids: ['11111111-1111-4111-8111-111111111111'],
    scope_label: 'Sede Principal',
    primary_currency: 'USD',
    secondary_currency: 'VES',
    business_name: '+Empresa Peligrosa',
    tax_id: 'J-50123456-7',
    summary: {
      sku_count: 1,
      opening_qty: 2,
      opening_cost_sec: 100,
      opening_cost_pri: 2,
      purchase_in_qty: 1,
      purchase_in_sec: 50,
      purchase_return_qty: 0,
      purchase_return_sec: 0,
      sale_out_qty: 1,
      sale_out_sec: 50,
      sale_return_qty: 0,
      sale_return_sec: 0,
      internal_use_qty: 0,
      internal_use_sec: 0,
      shrinkage_qty: 0,
      shrinkage_sec: 0,
      adjustment_qty: 0,
      adjustment_sec: 0,
      closing_qty: 2,
      closing_cost_sec: 100,
      closing_cost_pri: 2,
      net_cogs_sec: 50,
    },
    lines: [
      {
        line_no: 1,
        product_id: '22222222-2222-4222-8222-222222222222',
        variant_id: null,
        sku: '=HYPERLINK("http://evil")',
        description: '-Formula Desc',
        category_name: '@Cat',
        opening_qty: 2,
        opening_unit_cost_sec: 50,
        opening_cost_sec: 100,
        purchase_in_qty: 1,
        purchase_in_sec: 50,
        purchase_return_qty: 0,
        purchase_return_sec: 0,
        sale_out_qty: 1,
        sale_out_sec: 50,
        sale_return_qty: 0,
        sale_return_sec: 0,
        internal_use_qty: 0,
        internal_use_sec: 0,
        shrinkage_qty: 0,
        shrinkage_sec: 0,
        adjustment_qty: 0,
        adjustment_sec: 0,
        closing_qty: 2,
        closing_unit_cost_sec: 50,
        closing_cost_sec: 100,
        opening_cost_pri: 2,
        closing_cost_pri: 2,
      },
    ],
  };

  const artCsv = generateInventoryArt177Csv(ledgerMock);
  assert.match(artCsv, /"'=HYPERLINK/);
  assert.match(artCsv, /"'-Formula Desc"/);
  assert.match(artCsv, /"'@Cat"/);

  // 3. XLSX válido con firma ZIP PK\x03\x04 y XML descomprimible sanitizado
  const xlsxBuf = buildArt177InventoryXlsx(ledgerMock);
  const entries = parseZipEntries(xlsxBuf);
  assert.ok(entries.has('[Content_Types].xml'));
  assert.ok(entries.has('xl/workbook.xml'));
  assert.ok(entries.has('xl/styles.xml'));
  assert.ok(entries.has('xl/worksheets/sheet1.xml'));

  const sheetXml = entries.get('xl/worksheets/sheet1.xml')!.toString('utf8');
  assert.match(sheetXml, /ySplit="6"/, 'Fila 6 debe estar congelada');
  assert.match(sheetXml, /&apos;=HYPERLINK/);
  assert.match(sheetXml, /&apos;-Formula Desc/);
  assert.match(sheetXml, /&apos;@Cat/);
  assert.match(sheetXml, /CONTRIBUYENTE: \+Empresa Peligrosa/);
});

test('VE-P0-02, VE-P0-01 y CLI-08: Contingencia Art. 7, Cron EDI Retry y RBAC local-venezuela?format=...', async () => {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, hashPassword, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { invalidateTenantCache } = await import('@/lib/tenant');
  const { registerEdiAdapter } = await import('@/lib/fiscal/edi-dispatcher');
  const { encryptEdiSecret } = await import('@/lib/fiscal/crypto');

  const seriesRoute = await import('@/app/api/tenant/[slug]/fiscal/series/route');
  const docsRoute = await import('@/app/api/tenant/[slug]/fiscal/documents/route');
  const ediRetryRoute = await import('@/app/api/cron/edi-retry/route');
  const localVeRoute = await import('@/app/api/admin/[slug]/plugins/local-venezuela/route');

  const ts = Date.now();
  const tenantRow = (
    await pool.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`, [TENANT_SLUG])
  ).rows[0];
  assert.ok(tenantRow?.id);

  // Asegurar plugin local_venezuela activo durante el test
  const prevLv = await pool.query<{ is_active: boolean }>(
    `SELECT is_active FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'local_venezuela'`,
    [tenantRow.id]
  );
  await pool.query(
    `INSERT INTO platform.tenant_plugins (tenant_id, plugin_id, is_active)
     VALUES ($1, 'local_venezuela', true)
     ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET is_active = true`,
    [tenantRow.id]
  );
  invalidateTenantCache(TENANT_SLUG);

  const createdStaffIds: string[] = [];
  let storeAId: string | null = null;
  let storeBId: string | null = null;
  let contSeriesId: string | null = null;
  let stdSeriesId: string | null = null;
  let contDocId: string | null = null;
  let retryDocId: string | null = null;
  let ediCfgId: string | null = null;
  let ediDispatchId: string | null = null;

  const prevCronSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'oleada2-cron-secret-2026';

  try {
    const storesRes = await pool.query<{ id: string }>(
      `SELECT id FROM "${SCHEMA}".stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
    );
    storeAId = storesRes.rows[0].id;
    storeBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".stores (name, code, address, timezone, is_active, is_default)
         VALUES ($1, $2, 'Sede B OL2', 'America/Caracas', true, false) RETURNING id`,
        [`Sede B OL2 ${ts}`, `SB2-${ts}`]
      )
    ).rows[0].id;

    const passHash = await hashPassword('Oleada2Pass!2026');
    const mkStaff = async (
      tag: string,
      role: string,
      customPerms: string[],
      storeId: string | null
    ): Promise<{ id: string; cookie: string }> => {
      const email = `ol2-${tag}-${ts}@test.local`;
      const row = (
        await pool.query<{ id: string; token_version: number }>(
          `INSERT INTO "${SCHEMA}".staff_profiles
             (full_name, email, password_hash, role, custom_permissions, assigned_store_id, accessible_store_ids, is_active, token_version)
           VALUES ($1, $2, $3, $4, $5::text[], $6, $7::uuid[], true, 1)
           RETURNING id, token_version`,
          [`OL2 ${tag}`, email, passHash, role, customPerms, storeId, storeId ? [storeId] : null]
        )
      ).rows[0];
      createdStaffIds.push(row.id);
      const token = createSignedSessionToken({
        kind: 'tenant_staff',
        staffId: row.id,
        tenantSlug: TENANT_SLUG,
        schemaName: SCHEMA,
        role,
        email,
        fullName: `OL2 ${tag}`,
        ver: row.token_version,
      });
      return { id: row.id, cookie: `${STAFF_SESSION_COOKIE}=${token}` };
    };

    const owner = await mkStaff('owner', 'OWNER', [], null);
    const onlyReports = await mkStaff('reports', 'CASHIER', ['reports'], storeAId);
    const onlyFinance = await mkStaff('finance', 'CASHIER', ['finance'], storeAId);
    const onlySettings = await mkStaff('settings', 'CASHIER', ['settings'], storeAId);
    const noPerms = await mkStaff('noperm', 'CASHIER', [], storeAId);

    const routeParams = { params: Promise.resolve({ slug: TENANT_SLUG }) };

    // -------------------------------------------------------------------------
    // A. VE-P0-02: Contingencia Art. 7
    // -------------------------------------------------------------------------
    const serCreateRes = await withNextRequestCookies(owner.cookie, () =>
      seriesRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${TENANT_SLUG}/fiscal/series`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'UPSERT_SERIES',
            store_id: storeAId,
            channel: 'B2B_ADMIN',
            document_type: 'INVOICE',
            code: `CONT-${String(ts).slice(-5)}`,
            prefix: `CNT-${String(ts).slice(-4)}-`,
            next_number: 1,
            padding: 6,
            emission_mode: 'STANDARD_INTERNAL',
            auth_resolution_number: 'SNAT/CONT/2026/01',
            auth_range_from: 100,
            auth_range_to: 150,
            is_contingency: true,
            is_default: false,
            is_active: true,
          }),
        }),
        routeParams
      )
    );
    assert.equal(serCreateRes.status, 201);
    const serCreateJson = await serCreateRes.json();
    contSeriesId = serCreateJson.series.id;
    assert.equal(serCreateJson.series.is_contingency, true);

    const serListRes = await withNextRequestCookies(owner.cookie, () =>
      seriesRoute.GET(new NextRequest(`http://localhost/api/tenant/${TENANT_SLUG}/fiscal/series`), routeParams)
    );
    assert.equal(serListRes.status, 200);
    const serListJson = await serListRes.json();
    const foundSer = serListJson.series.find((s: { id: string }) => s.id === contSeriesId);
    assert.equal(foundSer?.is_contingency, true);

    // A1. Sin control_code -> rechazo
    const missingCtrlRes = await withNextRequestCookies(owner.cookie, () =>
      docsRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${TENANT_SLUG}/fiscal/documents`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'ISSUE',
            direction: 'SALE',
            document_type: 'INVOICE',
            store_id: storeAId,
            series_id: contSeriesId,
            party_name: 'Cliente Contingencia',
            party_tax_id_type: 'J',
            party_tax_id_number: '50111222-3',
            lines: [{ description: 'Servicio Art 7', quantity: 1, unit_price_primary: 50, tax_rate_percent: 16 }],
          }),
        }),
        routeParams
      )
    );
    assert.equal(missingCtrlRes.status, 400, 'Debe rechazar contingencia sin control_code');

    // A2. control_code fuera de rango autorizado (100..150) -> rechazo
    const outOfRangeRes = await withNextRequestCookies(owner.cookie, () =>
      docsRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${TENANT_SLUG}/fiscal/documents`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'ISSUE',
            direction: 'SALE',
            document_type: 'INVOICE',
            store_id: storeAId,
            series_id: contSeriesId,
            control_code: '00-0000999',
            contingency_reason: 'Falla eléctrica',
            party_name: 'Cliente Contingencia',
            party_tax_id_type: 'J',
            party_tax_id_number: '50111222-3',
            lines: [{ description: 'Servicio Art 7', quantity: 1, unit_price_primary: 50, tax_rate_percent: 16 }],
          }),
        }),
        routeParams
      )
    );
    assert.equal(outOfRangeRes.status, 400, 'Debe rechazar control_code fuera de auth_range_from..auth_range_to');

    // A3. Emisión válida dentro de rango (125)
    const issueOkRes = await withNextRequestCookies(owner.cookie, () =>
      docsRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${TENANT_SLUG}/fiscal/documents`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'ISSUE',
            direction: 'SALE',
            document_type: 'INVOICE',
            store_id: storeAId,
            series_id: contSeriesId,
            control_code: '00-0000125',
            contingency_reason: 'Corte eléctrico general Art. 7',
            party_name: 'Cliente Contingencia',
            party_tax_id_type: 'J',
            party_tax_id_number: '50111222-3',
            lines: [{ description: 'Servicio Art 7', quantity: 1, unit_price_primary: 50, tax_rate_percent: 16 }],
          }),
        }),
        routeParams
      )
    );
    assert.equal(issueOkRes.status, 201);
    const issueOkJson = await issueOkRes.json();
    contDocId = issueOkJson.document.id;
    assert.equal(issueOkJson.document.is_contingency, true);
    assert.equal(issueOkJson.document.control_code, '00-0000125');
    assert.equal(issueOkJson.document.contingency_reported_at, null);

    // A4. Listado pendiente (?contingency_pending=true)
    const pendingRes = await withNextRequestCookies(owner.cookie, () =>
      docsRoute.GET(
        new NextRequest(`http://localhost/api/tenant/${TENANT_SLUG}/fiscal/documents?contingency_pending=true&limit=50`),
        routeParams
      )
    );
    assert.equal(pendingRes.status, 200);
    const pendingJson = await pendingRes.json();
    assert.ok(
      pendingJson.documents.some((d: { id: string }) => d.id === contDocId),
      'Documento de contingencia recién emitido debe aparecer en ?contingency_pending=true'
    );

    // A5. Marcar remitido (MARK_CONTINGENCY_REPORTED)
    const markRes = await withNextRequestCookies(owner.cookie, () =>
      docsRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${TENANT_SLUG}/fiscal/documents`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'MARK_CONTINGENCY_REPORTED',
            document_id: contDocId,
          }),
        }),
        routeParams
      )
    );
    assert.equal(markRes.status, 200);
    const markJson = await markRes.json();
    assert.equal(markJson.success, true);
    assert.equal(markJson.updated_count, 1);
    assert.ok(markJson.document.contingency_reported_at);

    const pendingAfterRes = await withNextRequestCookies(owner.cookie, () =>
      docsRoute.GET(
        new NextRequest(`http://localhost/api/tenant/${TENANT_SLUG}/fiscal/documents?contingency_pending=true&limit=50`),
        routeParams
      )
    );
    const pendingAfterJson = await pendingAfterRes.json();
    assert.equal(
      pendingAfterJson.documents.some((d: { id: string }) => d.id === contDocId),
      false,
      'Documento remitido ya no debe aparecer en ?contingency_pending=true'
    );

    // -------------------------------------------------------------------------
    // B. VE-P0-01: Cron /api/cron/edi-retry
    // -------------------------------------------------------------------------
    const unauthCron = await ediRetryRoute.GET(
      new NextRequest('http://localhost/api/cron/edi-retry', {
        headers: { authorization: 'Bearer wrong-secret-000000' },
      })
    );
    assert.equal(unauthCron.status, 401);

    const testProviderCode = `test_ol2_edi_${ts}`;
    registerEdiAdapter({
      providerCode: testProviderCode,
      async submitDocument() {
        return {
          outcome: 'ACCEPTED',
          httpStatus: 200,
          externalUuid: crypto.randomUUID(),
          assignedControlCode: `CTRL-EDI-${String(ts).slice(-5)}`,
          qrVerificationUrl: `https://verify.test/${ts}`,
        };
      },
      async cancelDocument() {
        return { cancelled: true };
      },
      async queryStatus() {
        return { status: 'ACCEPTED', assignedControlCode: `CTRL-EDI-${String(ts).slice(-5)}` };
      },
    });

    ediCfgId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".edi_provider_configs
           (provider_code, environment, base_url, api_token_encrypted, is_active)
         VALUES ($1, 'SANDBOX', 'https://edi.test.invalid', $2, true)
         RETURNING id`,
        [testProviderCode, encryptEdiSecret('dummy-token-ol2')]
      )
    ).rows[0].id;

    stdSeriesId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".document_series
           (store_id, channel, document_type, code, prefix, next_number, padding, emission_mode, edi_provider_code, is_default, is_active)
         VALUES ($1, 'B2B_ADMIN', 'INVOICE', $2, $3, 1, 6, 'STANDARD_INTERNAL', $4, false, true)
         RETURNING id`,
        [storeAId, `EDI-${String(ts).slice(-5)}`, `ED-${String(ts).slice(-4)}-`, testProviderCode]
      )
    ).rows[0].id;

    const retryDocRes = await pool.query<{ res: { document: { id: string } } }>(
      `SELECT platform.rpc_core_issue_document($1, $2::jsonb, $3) AS res`,
      [
        SCHEMA,
        JSON.stringify({
          direction: 'SALE',
          document_type: 'INVOICE',
          store_id: storeAId,
          series_id: stdSeriesId,
          party_name: 'Cliente EDI Retry',
          party_tax_id_type: 'J',
          party_tax_id_number: '50999888-1',
          lines: [{ description: 'Item EDI', quantity: 1, unit_price_primary: 10, is_exempt: true }],
        }),
        owner.id,
      ]
    );
    retryDocId = retryDocRes.rows[0].res.document.id;

    await pool.query(`UPDATE "${SCHEMA}".commercial_documents SET edi_status = 'PENDING_SEND' WHERE id = $1`, [
      retryDocId,
    ]);
    ediDispatchId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".edi_dispatches
           (entity_type, entity_id, provider_code, action, status, attempt_count, next_retry_at)
         VALUES ('DOCUMENT', $1, $2, 'ISSUE', 'ERROR_RETRYABLE', 1, now() - interval '1 minute')
         RETURNING id`,
        [retryDocId, testProviderCode]
      )
    ).rows[0].id;

    const futureDispatchId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".edi_dispatches
           (entity_type, entity_id, provider_code, action, status, attempt_count, next_retry_at)
         VALUES ('DOCUMENT', $1, $2, 'VOID', 'ERROR_RETRYABLE', 1, now() + interval '10 minutes')
         RETURNING id`,
        [retryDocId, testProviderCode]
      )
    ).rows[0].id;

    try {
      const cronRes = await ediRetryRoute.POST(
        new NextRequest('http://localhost/api/cron/edi-retry', {
          method: 'POST',
          headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
        })
      );
      assert.equal(cronRes.status, 200);
      const cronJson = await cronRes.json();
      assert.ok(cronJson.tenantsChecked >= 1);
      const matchedRetry = cronJson.results.find((r: { dispatchId: string }) => r.dispatchId === ediDispatchId);
      assert.ok(matchedRetry, 'edi-retry debe procesar el dispatch ERROR_RETRYABLE vencido');
      assert.equal(matchedRetry.status, 'ACCEPTED');
      assert.equal(
        cronJson.results.some((r: { dispatchId: string }) => r.dispatchId === futureDispatchId),
        false,
        'edi-retry NO debe procesar dispatches con next_retry_at en el futuro'
      );
    } finally {
      await pool.query(`DELETE FROM "${SCHEMA}".edi_dispatches WHERE id = $1`, [futureDispatchId]).catch(() => {});
    }

    const dispAfter = (
      await pool.query<{ status: string; assigned_control_code: string }>(
        `SELECT status, assigned_control_code FROM "${SCHEMA}".edi_dispatches WHERE id = $1`,
        [ediDispatchId]
      )
    ).rows[0];
    assert.equal(dispAfter.status, 'ACCEPTED');
    assert.equal(dispAfter.assigned_control_code, `CTRL-EDI-${String(ts).slice(-5)}`);
    const docAfter = (
      await pool.query<{ edi_status: string; control_code: string }>(
        `SELECT edi_status, control_code FROM "${SCHEMA}".commercial_documents WHERE id = $1`,
        [retryDocId]
      )
    ).rows[0];
    assert.equal(docAfter.edi_status, 'ACCEPTED');
    assert.equal(docAfter.control_code, `CTRL-EDI-${String(ts).slice(-5)}`);

    // -------------------------------------------------------------------------
    // C. CLI-08: RBAC de local-venezuela?format=... vs sin format
    // -------------------------------------------------------------------------
    const callLv = (cookie: string, query: string) =>
      withNextRequestCookies(cookie, () =>
        localVeRoute.GET(
          new NextRequest(`http://localhost/api/admin/${TENANT_SLUG}/plugins/local-venezuela${query}`),
          routeParams
        )
      );

    // 1. Con format=art177_xlsx permite reports, finance y settings; bloquea 403 sin permiso
    const repXlsx = await callLv(onlyReports.cookie, `?format=art177_xlsx&period=2098-01&store_id=${storeAId}`);
    assert.equal(repXlsx.status, 200, 'Staff con permiso reports debe descargar art177_xlsx');
    assert.equal(
      repXlsx.headers.get('content-type'),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    const repXlsxBuf = Buffer.from(await repXlsx.arrayBuffer());
    assert.equal(repXlsxBuf.subarray(0, 4).toString('binary'), 'PK\x03\x04');

    const finCsv = await callLv(onlyFinance.cookie, `?format=art177_csv&period=2098-01&store_id=${storeAId}`);
    assert.equal(finCsv.status, 200, 'Staff con permiso finance debe descargar art177_csv');
    const finCsvBody = await finCsv.text();
    assert.match(finCsvBody, /ART\. 177 REGLAMENTO LISLR/);

    const setCsv = await callLv(onlySettings.cookie, `?format=sales_csv&period=2026-12&store_id=${storeAId}`);
    assert.equal(setCsv.status, 200, 'Staff con permiso settings debe descargar sales_csv');

    const noPermXlsx = await callLv(noPerms.cookie, `?format=art177_xlsx&period=2098-01&store_id=${storeAId}`);
    assert.equal(noPermXlsx.status, 403, 'Staff sin reports/finance/settings debe recibir 403');

    // 2. Staff restringido a storeA no puede pedir store_id=ALL
    const restrictedAll = await callLv(onlyReports.cookie, `?format=art177_xlsx&period=2098-01&store_id=ALL`);
    assert.equal(restrictedAll.status, 403, 'Staff no-global no puede exportar consolidado store_id=ALL');

    // 3. Sin ?format=..., preserva permiso estricto 'settings'
    assert.equal((await callLv(onlyReports.cookie, '')).status, 403, 'Sin format, reports-only debe dar 403');
    assert.equal((await callLv(onlyFinance.cookie, '')).status, 403, 'Sin format, finance-only debe dar 403');
    assert.equal((await callLv(onlySettings.cookie, '')).status, 200, 'Sin format, settings debe dar 200');
  } finally {
    process.env.CRON_SECRET = prevCronSecret;
    if (ediDispatchId) {
      await pool.query(`DELETE FROM "${SCHEMA}".edi_dispatches WHERE id = $1`, [ediDispatchId]).catch(() => {});
    }
    if (contDocId || retryDocId) {
      const docIds = [contDocId, retryDocId].filter(Boolean);
      await pool.query(`DELETE FROM "${SCHEMA}".commercial_document_lines WHERE document_id = ANY($1::uuid[])`, [docIds]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".commercial_documents WHERE id = ANY($1::uuid[])`, [docIds]).catch(() => {});
    }
    if (contSeriesId || stdSeriesId) {
      const sIds = [contSeriesId, stdSeriesId].filter(Boolean);
      await pool.query(`DELETE FROM "${SCHEMA}".document_series WHERE id = ANY($1::uuid[])`, [sIds]).catch(() => {});
    }
    if (ediCfgId) {
      await pool.query(`DELETE FROM "${SCHEMA}".edi_provider_configs WHERE id = $1`, [ediCfgId]).catch(() => {});
    }
    if (createdStaffIds.length > 0) {
      await pool.query(`DELETE FROM "${SCHEMA}".staff_profiles WHERE id = ANY($1::uuid[])`, [createdStaffIds]).catch(() => {});
    }
    if (storeBId) {
      await pool.query(`DELETE FROM "${SCHEMA}".stores WHERE id = $1`, [storeBId]).catch(() => {});
    }
    if ((prevLv.rowCount || 0) === 0) {
      await pool.query(`DELETE FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'local_venezuela'`, [tenantRow.id]).catch(() => {});
    } else if (!prevLv.rows[0].is_active) {
      await pool.query(`UPDATE platform.tenant_plugins SET is_active = false WHERE tenant_id = $1 AND plugin_id = 'local_venezuela'`, [tenantRow.id]).catch(() => {});
    }
    invalidateTenantCache(TENANT_SLUG);
  }
});
