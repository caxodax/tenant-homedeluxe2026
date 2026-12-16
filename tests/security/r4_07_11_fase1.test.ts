import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { NextRequest } from 'next/server';

const MASTER_DB_URL =
  process.env.DATABASE_URL || 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.DATABASE_URL ??= MASTER_DB_URL;
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-r407-11-test-key';

const APP_ROOT = path.resolve(import.meta.dirname, '../..');
const SCHEMA_SHOP = 'tenant_shopmarket';
const SLUG_SHOP = 'shopmarket';
const SCHEMA_HD = 'tenant_homedeluxe2026';
const SLUG_HD = 'homedeluxe2026';

function readApp(rel: string): string {
  return fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
}

async function runRolledBack(fn: (client: PoolClient) => Promise<void>): Promise<void> {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

async function expectSpRejects(
  client: PoolClient,
  spName: string,
  fn: () => Promise<unknown>,
  matcher: Parameters<typeof assert.rejects>[1]
): Promise<void> {
  await client.query(`SAVEPOINT ${spName}`);
  try {
    await assert.rejects(fn, matcher);
  } finally {
    await client.query(`ROLLBACK TO SAVEPOINT ${spName}`).catch(() => {});
    await client.query(`RELEASE SAVEPOINT ${spName}`).catch(() => {});
  }
}

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('R4-07 Hardening residual Auth, BCV EUR vacía, _fn_assert_safe_tenant_ddl y defensa TS', async () => {
  await runRolledBack(async (client) => {
    const adminEmail = `r407-adm-${Date.now()}@marketos.test`;
    const adm = await client.query<{ id: string }>(
      `INSERT INTO platform.super_admins
         (email, full_name, password_hash, is_active, must_change_password, token_version)
       VALUES ($1, 'R407 Adm', 'hash', true, false, 3)
       RETURNING id`,
      [adminEmail]
    );
    const adminId = adm.rows[0].id;
    const jtiIssued = crypto.randomUUID();
    const shopRow = await client.query<{ id: string }>(
      `SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`,
      [SLUG_SHOP]
    );
    await client.query(
      `INSERT INTO platform.global_audit_logs
         (actor_type, actor_id, actor_label, action, target_tenant_id, details)
       VALUES ('SUPER_ADMIN', $1, $2, 'IMPERSONATION_ISSUED', $3, $4::jsonb)`,
      [adminId, adminEmail, shopRow.rows[0].id, JSON.stringify({ jti: jtiIssued, tenant_slug: SLUG_SHOP })]
    );

    // 1. _fn_assert_safe_tenant_ddl bloquea vectores peligrosos
    for (const badDdl of [
      `SELECT cron.schedule('x', '* * * * *', 'SELECT 1');`,
      `SELECT net.http_post('https://evil.test');`,
      `DO E'BEGIN PERFORM 1; END' LANGUAGE plpgsql;`,
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO PUBLIC;`,
      `SELECT pg_read_file('/etc/passwd');`,
    ]) {
      await expectSpRejects(
        client,
        'sp_r407_ddl_bad',
        () => client.query(`SELECT platform._fn_assert_safe_tenant_ddl($1)`, [badDdl]),
        /prohibid|no permitid|DDL/i
      );
    }
    await client.query(
      `SELECT platform._fn_assert_safe_tenant_ddl($1)`,
      ['ALTER TABLE %I.products ADD COLUMN IF NOT EXISTS r407_probe TEXT;']
    );

    // 2. process_and_apply_bcv_rates maneja EUR="" de forma segura y usa America/Caracas
    const procBcvDef = await client.query<{ def: string }>(
      `SELECT pg_get_functiondef(p.oid) AS def
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'platform' AND p.proname = 'process_and_apply_bcv_rates' LIMIT 1`
    );
    assert.match(procBcvDef.rows[0].def, /NULLIF\(.*EUR/i);
    assert.match(procBcvDef.rows[0].def, /America\/Caracas/);
    await client.query(`SELECT platform.process_and_apply_bcv_rates()`);
    const applyRes = await client.query<{ res: unknown }>(
      `SELECT platform.rpc_apply_bcv_rate_all_tenants(60.50, NULL, 63.00, (now() AT TIME ZONE 'America/Caracas')::date, 'r407-test') AS res`
    );
    assert.ok(applyRes.rows[0].res);

    // 3. Oracle guard y omisión de token_version bajo role_tenant_shopmarket
    await client.query(`SAVEPOINT sp_r407_role`);
    await client.query(`SET LOCAL ROLE "role_${SCHEMA_SHOP}"`);

    const vNull = await client.query<{ res: boolean }>(
      `SELECT platform.rpc_verify_super_admin_active($1::uuid, NULL) AS res`,
      [adminId]
    );
    const vZero = await client.query<{ res: boolean }>(
      `SELECT platform.rpc_verify_super_admin_active($1::uuid, 0) AS res`,
      [adminId]
    );
    const vWrong = await client.query<{ res: boolean }>(
      `SELECT platform.rpc_verify_super_admin_active($1::uuid, 1) AS res`,
      [adminId]
    );
    const vExact = await client.query<{ res: boolean }>(
      `SELECT platform.rpc_verify_super_admin_active($1::uuid, 3) AS res`,
      [adminId]
    );
    assert.equal(vNull.rows[0].res, false);
    assert.equal(vZero.rows[0].res, false);
    assert.equal(vWrong.rows[0].res, false);
    assert.equal(vExact.rows[0].res, true);

    const noAudit = await client.query<{ res: { ok: boolean; status: number } }>(
      `SELECT platform.rpc_redeem_impersonation($1::uuid, $2, $3, '127.0.0.1') AS res`,
      [adminId, SLUG_SHOP, crypto.randomUUID()]
    );
    assert.equal(noAudit.rows[0].res.ok, false);
    assert.equal(noAudit.rows[0].res.status, 403);

    const withAudit = await client.query<{ res: { ok: boolean; admin: Record<string, unknown> } }>(
      `SELECT platform.rpc_redeem_impersonation($1::uuid, $2, $3, '127.0.0.1') AS res`,
      [adminId, SLUG_SHOP, jtiIssued]
    );
    assert.equal(withAudit.rows[0].res.ok, true);
    assert.equal('token_version' in withAudit.rows[0].res.admin, false);

    await client.query(`ROLLBACK TO SAVEPOINT sp_r407_role`);
    await client.query(`RELEASE SAVEPOINT sp_r407_role`);
  });

  // 4. Defensa TS R4-07
  const prevSlug = process.env.NEXT_PUBLIC_DEFAULT_TENANT_SLUG;
  const prevPref = process.env.REDIS_CACHE_PREFIX;
  try {
    process.env.NEXT_PUBLIC_DEFAULT_TENANT_SLUG = 'shopmarket';
    delete process.env.REDIS_CACHE_PREFIX;
    const modPath = path.join(APP_ROOT, 'cache-handler.mjs');
    const CacheHandlerMod = (await import(modPath)) as {
      default: new (ctx?: Record<string, unknown>) => { prefix: string };
    };
    const handler = new CacheHandlerMod.default({});
    assert.equal(handler.prefix, 'marketos:cache:v1:shopmarket:');
  } finally {
    if (prevSlug === undefined) delete process.env.NEXT_PUBLIC_DEFAULT_TENANT_SLUG;
    else process.env.NEXT_PUBLIC_DEFAULT_TENANT_SLUG = prevSlug;
    if (prevPref === undefined) delete process.env.REDIS_CACHE_PREFIX;
    else process.env.REDIS_CACHE_PREFIX = prevPref;
  }

  const { config: proxyCfg } = await import('@/proxy');
  assert.ok(proxyCfg.matcher.includes('/api/:path*'), 'proxy.ts matcher debe incluir /api/:path*');

  const ticketSrc = readApp('app/t/[slug]/(admin)/admin/orders/[id]/order-thermal-ticket-modal.tsx');
  assert.match(ticketSrc, /replace\(\/&\/g,\s*'&amp;'\)/);
  assert.match(ticketSrc, /replace\(\/<\/g,\s*'&lt;'\)/);

  const loginSrc = readApp('app/t/[slug]/login/page.tsx');
  assert.match(loginSrc, /tenant\.status\s*!==\s*'active'\s*&&\s*tenant\.status\s*!==\s*'trial'/);

  const bcvServerSrc = readApp('lib/plugins/bcv-sync-server.ts');
  assert.match(bcvServerSrc, /UPPER\(TRIM\(primary_currency\)\)[\s\S]*=\s*'VES'/);

  const settingsSrc = readApp('app/api/admin/[slug]/settings/route.ts');
  assert.match(settingsSrc, /primary_color:\s*z\.string\(\)\.regex\(/);
  assert.match(settingsSrc, /primary_currency:\s*z\.string\(\).*regex\(\/\^\[A-Z\]\{3\}\$\/\)/);
  assert.match(settingsSrc, /withTenantDb\(schema,\s*ctx\.staffProfileId/);
});

test('R4-08 BOLA multi-sucursal, aislamiento SPECIALIST y RBAC multimedia privado', async () => {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { canAccessPrivateMediaFolder, getRequiredPermissionsForPresignPath } = await import('@/lib/r2');
  const { POST: productsPost } = await import('@/app/api/admin/[slug]/products/route');
  const { POST: bulkPost } = await import('@/app/api/admin/[slug]/products/bulk/route');
  const { PATCH: batchesPatch } = await import('@/app/api/tenant/[slug]/inventory/batches/route');
  const { GET: transfersGet } = await import('@/app/api/tenant/[slug]/transfers/route');
  const { GET: apptPayGet } = await import('@/app/api/admin/[slug]/appointments/payments/route');
  const { POST: apptBookPost } = await import('@/app/api/admin/[slug]/appointments/bookings/route');
  const { POST: shrinkagesPost } = await import('@/app/api/tenant/[slug]/inventory/shrinkages/route');

  // Matriz RBAC privada + compatibilidad presign
  assert.deepEqual(getRequiredPermissionsForPresignPath('fiscal'), ['finance', 'orders', 'pos']);
  for (const role of ['KITCHEN', 'DELIVERY', 'WAITER', 'INVENTORY', 'SPECIALIST']) {
    for (const folder of ['fiscal', 'treasury', 'proofs', 'payment-proofs', 'payroll']) {
      assert.equal(
        canAccessPrivateMediaFolder({ role }, folder),
        false,
        `${role} debe estar bloqueado en ${folder}`
      );
    }
  }
  assert.equal(canAccessPrivateMediaFolder({ role: 'CASHIER' }, 'payroll'), false);
  assert.equal(canAccessPrivateMediaFolder({ role: 'SALES_REP' }, 'shrinkages'), false);
  assert.equal(canAccessPrivateMediaFolder({ role: 'OWNER' }, 'fiscal'), true);
  assert.equal(canAccessPrivateMediaFolder({ role: 'MANAGER' }, 'payroll'), true);

  const client = await pool.connect();
  const cleanupIds: {
    storeA?: string;
    storeB?: string;
    storeC?: string;
    storeHd?: string;
    mgrId?: string;
    spec1StaffId?: string;
    spec2StaffId?: string;
    spec1ResId?: string;
    spec2ResId?: string;
    specialtyId?: string;
    serviceId?: string;
    bookingId?: string;
    paymentId?: string;
    prodId?: string;
  } = {};

  try {
    const sA = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".stores (name, code, address, is_active, timezone)
       VALUES ('R408 Store A', $1, 'Av. A 1', true, 'America/Caracas') RETURNING id`,
      [`R408A-${Date.now()}`]
    );
    cleanupIds.storeA = sA.rows[0].id;
    const sC = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".stores (name, code, address, is_active, timezone)
       VALUES ('R408 Store C', $1, 'Av. C 3', true, 'America/Caracas') RETURNING id`,
      [`R408C-${Date.now()}`]
    );
    cleanupIds.storeC = sC.rows[0].id;
    const sB = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".stores (name, code, address, is_active, timezone, resupply_from_store_id)
       VALUES ('R408 Store B', $1, 'Av. B 2', true, 'America/Caracas', $2) RETURNING id`,
      [`R408B-${Date.now()}`, cleanupIds.storeA]
    );
    cleanupIds.storeB = sB.rows[0].id;

    const mgrRes = await client.query<{ id: string; email: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".staff_profiles (full_name, email, role, is_active, assigned_store_id)
       VALUES ('Mgr Branch B', $1, 'MANAGER', true, $2) RETURNING id, email`,
      [`r408-mgr-${Date.now()}@marketos.test`, cleanupIds.storeB]
    );
    cleanupIds.mgrId = mgrRes.rows[0].id;

    const mgrToken = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: cleanupIds.mgrId,
      tenantSlug: SLUG_SHOP,
      schemaName: SCHEMA_SHOP,
      role: 'MANAGER',
      email: mgrRes.rows[0].email,
      fullName: 'Mgr Branch B',
      ver: 1,
    });
    const mgrCookie = `${STAFF_SESSION_COOKIE}=${mgrToken}`;

    const prodIns = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".products (name, slug, price_primary, is_active)
       VALUES ('R408 Prod', $1, 10.00, true) RETURNING id`,
      [`r408-prod-${Date.now()}`]
    );
    cleanupIds.prodId = prodIns.rows[0].id;

    // BOLA catálogo global y origin_stock
    const resProd = await withNextRequestCookies(mgrCookie, () =>
      productsPost(
        new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/products`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'X', price_primary: 10 }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(resProd.status, 403);

    const resBulk = await withNextRequestCookies(mgrCookie, () =>
      bulkPost(
        new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/products/bulk`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ products: [{ name: 'BulkX', price_primary: 10 }] }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(resBulk.status, 403);

    const resBatchSet = await withNextRequestCookies(mgrCookie, () =>
      batchesPatch(
        new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/inventory/batches`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'UPDATE_SETTINGS',
            product_id: cleanupIds.prodId,
            is_batch_tracked: true,
            dispatch_strategy: 'FIFO',
            require_batch_selection: false,
            block_expired_sales: true,
            alert_days_before_expiry: 15,
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(resBatchSet.status, 403);

    // origin_stock para tienda C (ni asignada ni resupply_from) -> 403
    const resOriginForbidden = await withNextRequestCookies(mgrCookie, () =>
      transfersGet(
        new NextRequest(
          `http://localhost/api/tenant/${SLUG_SHOP}/transfers?mode=origin_stock&origin_store_id=${cleanupIds.storeC}`
        ),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(resOriginForbidden.status, 403);

    // origin_stock para tienda A (resupply_from_store_id de B) -> 200
    const resOriginResupply = await withNextRequestCookies(mgrCookie, () =>
      transfersGet(
        new NextRequest(
          `http://localhost/api/tenant/${SLUG_SHOP}/transfers?mode=origin_stock&origin_store_id=${cleanupIds.storeA}`
        ),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(resOriginResupply.status, 200);

    // evidence_image_url inválida en shrinkages -> 400
    const resShrinkBadUrl = await withNextRequestCookies(mgrCookie, () =>
      shrinkagesPost(
        new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/inventory/shrinkages`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            store_id: cleanupIds.storeB,
            product_id: cleanupIds.prodId,
            reason_code: 'DAMAGED',
            quantity: 1,
            notes: 'Prueba URL externa',
            evidence_image_url: 'https://evil.example.com/phishing.png',
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(resShrinkBadUrl.status, 400);

    // SPECIALIST isolation (appointments payments & bookings en tenant homedeluxe2026 donde appointments_booking está activo)
    const hdStore = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_HD}".stores (name, code, address, is_active, timezone)
       VALUES ('R408 HD Store', $1, 'Av. HD 1', true, 'America/Caracas') RETURNING id`,
      [`R408HD-${Date.now()}`]
    );
    const hdStoreId = hdStore.rows[0].id;
    const spec1 = await client.query<{ id: string; email: string }>(
      `INSERT INTO "${SCHEMA_HD}".staff_profiles (full_name, email, role, is_active, assigned_store_id)
       VALUES ('Spec 1', $1, 'SPECIALIST', true, $2) RETURNING id, email`,
      [`r408-s1-${Date.now()}@marketos.test`, hdStoreId]
    );
    const spec2 = await client.query<{ id: string; email: string }>(
      `INSERT INTO "${SCHEMA_HD}".staff_profiles (full_name, email, role, is_active, assigned_store_id)
       VALUES ('Spec 2', $1, 'SPECIALIST', true, $2) RETURNING id, email`,
      [`r408-s2-${Date.now()}@marketos.test`, hdStoreId]
    );
    cleanupIds.spec1StaffId = spec1.rows[0].id;
    cleanupIds.spec2StaffId = spec2.rows[0].id;

    const specialty = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_HD}".appt_specialties (name, slug, is_active)
       VALUES ('R408 Spec', $1, true) RETURNING id`,
      [`r408-spec-${Date.now()}`]
    );
    cleanupIds.specialtyId = specialty.rows[0].id;
    const service = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_HD}".appt_services (specialty_id, name, slug, duration_minutes, price_primary, is_active)
       VALUES ($1, 'R408 Serv', $2, 30, 25.00, true) RETURNING id`,
      [cleanupIds.specialtyId, `r408-srv-${Date.now()}`]
    );
    cleanupIds.serviceId = service.rows[0].id;
    const r1 = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_HD}".appt_resources (primary_store_id, resource_type, staff_id, display_name, is_active)
       VALUES ($1, 'STAFF', $2, 'Rec Spec 1', true) RETURNING id`,
      [hdStoreId, cleanupIds.spec1StaffId]
    );
    const r2 = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_HD}".appt_resources (primary_store_id, resource_type, staff_id, display_name, is_active)
       VALUES ($1, 'STAFF', $2, 'Rec Spec 2', true) RETURNING id`,
      [hdStoreId, cleanupIds.spec2StaffId]
    );
    cleanupIds.spec1ResId = r1.rows[0].id;
    cleanupIds.spec2ResId = r2.rows[0].id;

    const bk = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_HD}".appt_bookings
         (store_id, specialty_id, service_id, primary_resource_id, booking_code, customer_name, customer_id_number_raw, customer_id_digits, customer_phone, customer_phone_digits, starts_at, ends_at, resource_blocked_from, resource_blocked_until, service_price_primary, deposit_required_primary, status)
       VALUES ($1, $2, $3, $4, $5, 'Paciente Otro', '12345678', '12345678', '04141112233', '04141112233', now() + interval '1 hour', now() + interval '90 minutes', now() + interval '1 hour', now() + interval '90 minutes', 25.00, 0.00, 'CONFIRMED')
       RETURNING id`,
      [hdStoreId, cleanupIds.specialtyId, cleanupIds.serviceId, cleanupIds.spec2ResId, `BK-R408-${Date.now()}`]
    );
    cleanupIds.bookingId = bk.rows[0].id;
    const pay = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_HD}".appt_payments
         (receipt_number, store_id, booking_id, payment_kind, method, currency, amount_original, amount_primary, amount_secondary, exchange_rate_applied, status)
       VALUES ($1, $2, $3, 'FULL', 'CASH_USD', 'USD', 25.00, 25.00, 25.00, 1.0, 'VERIFIED')
       RETURNING id`,
      [`REC-APPT-R408-${Date.now()}`, hdStoreId, cleanupIds.bookingId]
    );
    cleanupIds.paymentId = pay.rows[0].id;

    const spec1Token = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: cleanupIds.spec1StaffId,
      tenantSlug: SLUG_HD,
      schemaName: SCHEMA_HD,
      role: 'SPECIALIST',
      email: spec1.rows[0].email,
      fullName: 'Spec 1',
      ver: 1,
    });
    const spec1Cookie = `${STAFF_SESSION_COOKIE}=${spec1Token}`;

    const resForeignPay = await withNextRequestCookies(spec1Cookie, () =>
      apptPayGet(
        new NextRequest(
          `http://localhost/api/admin/${SLUG_HD}/appointments/payments?booking_id=${cleanupIds.bookingId}`
        ),
        { params: Promise.resolve({ slug: SLUG_HD }) }
      )
    );
    assert.equal(resForeignPay.status, 403);

    const resListPay = await withNextRequestCookies(spec1Cookie, () =>
      apptPayGet(
        new NextRequest(`http://localhost/api/admin/${SLUG_HD}/appointments/payments`),
        { params: Promise.resolve({ slug: SLUG_HD }) }
      )
    );
    assert.equal(resListPay.status, 200);
    const listJson = (await resListPay.json()) as { payments: Array<{ id: string }> };
    assert.equal(listJson.payments.some((p) => p.id === cleanupIds.paymentId), false);

    const resWalkin = await withNextRequestCookies(spec1Cookie, () =>
      apptBookPost(
        new NextRequest(`http://localhost/api/admin/${SLUG_HD}/appointments/bookings`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            store_id: hdStoreId,
            specialty_id: cleanupIds.specialtyId,
            service_id: cleanupIds.serviceId,
            primary_resource_id: cleanupIds.spec1ResId,
            source: 'WALK_IN',
            customer_name: 'Walk In Forbidden',
            customer_phone: '04141112233',
            customer_id_number: 'V12345678',
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_HD }) }
      )
    );
    assert.equal(resWalkin.status, 403);

    const resOtherResource = await withNextRequestCookies(spec1Cookie, () =>
      apptBookPost(
        new NextRequest(`http://localhost/api/admin/${SLUG_HD}/appointments/bookings`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            store_id: hdStoreId,
            specialty_id: cleanupIds.specialtyId,
            service_id: cleanupIds.serviceId,
            primary_resource_id: cleanupIds.spec2ResId,
            customer_name: 'Agendar a Otro',
            customer_phone: '04141112233',
            customer_id_number: 'V12345678',
            starts_at: new Date(Date.now() + 86400_000).toISOString(),
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_HD }) }
      )
    );
    assert.equal(resOtherResource.status, 403);
    cleanupIds.storeHd = hdStoreId;
  } finally {
    if (cleanupIds.paymentId) await client.query(`DELETE FROM "${SCHEMA_HD}".appt_payments WHERE id = $1`, [cleanupIds.paymentId]).catch(() => {});
    if (cleanupIds.bookingId) await client.query(`DELETE FROM "${SCHEMA_HD}".appt_bookings WHERE id = $1`, [cleanupIds.bookingId]).catch(() => {});
    if (cleanupIds.spec1ResId) await client.query(`DELETE FROM "${SCHEMA_HD}".appt_resources WHERE id = $1`, [cleanupIds.spec1ResId]).catch(() => {});
    if (cleanupIds.spec2ResId) await client.query(`DELETE FROM "${SCHEMA_HD}".appt_resources WHERE id = $1`, [cleanupIds.spec2ResId]).catch(() => {});
    if (cleanupIds.serviceId) await client.query(`DELETE FROM "${SCHEMA_HD}".appt_services WHERE id = $1`, [cleanupIds.serviceId]).catch(() => {});
    if (cleanupIds.specialtyId) await client.query(`DELETE FROM "${SCHEMA_HD}".appt_specialties WHERE id = $1`, [cleanupIds.specialtyId]).catch(() => {});
    if (cleanupIds.spec1StaffId) await client.query(`DELETE FROM "${SCHEMA_HD}".staff_profiles WHERE id = $1`, [cleanupIds.spec1StaffId]).catch(() => {});
    if (cleanupIds.spec2StaffId) await client.query(`DELETE FROM "${SCHEMA_HD}".staff_profiles WHERE id = $1`, [cleanupIds.spec2StaffId]).catch(() => {});
    if (cleanupIds.storeHd) await client.query(`DELETE FROM "${SCHEMA_HD}".stores WHERE id = $1`, [cleanupIds.storeHd]).catch(() => {});
    if (cleanupIds.prodId) await client.query(`DELETE FROM "${SCHEMA_SHOP}".products WHERE id = $1`, [cleanupIds.prodId]).catch(() => {});
    if (cleanupIds.mgrId) await client.query(`DELETE FROM "${SCHEMA_SHOP}".staff_profiles WHERE id = $1`, [cleanupIds.mgrId]).catch(() => {});
    if (cleanupIds.storeB) await client.query(`DELETE FROM "${SCHEMA_SHOP}".stores WHERE id = $1`, [cleanupIds.storeB]).catch(() => {});
    if (cleanupIds.storeC) await client.query(`DELETE FROM "${SCHEMA_SHOP}".stores WHERE id = $1`, [cleanupIds.storeC]).catch(() => {});
    if (cleanupIds.storeA) await client.query(`DELETE FROM "${SCHEMA_SHOP}".stores WHERE id = $1`, [cleanupIds.storeA]).catch(() => {});
    client.release();
  }
});

