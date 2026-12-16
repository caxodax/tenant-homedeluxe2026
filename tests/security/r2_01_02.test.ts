import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-r201-02-test-key';

function saveEnv(keys: string[]): Record<string, string | undefined> {
  const prev: Record<string, string | undefined> = {};
  for (const k of keys) prev[k] = process.env[k];
  return prev;
}

function restoreEnv(prev: Record<string, string | undefined>): void {
  for (const [k, v] of Object.entries(prev)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('R2-01 marketos-app: login super_admin exige TOTP cuando MFA/producción está activo, bloquea replay y tenant-guard exige aal2', async () => {
  const prevEnv = saveEnv([
    'ALLOWED_ADMIN_EMAILS',
    'ENFORCE_SUPERADMIN_MFA',
    'CP_REQUIRE_MFA',
    'CP_SESSION_SECRET',
  ]);

  const { pool } = await import('@/lib/db');
  const {
    createSignedSessionToken,
    hashPassword,
    STAFF_SESSION_COOKIE,
    verifySignedSessionToken,
  } = await import('@/lib/auth/session');
  const { computeTotpCode, encryptTotpSecret, generateTotpSecret } = await import('@/lib/auth/totp');
  const { requireTenantStaffApi, TenantAuthError } = await import('@/lib/auth/tenant-guard');
  const { POST: loginPost } = await import('@/app/api/auth/login/route');

  const ts = Date.now();
  const mfaEmail = `r201-mfa-${ts}@marketos.test`;
  const unenrolledEmail = `r201-nomfa-${ts}@marketos.test`;
  process.env.ALLOWED_ADMIN_EMAILS = `${mfaEmail},${unenrolledEmail}`;
  delete process.env.ENFORCE_SUPERADMIN_MFA;
  delete process.env.CP_REQUIRE_MFA;

  const secretPlain = generateTotpSecret();
  const secretEnc = encryptTotpSecret(secretPlain);
  const password = 'SuperAdminR201!2026';
  const passHash = await hashPassword(password);

  const insMfa = await pool.query<{ id: string }>(
    `INSERT INTO platform.super_admins
       (email, full_name, password_hash, is_active, must_change_password, token_version, mfa_enabled, mfa_totp_secret_enc)
     VALUES ($1, 'R201 MFA Admin', $2, true, false, 1, true, $3)
     RETURNING id`,
    [mfaEmail, passHash, secretEnc]
  );
  const mfaAdminId = insMfa.rows[0].id;

  const insNoMfa = await pool.query<{ id: string }>(
    `INSERT INTO platform.super_admins
       (email, full_name, password_hash, is_active, must_change_password, token_version, mfa_enabled)
     VALUES ($1, 'R201 NoMFA Admin', $2, true, false, 1, false)
     RETURNING id`,
    [unenrolledEmail, passHash]
  );
  const noMfaAdminId = insNoMfa.rows[0].id;

  let ipSeed = 10;
  const nextIp = () => `198.51.100.${++ipSeed}`;

  try {
    // 1. Sin totpCode cuando mfa_enabled=true -> 403 MFA_REQUIRED
    const missingTotpRes = await loginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': nextIp() },
        body: JSON.stringify({ email: mfaEmail, password }),
      })
    );
    assert.equal(missingTotpRes.status, 403);
    const missingBody = await missingTotpRes.json();
    assert.equal(missingBody.code, 'MFA_REQUIRED');

    // 2. Código TOTP inválido -> 401
    const validCode = computeTotpCode(secretPlain);
    const invalidCode = validCode === '000000' ? '111111' : '000000';
    const badTotpRes = await loginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': nextIp() },
        body: JSON.stringify({ email: mfaEmail, password, totpCode: invalidCode }),
      })
    );
    assert.equal(badTotpRes.status, 401);

    // 3. Código TOTP válido -> 200 y cookie con claim aal='aal2'
    const okRes = await loginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': nextIp() },
        body: JSON.stringify({ email: mfaEmail, password, totpCode: validCode }),
      })
    );
    assert.equal(okRes.status, 200);
    const cookieHeader = okRes.headers.getSetCookie().join(';');
    const cookieMatch = cookieHeader.match(new RegExp(`${STAFF_SESSION_COOKIE}=([^;]+)`));
    assert.ok(cookieMatch?.[1], 'Debe emitir cookie STAFF_SESSION_COOKIE en login MFA');
    const decodedOk = verifySignedSessionToken(cookieMatch[1]);
    assert.equal(decodedOk?.kind, 'super_admin');
    assert.equal(decodedOk?.aal, 'aal2');

    // 4. Replay del mismo step TOTP -> 401
    const replayRes = await loginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': nextIp() },
        body: JSON.stringify({ email: mfaEmail, password, totpCode: validCode }),
      })
    );
    assert.equal(replayRes.status, 401);

    // 5. Super Admin sin enrolar TOTP cuando ENFORCE_SUPERADMIN_MFA='true' -> 403 MFA_ENROLL_REQUIRED
    process.env.ENFORCE_SUPERADMIN_MFA = 'true';
    const enrollRes = await loginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': nextIp() },
        body: JSON.stringify({ email: unenrolledEmail, password }),
      })
    );
    assert.equal(enrollRes.status, 403);
    const enrollBody = await enrollRes.json();
    assert.equal(enrollBody.code, 'MFA_ENROLL_REQUIRED');

    // 6. tenant-guard rechaza cookie super_admin aal1 o sin claim aal, y acepta aal2
    const aal1Token = createSignedSessionToken({
      kind: 'super_admin',
      staffId: mfaAdminId,
      email: mfaEmail,
      fullName: 'R201 MFA Admin',
      role: 'OWNER',
      ver: 1,
      aal: 'aal1',
    });
    const noAalToken = createSignedSessionToken({
      kind: 'super_admin',
      staffId: mfaAdminId,
      email: mfaEmail,
      fullName: 'R201 MFA Admin',
      role: 'OWNER',
      ver: 1,
    });
    await assert.rejects(
      () =>
        withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${aal1Token}`, () =>
          requireTenantStaffApi('homedeluxe2026')
        ),
      (err: unknown) => err instanceof TenantAuthError && err.statusCode === 401
    );
    await assert.rejects(
      () =>
        withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${noAalToken}`, () =>
          requireTenantStaffApi('homedeluxe2026')
        ),
      (err: unknown) => err instanceof TenantAuthError && err.statusCode === 401
    );

    const aal2Ctx = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${cookieMatch[1]}`, () =>
      requireTenantStaffApi('homedeluxe2026')
    );
    assert.equal(aal2Ctx.isSuperAdmin, true);
  } finally {
    restoreEnv(prevEnv);
    await pool.query(`DELETE FROM platform.super_admins WHERE id = ANY($1::uuid[])`, [[mfaAdminId, noMfaAdminId]]).catch(() => {});
  }
});

test('R2-02 Unit: computeAuthoritativePosSaleTotals valida presets de descuento, exenciones IVA, IGTF 3% y tasa oficial', async () => {
  const { computeAuthoritativePosSaleTotals } = await import('@/lib/orders/authoritative-pricing');
  const { DEFAULT_BILLING_POLICY } = await import('@/lib/fiscal/types');

  const lines = [
    { quantity: 1, unit_price_primary: 100, total_price_primary: 100, is_tax_exempt: false },
    { quantity: 1, unit_price_primary: 50, total_price_primary: 50, is_tax_exempt: true },
  ];

  // 1. Cliente envía preset inexistente o manipula value=90 sobre preset real de 10%
  const t1 = computeAuthoritativePosSaleTotals({
    lines,
    settingsValue: {
      tax_enabled: true,
      tax_rate: 16,
      prices_include_tax: false,
      discounts: {
        allow_stacked: false,
        presets: [
          { id: 'vip10', name: 'VIP 10%', type: 'PERCENTAGE', value: 10, is_active: true },
          { id: 'fix5', name: 'Promo $5', type: 'FIXED_AMOUNT', value: 5, is_active: true },
        ],
      },
    },
    billingPolicy: DEFAULT_BILLING_POLICY,
    defaultRate: 55,
    primaryCurrency: 'USD',
    paymentMethod: 'CASH_USD',
    paymentCurrency: 'USD',
    shippingPrimary: 0,
    fiscalDocumentType: 'INVOICE',
    cxcData: null,
    discountsApplied: [
      { id: 'fake-100', name: 'Hack', type: 'PERCENTAGE', value: 100 },
      { id: 'vip10', name: 'Hack 90%', type: 'PERCENTAGE', value: 90 },
      { id: 'vip10', name: 'Duplicado', type: 'PERCENTAGE', value: 90 },
      { id: 'fix5', name: 'Stacked ignorado', type: 'FIXED_AMOUNT', value: 5 },
    ],
    quoteDiscountPrimary: null,
    isLocalVenezuela: true,
    igtfEnabled: true,
  });

  // Subtotal = 150 -> solo aplica vip10 real = 15.00 -> net = 135.00
  // Taxable ratio = 100/150 -> netTaxable = 90.00 -> IVA 16% = 14.40
  // Base IGTF = 135 + 14.40 = 149.40 -> IGTF 3% = 4.48 -> taxPrimary = 18.88 -> total = 153.88
  assert.equal(t1.subtotalPrimary, 150);
  assert.equal(t1.discountPrimary, 15);
  assert.equal(t1.sanitizedDiscountsApplied.length, 1);
  assert.equal(t1.vatAmount, 14.4);
  assert.equal(t1.igtfAmount, 4.48);
  assert.equal(t1.taxPrimary, 18.88);
  assert.equal(t1.totalPrimary, 153.88);
  assert.equal(t1.exchangeRateApplied, 55);
  assert.equal(t1.totalSecondary, 8463.4);
  assert.equal(t1.paymentAmount, 153.88);

  // 2. Sin presets activos -> descuento cliente 100% queda en 0
  const t2 = computeAuthoritativePosSaleTotals({
    lines: [{ quantity: 1, unit_price_primary: 100, total_price_primary: 100, is_tax_exempt: false }],
    settingsValue: { tax_enabled: true, tax_rate: 16, prices_include_tax: false },
    billingPolicy: DEFAULT_BILLING_POLICY,
    defaultRate: 50,
    primaryCurrency: 'USD',
    paymentMethod: 'PAGO_MOVIL',
    paymentCurrency: 'VES',
    shippingPrimary: 0,
    fiscalDocumentType: 'INVOICE',
    discountsApplied: [],
    isLocalVenezuela: true,
    igtfEnabled: true,
  });
  assert.equal(t2.discountPrimary, 0);
  assert.equal(t2.vatAmount, 16);
  assert.equal(t2.igtfAmount, 0);
  assert.equal(t2.totalPrimary, 116);
  assert.equal(t2.paymentAmount, 5800);
});

test('R2-02 Integration: POST /api/pos/sync bloquea quote_id vencido/alterado y recalcula totales para CASHIER', async () => {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, hashPassword, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { POST: posSyncPost } = await import('@/app/api/pos/sync/route');

  const schema = 'tenant_homedeluxe2026';
  const ts = Date.now();

  const storeRes = await pool.query<{ id: string }>(
    `SELECT id FROM "${schema}".stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
  );
  const storeId = storeRes.rows[0]?.id;
  assert.ok(storeId, 'Debe existir sucursal activa en tenant_homedeluxe2026');

  const settRes = await pool.query<{ exchange_rate: string; value: Record<string, unknown> }>(
    `SELECT COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate, value
     FROM "${schema}".settings WHERE key = 'general' LIMIT 1`
  );
  const serverRate = Math.max(Number(settRes.rows[0]?.exchange_rate || 1), 0.0001);
  const rawVal = (settRes.rows[0]?.value || {}) as Record<string, unknown>;
  const nestedTaxes =
    rawVal.taxes && typeof rawVal.taxes === 'object' ? (rawVal.taxes as Record<string, unknown>) : null;
  const taxEnabled = Boolean(nestedTaxes?.tax_enabled ?? rawVal.tax_enabled ?? true);
  const taxRatePct = Math.max(0, Number(nestedTaxes?.tax_rate ?? rawVal.tax_rate ?? 16));
  const pricesIncludeTax = Boolean(
    nestedTaxes?.prices_include_tax ?? rawVal.prices_include_tax ?? false
  );

  const passHash = await hashPassword('CashierTest2026!');
  const cashierRes = await pool.query<{ id: string; full_name: string; email: string }>(
    `INSERT INTO "${schema}".staff_profiles (full_name, email, role, password_hash, assigned_store_id, accessible_store_ids, is_active)
     VALUES ('Cashier R202', $1, 'CASHIER', $2, $3, ARRAY[$3]::uuid[], true)
     RETURNING id, full_name, email`,
    [`cashier-r202-${ts}@test.local`, passHash, storeId]
  );
  const cashier = cashierRes.rows[0];

  const catRes = await pool.query<{ id: string }>(
    `SELECT id FROM "${schema}".categories WHERE deleted_at IS NULL LIMIT 1`
  );
  const categoryId = catRes.rows[0]?.id || null;

  const prodRes = await pool.query<{ id: string }>(
    `INSERT INTO "${schema}".products (category_id, name, slug, price_primary, track_inventory, is_active, is_tax_exempt)
     VALUES ($1, 'Producto R202 Autoritativo', $2, 25.00, false, true, false)
     RETURNING id`,
    [categoryId, `prod-r202-${ts}`]
  );
  const prodId = prodRes.rows[0].id;

  // Cotización vencida y cotización válida SENT para validar rechazo de fraude
  const expiredQuoteId = crypto.randomUUID();
  const validQuoteId = crypto.randomUUID();
  const createdRefs: string[] = [];
  const createdBatchHashes: string[] = [];

  await pool.query(
    `INSERT INTO "${schema}".sales_quotes (id, quote_number, sales_rep_id, customer_name, customer_whatsapp, status, items_subtotal_primary, subtotal_primary, total_primary, expires_at)
     VALUES
       ($1, $2, $3, 'Cliente R202', '04141112233', 'SENT', 25.00, 25.00, 25.00, now() - interval '2 hours'),
       ($4, $5, $3, 'Cliente R202', '04141112233', 'SENT', 25.00, 25.00, 25.00, now() + interval '2 days')`,
    [expiredQuoteId, `COT-EXP-${ts}`, cashier.id, validQuoteId, `COT-OK-${ts}`]
  );
  await pool.query(
    `INSERT INTO "${schema}".sales_quote_items (quote_id, product_id, product_name, quantity, unit_price_primary, total_price_primary)
     VALUES ($1, $2, 'Producto R202 Autoritativo', 1, 25.00, 25.00)`,
    [validQuoteId, prodId]
  );

  const cashierToken = createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: cashier.id,
    email: cashier.email,
    fullName: cashier.full_name,
    role: 'CASHIER',
    tenantSlug: 'homedeluxe2026',
    schemaName: schema,
    ver: 1,
  });

  try {
    // 1. quote_id vencido -> 400
    const expRes = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${cashierToken}`, () =>
      posSyncPost(
        new NextRequest('http://localhost/api/pos/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            tenant_slug: 'homedeluxe2026',
            batch_hash: crypto.randomBytes(32).toString('hex'),
            sales_batch: [
              {
                store_id: storeId,
                customer_name: 'Cliente R202',
                customer_phone: '04141112233',
                quote_id: expiredQuoteId,
                offline_ticket_ref: `OFF-R202-EXP-${ts}`,
                is_offline_sale: true,
                exchange_rate_applied: serverRate,
                payment: { method: 'CARD', amount: 25, currency: 'USD' },
                items: [{ product_id: prodId, product_name: 'Producto R202 Autoritativo', quantity: 1, unit_price_primary: 25 }],
              },
            ],
          }),
        })
      )
    );
    assert.equal(expRes.status, 400);

    // 2. quote_id vigente con precio/cantidad alterada -> 400
    const tamperedQuoteRes = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${cashierToken}`, () =>
      posSyncPost(
        new NextRequest('http://localhost/api/pos/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            tenant_slug: 'homedeluxe2026',
            batch_hash: crypto.randomBytes(32).toString('hex'),
            sales_batch: [
              {
                store_id: storeId,
                customer_name: 'Cliente R202',
                customer_phone: '04141112233',
                quote_id: validQuoteId,
                offline_ticket_ref: `OFF-R202-TAMP-${ts}`,
                is_offline_sale: true,
                exchange_rate_applied: serverRate,
                payment: { method: 'CARD', amount: 1, currency: 'USD' },
                items: [{ product_id: prodId, product_name: 'Producto R202 Autoritativo', quantity: 1, unit_price_primary: 0.01 }],
              },
            ],
          }),
        })
      )
    );
    assert.equal(tamperedQuoteRes.status, 400);

    // 3. Venta sin cotización con precios/descuento/tax/tasa falsificados -> servidor recalcula todo autoritativamente
    const refOk = `OFF-R202-RECALC-${ts}`;
    const batchHashOk = crypto.randomBytes(32).toString('hex');
    createdRefs.push(refOk);
    createdBatchHashes.push(batchHashOk);

    const recalcRes = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${cashierToken}`, () =>
      posSyncPost(
        new NextRequest('http://localhost/api/pos/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            tenant_slug: 'homedeluxe2026',
            batch_hash: batchHashOk,
            sales_batch: [
              {
                store_id: storeId,
                customer_name: 'Cliente R202 Fraud',
                customer_phone: '04141112233',
                offline_ticket_ref: refOk,
                is_offline_sale: true,
                fiscal_document_type: 'INVOICE',
                subtotal_primary: 0.02,
                discount_primary: 999,
                discounts_applied: [{ id: 'fake-preset', type: 'PERCENTAGE', value: 100 }],
                tax_primary: 0,
                total_primary: 0.01,
                exchange_rate_applied: 0.01,
                payment: { method: 'CARD', amount: 0.01, currency: 'USD' },
                items: [
                  {
                    product_id: prodId,
                    product_name: 'Tampered',
                    quantity: 2,
                    unit_price_primary: 0.01,
                    total_price_primary: 0.02,
                  },
                ],
              },
            ],
          }),
        })
      )
    );
    assert.equal(recalcRes.status, 200);
    const recalcBody = await recalcRes.json();
    assert.equal(recalcBody.reconciled_count, 1);

    const ordRes = await pool.query<{
      id: string;
      subtotal_primary: string;
      discount_primary: string;
      tax_primary: string;
      total_primary: string;
      exchange_rate_applied: string;
    }>(
      `SELECT id, subtotal_primary, discount_primary, tax_primary, total_primary, exchange_rate_applied
       FROM "${schema}".orders WHERE offline_ticket_ref = $1 LIMIT 1`,
      [refOk]
    );
    const ord = ordRes.rows[0];
    assert.ok(ord, 'Orden reconciliada debe existir');
    assert.equal(Number(ord.subtotal_primary), 50);
    assert.equal(Number(ord.discount_primary), 0);
    assert.equal(Number(ord.exchange_rate_applied), serverRate);
    if (taxEnabled && !pricesIncludeTax && taxRatePct > 0) {
      const expectedTax = Number(((50 * taxRatePct) / 100).toFixed(2));
      assert.equal(Number(ord.tax_primary), expectedTax);
      assert.equal(Number(ord.total_primary), Number((50 + expectedTax).toFixed(2)));
    } else if (!taxEnabled) {
      assert.equal(Number(ord.tax_primary), 0);
      assert.equal(Number(ord.total_primary), 50);
    }

    const oiRes = await pool.query<{ unit_price_primary: string; total_price_primary: string }>(
      `SELECT unit_price_primary, total_price_primary FROM "${schema}".order_items WHERE order_id = $1`,
      [ord.id]
    );
    assert.equal(Number(oiRes.rows[0]?.unit_price_primary), 25);
    assert.equal(Number(oiRes.rows[0]?.total_price_primary), 50);

    const payRes = await pool.query<{ amount: string }>(
      `SELECT amount FROM "${schema}".payments WHERE order_id = $1 LIMIT 1`,
      [ord.id]
    );
    assert.equal(Number(payRes.rows[0]?.amount), Number(ord.total_primary));
  } finally {
    if (createdRefs.length > 0) {
      const ordIdsRes = await pool.query<{ id: string }>(
        `SELECT id FROM "${schema}".orders WHERE offline_ticket_ref = ANY($1::text[])`,
        [createdRefs]
      );
      const ordIds = ordIdsRes.rows.map((r) => r.id);
      if (ordIds.length > 0) {
        await pool.query(`DELETE FROM "${schema}".commercial_documents WHERE source_order_id = ANY($1::uuid[])`, [ordIds]).catch(() => {});
        await pool.query(`DELETE FROM "${schema}".payments WHERE order_id = ANY($1::uuid[])`, [ordIds]).catch(() => {});
        await pool.query(`DELETE FROM "${schema}".order_items WHERE order_id = ANY($1::uuid[])`, [ordIds]).catch(() => {});
        await pool.query(`DELETE FROM "${schema}".orders WHERE id = ANY($1::uuid[])`, [ordIds]).catch(() => {});
      }
    }
    if (createdBatchHashes.length > 0) {
      await pool.query(`DELETE FROM "${schema}".offline_batches_processed WHERE batch_hash = ANY($1::text[])`, [createdBatchHashes]).catch(() => {});
    }
    await pool.query(`DELETE FROM "${schema}".sales_quotes WHERE id = ANY($1::uuid[])`, [[expiredQuoteId, validQuoteId]]).catch(() => {});
    await pool.query(`DELETE FROM "${schema}".products WHERE id = $1`, [prodId]).catch(() => {});
    await pool.query(`DELETE FROM "${schema}".staff_profiles WHERE id = $1`, [cashier.id]).catch(() => {});
  }
});

test('R2-02 SQL: platform.rpc_st_save_quote impide alterar precio a SALES_REP sin can_adjust_prices ni perfil (ROLLBACK)', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();
  const schema = 'tenant_homedeluxe2026';

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${schema}", platform, public, pg_temp`);

    const prodRes = await client.query<{ id: string; name: string; price_primary: string }>(
      `SELECT id, name, price_primary
       FROM products
       WHERE is_active = true AND deleted_at IS NULL AND price_primary >= 5
       LIMIT 1`
    );
    const prod = prodRes.rows[0];
    assert.ok(prod, 'Debe existir producto activo con precio >= 5 en tenant_homedeluxe2026');
    const catalogPrice = Number(prod.price_primary);

    const repRestrictedRes = await client.query<{ id: string }>(
      `INSERT INTO staff_profiles (full_name, email, role, is_active)
       VALUES ('Rep Sin Ajuste', $1, 'SALES_REP', true) RETURNING id`,
      [`rep-noadj-${Date.now()}@test.local`]
    );
    const repRestrictedId = repRestrictedRes.rows[0].id;
    await client.query(
      `INSERT INTO sales_rep_profiles (staff_id, default_commission_percent, max_discount_pct, can_create_quotes, can_adjust_prices)
       VALUES ($1, 5.00, 5.00, true, false)`,
      [repRestrictedId]
    );

    const repNoProfileRes = await client.query<{ id: string }>(
      `INSERT INTO staff_profiles (full_name, email, role, is_active)
       VALUES ('Rep Sin Perfil', $1, 'SALES_REP', true) RETURNING id`,
      [`rep-noprof-${Date.now()}@test.local`]
    );
    const repNoProfileId = repNoProfileRes.rows[0].id;

    // 1. SALES_REP con can_adjust_prices=false envía unit_price_primary=0.01 -> guardado a catalogPrice
    const saveRestricted = await client.query<{ result: { quote_id: string; total_primary: number } }>(
      `SELECT platform.rpc_st_save_quote($1, NULL, $2, 'SALES_REP', $3::jsonb) AS result`,
      [
        schema,
        repRestrictedId,
        JSON.stringify({
          customer_name: 'Cliente SQL Quote',
          customer_whatsapp: '04149998877',
          discount_primary: 0,
          items: [
            {
              product_id: prod.id,
              product_name: prod.name,
              quantity: 2,
              unit_price_primary: 0.01,
            },
          ],
        }),
      ]
    );
    const q1Id = saveRestricted.rows[0].result.quote_id;
    const qi1Res = await client.query<{ unit_price_primary: string; total_price_primary: string }>(
      `SELECT unit_price_primary, total_price_primary FROM sales_quote_items WHERE quote_id = $1`,
      [q1Id]
    );
    assert.equal(Number(qi1Res.rows[0]?.unit_price_primary), catalogPrice);
    assert.equal(Number(qi1Res.rows[0]?.total_price_primary), Number((catalogPrice * 2).toFixed(2)));
    assert.equal(Number(saveRestricted.rows[0].result.total_primary), Number((catalogPrice * 2).toFixed(2)));

    // 2. SALES_REP sin perfil intenta descuento > 0% -> bloqueado (max_discount=0 fail-closed)
    await client.query('SAVEPOINT sp_noprofile_disc');
    await assert.rejects(
      () =>
        client.query(
          `SELECT platform.rpc_st_save_quote($1, NULL, $2, 'SALES_REP', $3::jsonb) AS result`,
          [
            schema,
            repNoProfileId,
            JSON.stringify({
              customer_name: 'Cliente Sin Perfil',
              customer_whatsapp: '04149998877',
              discount_primary: 1,
              items: [{ product_id: prod.id, product_name: prod.name, quantity: 1, unit_price_primary: 0.01 }],
            }),
          ]
        ),
      /límite máximo permitido/
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_noprofile_disc');
    await client.query('RELEASE SAVEPOINT sp_noprofile_disc');

    // 3. Con can_adjust_prices=true sí permite ajuste manual
    await client.query(
      `UPDATE sales_rep_profiles SET can_adjust_prices = true WHERE staff_id = $1`,
      [repRestrictedId]
    );
    const saveAllowed = await client.query<{ result: { quote_id: string; total_primary: number } }>(
      `SELECT platform.rpc_st_save_quote($1, NULL, $2, 'SALES_REP', $3::jsonb) AS result`,
      [
        schema,
        repRestrictedId,
        JSON.stringify({
          customer_name: 'Cliente Con Permiso',
          customer_whatsapp: '04149998877',
          discount_primary: 0,
          items: [{ product_id: prod.id, product_name: prod.name, quantity: 1, unit_price_primary: 12.34 }],
        }),
      ]
    );
    assert.equal(Number(saveAllowed.rows[0].result.total_primary), 12.34);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});
