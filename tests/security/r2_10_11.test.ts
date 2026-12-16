import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-r210-11-app-test-key';

const TENANT_SLUG = 'homedeluxe2026';
const SCHEMA = 'tenant_homedeluxe2026';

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

test('R2-10 marketos-app: getTrustedClientIp (TRUSTED_PROXY), lockout por email rotando IPs y CAS atómico TOTP', async () => {
  const { getTrustedClientIp } = await import('@/lib/rate-limit');
  const spoofableHeaders = new Headers({
    'x-vercel-forwarded-for': '198.51.100.1',
    'cf-connecting-ip': '198.51.100.2',
    'x-real-ip': '198.51.100.3',
    'x-forwarded-for': '10.0.0.1, 198.51.100.4',
  });

  assert.equal(getTrustedClientIp(spoofableHeaders, { TRUSTED_PROXY: 'nginx' }), '198.51.100.3');
  assert.equal(getTrustedClientIp(spoofableHeaders, { NODE_ENV: 'production' }), '198.51.100.4');
  assert.equal(getTrustedClientIp(spoofableHeaders, { TRUSTED_PROXY: 'vercel' }), '198.51.100.1');
  assert.equal(getTrustedClientIp(spoofableHeaders, { TRUSTED_PROXY: 'cloudflare' }), '198.51.100.2');
  assert.equal(getTrustedClientIp(spoofableHeaders, { TRUSTED_PROXY: 'none' }), 'unknown');
  assert.equal(getTrustedClientIp(spoofableHeaders, { NODE_ENV: 'test' }), '198.51.100.1');

  const prevEnv = saveEnv(['ALLOWED_ADMIN_EMAILS', 'ENFORCE_SUPERADMIN_MFA', 'CP_REQUIRE_MFA']);
  const { pool } = await import('@/lib/db');
  const { hashPassword } = await import('@/lib/auth/session');
  const { computeTotpCode, encryptTotpSecret, generateTotpSecret } = await import('@/lib/auth/totp');
  const { POST: loginPost } = await import('@/app/api/auth/login/route');

  const ts = Date.now();
  const email = `r210-app-${ts}@marketos.test`;
  process.env.ALLOWED_ADMIN_EMAILS = email;
  process.env.ENFORCE_SUPERADMIN_MFA = 'true';

  const secret = generateTotpSecret();
  const password = 'AppSuperSecret!2026';
  const passHash = await hashPassword(password);

  const ins = await pool.query<{ id: string }>(
    `INSERT INTO platform.super_admins
       (email, full_name, password_hash, is_active, must_change_password, token_version, mfa_enabled, mfa_totp_secret_enc)
     VALUES ($1, 'R210 App Admin', $2, true, false, 1, true, $3)
     RETURNING id`,
    [email, passHash, encryptTotpSecret(secret)]
  );
  const adminId = ins.rows[0].id;

  try {
    for (let i = 1; i <= 15; i++) {
      const failRes = await loginPost(
        new NextRequest('http://localhost/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-real-ip': `198.51.100.${i}` },
          body: JSON.stringify({ email, password: 'WrongPassword!123' }),
        })
      );
      assert.equal(failRes.status, 401);
    }

    const lockedRes = await loginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.99' },
        body: JSON.stringify({ email, password, totpCode: computeTotpCode(secret) }),
      })
    );
    assert.equal(lockedRes.status, 429);

    await pool.query(`DELETE FROM platform.rate_limit_buckets WHERE bucket_key LIKE $1`, [`%${email}%`]);
    const validCode = computeTotpCode(secret);
    const [raceA, raceB] = await Promise.all([
      loginPost(
        new NextRequest('http://localhost/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.120' },
          body: JSON.stringify({ email, password, totpCode: validCode }),
        })
      ),
      loginPost(
        new NextRequest('http://localhost/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.121' },
          body: JSON.stringify({ email, password, totpCode: validCode }),
        })
      ),
    ]);
    assert.deepEqual([raceA.status, raceB.status].sort((a, b) => a - b), [200, 401]);
  } finally {
    restoreEnv(prevEnv);
    await pool.query(`DELETE FROM platform.rate_limit_buckets WHERE bucket_key LIKE $1`, [`%${email}%`]).catch(() => {});
    await pool.query(`DELETE FROM platform.super_admins WHERE id = $1`, [adminId]).catch(() => {});
  }
});