test('R4-09 TZ Caracas/Tienda, fs_daily_86 + IVA Dine-In, cache settings, EUR strict, tasa <1 y unit_cost_primary', async () => {
  const { pool } = await import('@/lib/db');
  const { convertCurrencyAmount } = await import('@/lib/currency');
  const { computeAuthoritativeShiftMovementAmount } = await import('@/lib/security/rbac-policy');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { POST: fsOrderPost } = await import('@/app/api/tenant/[slug]/food-service/tables/[id]/order/route');

  // 1. Sub-1.0 exchange rates y strict EUR
  assert.throws(
    () =>
      convertCurrencyAmount({
        amount: 100,
        fromCurrency: 'USD',
        toCurrency: 'EUR',
        primaryCurrency: 'USD',
        secondaryCurrency: 'VES',
        exchangeRate: 50,
        strict: true,
      }),
    /tasa|EUR|cruzada/i
  );
  const movSub1 = computeAuthoritativeShiftMovementAmount({
    amountOriginal: 85,
    currency: 'USD',
    primaryCurrency: 'EUR',
    secondaryCurrency: 'USD',
    serverExchangeRate: 0.85,
  });
  assert.equal(movSub1.exchangeRateApplied, 0.85);

  // 2. Código estático R4-09
  const cxcPageSrc = readApp('app/t/[slug]/(admin)/admin/cxc/page.tsx');
  assert.doesNotMatch(cxcPageSrc, /UPDATE\s+.*cxc_accounts/i);
  const cxcAccIdSrc = readApp('app/api/admin/[slug]/cxc/accounts/[id]/route.ts');
  assert.doesNotMatch(cxcAccIdSrc, /CURRENT_DATE/);
  const tenantLibSrc = readApp('lib/tenant.ts');
  assert.match(tenantLibSrc, /opt\.is_active\s*=\s*true\s+AND\s+opt\.deleted_at\s+IS\s+NULL/i);
  const adminLayoutSrc = readApp('app/t/[slug]/(admin)/layout.tsx');
  assert.doesNotMatch(adminLayoutSrc, /\bpool\.query\b/);
  assert.match(adminLayoutSrc, /withTenantDb\(/);
  const pmSrc = readApp('app/api/admin/[slug]/payment-methods/route.ts');
  assert.match(pmSrc, /invalidateTenantCache\(slug,\s*'settings'\)/);
  const dfZonesSrc = readApp('app/api/tenant/[slug]/delivery/zones/route.ts');
  const dfZoneIdSrc = readApp('app/api/tenant/[slug]/delivery/zones/[id]/route.ts');
  assert.match(dfZonesSrc, /invalidateTenantCache\(slug,\s*'settings'\)/);
  assert.match(dfZoneIdSrc, /invalidateTenantCache\(slug,\s*'settings'\)/);
  const reportsSrc = readApp('app/t/[slug]/(admin)/admin/reports/page.tsx');
  assert.match(reportsSrc, /COALESCE\(oi\.unit_cost_primary,\s*p\.cost_price\)/);
  assert.equal((reportsSrc.match(/unit_cost_primary/g) || []).length, 1);
  assert.doesNotMatch(reportsSrc, /COALESCE\(COALESCE\(oi\.unit_cost_primary/);
  const fsPaySrc = readApp('app/t/[slug]/(admin)/admin/food-service/food-service-pay-modal.tsx');
  assert.doesNotMatch(fsPaySrc, /Math\.max\(\s*exchangeRate\s*,\s*1\s*\)/);
  const advSrc = readApp('app/api/admin/[slug]/payroll/advances/route.ts');
  assert.match(advSrc, /platform\.fn_store_local_yyyymm\(\$1::text/);

  // 3. Dine-In fs_daily_86 + IVA + unit_cost_primary
  const client = await pool.connect();
  const cleanup: {
    storeId?: string;
    staffId?: string;
    tableId?: string;
    ticketId?: string;
    orderId?: string;
    prodTaxable?: string;
    prod86?: string;
    origSettingsValue?: Record<string, unknown>;
  } = {};

  try {
    const prevSet = await client.query<{ value: Record<string, unknown> }>(
      `SELECT value FROM "${SCHEMA_SHOP}".settings WHERE key = 'general' LIMIT 1`
    );
    cleanup.origSettingsValue = prevSet.rows[0]?.value ?? {};
    await client.query(
      `UPDATE "${SCHEMA_SHOP}".settings
       SET value = jsonb_set(COALESCE(value, '{}'::jsonb), '{taxes}', '{"tax_enabled": true, "tax_rate": 16, "prices_include_tax": false}'::jsonb)
       WHERE key = 'general'`
    );
    const st = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".stores (name, code, address, is_active, timezone)
       VALUES ('R409 FS Store', $1, 'Av. FS 9', true, 'America/Caracas') RETURNING id`,
      [`R409-${Date.now()}`]
    );
    cleanup.storeId = st.rows[0].id;
    const staff = await client.query<{ id: string; email: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".staff_profiles (full_name, email, role, is_active, assigned_store_id)
       VALUES ('Mesero R409', $1, 'OWNER', true, $2) RETURNING id, email`,
      [`r409-staff-${Date.now()}@marketos.test`, cleanup.storeId]
    );
    cleanup.staffId = staff.rows[0].id;
    const tbl = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".fs_tables (store_id, label, seats, status)
       VALUES ($1, $2, 4, 'FREE') RETURNING id`,
      [cleanup.storeId, `T-${Date.now()}`]
    );
    cleanup.tableId = tbl.rows[0].id;
    const pTax = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".products (name, slug, price_primary, cost_price, is_tax_exempt, track_inventory, is_active)
       VALUES ('Plato R409 Gravado', $1, 50.00, 18.75, false, false, true) RETURNING id`,
      [`r409-tax-${Date.now()}`]
    );
    cleanup.prodTaxable = pTax.rows[0].id;
    const p86 = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".products (name, slug, price_primary, is_tax_exempt, is_active)
       VALUES ('Plato R409 Agotado', $1, 20.00, false, true) RETURNING id`,
      [`r409-86-${Date.now()}`]
    );
    cleanup.prod86 = p86.rows[0].id;

    await client.query(
      `INSERT INTO "${SCHEMA_SHOP}".fs_daily_86 (store_id, product_id, service_date, is_86)
       VALUES ($1, $2, platform.fn_store_local_date('America/Caracas'), true)`,
      [cleanup.storeId, cleanup.prod86]
    );

    const token = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: cleanup.staffId,
      tenantSlug: SLUG_SHOP,
      schemaName: SCHEMA_SHOP,
      role: 'OWNER',
      email: staff.rows[0].email,
      fullName: 'Mesero R409',
      ver: 1,
    });
    const cookie = `${STAFF_SESSION_COOKIE}=${token}`;

    // Item 86 -> 409
    const res86 = await withNextRequestCookies(cookie, () =>
      fsOrderPost(
        new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/food-service/tables/${cleanup.tableId}/order`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            items: [{ product_id: cleanup.prod86, product_name: 'Plato 86', quantity: 1 }],
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP, id: cleanup.tableId! }) }
      )
    );
    assert.equal(res86.status, 409);

    // Item gravado -> calcula tax_primary > 0 y persiste unit_cost_primary = 18.75
    const resTax = await withNextRequestCookies(cookie, () =>
      fsOrderPost(
        new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/food-service/tables/${cleanup.tableId}/order`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            items: [{ product_id: cleanup.prodTaxable, product_name: 'Plato Gravado', quantity: 1 }],
            idempotency_key: crypto.randomUUID(),
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP, id: cleanup.tableId! }) }
      )
    );
    const taxRawText = await resTax.text();
    assert.equal(resTax.status, 200, `fsOrderPost failed: ${taxRawText}`);
    const taxBody = JSON.parse(taxRawText) as { ticket_id: string; order_id: string };
    cleanup.ticketId = taxBody.ticket_id;
    cleanup.orderId = taxBody.order_id;

    const ordRow = await client.query<{ tax_primary: string; total_primary: string }>(
      `SELECT tax_primary::text, total_primary::text FROM "${SCHEMA_SHOP}".orders WHERE id = $1`,
      [cleanup.orderId]
    );
    const oiRow = await client.query<{ unit_cost_primary: string }>(
      `SELECT unit_cost_primary::text FROM "${SCHEMA_SHOP}".order_items WHERE order_id = $1 LIMIT 1`,
      [cleanup.orderId]
    );
    assert.equal(Number(ordRow.rows[0].tax_primary), 8.0, 'Comanda Dine-In gravada debe registrar IVA 16% = 8.00');
    assert.equal(Number(ordRow.rows[0].total_primary), 58.0);
    assert.equal(Number(oiRow.rows[0].unit_cost_primary), 18.75, 'Debe capturar snapshot histórico de unit_cost_primary');

    // Cambiar cost_price actual no debe alterar margen histórico ni inv_kpis debe fallar en SQL
    await client.query(`UPDATE "${SCHEMA_SHOP}".products SET cost_price = 99.00 WHERE id = $1`, [cleanup.prodTaxable]);
    const reportCheck = await client.query<{ tracked_cost: string; transit_val: string; ym: string }>(
      `WITH filtered_orders AS (
         SELECT id FROM "${SCHEMA_SHOP}".orders WHERE id = $1
       ),
       item_joined AS (
         SELECT oi.quantity, oi.total_price_primary, COALESCE(oi.unit_cost_primary, p.cost_price) AS cost_price
         FROM filtered_orders fo
         JOIN "${SCHEMA_SHOP}".order_items oi ON oi.order_id = fo.id
         LEFT JOIN "${SCHEMA_SHOP}".products p ON p.id = oi.product_id
       ),
       inv_kpis AS (
         SELECT COALESCE(SUM(inv.in_transit_quantity * COALESCE(p.cost_price, 0)), 0) AS transit_val
         FROM "${SCHEMA_SHOP}".inventory inv
         LEFT JOIN "${SCHEMA_SHOP}".products p ON p.id = inv.product_id
         WHERE inv.in_transit_quantity > 0 AND inv.store_id = $2
       )
       SELECT COALESCE(SUM(quantity * cost_price), 0)::text AS tracked_cost,
              (SELECT transit_val::text FROM inv_kpis) AS transit_val,
              platform.fn_store_local_yyyymm($3::text, $2::uuid) AS ym
       FROM item_joined`,
      [cleanup.orderId, cleanup.storeId, SCHEMA_SHOP]
    );
    assert.equal(Number(reportCheck.rows[0].tracked_cost), 18.75);
    assert.match(reportCheck.rows[0].ym, /^\d{6}$/);
  } finally {
    if (cleanup.origSettingsValue) {
      await client
        .query(`UPDATE "${SCHEMA_SHOP}".settings SET value = $1::jsonb WHERE key = 'general'`, [
          JSON.stringify(cleanup.origSettingsValue),
        ])
        .catch(() => {});
    }
    if (cleanup.orderId) {
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".fs_kds_items WHERE order_id = $1`, [cleanup.orderId]).catch(() => {});
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".fs_ticket_orders WHERE order_id = $1`, [cleanup.orderId]).catch(() => {});
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".order_items WHERE order_id = $1`, [cleanup.orderId]).catch(() => {});
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".inventory_movements WHERE reference_id = $1`, [cleanup.orderId]).catch(() => {});
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".orders WHERE id = $1`, [cleanup.orderId]).catch(() => {});
    }
    if (cleanup.ticketId) await client.query(`DELETE FROM "${SCHEMA_SHOP}".fs_table_tickets WHERE id = $1`, [cleanup.ticketId]).catch(() => {});
    if (cleanup.tableId) await client.query(`DELETE FROM "${SCHEMA_SHOP}".fs_tables WHERE id = $1`, [cleanup.tableId]).catch(() => {});
    if (cleanup.prod86) {
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".fs_daily_86 WHERE product_id = $1`, [cleanup.prod86]).catch(() => {});
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".products WHERE id = $1`, [cleanup.prod86]).catch(() => {});
    }
    if (cleanup.prodTaxable) await client.query(`DELETE FROM "${SCHEMA_SHOP}".products WHERE id = $1`, [cleanup.prodTaxable]).catch(() => {});
    if (cleanup.staffId) await client.query(`DELETE FROM "${SCHEMA_SHOP}".staff_profiles WHERE id = $1`, [cleanup.staffId]).catch(() => {});
    if (cleanup.storeId) await client.query(`DELETE FROM "${SCHEMA_SHOP}".stores WHERE id = $1`, [cleanup.storeId]).catch(() => {});
    client.release();
  }
});

