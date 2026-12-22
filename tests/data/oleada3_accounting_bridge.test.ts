import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-oleada3-test-key';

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

test('OLEADA3-01: Diferencial cambiario realizado en CxC (VES y USD) y CxP + Puente Contable balanceado (ROLLBACK)', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    // Verificar privilegios SECURITY INVOKER de rpc_core_accounting_bridge_entries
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
         AND p.proname = 'rpc_core_accounting_bridge_entries'
       LIMIT 1`
    );
    assert.equal(procRes.rowCount, 1);
    assert.equal(procRes.rows[0].prosecdef, false, 'rpc_core_accounting_bridge_entries debe ser SECURITY INVOKER');
    assert.equal(procRes.rows[0].public_exec, false, 'PUBLIC no debe tener EXECUTE');
    assert.equal(procRes.rows[0].runtime_exec, true, 'marketos_tenant_runtime debe tener EXECUTE');

    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${SCHEMA}", platform, public, pg_temp`);

    const ts = Date.now();
    const storeRes = await client.query<{ id: string }>(
      `INSERT INTO stores (name, code, address, timezone, is_active, is_default)
       VALUES ($1, $2, 'Sede Test FX', 'America/Caracas', true, false) RETURNING id`,
      [`Sede FX ${ts}`, `SFX-${ts}`]
    );
    const storeId = storeRes.rows[0].id;

    // 1. CxC: Venta origen con tasa 36.00; cobro $100 en VES a tasa 40.00 => ganancia +400.00 Bs
    const custRes = await client.query<{ id: string }>(
      `INSERT INTO customers (name, phone) VALUES ($1, $2) RETURNING id`,
      [`Cliente FX ${ts}`, `0414${String(ts).slice(-7)}`]
    );
    const customerId = custRes.rows[0].id;

    const orderRes = await client.query<{ id: string }>(
      `INSERT INTO orders (order_number, store_id, customer_id, customer_name, customer_phone, total_primary, exchange_rate_applied)
       VALUES ($1, $2, $3, $4, $5, 200.00, 36.0000) RETURNING id`,
      [`ORD-FX-${ts}`, storeId, customerId, `Cliente FX ${ts}`, `0414${String(ts).slice(-7)}`]
    );
    const orderId = orderRes.rows[0].id;

    const cxcRes = await client.query<{ id: string }>(
      `INSERT INTO cxc_accounts (
         account_number, order_id, customer_id,
         original_amount_usd, original_amount_primary,
         financed_amount_usd, financed_amount_primary,
         balance_usd, balance_primary,
         due_date, term_days, status
       ) VALUES ($1, $2, $3, 200.00, 200.00, 200.00, 200.00, 200.00, 200.00, CURRENT_DATE + 15, 15, 'CURRENT')
       RETURNING id`,
      [`CXC-FX-${ts}`, orderId, customerId]
    );
    const cxcId = cxcRes.rows[0].id;

    const cxcVesRes = await client.query<{ res: Record<string, unknown> }>(
      `SELECT platform.rpc_cxc_record_payment($1, $2::jsonb, NULL) AS res`,
      [
        SCHEMA,
        JSON.stringify({
          account_id: cxcId,
          amount_primary: 100.0,
          amount_original: 4000.0,
          currency: 'VES',
          exchange_rate_applied: 40.0,
          payment_method: 'PAGO_MOVIL',
          reference: `PM-FX-${ts}`,
          idempotency_key: `cxc-fx-ves-${ts}`,
        }),
      ]
    );
    assert.equal(cxcVesRes.rows[0].res.success, true);
    assert.equal(Number(cxcVesRes.rows[0].res.origin_exchange_rate), 36);
    assert.equal(Number(cxcVesRes.rows[0].res.fx_gain_loss_secondary), 400);

    // Cobro en USD sobre la misma CxC => FX = 0.00
    const cxcUsdRes = await client.query<{ res: Record<string, unknown> }>(
      `SELECT platform.rpc_cxc_record_payment($1, $2::jsonb, NULL) AS res`,
      [
        SCHEMA,
        JSON.stringify({
          account_id: cxcId,
          amount_primary: 50.0,
          currency: 'USD',
          exchange_rate_applied: 42.0,
          payment_method: 'ZELLE',
          reference: `ZL-FX-${ts}`,
          idempotency_key: `cxc-fx-usd-${ts}`,
        }),
      ]
    );
    assert.equal(cxcUsdRes.rows[0].res.success, true);
    assert.equal(Number(cxcUsdRes.rows[0].res.fx_gain_loss_secondary), 0);

    // 2. CxP: Factura origen con tasa 36.00 (vía exchange_rate_history en fecha lejana 2097-05-10)
    // Pago $100 en VES a tasa 41.00 => (36 - 41) * 100 = -500.00 Bs (pérdida cambiaria para el pagador si subió la tasa)
    // Nota: usar 2097-05 para aislar totalmente el período del puente contable si hace falta
    const supRes = await client.query<{ id: string }>(
      `INSERT INTO cxp_suppliers (name) VALUES ($1) RETURNING id`,
      [`Proveedor FX ${ts}`]
    );
    const supId = supRes.rows[0].id;

    const accVesRes = await client.query<{ id: string }>(
      `INSERT INTO cxp_payment_accounts (name, type, currency, is_active, is_default, track_running_balance, current_balance_original, current_balance_primary)
       VALUES ($1, 'BANK', 'VES', true, false, false, 0.00, 0.00) RETURNING id`,
      [`Banco VES Test ${ts}`]
    );
    const accVesId = accVesRes.rows[0].id;

    await client.query(
      `INSERT INTO exchange_rate_history (date_rate, rate_ves_usd, source)
       VALUES ('2097-05-10', 36.0000, 'TEST_OL3')
       ON CONFLICT (date_rate) DO UPDATE SET rate_ves_usd = EXCLUDED.rate_ves_usd`
    );
    const docDateRes = await client.query<{ rate_ves_usd: string }>(
      `SELECT rate_ves_usd FROM exchange_rate_history WHERE date_rate <= '2097-05-10' ORDER BY date_rate DESC LIMIT 1`
    );
    const expectedCxpOriginRate = Number(docDateRes.rows[0].rate_ves_usd);

    const billRes = await client.query<{ id: string }>(
      `INSERT INTO cxp_bills (
         internal_number, supplier_id, issue_date, due_date,
         total_usd, balance_usd, total_primary, balance_primary, status
       ) VALUES ($1, $2, '2097-05-10', '2097-06-10', 100.00, 100.00, 100.00, 100.00, 'OPEN')
       RETURNING id`,
      [`CXP-FX-${ts}`, supId]
    );
    const billId = billRes.rows[0].id;

    const cxpPayRes = await client.query<{ res: Record<string, unknown> }>(
      `SELECT platform.rpc_cxp_pay_bill(
         $1, $2::uuid, $3::uuid, 100.00, 'VES', 41.0000, NULL, NULL,
         'Pago prueba FX', NULL, 4100.00, $4
       ) AS res`,
      [SCHEMA, billId, accVesId, `cxp-fx-ves-${ts}`]
    );
    assert.equal(cxpPayRes.rows[0].res.success, true);
    assert.equal(Number(cxpPayRes.rows[0].res.origin_exchange_rate), expectedCxpOriginRate);
    const expectedCxpFx = Number(((expectedCxpOriginRate - 41.0) * 100.0).toFixed(2));
    assert.equal(Number(cxpPayRes.rows[0].res.fx_gain_loss_secondary), expectedCxpFx);

    // Confirmar columnas persistidas
    const cxcRow = await client.query<{ origin_exchange_rate: string; fx_gain_loss_secondary: string }>(
      `SELECT origin_exchange_rate, fx_gain_loss_secondary FROM cxc_payments WHERE idempotency_key = $1`,
      [`cxc-fx-ves-${ts}`]
    );
    assert.equal(Number(cxcRow.rows[0].origin_exchange_rate), 36);
    assert.equal(Number(cxcRow.rows[0].fx_gain_loss_secondary), 400);

    const cxpRow = await client.query<{ origin_exchange_rate: string; fx_gain_loss_secondary: string }>(
      `SELECT origin_exchange_rate, fx_gain_loss_secondary FROM cxp_payments WHERE idempotency_key = $1`,
      [`cxp-fx-ves-${ts}`]
    );
    assert.equal(Number(cxpRow.rows[0].origin_exchange_rate), expectedCxpOriginRate);
    assert.equal(Number(cxpRow.rows[0].fx_gain_loss_secondary), expectedCxpFx);

    // 3. Ejecutar puente contable sobre el mes actual (donde cxc_payments y cxp_payments se registraron con created_at = now())
    const todayPeriodRes = await client.query<{ period: string }>(
      `SELECT to_char(CURRENT_DATE, 'YYYY-MM') AS period`
    );
    const period = todayPeriodRes.rows[0].period;

    const bridgeRes = await client.query<{
      res: {
        success: boolean;
        period: string;
        totals: {
          total_debit: number;
          total_credit: number;
          is_balanced: boolean;
          entry_count: number;
          fx_gain: number;
          fx_loss: number;
          fx_net: number;
        };
        entries: Array<{
          date: string;
          voucher: string;
          account_code: string;
          account_name: string;
          description: string;
          debit: number;
          credit: number;
          reference: string;
        }>;
        fx_details: Array<{
          source: string;
          reference: string;
          kind: string;
          fx_gain_loss_secondary: number;
        }>;
      };
    }>(`SELECT platform.rpc_core_accounting_bridge_entries($1, $2, NULL) AS res`, [SCHEMA, period]);

    const bridge = bridgeRes.rows[0].res;
    assert.equal(bridge.success, true);
    assert.equal(bridge.totals.is_balanced, true, `Puente debe estar cuadrado (debit=${bridge.totals.total_debit}, credit=${bridge.totals.total_credit})`);
    assert.equal(
      Number(bridge.totals.total_debit.toFixed(2)),
      Number(bridge.totals.total_credit.toFixed(2)),
      'Debe total debe ser igual a Haber total'
    );
    assert.ok(bridge.entries.length >= 2, 'Debe emitir asientos de diferencial cambiario');
    assert.ok(bridge.fx_details.length >= 2, 'Debe incluir detalle FX de CxC y CxP');

    // Verificar separación GANANCIA y PERDIDA (sin netear)
    const hasGain = bridge.fx_details.some((d) => d.kind === 'GANANCIA' && d.fx_gain_loss_secondary >= 400);
    const hasLoss = bridge.fx_details.some((d) =>
      expectedCxpFx < 0 ? d.kind === 'PERDIDA' : d.kind === 'GANANCIA'
    );
    assert.equal(hasGain, true, 'Debe registrar GANANCIA >= 400.00 de CxC');
    assert.equal(hasLoss, true, 'Debe registrar la contraparte FX de CxP');
    if (expectedCxpFx < 0) {
      assert.ok(bridge.totals.fx_gain >= 400, 'fx_gain no debe netearse con fx_loss');
      assert.ok(bridge.totals.fx_loss >= Math.abs(expectedCxpFx), 'fx_loss debe acumularse separado');
    }

    await client.query('ROLLBACK');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
});