test('R2-11: anti-auto-escalamiento Staff, cierre store_id IS NULL, endpoints globales y aislamiento multi-sucursal + CxC autoritativo', async () => {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, hashPassword, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { invalidateTenantCache } = await import('@/lib/tenant');

  const staffRoute = await import('@/app/api/admin/[slug]/staff/route');
  const payAccountsRoute = await import('@/app/api/admin/[slug]/cxp/payment-accounts/route');
  const transfersRoute = await import('@/app/api/tenant/[slug]/treasury/transfers/route');
  const storesRoute = await import('@/app/api/tenant/[slug]/stores/route');
  const taxesRoute = await import('@/app/api/tenant/[slug]/fiscal/taxes/route');
  const ediRoute = await import('@/app/api/tenant/[slug]/fiscal/edi-config/route');
  const localVeRoute = await import('@/app/api/admin/[slug]/plugins/local-venezuela/route');
  const payEmpRoute = await import('@/app/api/admin/[slug]/payroll/employees/route');
  const payRunsRoute = await import('@/app/api/admin/[slug]/payroll/runs/route');
  const payRepRoute = await import('@/app/api/admin/[slug]/payroll/reports/route');
  const cxpAgingRoute = await import('@/app/api/admin/[slug]/cxp/aging/route');
  const cxpCompRoute = await import('@/app/api/admin/[slug]/cxp/compensations/route');
  const cxpSupRoute = await import('@/app/api/admin/[slug]/cxp/suppliers/route');
  const cxpBillsRoute = await import('@/app/api/admin/[slug]/cxp/bills/route');
  const cxcAccRoute = await import('@/app/api/admin/[slug]/cxc/accounts/route');
  const cxcAccIdRoute = await import('@/app/api/admin/[slug]/cxc/accounts/[id]/route');
  const cxcPayRoute = await import('@/app/api/admin/[slug]/cxc/payments/route');
  const cxcTrancheRoute = await import('@/app/api/admin/[slug]/cxc/tranches/[id]/route');
  const quotesRoute = await import('@/app/api/admin/[slug]/sales/quotes/route');
  const quoteIdRoute = await import('@/app/api/admin/[slug]/sales/quotes/[id]/route');
  const quoteDupRoute = await import('@/app/api/admin/[slug]/sales/quotes/[id]/duplicate/route');
  const quoteStatusRoute = await import('@/app/api/admin/[slug]/sales/quotes/[id]/status/route');
  const quoteConvRoute = await import('@/app/api/admin/[slug]/sales/quotes/[id]/convert/route');
  const salesRepsRoute = await import('@/app/api/admin/[slug]/sales/reps/route');
  const deliveryRepRoute = await import('@/app/api/tenant/[slug]/delivery/reports/route');

  const ts = Date.now();
  const tenantRow = (
    await pool.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`, [TENANT_SLUG])
  ).rows[0];
  assert.ok(tenantRow?.id);

  const storeARow = (
    await pool.query<{ id: string }>(
      `SELECT id FROM "${SCHEMA}".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
    )
  ).rows[0];
  const storeAId = storeARow.id;

  const setRow = (
    await pool.query<{ primary_currency: string }>(
      `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency FROM "${SCHEMA}".settings WHERE key = 'general' LIMIT 1`
    )
  ).rows[0];
  const secondaryCur = setRow.primary_currency.toUpperCase() === 'USD' ? 'VES' : 'USD';

  // Guardar estado previo del plugin delivery_fleet y activarlo temporalmente para el test
  const prevDeliveryPlugin = await pool.query<{ is_active: boolean }>(
    `SELECT is_active FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'delivery_fleet'`,
    [tenantRow.id]
  );
  const hadDeliveryRow = (prevDeliveryPlugin.rowCount || 0) > 0;
  const prevDeliveryActive = Boolean(prevDeliveryPlugin.rows[0]?.is_active);
  await pool.query(
    `INSERT INTO platform.tenant_plugins (tenant_id, plugin_id, is_active)
     VALUES ($1, 'delivery_fleet', true)
     ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET is_active = true`,
    [tenantRow.id]
  );
  invalidateTenantCache(TENANT_SLUG);

  const createdCxcIds: string[] = [];
  let storeBId: string | null = null;
  let managerAId: string | null = null;
  let repBId: string | null = null;
  let corpAccId: string | null = null;
  let storeAAccId: string | null = null;
  let custId: string | null = null;
  let orderAId: string | null = null;
  let orderBId: string | null = null;
  let cxcBId: string | null = null;
  let trancheBId: string | null = null;
  let quoteBId: string | null = null;
  let routeBId: string | null = null;

  try {
    storeBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".stores (name, code, address, is_active, is_default)
         VALUES ($1, $2, 'Calle B Test', true, false) RETURNING id`,
        [`Sucursal B R211 ${ts}`, `SB-${ts}`]
      )
    ).rows[0].id;

    const mgrPass = await hashPassword('ManagerPass!2026');
    const managerAEmail = `mgr-a-r211-${ts}@test.local`;
    const managerPerms = [
      'dashboard',
      'orders',
      'inventory',
      'pos',
      'customers',
      'quotes',
      'cxc',
      'finance',
      'reports',
      'settings',
      'staff',
    ]; // Deliberadamente NO incluye 'appointments' ni 'kitchen'

    managerAId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".staff_profiles
           (email, full_name, role, password_hash, is_active, custom_permissions, assigned_store_id, accessible_store_ids, token_version)
         VALUES ($1, 'Manager Sucursal A', 'MANAGER', $2, true, $3, $4, $5::uuid[], 1)
         RETURNING id`,
        [managerAEmail, mgrPass, managerPerms, storeAId, [storeAId]]
      )
    ).rows[0].id;

    repBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".staff_profiles
           (email, full_name, role, password_hash, is_active, assigned_store_id, accessible_store_ids, token_version)
         VALUES ($1, 'Rep Sucursal B', 'SALES_REP', $2, true, $3, $4::uuid[], 1)
         RETURNING id`,
        [`rep-b-r211-${ts}@test.local`, mgrPass, storeBId, [storeBId]]
      )
    ).rows[0].id;

    corpAccId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxp_payment_accounts (name, type, store_id, account_scope, currency, is_active)
         VALUES ($1, 'BANK', NULL, 'CORPORATE_BANK', 'USD', true) RETURNING id`,
        [`Banco Corporativo R211 ${ts}`]
      )
    ).rows[0].id;

    storeAAccId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxp_payment_accounts (name, type, store_id, account_scope, currency, is_active)
         VALUES ($1, 'CASH', $2, 'STORE_SAFE_VAULT', 'USD', true) RETURNING id`,
        [`Boveda A R211 ${ts}`, storeAId]
      )
    ).rows[0].id;

    custId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".customers (name, phone) VALUES ('Cliente R211', $1) RETURNING id`,
        [`0414${String(ts).slice(-7)}`]
      )
    ).rows[0].id;

    orderAId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".orders
           (order_number, store_id, customer_id, customer_name, customer_phone, status, subtotal_primary, total_primary, total_secondary, exchange_rate_applied)
         VALUES ($1, $2, $3, 'Cli A', '04141111111', 'CONFIRMED', 80.00, 80.00, 4400.00, 55.0000)
         RETURNING id`,
        [`ORD-A-R211-${ts}`, storeAId, custId]
      )
    ).rows[0].id;

    orderBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".orders
           (order_number, store_id, customer_id, customer_name, customer_phone, status, subtotal_primary, total_primary, total_secondary, exchange_rate_applied)
         VALUES ($1, $2, $3, 'Cli B', '04142222222', 'CONFIRMED', 150.00, 150.00, 8250.00, 55.0000)
         RETURNING id`,
        [`ORD-B-R211-${ts}`, storeBId, custId]
      )
    ).rows[0].id;

    cxcBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxc_accounts
           (account_number, order_id, customer_id, seller_id, opened_by, account_type, document_type,
            original_amount_primary, original_amount_usd, financed_amount_primary, financed_amount_usd,
            balance_primary, balance_usd, due_date, status)
         VALUES ($1, $2, $3, $4, $4, 'BNPL_FINANCING', 'COMMERCIAL_NOTE', 150.00, 150.00, 150.00, 150.00, 150.00, 150.00, CURRENT_DATE + 15, 'CURRENT')
         RETURNING id`,
        [`CXC-B-R211-${ts}`, orderBId, custId, repBId]
      )
    ).rows[0].id;

    trancheBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxc_financing_tranches
           (account_id, tranche_number, tranche_name, expected_amount_primary, expected_amount_usd, expected_date, status)
         VALUES ($1, 1, 'Bloque 1 R211', 75.00, 75.00, CURRENT_DATE + 14, 'PENDING')
         RETURNING id`,
        [cxcBId]
      )
    ).rows[0].id;

    quoteBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".sales_quotes
           (quote_number, sales_rep_id, customer_id, customer_name, customer_whatsapp, status)
         VALUES ($1, $2, $3, 'Cli Cot B', '04143334455', 'SENT')
         RETURNING id`,
        [`COT-B-R211-${ts}`, repBId, custId]
      )
    ).rows[0].id;

    routeBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".df_dispatch_routes
           (order_id, zone_rate_snapshot_primary, zone_name_snapshot, delivery_address, customer_name, customer_phone, status, assigned_at, completed_at)
         VALUES ($1, 12.00, 'Zona B R211', 'Av B', 'Cli B', '04142222222', 'COMPLETED', now() - interval '25 minutes', now())
         RETURNING id`,
        [orderBId]
      )
    ).rows[0].id;

    const managerToken = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: managerAId,
      tenantSlug: TENANT_SLUG,
      schemaName: SCHEMA,
      role: 'MANAGER',
      email: managerAEmail,
      fullName: 'Manager Sucursal A',
      ver: 1,
    });
    const managerCookie = `${STAFF_SESSION_COOKIE}=${managerToken}`;
    const routeParams = { params: Promise.resolve({ slug: TENANT_SLUG }) };
    const callAsManager = <T>(fn: () => Promise<T>) => withNextRequestCookies(managerCookie, fn);

    // 1. Staff: anti-auto-escalamiento, permisos no poseídos y aislamiento por sucursal
    const selfEsc = await callAsManager(() =>
      staffRoute.PATCH(
        new NextRequest('http://localhost/api/admin/homedeluxe2026/staff', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: managerAId, accessible_store_ids: [] }),
        }),
        routeParams
      )
    );
    assert.equal(selfEsc.status, 403);

    const permEsc = await callAsManager(() =>
      staffRoute.POST(
        new NextRequest('http://localhost/api/admin/homedeluxe2026/staff', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            full_name: 'Escalated',
            email: `esc-${ts}@test.local`,
            role: 'CASHIER',
            password: 'Password!1234',
            assigned_store_id: storeAId,
            custom_permissions: ['appointments'],
          }),
        }),
        routeParams
      )
    );
    assert.equal(permEsc.status, 403);

    const crossCreateStaff = await callAsManager(() =>
      staffRoute.POST(
        new NextRequest('http://localhost/api/admin/homedeluxe2026/staff', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            full_name: 'Cross B',
            email: `crossb-${ts}@test.local`,
            role: 'CASHIER',
            password: 'Password!1234',
            assigned_store_id: storeBId,
          }),
        }),
        routeParams
      )
    );
    assert.equal(crossCreateStaff.status, 403);

    const crossEditStaff = await callAsManager(() =>
      staffRoute.PATCH(
        new NextRequest('http://localhost/api/admin/homedeluxe2026/staff', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: repBId, full_name: 'Hijacked B' }),
        }),
        routeParams
      )
    );
    assert.equal(crossEditStaff.status, 403);

    const staffListRes = await callAsManager(() =>
      staffRoute.GET(new NextRequest('http://localhost/api/admin/homedeluxe2026/staff'), routeParams)
    );
    assert.equal(staffListRes.status, 200);
    const staffListJson = await staffListRes.json();
    assert.equal(staffListJson.staff.some((s: { id: string }) => s.id === repBId), false);

    // 2. Cuentas corporativas store_id IS NULL bloqueadas en CxP y Tesorería
    const accListRes = await callAsManager(() =>
      payAccountsRoute.GET(
        new NextRequest('http://localhost/api/admin/homedeluxe2026/cxp/payment-accounts'),
        routeParams
      )
    );
    assert.equal(accListRes.status, 200);
    const accListJson = await accListRes.json();
    assert.equal(
      (accListJson.accounts || []).some((a: { id: string }) => a.id === corpAccId),
      false
    );

    const patchCorpAcc = await callAsManager(() =>
      payAccountsRoute.PATCH(
        new NextRequest('http://localhost/api/admin/homedeluxe2026/cxp/payment-accounts', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            account_id: corpAccId,
            entry_type: 'MANUAL_ADJUSTMENT',
            delta_original: 100,
            notes: 'Intento ajuste banco corporativo',
          }),
        }),
        routeParams
      )
    );
    assert.equal(patchCorpAcc.status, 403);

    const corpTransfer = await callAsManager(() =>
      transfersRoute.POST(
        new NextRequest('http://localhost/api/tenant/homedeluxe2026/treasury/transfers', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            transfer_kind: 'VAULT_TO_BANK',
            source_account_id: storeAAccId,
            destination_account_id: corpAccId,
            sent_amount_original: 10,
          }),
        }),
        routeParams
      )
    );
    assert.equal(corpTransfer.status, 403);

    // 3. Rutas globales bloqueadas para gerente de sucursal
    const storesGetRes = await callAsManager(() =>
      storesRoute.GET(new NextRequest('http://localhost/api/tenant/homedeluxe2026/stores'), routeParams)
    );
    assert.equal(storesGetRes.status, 200);
    const storesGetJson = await storesGetRes.json();
    assert.equal((storesGetJson.stores || []).some((s: { id: string }) => s.id === storeBId), false);

    const storesPostRes = await callAsManager(() =>
      storesRoute.POST(
        new NextRequest('http://localhost/api/tenant/homedeluxe2026/stores', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Hack Store', code: 'HACK' }),
        }),
        routeParams
      )
    );
    assert.equal(storesPostRes.status, 403);

    const storesPatchRes = await callAsManager(() =>
      storesRoute.PATCH(
        new NextRequest('http://localhost/api/tenant/homedeluxe2026/stores', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: storeBId, name: 'Hack' }),
        }),
        routeParams
      )
    );
    assert.equal(storesPatchRes.status, 403);

    assert.equal(
      (
        await callAsManager(() =>
          taxesRoute.POST(
            new NextRequest('http://localhost/api/tenant/homedeluxe2026/fiscal/taxes', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({}),
            }),
            routeParams
          )
        )
      ).status,
      403
    );

    assert.equal(
      (
        await callAsManager(() =>
          ediRoute.GET(new NextRequest('http://localhost/api/tenant/homedeluxe2026/fiscal/edi-config'), routeParams)
        )
      ).status,
      403
    );

    assert.equal(
      (
        await callAsManager(() =>
          ediRoute.POST(
            new NextRequest('http://localhost/api/tenant/homedeluxe2026/fiscal/edi-config', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({}),
            }),
            routeParams
          )
        )
      ).status,
      403
    );

    assert.equal(
      (
        await callAsManager(() =>
          localVeRoute.POST(
            new NextRequest('http://localhost/api/admin/homedeluxe2026/plugins/local-venezuela', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action: 'sync' }),
            }),
            routeParams
          )
        )
      ).status,
      403
    );

    assert.equal(
      (
        await callAsManager(() =>
          payEmpRoute.GET(new NextRequest('http://localhost/api/admin/homedeluxe2026/payroll/employees'), routeParams)
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          payRunsRoute.GET(new NextRequest('http://localhost/api/admin/homedeluxe2026/payroll/runs'), routeParams)
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          payRepRoute.GET(new NextRequest('http://localhost/api/admin/homedeluxe2026/payroll/reports'), routeParams)
        )
      ).status,
      403
    );

    assert.equal(
      (
        await callAsManager(() =>
          cxpAgingRoute.GET(new NextRequest('http://localhost/api/admin/homedeluxe2026/cxp/aging'), routeParams)
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          cxpCompRoute.GET(new NextRequest('http://localhost/api/admin/homedeluxe2026/cxp/compensations'), routeParams)
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          cxpSupRoute.POST(
            new NextRequest('http://localhost/api/admin/homedeluxe2026/cxp/suppliers', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ name: 'Prov X' }),
            }),
            routeParams
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          cxpBillsRoute.POST(
            new NextRequest('http://localhost/api/admin/homedeluxe2026/cxp/bills', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ supplier_id: corpAccId, total_primary: 10 }),
            }),
            routeParams
          )
        )
      ).status,
      403
    );

    // 4. Aislamiento cross-branch CxC / Quotes / Delivery
    const cxcIdParams = { params: Promise.resolve({ slug: TENANT_SLUG, id: cxcBId }) };
    assert.equal(
      (
        await callAsManager(() =>
          cxcAccIdRoute.GET(
            new NextRequest(`http://localhost/api/admin/homedeluxe2026/cxc/accounts/${cxcBId}`),
            cxcIdParams
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          cxcAccIdRoute.PATCH(
            new NextRequest(`http://localhost/api/admin/homedeluxe2026/cxc/accounts/${cxcBId}`, {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action: 'UPDATE_DETAILS', notes: 'Cross B' }),
            }),
            cxcIdParams
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          cxcPayRoute.POST(
            new NextRequest('http://localhost/api/admin/homedeluxe2026/cxc/payments', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                account_id: cxcBId,
                amount_primary: 10,
                payment_method: 'CASH',
              }),
            }),
            routeParams
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          cxcTrancheRoute.PATCH(
            new NextRequest(`http://localhost/api/admin/homedeluxe2026/cxc/tranches/${trancheBId}`, {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                settled_amount_primary: 75,
                settlement_reference: 'REF-CROSS-B',
              }),
            }),
            { params: Promise.resolve({ slug: TENANT_SLUG, id: trancheBId! }) }
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          cxcAccRoute.POST(
            new NextRequest('http://localhost/api/admin/homedeluxe2026/cxc/accounts', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                customer_id: custId,
                customer_name: 'Cli B',
                customer_phone: '04142222222',
                order_id: orderBId,
                original_amount_primary: 150,
              }),
            }),
            routeParams
          )
        )
      ).status,
      403
    );

    const quoteIdParams = { params: Promise.resolve({ slug: TENANT_SLUG, id: quoteBId }) };
    assert.equal(
      (
        await callAsManager(() =>
          quoteIdRoute.GET(
            new NextRequest(`http://localhost/api/admin/homedeluxe2026/sales/quotes/${quoteBId}`),
            quoteIdParams
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          quoteDupRoute.POST(
            new NextRequest(`http://localhost/api/admin/homedeluxe2026/sales/quotes/${quoteBId}/duplicate`, {
              method: 'POST',
            }),
            quoteIdParams
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          quoteStatusRoute.POST(
            new NextRequest(`http://localhost/api/admin/homedeluxe2026/sales/quotes/${quoteBId}/status`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ status: 'ACCEPTED' }),
            }),
            quoteIdParams
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          quoteConvRoute.POST(
            new NextRequest(`http://localhost/api/admin/homedeluxe2026/sales/quotes/${quoteBId}/convert`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({}),
            }),
            quoteIdParams
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await callAsManager(() =>
          salesRepsRoute.POST(
            new NextRequest('http://localhost/api/admin/homedeluxe2026/sales/reps', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ staff_id: repBId, monthly_target_primary: 999 }),
            }),
            routeParams
          )
        )
      ).status,
      403
    );

    const quotesListRes = await callAsManager(() =>
      quotesRoute.GET(new NextRequest('http://localhost/api/admin/homedeluxe2026/sales/quotes'), routeParams)
    );
    assert.equal(quotesListRes.status, 200);
    const quotesListJson = await quotesListRes.json();
    assert.equal((quotesListJson.quotes || []).some((q: { id: string }) => q.id === quoteBId), false);

    const delivRes = await callAsManager(() =>
      deliveryRepRoute.GET(new NextRequest('http://localhost/api/tenant/homedeluxe2026/delivery/reports'), routeParams)
    );
    assert.equal(delivRes.status, 200);
    const delivJson = await delivRes.json();
    const topZones: Array<{ zone_name?: string }> = delivJson.report?.zones_top_revenue || [];
    assert.equal(topZones.some((z) => z.zone_name === 'Zona B R211'), false);

    // 5. POST /cxc/accounts con orderAId recalcula monto original y tasa desde la orden real en BD
    const cxcCreateRes = await callAsManager(() =>
      cxcAccRoute.POST(
        new NextRequest('http://localhost/api/admin/homedeluxe2026/cxc/accounts', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            customer_id: custId,
            customer_name: 'Cli A',
            customer_phone: '04141111111',
            order_id: orderAId,
            original_amount_primary: 1, // Manipulado: orden real vale 80.00
            down_payment_primary: 10,
            down_payment_method: 'PAGO_MOVIL',
            down_payment_currency: secondaryCur,
            down_payment_exchange_rate: 999, // Manipulado: tasa real de orden = 55.0000
          }),
        }),
        routeParams
      )
    );
    assert.equal(cxcCreateRes.status, 200);
    const cxcCreateJson = await cxcCreateRes.json();
    assert.ok(cxcCreateJson.account?.id);
    createdCxcIds.push(cxcCreateJson.account.id);
    assert.equal(Number(cxcCreateJson.account.original_amount_primary), 80);
    assert.equal(Number(cxcCreateJson.account.balance_primary), 70);

    const downPayRow = (
      await pool.query<{ exchange_rate_applied: string; amount_original: string }>(
        `SELECT exchange_rate_applied, amount_original FROM "${SCHEMA}".cxc_payments WHERE account_id = $1 LIMIT 1`,
        [cxcCreateJson.account.id]
      )
    ).rows[0];
    assert.equal(Number(downPayRow.exchange_rate_applied), 55);
    assert.equal(Number(downPayRow.amount_original), 550);
  } finally {
    if (createdCxcIds.length > 0) {
      await pool.query(`DELETE FROM "${SCHEMA}".cxc_payments WHERE account_id = ANY($1::uuid[])`, [createdCxcIds]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".cxc_financing_tranches WHERE account_id = ANY($1::uuid[])`, [createdCxcIds]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".cxc_accounts WHERE id = ANY($1::uuid[])`, [createdCxcIds]).catch(() => {});
    }
    if (trancheBId) await pool.query(`DELETE FROM "${SCHEMA}".cxc_financing_tranches WHERE id = $1`, [trancheBId]).catch(() => {});
    if (cxcBId) await pool.query(`DELETE FROM "${SCHEMA}".cxc_accounts WHERE id = $1`, [cxcBId]).catch(() => {});
    if (quoteBId) await pool.query(`DELETE FROM "${SCHEMA}".sales_quotes WHERE id = $1`, [quoteBId]).catch(() => {});
    if (routeBId) await pool.query(`DELETE FROM "${SCHEMA}".df_dispatch_routes WHERE id = $1`, [routeBId]).catch(() => {});
    if (orderAId || orderBId) {
      await pool
        .query(`DELETE FROM "${SCHEMA}".orders WHERE id = ANY($1::uuid[])`, [[orderAId, orderBId].filter(Boolean)])
        .catch(() => {});
    }
    if (custId) await pool.query(`DELETE FROM "${SCHEMA}".customers WHERE id = $1`, [custId]).catch(() => {});
    if (corpAccId || storeAAccId) {
      await pool
        .query(`DELETE FROM "${SCHEMA}".cxp_payment_accounts WHERE id = ANY($1::uuid[])`, [[corpAccId, storeAAccId].filter(Boolean)])
        .catch(() => {});
    }
    if (managerAId || repBId) {
      await pool
        .query(`DELETE FROM "${SCHEMA}".staff_profiles WHERE id = ANY($1::uuid[])`, [[managerAId, repBId].filter(Boolean)])
        .catch(() => {});
    }
    if (storeBId) await pool.query(`DELETE FROM "${SCHEMA}".stores WHERE id = $1`, [storeBId]).catch(() => {});

    if (hadDeliveryRow) {
      await pool
        .query(`UPDATE platform.tenant_plugins SET is_active = $1 WHERE tenant_id = $2 AND plugin_id = 'delivery_fleet'`, [
          prevDeliveryActive,
          tenantRow.id,
        ])
        .catch(() => {});
    } else {
      await pool
        .query(`DELETE FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'delivery_fleet'`, [tenantRow.id])
        .catch(() => {});
    }
    invalidateTenantCache(TENANT_SLUG);
  }
});