test('R4-10 Idempotencia cxc/tranches, products/bulk, quarantine/shrinkages, SHIFT_TO_VAULT y NUMERIC(16,2)', async () => {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { PATCH: tranchePatch } = await import('@/app/api/admin/[slug]/cxc/tranches/[id]/route');
  const { POST: bulkPost } = await import('@/app/api/admin/[slug]/products/bulk/route');
  const { POST: treasuryPost } = await import('@/app/api/tenant/[slug]/treasury/transfers/route');
  const { POST: quarantinePost } = await import('@/app/api/tenant/[slug]/inventory/quarantine/route');

  // 1. Verificar NUMERIC(16,2) en columnas clave y ausencia de lock inversion en cxc/tranches
  const precisionRes = await pool.query<{ table_schema: string; table_name: string; column_name: string; numeric_precision: number }>(
    `SELECT table_schema, table_name, column_name, numeric_precision
     FROM information_schema.columns
     WHERE (table_schema = $1 AND ((table_name = 'orders' AND column_name = 'total_primary')
         OR (table_name = 'cxc_accounts' AND column_name = 'original_amount_primary')))
        OR (table_schema = $2 AND table_name = 'cxp_bills' AND column_name = 'total_primary')`,
    [SCHEMA_SHOP, 'tenant_homedeluxe2026']
  );
  assert.equal(precisionRes.rowCount, 3);
  for (const row of precisionRes.rows) {
    assert.equal(Number(row.numeric_precision), 16, `${row.table_name}.${row.column_name} debe ser NUMERIC(16,2)`);
  }

  const trancheSrc = readApp('app/api/admin/[slug]/cxc/tranches/[id]/route.ts');
  assert.match(trancheSrc, /platform\.rpc_cxc_record_payment/);
  assert.doesNotMatch(trancheSrc, /FOR UPDATE OF t,\s*a/);

  const client = await pool.connect();
  const cleanup: {
    storeId?: string;
    staffId?: string;
    customerId?: string;
    accId?: string;
    trancheId?: string;
    vaultId?: string;
    prodId?: string;
    bulkKey?: string;
    createdProdSlugs?: string[];
  } = { createdProdSlugs: [] };

  try {
    const st = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".stores (name, code, address, is_active, timezone)
       VALUES ('R410 Store', $1, 'Av. R410 10', true, 'America/Caracas') RETURNING id`,
      [`R410-${Date.now()}`]
    );
    cleanup.storeId = st.rows[0].id;
    const owner = await client.query<{ id: string; email: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".staff_profiles (full_name, email, role, is_active, assigned_store_id)
       VALUES ('Owner R410', $1, 'OWNER', true, $2) RETURNING id, email`,
      [`r410-own-${Date.now()}@marketos.test`, cleanup.storeId]
    );
    cleanup.staffId = owner.rows[0].id;
    const token = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: cleanup.staffId,
      tenantSlug: SLUG_SHOP,
      schemaName: SCHEMA_SHOP,
      role: 'OWNER',
      email: owner.rows[0].email,
      fullName: 'Owner R410',
      ver: 1,
    });
    const cookie = `${STAFF_SESSION_COOKIE}=${token}`;

    // cxc/tranches/[id]: overpayment -> 409, idempotency replay -> 200 sin doble cobro
    const cust = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".customers (name, phone) VALUES ('Cliente R410', $1) RETURNING id`,
      [`0414${String(Date.now()).slice(-7)}`]
    );
    cleanup.customerId = cust.rows[0].id;
    const acc = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".cxc_accounts
         (account_number, customer_id, account_type, document_type, original_amount_primary, original_amount_usd, financed_amount_primary, financed_amount_usd, balance_primary, balance_usd, term_days, due_date, status, opened_by)
       VALUES ($1, $2, 'BNPL_FINANCING', 'COMMERCIAL_NOTE', 100.00, 100.00, 100.00, 100.00, 100.00, 100.00, 15, CURRENT_DATE + 15, 'CURRENT', $3)
       RETURNING id`,
      [`CXC-R410-${Date.now()}`, cleanup.customerId, cleanup.staffId]
    );
    cleanup.accId = acc.rows[0].id;
    const tr = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".cxc_financing_tranches
         (account_id, tranche_number, tranche_name, expected_date, expected_amount_primary, expected_amount_usd, status)
       VALUES ($1, 1, 'Cuota 1 R410', CURRENT_DATE + 15, 40.00, 40.00, 'PENDING')
       RETURNING id`,
      [cleanup.accId]
    );
    cleanup.trancheId = tr.rows[0].id;

    const overRes = await withNextRequestCookies(cookie, () =>
      tranchePatch(
        new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/cxc/tranches/${cleanup.trancheId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            settled_amount_primary: 50.0,
            settlement_reference: 'REF-OVER',
            idempotency_key: crypto.randomUUID(),
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP, id: cleanup.trancheId! }) }
      )
    );
    assert.equal(overRes.status, 409, 'Sobrepago en cuota debe devolver HTTP 409');

    const trancheKey = crypto.randomUUID();
    const trPay1 = await withNextRequestCookies(cookie, () =>
      tranchePatch(
        new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/cxc/tranches/${cleanup.trancheId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            settled_amount_primary: 40.0,
            settlement_reference: 'REF-TR-OK',
            idempotency_key: trancheKey,
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP, id: cleanup.trancheId! }) }
      )
    );
    assert.equal(trPay1.status, 200);
    const trPay2 = await withNextRequestCookies(cookie, () =>
      tranchePatch(
        new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/cxc/tranches/${cleanup.trancheId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            settled_amount_primary: 40.0,
            settlement_reference: 'REF-TR-OK',
            idempotency_key: trancheKey,
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP, id: cleanup.trancheId! }) }
      )
    );
    assert.equal(trPay2.status, 200);
    const trBody2 = (await trPay2.json()) as { idempotent?: boolean };
    assert.equal(trBody2.idempotent, true);

    const accAfter = await client.query<{ balance_primary: string }>(
      `SELECT balance_primary::text FROM "${SCHEMA_SHOP}".cxc_accounts WHERE id = $1`,
      [cleanup.accId]
    );
    assert.equal(Number(accAfter.rows[0].balance_primary), 60.0, 'Replay idempotente no debe descontar dos veces');

    // products/bulk > 500 -> 400 + replay idempotente
    const over500 = await withNextRequestCookies(cookie, () =>
      bulkPost(
        new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/products/bulk`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            products: Array.from({ length: 501 }, (_, i) => ({ name: `Over-${i}`, price_primary: 1 })),
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(over500.status, 400);

    const bulkKey = `bulk-r410-${Date.now()}`;
    cleanup.bulkKey = bulkKey;
    const bulkSlugName = `Bulk-R410-${Date.now()}`;
    const b1 = await withNextRequestCookies(cookie, () =>
      bulkPost(
        new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/products/bulk`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            store_id: cleanup.storeId,
            idempotency_key: bulkKey,
            products: [{ name: bulkSlugName, price_primary: 12.5, current_stock: 3 }],
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(b1.status, 200);
    const b2 = await withNextRequestCookies(cookie, () =>
      bulkPost(
        new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/products/bulk`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            store_id: cleanup.storeId,
            idempotency_key: bulkKey,
            products: [{ name: bulkSlugName, price_primary: 12.5, current_stock: 3 }],
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(b2.status, 200);
    const b2Json = (await b2.json()) as { count: number; idempotent?: boolean };
    assert.equal(b2Json.idempotent, true);
    const bCountRes = await client.query<{ id: string }>(
      `SELECT id FROM "${SCHEMA_SHOP}".products WHERE name = $1 AND deleted_at IS NULL`,
      [bulkSlugName]
    );
    assert.equal(bCountRes.rowCount, 1);
    cleanup.prodId = bCountRes.rows[0].id;

    // quarantine idempotency replay
    const qKey = `q-r410-${Date.now()}`;
    const q1 = await withNextRequestCookies(cookie, () =>
      quarantinePost(
        new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/inventory/quarantine`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            store_id: cleanup.storeId,
            product_id: cleanup.prodId,
            quantity: 1,
            direction: 'TO_QUARANTINE',
            notes: 'Prueba idempotencia R410',
            idempotency_key: qKey,
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(q1.status, 200);
    const q2 = await withNextRequestCookies(cookie, () =>
      quarantinePost(
        new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/inventory/quarantine`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            store_id: cleanup.storeId,
            product_id: cleanup.prodId,
            quantity: 1,
            direction: 'TO_QUARANTINE',
            notes: 'Prueba idempotencia R410',
            idempotency_key: qKey,
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    const q2Json = (await q2.json()) as { idempotent?: boolean };
    assert.equal(q2Json.idempotent, true);

    // treasury/transfers SHIFT_TO_VAULT sin source_shift_id -> 400
    const vRes = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".cxp_payment_accounts
         (name, type, store_id, account_scope, currency, is_active)
       VALUES ('Boveda R410', 'CASH', $1, 'STORE_SAFE_VAULT', 'USD', true) RETURNING id`,
      [cleanup.storeId]
    );
    cleanup.vaultId = vRes.rows[0].id;

    const shiftTransferNoShift = await withNextRequestCookies(cookie, () =>
      treasuryPost(
        new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/treasury/transfers`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            transfer_kind: 'SHIFT_TO_VAULT',
            destination_account_id: cleanup.vaultId,
            sent_amount_original: 10,
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(shiftTransferNoShift.status, 400);
  } finally {
    if (cleanup.prodId) {
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".inventory_movements WHERE product_id = $1`, [cleanup.prodId]).catch(() => {});
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".inventory WHERE product_id = $1`, [cleanup.prodId]).catch(() => {});
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".products WHERE id = $1`, [cleanup.prodId]).catch(() => {});
    }
    if (cleanup.bulkKey) {
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".audit_logs WHERE entity_id = $1`, [cleanup.bulkKey]).catch(() => {});
    }
    if (cleanup.accId) {
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".cxc_payments WHERE account_id = $1`, [cleanup.accId]).catch(() => {});
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".cxc_financing_tranches WHERE account_id = $1`, [cleanup.accId]).catch(() => {});
      await client.query(`DELETE FROM "${SCHEMA_SHOP}".cxc_accounts WHERE id = $1`, [cleanup.accId]).catch(() => {});
    }
    if (cleanup.customerId) await client.query(`DELETE FROM "${SCHEMA_SHOP}".customers WHERE id = $1`, [cleanup.customerId]).catch(() => {});
    if (cleanup.vaultId) await client.query(`DELETE FROM "${SCHEMA_SHOP}".cxp_payment_accounts WHERE id = $1`, [cleanup.vaultId]).catch(() => {});
    if (cleanup.staffId) await client.query(`DELETE FROM "${SCHEMA_SHOP}".staff_profiles WHERE id = $1`, [cleanup.staffId]).catch(() => {});
    if (cleanup.storeId) await client.query(`DELETE FROM "${SCHEMA_SHOP}".stores WHERE id = $1`, [cleanup.storeId]).catch(() => {});
    client.release();
  }
});