test('OLEADA3-02: Exportadores buildAccountingBridgeXlsx, generateAccountingBridgeCsv y generateFxVarianceCsv (CWE-1236)', async () => {
  const {
    generateAccountingBridgeCsv,
    generateFxVarianceCsv,
  } = await import('@/lib/plugins/local-venezuela');
  const { buildAccountingBridgeXlsx } = await import('@/lib/fiscal/xlsx-lite');

  const sample = {
    success: true,
    period: '2026-12',
    currency: 'VES',
    business_name: '=CMD|"/C calc"!A0',
    tax_id: 'J-12345678-9',
    totals: {
      total_debit: 1000.0,
      total_credit: 1000.0,
      is_balanced: true,
      entry_count: 2,
      fx_gain: 400.0,
      fx_loss: 0.0,
      fx_net: 400.0,
    },
    entries: [
      {
        date: '2026-12-19',
        voucher: '202612-05',
        account_code: '1.1.01.02',
        account_name: 'Bancos / Diferencial',
        description: '=SUM(1+1) Ganancia cambiaria',
        debit: 1000.0,
        credit: 0.0,
        reference: 'PM-001',
      },
      {
        date: '2026-12-19',
        voucher: '202612-05',
        account_code: '4.2.01.01',
        account_name: 'Ganancia en Cambio',
        description: 'Cobro CxC',
        debit: 0.0,
        credit: 1000.0,
        reference: 'PM-001',
      },
    ],
    fx_details: [
      {
        date: '2026-12-19',
        source: 'CXC' as const,
        reference: '=EVIL',
        currency: 'VES',
        amount_primary: 100.0,
        origin_rate: 36.0,
        payment_rate: 40.0,
        fx_gain_loss_secondary: 400.0,
        kind: 'GANANCIA' as const,
      },
    ],
  };

  // XLSX válido con firma ZIP PK\x03\x04 y hoja "Asientos VEN-NIF"
  const xlsxBuf = buildAccountingBridgeXlsx(sample);
  const zipEntries = parseZipEntries(xlsxBuf);
  assert.ok(zipEntries.has('xl/workbook.xml'), 'Debe contener xl/workbook.xml');
  assert.ok(zipEntries.has('xl/worksheets/sheet1.xml'), 'Debe contener sheet1.xml');
  const wbXml = zipEntries.get('xl/workbook.xml')!.toString('utf8');
  assert.ok(wbXml.includes('Asientos VEN-NIF'), 'La hoja debe llamarse "Asientos VEN-NIF"');

  // CSV Universal con encabezados exactos y sanitización CWE-1236
  const csv = generateAccountingBridgeCsv(sample);
  assert.ok(csv.startsWith('\uFEFF'), 'Debe incluir BOM UTF-8');
  assert.ok(
    csv.includes('Fecha,Comprobante,Cuenta,Nombre Cuenta,Descripción,Debe,Haber,Referencia'),
    'Encabezados CSV Universal deben coincidir exactamente'
  );
  assert.ok(csv.includes('"\'=CMD'), 'Celda que inicia con = debe escaparse con apóstrofo (CWE-1236)');
  assert.ok(csv.includes('"\'=SUM(1+1) Ganancia cambiaria"'), 'Descripción peligrosa debe sanitizarse');

  // CSV de Diferencial Cambiario con CWE-1236
  const fxCsv = generateFxVarianceCsv(sample);
  assert.ok(fxCsv.includes('"\'=EVIL"'), 'Referencia FX peligrosa debe sanitizarse (CWE-1236)');
  assert.ok(fxCsv.includes('Ganancia: 400.00'), 'Debe resumir ganancia FX');
});

test('OLEADA3-03: Rol ACCOUNTANT RBAC, exclusión de max_staff y guards HTTP (GET permitido, POST/PUT 403)', async () => {
  const { pool } = await import('@/lib/db');
  const { hasPermission, getDefaultLandingPath } = await import('@/lib/auth/rbac');
  const { assertTenantPlanQuota } = await import('@/lib/auth/tenant-guard');
  const { createSignedSessionToken, hashPassword, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');

  // 1. Unit assertions RBAC
  assert.equal(hasPermission('ACCOUNTANT', 'reports'), true);
  assert.equal(hasPermission('ACCOUNTANT', 'finance'), false);
  assert.equal(hasPermission('ACCOUNTANT', 'settings'), false);
  assert.equal(hasPermission('ACCOUNTANT', 'staff'), false);
  assert.equal(getDefaultLandingPath('demo', 'ACCOUNTANT'), '/t/demo/admin/billing');

  const client = await pool.connect();
  const ts = Date.now();
  const accountantEmail = `ol3-acc-${ts}@test.local`;
  let tenantId = '';
  let accountantId = '';

  try {
    const tRes = await client.query<{ id: string }>(
      `SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`,
      [TENANT_SLUG]
    );
    tenantId = tRes.rows[0].id;

    // 2. Exclusión de max_staff en ROLLBACK tx
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${SCHEMA}", platform, public, pg_temp`);

    const beforeCntRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM staff_profiles WHERE is_active = true AND role <> 'ACCOUNTANT'`
    );
    const beforeCnt = beforeCntRes.rows[0].cnt;

    const origPlanRes = await client.query<{ plan_id: string | null }>(
      `SELECT plan_id FROM platform.tenants WHERE id = $1`,
      [tenantId]
    );
    const maxStaffPlanRes = await client.query<{ id: string }>(
      `INSERT INTO platform.subscription_plans (id, name, price_usd_monthly, max_staff, max_products, max_stores, is_active)
       VALUES ($1, 'Plan Test OL3', 10.00, $2, 100, 10, true) RETURNING id`,
      [`ol3_quota_${ts}`, beforeCnt]
    );
    await client.query(
      `UPDATE platform.tenants SET plan_id = $1 WHERE id = $2`,
      [maxStaffPlanRes.rows[0].id, tenantId]
    );

    // Con la cuota ya al límite exacto, insertar un ACCOUNTANT no debe romper la cuota
    await client.query(
      `INSERT INTO staff_profiles (email, full_name, role, is_active)
       VALUES ($1, 'Contador Test Quota', 'ACCOUNTANT', true)`,
      [`ol3-quota-${ts}@test.local`]
    );
    await assert.doesNotReject(
      () => assertTenantPlanQuota(client, tenantId, 'staff', 0),
      'ACCOUNTANT no debe exceder la cuota max_staff'
    );
    const afterCntRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM staff_profiles WHERE is_active = true AND role <> 'ACCOUNTANT'`
    );
    assert.equal(afterCntRes.rows[0].cnt, beforeCnt, 'ACCOUNTANT no debe sumar al conteo de max_staff');

    // En cambio intentar agregar 1 empleado normal sí debe lanzar QUOTA_EXCEEDED
    await assert.rejects(
      () => assertTenantPlanQuota(client, tenantId, 'staff', 1),
      /Límite de usuarios activos alcanzado/
    );

    // Restaurar plan dentro de la tx y hacer ROLLBACK
    await client.query(
      `UPDATE platform.tenants SET plan_id = $1 WHERE id = $2`,
      [origPlanRes.rows[0].plan_id, tenantId]
    );
    await client.query('ROLLBACK');

    // 3. Guards HTTP reales con sesión firmada de ACCOUNTANT (limpieza en finally)
    const pwHash = hashPassword(`Tmp${ts}!`);
    const insRes = await client.query<{ id: string; token_version: number }>(
      `INSERT INTO "${SCHEMA}".staff_profiles (email, full_name, role, is_active, password_hash, token_version)
       VALUES ($1, 'Contador Externo Test', 'ACCOUNTANT', true, $2, 1) RETURNING id, token_version`,
      [accountantEmail, pwHash]
    );
    accountantId = insRes.rows[0].id;

    const token = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: accountantId,
      tenantSlug: TENANT_SLUG,
      schemaName: SCHEMA,
      role: 'ACCOUNTANT',
      email: accountantEmail,
      fullName: 'Contador Externo Test',
      ver: insRes.rows[0].token_version,
    });
    const cookie = `${STAFF_SESSION_COOKIE}=${token}`;

    const fiscalDocsRoute = await import('@/app/api/tenant/[slug]/fiscal/documents/route');
    const mappingsRoute = await import('@/app/api/admin/[slug]/accounting/mappings/route');

    // GET /fiscal/documents => 200
    const getDocsRes = await withNextRequestCookies(cookie, () =>
      fiscalDocsRoute.GET(
        new NextRequest(`http://localhost/api/tenant/${TENANT_SLUG}/fiscal/documents?limit=5`, {
          headers: { cookie },
        }),
        { params: Promise.resolve({ slug: TENANT_SLUG }) }
      )
    );
    assert.equal(getDocsRes.status, 200, 'ACCOUNTANT debe poder consultar documentos fiscales (GET)');

    // POST /fiscal/documents => 403
    const postDocsRes = await withNextRequestCookies(cookie, () =>
      fiscalDocsRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${TENANT_SLUG}/fiscal/documents`, {
          method: 'POST',
          headers: { cookie, 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'ISSUE',
            idempotency_key: crypto.randomUUID(),
            direction: 'SALE',
            document_type: 'INVOICE',
          }),
        }),
        { params: Promise.resolve({ slug: TENANT_SLUG }) }
      )
    );
    assert.equal(postDocsRes.status, 403, 'ACCOUNTANT NO debe poder emitir documentos fiscales (POST)');

    // GET /accounting/mappings => 200 con can_edit: false
    const getMapRes = await withNextRequestCookies(cookie, () =>
      mappingsRoute.GET(
        new NextRequest(`http://localhost/api/admin/${TENANT_SLUG}/accounting/mappings`, {
          headers: { cookie },
        }),
        { params: Promise.resolve({ slug: TENANT_SLUG }) }
      )
    );
    assert.equal(getMapRes.status, 200, 'ACCOUNTANT debe poder leer el plan de cuentas (GET)');
    const mapJson = (await getMapRes.json()) as { success: boolean; can_edit: boolean; mappings: unknown[] };
    assert.equal(mapJson.success, true);
    assert.equal(mapJson.can_edit, false, 'ACCOUNTANT debe recibir can_edit: false');
    assert.ok(mapJson.mappings.length >= 17, 'Deben existir al menos 17 cuentas VEN-NIF seeded');

    // PUT /accounting/mappings => 403
    const putMapRes = await withNextRequestCookies(cookie, () =>
      mappingsRoute.PUT(
        new NextRequest(`http://localhost/api/admin/${TENANT_SLUG}/accounting/mappings`, {
          method: 'PUT',
          headers: { cookie, 'content-type': 'application/json' },
          body: JSON.stringify({
            mappings: [{ operation_key: 'CASH', account_code: '1.1.01.99', account_name: 'Intento' }],
          }),
        }),
        { params: Promise.resolve({ slug: TENANT_SLUG }) }
      )
    );
    assert.equal(putMapRes.status, 403, 'ACCOUNTANT NO debe poder editar el plan de cuentas (PUT)');
  } finally {
    if (accountantId) {
      await client.query(`DELETE FROM "${SCHEMA}".staff_profiles WHERE id = $1`, [accountantId]).catch(() => {});
    }
    client.release();
  }
});
