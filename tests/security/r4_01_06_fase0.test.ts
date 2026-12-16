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
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-r401-06-test-key';

const APP_ROOT = path.resolve(import.meta.dirname, '../..');
const SCHEMA_SHOP = 'tenant_shopmarket';
const SLUG_SHOP = 'shopmarket';
const SCHEMA_HD = 'tenant_homedeluxe2026';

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

test('R4-01 Security: elimina RPCs public.* BCV, valida rangos/regímenes y bloquea marketos_tenant_runtime', async () => {
  await runRolledBack(async (client) => {
    const pubRes = await client.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname IN ('trigger_bcv_rate_sync', 'process_and_apply_bcv_rates')`
    );
    assert.equal(Number(pubRes.rows[0].cnt), 0, 'No deben existir funciones BCV en public.*');

    const trigDef = await client.query<{ def: string }>(
      `SELECT pg_get_functiondef(p.oid) AS def
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'platform' AND p.proname = 'trigger_bcv_rate_sync' LIMIT 1`
    );
    assert.ok(trigDef.rows[0]?.def);
    assert.doesNotMatch(trigDef.rows[0].def, /target_url/i);
    assert.doesNotMatch(trigDef.rows[0].def, /cron_secret/i);
    assert.doesNotMatch(trigDef.rows[0].def, /bcv_sync_url/i);

    for (const roleName of ['marketos_tenant_runtime', `role_${SCHEMA_SHOP}`]) {
      await client.query('SAVEPOINT sp_r401_role');
      await client.query(`SET LOCAL ROLE "${roleName}"`);
      await expectSpRejects(
        client,
        'sp_r401_c1',
        () => client.query(`SELECT platform.trigger_bcv_rate_sync()`),
        (err: unknown) => (err as { code?: string })?.code === '42501'
      );
      await expectSpRejects(
        client,
        'sp_r401_c2',
        () => client.query(`SELECT platform.process_and_apply_bcv_rates()`),
        (err: unknown) => (err as { code?: string })?.code === '42501'
      );
      await expectSpRejects(
        client,
        'sp_r401_c3',
        () => client.query(`SELECT platform.rpc_apply_bcv_rate_all_tenants(50, 60)`),
        (err: unknown) => (err as { code?: string })?.code === '42501'
      );
      await expectSpRejects(
        client,
        'sp_r401_c4',
        () => client.query(`SELECT 1 FROM platform.bcv_sync_requests LIMIT 1`),
        (err: unknown) => (err as { code?: string })?.code === '42501'
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_r401_role');
      await client.query('RELEASE SAVEPOINT sp_r401_role');
    }

    await expectSpRejects(
      client,
      'sp_r401_b1',
      () => client.query(`SELECT platform.rpc_apply_bcv_rate_all_tenants(0, 60)`),
      /inválida/i
    );
    await expectSpRejects(
      client,
      'sp_r401_b2',
      () => client.query(`SELECT platform.rpc_apply_bcv_rate_all_tenants(50, 200)`),
      /EUR inválida/i
    );

    await client.query(
      `UPDATE "${SCHEMA_SHOP}".settings
       SET primary_currency = 'EUR',
           value = jsonb_set(COALESCE(value, '{}'::jsonb), '{bcv_regime}', '{"mode":"bcv_direct"}'::jsonb)
       WHERE key = 'general'`
    );
    const applyRes = await client.query<{ res: { success: boolean; updated_tenants_count: number } }>(
      `SELECT platform.rpc_apply_bcv_rate_all_tenants(50.00, 60.00, NULL, CURRENT_DATE, 'Test R4-01') AS res`
    );
    assert.equal(applyRes.rows[0].res.success, true);
    assert.ok(applyRes.rows[0].res.updated_tenants_count >= 1);

    const setAfter = await client.query<{ exchange_rate: string }>(
      `SELECT exchange_rate::text FROM "${SCHEMA_SHOP}".settings WHERE key = 'general' LIMIT 1`
    );
    assert.equal(Number(setAfter.rows[0].exchange_rate), 60.0, 'EUR base debe recibir tasa EUR (60.00), no USD');

    // Empty customRate string must not throw, and p_eur = NULL preserves historical EUR rate
    await client.query(
      `UPDATE "${SCHEMA_SHOP}".settings
       SET primary_currency = 'EUR',
           value = jsonb_set(COALESCE(value, '{}'::jsonb), '{bcv_regime}', '{"mode":"bcv_direct","customRate":""}'::jsonb)
       WHERE key = 'general'`
    );
    const applyNullEur = await client.query<{ res: { success: boolean; updated_tenants_count: number } }>(
      `SELECT platform.rpc_apply_bcv_rate_all_tenants(55.00, NULL, NULL, CURRENT_DATE + 40, 'Test R4-01 NULL EUR') AS res`
    );
    assert.equal(applyNullEur.rows[0].res.success, true);
    const setAfterNull = await client.query<{ exchange_rate: string }>(
      `SELECT exchange_rate::text FROM "${SCHEMA_SHOP}".settings WHERE key = 'general' LIMIT 1`
    );
    assert.equal(Number(setAfterNull.rows[0].exchange_rate), 60.0, 'p_eur=NULL no debe sobreescribir EUR con tasa USD');
  });
});

test('R4-02 Auth Runtime: peek, impersonación fail-closed y RPCs platform bajo role_tenant_shopmarket', async () => {
  const tenantGuardSrc = readApp('lib/auth/tenant-guard.ts');
  const rateLimitSrc = readApp('lib/rate-limit.ts');
  const logoutSrc = readApp('app/api/auth/logout/route.ts');
  const impSrc = readApp('app/api/auth/impersonate/route.ts');

  assert.doesNotMatch(tenantGuardSrc, /42501/, 'tenant-guard no debe hacer fail-open en 42501');
  assert.doesNotMatch(tenantGuardSrc, /FROM\s+platform\.rate_limit_buckets/);
  assert.doesNotMatch(tenantGuardSrc, /FROM\s+platform\.super_admins/);
  assert.doesNotMatch(rateLimitSrc, /FROM\s+platform\.rate_limit_buckets/);
  assert.doesNotMatch(logoutSrc, /platform\.(rate_limit_buckets|super_admins)/);
  assert.doesNotMatch(impSrc, /platform\.(super_admins|tenants|global_audit_logs)/);

  const probeKey = `r402-peek-${Date.now()}`;
  const probeJti = crypto.randomUUID();
  const adminEmail = `r402-adm-${Date.now()}@marketos.test`;

  await runRolledBack(async (client) => {
    const adm = await client.query<{ id: string }>(
      `INSERT INTO platform.super_admins
         (email, full_name, password_hash, is_active, must_change_password, token_version)
       VALUES ($1, 'R402 Adm', 'hash', true, false, 1)
       RETURNING id`,
      [adminEmail]
    );
    const adminId = adm.rows[0].id;
    const shopRow = await client.query<{ id: string }>(
      `SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`,
      [SLUG_SHOP]
    );
    await client.query(
      `INSERT INTO platform.global_audit_logs
         (actor_type, actor_id, actor_label, action, target_tenant_id, details)
       VALUES ('SUPER_ADMIN', $1, $2, 'IMPERSONATION_ISSUED', $3, $4::jsonb)`,
      [
        adminId,
        adminEmail,
        shopRow.rows[0].id,
        JSON.stringify({ jti: probeJti, tenant_slug: SLUG_SHOP, ttl_seconds: 60 }),
      ]
    );

    await client.query(`SAVEPOINT sp_r402_shop`);
    await client.query(`SET LOCAL ROLE "role_${SCHEMA_SHOP}"`);

    const revEmpty = await client.query<{ r: boolean }>(
      `SELECT platform.rpc_is_impersonation_revoked('') AS r`
    );
    const revNull = await client.query<{ r: boolean }>(
      `SELECT platform.rpc_is_impersonation_revoked(NULL) AS r`
    );
    assert.equal(revEmpty.rows[0].r, true);
    assert.equal(revNull.rows[0].r, true);

    await client.query(`SELECT platform.rpc_rate_limit_hit($1, 3, 60000)`, [probeKey]);
    const peek1 = await client.query<{ res: { allowed: boolean; remaining: number; found: boolean } }>(
      `SELECT platform.rpc_rate_limit_peek($1, 3) AS res`,
      [probeKey]
    );
    const peek2 = await client.query<{ res: { allowed: boolean; remaining: number; found: boolean } }>(
      `SELECT platform.rpc_rate_limit_peek($1, 3) AS res`,
      [probeKey]
    );
    assert.equal(peek1.rows[0].res.found, true);
    assert.equal(peek1.rows[0].res.allowed, true);
    assert.equal(peek1.rows[0].res.remaining, 2);
    assert.equal(peek2.rows[0].res.remaining, 2, 'peek no debe consumir intentos');

    const sessOk = await client.query<{ res: Record<string, unknown> }>(
      `SELECT platform.rpc_verify_super_admin_session($1::uuid, 1) AS res`,
      [adminId]
    );
    assert.equal(sessOk.rows[0].res.ok, true);
    assert.equal(sessOk.rows[0].res.email, adminEmail);
    assert.equal('token_version' in sessOk.rows[0].res, false, 'No debe filtrar token_version al rol de tenant');

    // No debe permitir enumerar Super Admins por email sin expected_version = 1
    const enumNullVer = await client.query<{ res: { ok: boolean } }>(
      `SELECT platform.rpc_verify_super_admin_session(NULL, NULL, $1) AS res`,
      [adminEmail]
    );
    assert.equal(enumNullVer.rows[0].res.ok, false);
    const enumHighVer = await client.query<{ res: { ok: boolean } }>(
      `SELECT platform.rpc_verify_super_admin_session(NULL, 2147483647, $1) AS res`,
      [adminEmail]
    );
    assert.equal(enumHighVer.rows[0].res.ok, false);

    const sessBad = await client.query<{ res: { ok: boolean } }>(
      `SELECT platform.rpc_verify_super_admin_session($1::uuid, 99) AS res`,
      [adminId]
    );
    assert.equal(sessBad.rows[0].res.ok, false);

    const crossRedeem = await client.query<{ res: { ok: boolean; status: number } }>(
      `SELECT platform.rpc_redeem_impersonation($1::uuid, 'homedeluxe2026', $2, '127.0.0.1') AS res`,
      [adminId, crypto.randomUUID()]
    );
    assert.equal(crossRedeem.rows[0].res.ok, false);
    assert.equal(crossRedeem.rows[0].res.status, 403);

    const unissuedRedeem = await client.query<{ res: { ok: boolean; status: number } }>(
      `SELECT platform.rpc_redeem_impersonation($1::uuid, $2, $3, '127.0.0.1') AS res`,
      [adminId, SLUG_SHOP, crypto.randomUUID()]
    );
    assert.equal(unissuedRedeem.rows[0].res.ok, false);
    assert.equal(unissuedRedeem.rows[0].res.status, 403, 'Debe rechazar jti sin IMPERSONATION_ISSUED previo');

    const okRedeem = await client.query<{
      res: { ok: boolean; admin: Record<string, unknown>; owner: { id: string } };
    }>(
      `SELECT platform.rpc_redeem_impersonation($1::uuid, $2, $3, '127.0.0.1') AS res`,
      [adminId, SLUG_SHOP, probeJti]
    );
    assert.equal(okRedeem.rows[0].res.ok, true);
    assert.equal(okRedeem.rows[0].res.admin.id, adminId);
    assert.equal('token_version' in okRedeem.rows[0].res.admin, false, 'rpc_redeem_impersonation no debe filtrar token_version al rol de tenant');

    const replayRedeem = await client.query<{ res: { ok: boolean; status: number } }>(
      `SELECT platform.rpc_redeem_impersonation($1::uuid, $2, $3, '127.0.0.1') AS res`,
      [adminId, SLUG_SHOP, probeJti]
    );
    assert.equal(replayRedeem.rows[0].res.ok, false);
    assert.equal(replayRedeem.rows[0].res.status, 401);

    const beforeRev = await client.query<{ r: boolean }>(
      `SELECT platform.rpc_is_impersonation_revoked($1) AS r`,
      [probeJti]
    );
    assert.equal(beforeRev.rows[0].r, false);
    await client.query(`SELECT platform.rpc_revoke_impersonation_jti($1, 3600)`, [probeJti]);
    const afterRev = await client.query<{ r: boolean }>(
      `SELECT platform.rpc_is_impersonation_revoked($1) AS r`,
      [probeJti]
    );
    assert.equal(afterRev.rows[0].r, true);

    // role_tenant_* jamás puede ejecutar rpc_bump_super_admin_token_version
    await expectSpRejects(
      client,
      'sp_r402_bump_null',
      () => client.query(`SELECT platform.rpc_bump_super_admin_token_version($1::uuid, NULL) AS v`, [adminId]),
      (err: unknown) => (err as { code?: string })?.code === '42501'
    );
    await expectSpRejects(
      client,
      'sp_r402_bump_ver',
      () => client.query(`SELECT platform.rpc_bump_super_admin_token_version($1::uuid, 1) AS v`, [adminId]),
      (err: unknown) => (err as { code?: string })?.code === '42501'
    );

    await client.query(`ROLLBACK TO SAVEPOINT sp_r402_shop`);
    await client.query(`RELEASE SAVEPOINT sp_r402_shop`);

    // Aislamiento de JTI por rol de tenant (shopmarket no revoca en homedeluxe2026)
    const scopedJti = crypto.randomUUID();
    await client.query(`SAVEPOINT sp_r402_iso1`);
    await client.query(`SET LOCAL ROLE "role_${SCHEMA_SHOP}"`);
    await client.query(`SELECT platform.rpc_revoke_impersonation_jti($1, 3600)`, [scopedJti]);
    const revInShop = await client.query<{ r: boolean }>(`SELECT platform.rpc_is_impersonation_revoked($1) AS r`, [scopedJti]);
    assert.equal(revInShop.rows[0].r, true);
    await client.query(`RESET ROLE`);
    await client.query(`SET LOCAL ROLE "role_${SCHEMA_HD}"`);
    const revInHd = await client.query<{ r: boolean }>(`SELECT platform.rpc_is_impersonation_revoked($1) AS r`, [scopedJti]);
    assert.equal(revInHd.rows[0].r, false, 'Revocación de role_tenant_A debe estar aislada de role_tenant_B');
    await client.query(`ROLLBACK TO SAVEPOINT sp_r402_iso1`);
    await client.query(`RELEASE SAVEPOINT sp_r402_iso1`);

    // marketos_tenant_runtime sin tenant debe fallar cerrado en TODAS las RPCs de auth/impersonación
    await client.query(`SAVEPOINT sp_r402_rt`);
    await client.query(`SET LOCAL ROLE "marketos_tenant_runtime"`);
    const rtVerify = await client.query<{ res: { ok: boolean } }>(
      `SELECT platform.rpc_verify_super_admin_session($1::uuid, 1) AS res`,
      [adminId]
    );
    assert.equal(rtVerify.rows[0].res.ok, false);
    const rtRedeem = await client.query<{ res: { ok: boolean; status: number } }>(
      `SELECT platform.rpc_redeem_impersonation($1::uuid, $2, $3, '127.0.0.1') AS res`,
      [adminId, SLUG_SHOP, crypto.randomUUID()]
    );
    assert.equal(rtRedeem.rows[0].res.ok, false);
    assert.equal(rtRedeem.rows[0].res.status, 403);
    const rtRevoke = await client.query<{ r: boolean }>(
      `SELECT platform.rpc_revoke_impersonation_jti($1, 3600) AS r`,
      [crypto.randomUUID()]
    );
    assert.equal(rtRevoke.rows[0].r, false);
    const rtIsRev = await client.query<{ r: boolean }>(
      `SELECT platform.rpc_is_impersonation_revoked($1) AS r`,
      [crypto.randomUUID()]
    );
    assert.equal(rtIsRev.rows[0].r, true);
    await expectSpRejects(
      client,
      'sp_r402_rt_bump',
      () => client.query(`SELECT platform.rpc_bump_super_admin_token_version($1::uuid, 1) AS v`, [adminId]),
      (err: unknown) => (err as { code?: string })?.code === '42501'
    );
    await client.query(`ROLLBACK TO SAVEPOINT sp_r402_rt`);
    await client.query(`RELEASE SAVEPOINT sp_r402_rt`);

    // Control plane privilegiado sí puede rotar token_version del super admin
    const nextVer = await client.query<{ v: number }>(
      `SELECT platform.rpc_bump_super_admin_token_version($1::uuid, 1) AS v`,
      [adminId]
    );
    assert.equal(nextVer.rows[0].v, 2);
  });
});

test('R4-03 Multimoneda EUR: fn_convert_currency, movimientos POS, CxP y nómina sin corrupción x50', async () => {
  const { computeAuthoritativePosSaleTotals } = await import('@/lib/orders/authoritative-pricing');
  const { computeAuthoritativeShiftMovementAmount } = await import('@/lib/security/rbac-policy');
  const { DEFAULT_BILLING_POLICY } = await import('@/lib/fiscal/types');

  const eurSale = computeAuthoritativePosSaleTotals({
    lines: [{ quantity: 1, unit_price_primary: 120, total_price_primary: 120, is_tax_exempt: true }],
    settingsValue: { tax_enabled: false },
    billingPolicy: DEFAULT_BILLING_POLICY,
    defaultRate: 50,
    primaryCurrency: 'USD',
    secondaryCurrency: 'VES',
    rateVesUsd: 50,
    rateEurUsd: 60,
    paymentMethod: 'CASH_EUR',
    paymentCurrency: 'EUR',
    shippingPrimary: 0,
    fiscalDocumentType: 'NONE',
    isLocalVenezuela: true,
    igtfEnabled: false,
  });
  assert.equal(eurSale.totalPrimary, 120);
  assert.equal(eurSale.paymentAmount, 100, '120 USD cobrados en EUR @ 50/60 debe ser 100 EUR, no 6000');

  assert.throws(() =>
    computeAuthoritativePosSaleTotals({
      lines: [{ quantity: 1, unit_price_primary: 100, total_price_primary: 100, is_tax_exempt: true }],
      settingsValue: { tax_enabled: false },
      billingPolicy: DEFAULT_BILLING_POLICY,
      defaultRate: 50,
      primaryCurrency: 'USD',
      secondaryCurrency: 'VES',
      paymentMethod: 'CASH_EUR',
      paymentCurrency: 'EUR',
      shippingPrimary: 0,
      fiscalDocumentType: 'NONE',
      isLocalVenezuela: true,
      igtfEnabled: false,
    })
  );

  assert.throws(() =>
    computeAuthoritativePosSaleTotals({
      lines: [{ quantity: 1, unit_price_primary: 100, total_price_primary: 100, is_tax_exempt: true }],
      settingsValue: { tax_enabled: false },
      billingPolicy: DEFAULT_BILLING_POLICY,
      defaultRate: 50,
      primaryCurrency: 'USD',
      secondaryCurrency: 'VES',
      rateVesUsd: 50,
      rateEurUsd: 60,
      paymentMethod: 'COP_CASH',
      paymentCurrency: 'COP',
      shippingPrimary: 0,
      fiscalDocumentType: 'NONE',
      isLocalVenezuela: true,
      igtfEnabled: false,
    })
  );

  assert.throws(() =>
    computeAuthoritativeShiftMovementAmount({
      amountOriginal: 100,
      currency: 'COP',
      primaryCurrency: 'USD',
      secondaryCurrency: 'VES',
      serverExchangeRate: 50,
      rateVesUsd: 50,
      rateEurUsd: 60,
    })
  );

  const movEur = computeAuthoritativeShiftMovementAmount({
    amountOriginal: 100,
    currency: 'EUR',
    primaryCurrency: 'USD',
    secondaryCurrency: 'VES',
    serverExchangeRate: 50,
    rateVesUsd: 50,
    rateEurUsd: 60,
  });
  assert.equal(movEur.amountPrimary, 120);

  await runRolledBack(async (client) => {
    await client.query(`SET LOCAL search_path TO "${SCHEMA_HD}", platform, public, pg_temp`);

    const conv = await client.query<{ eur_to_usd: string; eur_to_ves: string; usd_to_eur: string }>(
      `SELECT
         platform.fn_convert_currency(100, 'EUR', 'USD', 'USD', 'VES', 50, 50, 60, true)::text AS eur_to_usd,
         platform.fn_convert_currency(100, 'EUR', 'VES', 'USD', 'VES', 50, 50, 60, true)::text AS eur_to_ves,
         platform.fn_convert_currency(120, 'USD', 'EUR', 'USD', 'VES', 50, 50, 60, true)::text AS usd_to_eur`
    );
    assert.equal(Number(conv.rows[0].eur_to_usd), 120);
    assert.equal(Number(conv.rows[0].eur_to_ves), 6000);
    assert.equal(Number(conv.rows[0].usd_to_eur), 100);

    await client.query(`UPDATE settings SET primary_currency = 'USD', secondary_currency = 'VES', exchange_rate = 50.00 WHERE key = 'general'`);
    await client.query(
      `INSERT INTO exchange_rate_history (date_rate, rate_ves_usd, rate_eur_usd, source)
       VALUES (CURRENT_DATE + 30, 50.00, 60.00, 'R4-03 Test')
       ON CONFLICT (date_rate) DO UPDATE SET rate_ves_usd = 50.00, rate_eur_usd = 60.00`
    );

    const storeId = (await client.query<{ id: string }>(`SELECT id FROM stores WHERE is_active = true LIMIT 1`)).rows[0].id;
    const staffId = (
      await client.query<{ id: string }>(
        `INSERT INTO staff_profiles (full_name, email, role, is_active)
         VALUES ('Staff R403', $1, 'OWNER', true) RETURNING id`,
        [`staff-r403-${Date.now()}@test.local`]
      )
    ).rows[0].id;
    const regId = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_registers (store_id, name, code, is_active) VALUES ($1, 'Caja R403', $2, true) RETURNING id`,
        [storeId, `REG-R403-${Date.now()}`]
      )
    ).rows[0].id;
    const shiftId = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_shifts (register_id, cashier_id, cashier_name, status, opening_balance_primary, opening_balance_secondary)
         VALUES ($1, $2, 'Staff R403', 'OPEN', 0, 0) RETURNING id`,
        [regId, staffId]
      )
    ).rows[0].id;

    // 1. Movimiento POS en EUR
    const movRes = await client.query<{ res: { success: boolean; movement_id: string; amount_primary: number } }>(
      `SELECT platform.rpc_core_record_shift_movement($1, $2::jsonb, $3::uuid, 'Staff R403', 'OWNER') AS res`,
      [
        SCHEMA_HD,
        JSON.stringify({
          client_movement_id: crypto.randomUUID(),
          shift_id: shiftId,
          movement_type: 'CASH_IN',
          method: 'CASH_EUR',
          currency: 'EUR',
          amount_original: 100,
          notes: 'Ingreso EUR R4-03',
        }),
        staffId,
      ]
    );
    assert.equal(movRes.rows[0].res.amount_primary, 120);
    const movRow = (
      await client.query<{ amount_primary: string; amount_secondary: string }>(
        `SELECT amount_primary, amount_secondary FROM cash_shift_movements WHERE id = $1`,
        [movRes.rows[0].res.movement_id]
      )
    ).rows[0];
    assert.equal(Number(movRow.amount_primary), 120);
    assert.equal(Number(movRow.amount_secondary), 6000);

    // 2. CxP Pago en EUR hacia cuenta EUR y VES
    const supId = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_suppliers (name, phone, category, is_active)
         VALUES ('Prov R403', '04140004030', 'MERCHANDISE', true) RETURNING id`
      )
    ).rows[0].id;
    const eurAccId = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_payment_accounts (name, type, account_scope, currency, track_running_balance, current_balance_original, current_balance_primary, is_active)
         VALUES ('Banco EUR R403', 'BANK', 'CORPORATE_BANK', 'EUR', true, 1000, 1200, true) RETURNING id`
      )
    ).rows[0].id;
    const billId = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_bills (internal_number, supplier_id, issue_date, due_date, total_primary, total_usd, balance_primary, balance_usd, status, created_by)
         VALUES ($1, $2, CURRENT_DATE, CURRENT_DATE + 10, 300, 300, 300, 300, 'OPEN', $3) RETURNING id`,
        [`CXP-R403-${Date.now()}`, supId, staffId]
      )
    ).rows[0].id;
    const cxpEur = await client.query<{ res: { success: boolean; payment_id: string } }>(
      `SELECT platform.rpc_cxp_pay_bill($1, $2, $3, 120.00, 'EUR', 50.00, NULL, $4, 'Pago EUR', NULL, 100.00, $5) AS res`,
      [SCHEMA_HD, billId, eurAccId, staffId, crypto.randomUUID()]
    );
    assert.equal(cxpEur.rows[0].res.success, true);
    const ledgerEur = (
      await client.query<{ delta_original: string; delta_primary: string }>(
        `SELECT delta_original, delta_primary FROM treasury_account_ledger WHERE reference_id = $1`,
        [cxpEur.rows[0].res.payment_id]
      )
    ).rows[0];
    assert.equal(Number(ledgerEur.delta_original), -100);
    assert.equal(Number(ledgerEur.delta_primary), -120);

    // 3. Nómina dispersada desde cuenta EUR
    const empId = (
      await client.query<{ id: string }>(
        `INSERT INTO pay_employees (staff_id, first_name, last_name, id_document, job_title, base_salary_primary, is_active)
         VALUES ($1, 'Emp', 'R403', $2, 'Cajero', 120, true) RETURNING id`,
        [staffId, `V-${Date.now().toString().slice(-8)}`]
      )
    ).rows[0].id;
    const periodId = (
      await client.query<{ id: string }>(
        `INSERT INTO pay_periods (period_code, start_date, end_date, status)
         VALUES ($1, CURRENT_DATE - 7, CURRENT_DATE, 'APPROVED') RETURNING id`,
        [`PER-R403-${Date.now()}`]
      )
    ).rows[0].id;
    const runId = (
      await client.query<{ id: string }>(
        `INSERT INTO pay_runs (run_number, period_id, status, total_base_primary, total_net_primary, total_net_secondary, exchange_rate_snapshot)
         VALUES ($1, $2, 'APPROVED', 120, 120, 6000, 50) RETURNING id`,
        [`RUN-R403-${Date.now()}`, periodId]
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO pay_run_lines (run_id, employee_id, base_salary_primary, net_salary_primary, net_salary_secondary, exchange_rate_snapshot, status)
       VALUES ($1, $2, 120, 120, 6000, 50, 'PENDING')`,
      [runId, empId]
    );
    await client.query(
      `SELECT platform.rpc_pay_disburse_run($1, $2, $3, 'TRANSFER', 'REF-EUR', $4, NULL, $5)`,
      [SCHEMA_HD, runId, eurAccId, staffId, crypto.randomUUID()]
    );
    const payLedger = (
      await client.query<{ delta_original: string; delta_primary: string }>(
        `SELECT delta_original, delta_primary FROM treasury_account_ledger WHERE reference_type = 'pay_run' AND reference_id = $1`,
        [runId]
      )
    ).rows[0];
    assert.equal(Number(payLedger.delta_original), -100);
    assert.equal(Number(payLedger.delta_primary), -120);

    // 4. Reporte method_agg con tasas decimales BCV (sin error 22P02 invalid input syntax for type integer)
    const repOrdId = (
      await client.query<{ id: string }>(
        `INSERT INTO orders (order_number, store_id, customer_name, customer_phone, status, delivery_type, subtotal_primary, total_primary, total_secondary, exchange_rate_applied)
         VALUES ($1, $2, 'Cliente Rep R403', '0000000000', 'DELIVERED', 'POS_DESK', 118.54, 118.54, 6143.21, 51.8234)
         RETURNING id`,
        [`ORD-REP-${Date.now()}`, storeId]
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO payments (order_id, method, amount, currency, exchange_rate, status)
       VALUES ($1, 'CASH_EUR', 100.00, 'EUR', 1.0000, 'VERIFIED')`,
      [repOrdId]
    );
    const reportsSrc = readApp('app/t/[slug]/(admin)/admin/reports/page.tsx');
    assert.match(reportsSrc, /NULLIF\(\$8::numeric,\s*0\)/);
    assert.match(reportsSrc, /\$8::numeric\s*<=\s*0/);

    const methodAggRes = await client.query<{
      rows: Array<{ method: string; total_primary: number; total_secondary: number }>;
      days: Array<{ day: string }>;
    }>(
      `WITH filtered_orders AS (
         SELECT id, total_primary, created_at FROM orders
         WHERE id = $9::uuid AND status != 'CANCELLED'
           AND created_at >= $1::timestamptz AND created_at <= $2::timestamptz
       ),
       daily_agg AS (
         SELECT COALESCE(jsonb_agg(jsonb_build_object('day', d.day)), '[]'::jsonb) AS rows
         FROM (SELECT to_char(date_trunc('day', created_at AT TIME ZONE $4), 'DD/MM') AS day FROM filtered_orders) d
       )
       SELECT COALESCE(jsonb_agg(jsonb_build_object(
         'method', m.method,
         'total_primary', m.total_primary,
         'total_secondary', m.total_secondary
       )), '[]'::jsonb) AS rows,
       (SELECT rows FROM daily_agg) AS days
       FROM (
         SELECT
           py.method,
           COALESCE(SUM(
             platform.fn_convert_currency(
               py.amount,
               COALESCE(NULLIF(trim(py.currency), ''), CASE
                 WHEN py.method = 'CASH_EUR' THEN 'EUR'
                 WHEN py.method = 'CASH_USD' THEN 'USD'
                 WHEN py.method IN ('PAGO_MOVIL', 'CASH_LOCAL') THEN $5::text
                 ELSE $3::text
               END),
               $3::text, $3::text, $5::text,
               CASE WHEN COALESCE(py.exchange_rate, 0) > 1 THEN py.exchange_rate ELSE NULLIF($8::numeric, 0) END,
               $6::numeric, $7::numeric, false
             )
           ), 0) AS total_primary,
           COALESCE(SUM(
             CASE
               WHEN $5::text = $3::text OR (COALESCE(py.exchange_rate, 0) <= 1 AND $8::numeric <= 1 AND COALESCE($6::numeric, 0) <= 0) THEN 0
               ELSE platform.fn_convert_currency(
                 py.amount,
                 COALESCE(NULLIF(trim(py.currency), ''), CASE
                   WHEN py.method = 'CASH_EUR' THEN 'EUR'
                   WHEN py.method = 'CASH_USD' THEN 'USD'
                   WHEN py.method IN ('PAGO_MOVIL', 'CASH_LOCAL') THEN $5::text
                   ELSE $3::text
                 END),
                 $5::text, $3::text, $5::text,
                 CASE WHEN COALESCE(py.exchange_rate, 0) > 1 THEN py.exchange_rate ELSE NULLIF($8::numeric, 0) END,
                 $6::numeric, $7::numeric, false
               )
             END
           ), 0) AS total_secondary
         FROM filtered_orders fo
         JOIN payments py ON py.order_id = fo.id
         LEFT JOIN payment_methods pm ON pm.code = py.method
         WHERE py.status != 'REJECTED'
         GROUP BY py.method, pm.name
       ) m`,
      [
        new Date(Date.now() - 3600_000).toISOString(),
        new Date(Date.now() + 3600_000).toISOString(),
        'USD',
        'America/Caracas',
        'VES',
        51.8234,
        61.4321,
        51.8234,
        repOrdId,
      ]
    );
    assert.equal(methodAggRes.rows[0].rows[0].method, 'CASH_EUR');
    assert.equal(Number(methodAggRes.rows[0].rows[0].total_primary), 118.54);
    assert.equal(Number(methodAggRes.rows[0].rows[0].total_secondary), 6143.21);
  });

  // 5. POST /api/admin/[slug]/cxp/payments en EUR omitiendo amount_primary
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { POST: cxpPayPost } = await import('@/app/api/admin/[slug]/cxp/payments/route');
  const client = await pool.connect();
  const createdCxp: { staffId?: string; supId?: string; accId?: string; billId?: string } = {};
  try {
    const staffId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_HD}".staff_profiles (full_name, email, role, is_active, assigned_store_id)
         VALUES ('CxP R403', $1, 'OWNER', true, NULL) RETURNING id`,
        [`cxp-r403-${Date.now()}@test.local`]
      )
    ).rows[0].id;
    createdCxp.staffId = staffId;
    const supId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_HD}".cxp_suppliers (name, phone, category, is_active)
         VALUES ('Prov Route EUR', '04140004999', 'MERCHANDISE', true) RETURNING id`
      )
    ).rows[0].id;
    createdCxp.supId = supId;
    const accId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_HD}".cxp_payment_accounts
           (name, type, account_scope, currency, track_running_balance, current_balance_original, current_balance_primary, is_active)
         VALUES ('Banco EUR Route', 'BANK', 'CORPORATE_BANK', 'EUR', true, 1000, 1200, true) RETURNING id`
      )
    ).rows[0].id;
    createdCxp.accId = accId;
    const billId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_HD}".cxp_bills
           (internal_number, supplier_id, issue_date, due_date, total_primary, total_usd, balance_primary, balance_usd, status, created_by)
         VALUES ($1, $2, CURRENT_DATE, CURRENT_DATE + 10, 500, 500, 500, 500, 'OPEN', $3) RETURNING id`,
        [`CXP-ROUTE-${Date.now()}`, supId, staffId]
      )
    ).rows[0].id;
    createdCxp.billId = billId;

    const latestFx = (
      await client.query<{ rate_ves_usd: string; rate_eur_usd: string }>(
        `SELECT rate_ves_usd::text, rate_eur_usd::text FROM "${SCHEMA_HD}".exchange_rate_history ORDER BY date_rate DESC LIMIT 1`
      )
    ).rows[0];
    const setEx = Number(
      (await client.query<{ exchange_rate: string }>(`SELECT exchange_rate::text FROM "${SCHEMA_HD}".settings WHERE key = 'general' LIMIT 1`)).rows[0]
        .exchange_rate
    );
    const expectedEurPrimary = Number(
      (100 * (Number(latestFx.rate_eur_usd) / Number(latestFx.rate_ves_usd))).toFixed(2)
    );

    const cookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
      kind: 'tenant_staff',
      staffId,
      tenantSlug: 'homedeluxe2026',
      schemaName: SCHEMA_HD,
      role: 'OWNER',
      email: 'cxp-r403@test.local',
      fullName: 'CxP R403',
      ver: 1,
    })}`;
    const res = await withNextRequestCookies(cookie, () =>
      cxpPayPost(
        new NextRequest('http://localhost/api/admin/homedeluxe2026/cxp/payments', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            bill_id: billId,
            account_id: accId,
            currency: 'EUR',
            original_amount: 100,
            exchange_rate: setEx,
            notes: 'Pago EUR ruta sin amount_primary',
            idempotency_key: crypto.randomUUID(),
          }),
        }),
        { params: Promise.resolve({ slug: 'homedeluxe2026' }) }
      )
    );
    assert.equal(res.status, 201);
    const payRow = (
      await client.query<{ amount_primary: string; original_amount: string; currency: string }>(
        `SELECT amount_primary::text, original_amount::text, currency FROM "${SCHEMA_HD}".cxp_payments WHERE bill_id = $1 LIMIT 1`,
        [billId]
      )
    ).rows[0];
    assert.equal(payRow.currency, 'EUR');
    assert.equal(Number(payRow.original_amount), 100);
    assert.equal(Number(payRow.amount_primary), expectedEurPrimary, 'CxP route EUR sin amount_primary debe usar cross-rate BCV');
  } finally {
    if (createdCxp.accId) await client.query(`DELETE FROM "${SCHEMA_HD}".treasury_account_ledger WHERE account_id = $1`, [createdCxp.accId]).catch(() => {});
    if (createdCxp.billId) {
      await client.query(`DELETE FROM "${SCHEMA_HD}".cxp_payments WHERE bill_id = $1`, [createdCxp.billId]).catch(() => {});
      await client.query(`DELETE FROM "${SCHEMA_HD}".cxp_bills WHERE id = $1`, [createdCxp.billId]).catch(() => {});
    }
    if (createdCxp.accId) await client.query(`DELETE FROM "${SCHEMA_HD}".cxp_payment_accounts WHERE id = $1`, [createdCxp.accId]).catch(() => {});
    if (createdCxp.supId) await client.query(`DELETE FROM "${SCHEMA_HD}".cxp_suppliers WHERE id = $1`, [createdCxp.supId]).catch(() => {});
    if (createdCxp.staffId) await client.query(`DELETE FROM "${SCHEMA_HD}".staff_profiles WHERE id = $1`, [createdCxp.staffId]).catch(() => {});
    client.release();
  }
});

test('R4-04 Bóvedas por moneda, turnos OPEN en órdenes/citas y arqueo incluyendo citas y DINE_IN', async () => {
  await runRolledBack(async (client) => {
    await client.query(`SET LOCAL search_path TO "${SCHEMA_HD}", platform, public, pg_temp`);
    await client.query(`UPDATE settings SET primary_currency = 'USD', secondary_currency = 'VES', exchange_rate = 50.00 WHERE key = 'general'`);
    await client.query(
      `INSERT INTO exchange_rate_history (date_rate, rate_ves_usd, rate_eur_usd, source)
       VALUES (CURRENT_DATE + 31, 50.00, 60.00, 'R4-04 Test')
       ON CONFLICT (date_rate) DO UPDATE SET rate_ves_usd = 50.00, rate_eur_usd = 60.00`
    );

    const storeId = (await client.query<{ id: string }>(`SELECT id FROM stores WHERE is_active = true LIMIT 1`)).rows[0].id;
    const staffId = (
      await client.query<{ id: string }>(
        `INSERT INTO staff_profiles (full_name, email, role, is_active) VALUES ('Staff R404', $1, 'OWNER', true) RETURNING id`,
        [`staff-r404-${Date.now()}@test.local`]
      )
    ).rows[0].id;
    const prod = (
      await client.query<{ id: string; name: string; price_primary: string }>(
        `SELECT p.id, p.name, p.price_primary
         FROM products p
         JOIN inventory i ON i.product_id = p.id AND i.store_id = $1
         WHERE p.is_active = true AND p.deleted_at IS NULL AND i.quantity >= 1
         ORDER BY i.quantity DESC LIMIT 1`,
        [storeId]
      )
    ).rows[0];
    const regId = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_registers (store_id, name, code, is_active) VALUES ($1, 'Caja R404', $2, true) RETURNING id`,
        [storeId, `REG-R404-${Date.now()}`]
      )
    ).rows[0].id;

    // 1. SAFE_DROP USD y EUR crean bóvedas separadas por moneda
    const openShiftId = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_shifts (register_id, cashier_id, cashier_name, status, opening_balance_primary, opening_balance_secondary)
         VALUES ($1, $2, 'Staff R404', 'OPEN', 100, 0) RETURNING id`,
        [regId, staffId]
      )
    ).rows[0].id;

    await client.query(
      `SELECT platform.rpc_core_record_shift_movement($1, $2::jsonb, $3::uuid, 'Staff R404', 'OWNER')`,
      [
        SCHEMA_HD,
        JSON.stringify({
          client_movement_id: crypto.randomUUID(),
          shift_id: openShiftId,
          movement_type: 'SAFE_DROP',
          method: 'CASH_USD',
          currency: 'USD',
          amount_original: 40,
          notes: 'Sangría USD',
        }),
        staffId,
      ]
    );
    await client.query(
      `SELECT platform.rpc_core_record_shift_movement($1, $2::jsonb, $3::uuid, 'Staff R404', 'OWNER')`,
      [
        SCHEMA_HD,
        JSON.stringify({
          client_movement_id: crypto.randomUUID(),
          shift_id: openShiftId,
          movement_type: 'SAFE_DROP',
          method: 'CASH_EUR',
          currency: 'EUR',
          amount_original: 50,
          notes: 'Sangría EUR',
        }),
        staffId,
      ]
    );
    const vaults = await client.query<{ currency: string }>(
      `SELECT currency FROM cxp_payment_accounts
       WHERE store_id = $1 AND account_scope = 'STORE_SAFE_VAULT' AND currency IN ('USD', 'EUR')
       ORDER BY currency ASC`,
      [storeId]
    );
    assert.ok(vaults.rows.some((r) => r.currency === 'EUR'), 'Debe crear bóveda EUR separada');
    assert.ok(vaults.rows.some((r) => r.currency === 'USD'), 'Debe preservar bóveda USD');

    // 2. Turno cerrado rechazado en orden no-offline y pago de cita
    const closedShiftId = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_shifts (register_id, cashier_id, cashier_name, status, opened_at, closed_at, opening_balance_primary, opening_balance_secondary)
         VALUES ($1, $2, 'Staff R404', 'CLOSED', now() - interval '2 hours', now() - interval '1 hour', 0, 0) RETURNING id`,
        [regId, staffId]
      )
    ).rows[0].id;

    const unitPri = Number(prod.price_primary);
    await expectSpRejects(
      client,
      'sp_r404_closed_order',
      () =>
        client.query(`SELECT platform.rpc_core_create_order($1, $2::jsonb)`, [
          SCHEMA_HD,
          JSON.stringify({
            store_id: storeId,
            customer_name: 'Test Closed',
            delivery_type: 'POS_DESK',
            shift_id: closedShiftId,
            is_offline_sale: false,
            subtotal_primary: unitPri,
            total_primary: unitPri,
            items: [{ product_id: prod.id, product_name: prod.name, quantity: 1, unit_price_primary: unitPri, total_price_primary: unitPri }],
          }),
        ]),
      /SHIFT_CLOSED/
    );

    const specId = (
      await client.query<{ id: string }>(
        `INSERT INTO appt_specialties (name, slug) VALUES ('Esp R404', $1) RETURNING id`,
        [`esp-r404-${Date.now()}`]
      )
    ).rows[0].id;
    const svcId = (
      await client.query<{ id: string }>(
        `INSERT INTO appt_services (specialty_id, name, slug, duration_minutes, price_primary, deposit_mode, deposit_value, is_active)
         VALUES ($1, 'Svc R404', $2, 30, 80, 'FIXED', 40, true) RETURNING id`,
        [specId, `svc-r404-${Date.now()}`]
      )
    ).rows[0].id;
    const resId = (
      await client.query<{ id: string }>(
        `INSERT INTO appt_resources (resource_type, primary_store_id, display_name, capacity, is_active)
         VALUES ('STAFF', $1, 'Rec R404', 1, true) RETURNING id`,
        [storeId]
      )
    ).rows[0].id;
    const bStart = new Date(Date.now() + 20 * 86400_000);
    const bEnd = new Date(bStart.getTime() + 30 * 60_000);
    const bookingId = (
      await client.query<{ id: string }>(
        `INSERT INTO appt_bookings (
           booking_code, store_id, specialty_id, service_id, primary_resource_id,
           customer_name, customer_phone, customer_phone_digits, customer_id_number_raw, customer_id_digits,
           starts_at, ends_at, resource_blocked_from, resource_blocked_until,
           status, deposit_required_primary
         ) VALUES ($1, $2, $3, $4, $5, 'Pac R404', '04141114040', '04141114040', 'V-12345678', '12345678', $6, $7, $6, $7, 'PENDING_DEPOSIT', 40)
         RETURNING id`,
        [`CIT-R404-${Date.now()}`, storeId, specId, svcId, resId, bStart.toISOString(), bEnd.toISOString()]
      )
    ).rows[0].id;

    await expectSpRejects(
      client,
      'sp_r404_appt_closed',
      () =>
        client.query(`SELECT platform.rpc_appt_submit_payment($1, NULL, $2::jsonb, $3::uuid)`, [
          SCHEMA_HD,
          JSON.stringify({
            booking_id: bookingId,
            payment_kind: 'DEPOSIT',
            method: 'CASH_USD',
            currency: 'USD',
            amount_original: 40,
            shift_id: closedShiftId,
            verify_immediately: true,
          }),
          staffId,
        ]),
      /SHIFT_CLOSED/
    );

    await client.query(`SELECT platform.rpc_appt_submit_payment($1, NULL, $2::jsonb, $3::uuid)`, [
      SCHEMA_HD,
      JSON.stringify({
        booking_id: bookingId,
        payment_kind: 'DEPOSIT',
        method: 'CASH_EUR',
        currency: 'EUR',
        amount_original: 25,
        shift_id: openShiftId,
        verify_immediately: true,
      }),
      staffId,
    ]);

    const expRes = await client.query<{
      res: { expectedByMethod: Record<string, number>; totalCollectedPrimary: number };
    }>(`SELECT platform.rpc_core_compute_shift_expected($1, $2) AS res`, [SCHEMA_HD, openShiftId]);
    assert.equal(expRes.rows[0].res.expectedByMethod.CASH_EUR, -25, '+25 EUR cita - 50 SAFE_DROP = -25 EUR');
    assert.equal(expRes.rows[0].res.totalCollectedPrimary, 30, '25 EUR @ 50/60 = 30 USD cobrados');

    // 2a-bis. Colisión is_default en SAFE_DROP USD cuando ya existe bóveda VES is_default = true
    const vaultStoreId = (
      await client.query<{ id: string }>(
        `INSERT INTO stores (name, code, address) VALUES ('Tienda Boveda R404', $1, 'Dir Vault') RETURNING id`,
        [`VAULT-${Date.now()}`]
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO cxp_payment_accounts (name, type, store_id, account_scope, currency, track_running_balance, is_default, is_active)
       VALUES ('Boveda VES Default', 'CASH', $1, 'STORE_SAFE_VAULT', 'VES', true, true, true)`,
      [vaultStoreId]
    );
    const vRegId = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_registers (store_id, name, code, is_active) VALUES ($1, 'Caja Vault', $2, true) RETURNING id`,
        [vaultStoreId, `VREG-${Date.now()}`]
      )
    ).rows[0].id;
    const vShiftId = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_shifts (register_id, cashier_id, cashier_name, status, opening_balance_primary, opening_balance_secondary)
         VALUES ($1, $2, 'Staff R404', 'OPEN', 50, 0) RETURNING id`,
        [vRegId, staffId]
      )
    ).rows[0].id;
    const usdDropRes = await client.query<{ res: { success: boolean } }>(
      `SELECT platform.rpc_core_record_shift_movement($1, $2::jsonb, $3::uuid, 'Staff R404', 'OWNER') AS res`,
      [
        SCHEMA_HD,
        JSON.stringify({
          client_movement_id: crypto.randomUUID(),
          shift_id: vShiftId,
          movement_type: 'SAFE_DROP',
          method: 'CASH_USD',
          currency: 'USD',
          amount_original: 20,
          notes: 'Sangría USD con bóveda VES default previa',
        }),
        staffId,
      ]
    );
    assert.equal(usdDropRes.rows[0].res.success, true);

    // 2a-ter. Verificar pago de cita PENDING sobre turno cerrado rechaza con SHIFT_CLOSED
    const pendApptPayId = (
      await client.query<{ id: string }>(
        `INSERT INTO appt_payments (
           booking_id, store_id, receipt_number, payment_kind, method, currency,
           amount_original, amount_primary, amount_secondary, exchange_rate_applied,
           shift_id, status
         ) VALUES ($1, $2, $3, 'DEPOSIT', 'CASH_USD', 'USD', 10, 10, 500, 50, $4, 'PENDING') RETURNING id`,
        [bookingId, storeId, `PREC-R404-${Date.now()}`, closedShiftId]
      )
    ).rows[0].id;
    await expectSpRejects(
      client,
      'sp_r404_verify_closed',
      () =>
        client.query(`SELECT platform.rpc_appt_verify_payment($1, $2, 'VERIFY', NULL, $3::uuid, NULL, NULL)`, [
          SCHEMA_HD,
          pendApptPayId,
          staffId,
        ]),
      /SHIFT_CLOSED/
    );

    // 2a-quater. Cerrar turno con método custom exclusivo de appt_payments (no en payment_methods/payments)
    await client.query(
      `INSERT INTO appt_payments (
         booking_id, store_id, receipt_number, payment_kind, method, currency,
         amount_original, amount_primary, amount_secondary, exchange_rate_applied,
         shift_id, status, verified_by, verified_at
       ) VALUES ($1, $2, $3, 'DEPOSIT', 'APPT_CUSTOM_CASH', 'USD', 15, 15, 750, 50, $4, 'VERIFIED', $5, now())`,
      [bookingId, vaultStoreId, `CREC-R404-${Date.now()}`, vShiftId, staffId]
    );
    const vExp = (
      await client.query<{ res: { expectedByMethod: Record<string, number> } }>(
        `SELECT platform.rpc_core_compute_shift_expected($1, $2) AS res`,
        [SCHEMA_HD, vShiftId]
      )
    ).rows[0].res;
    assert.equal(vExp.expectedByMethod.APPT_CUSTOM_CASH, 15);
    const closeRes = await client.query<{ res: { success: boolean } }>(
      `SELECT platform.rpc_core_close_pos_shift($1, $2, $3::jsonb, $3::jsonb, 'Cierre con appt_payments custom') AS res`,
      [SCHEMA_HD, vShiftId, JSON.stringify(vExp.expectedByMethod)]
    );
    assert.equal(closeRes.rows[0].res.success, true, 'Cierre debe aceptar métodos presentes en appt_payments');
  });

  // 2b. DINE_IN en rpc_core_compute_shift_expected + rpc_fs_pay_table CASH_EUR en tenant_shopmarket
  await runRolledBack(async (client) => {
    await client.query(`SET LOCAL search_path TO "${SCHEMA_SHOP}", platform, public, pg_temp`);
    await client.query(`UPDATE settings SET primary_currency = 'USD', secondary_currency = 'VES', exchange_rate = 50.00 WHERE key = 'general'`);
    await client.query(
      `INSERT INTO exchange_rate_history (date_rate, rate_ves_usd, rate_eur_usd, source)
       VALUES (CURRENT_DATE + 32, 50.00, 60.00, 'R4-04 FS Test')
       ON CONFLICT (date_rate) DO UPDATE SET rate_ves_usd = 50.00, rate_eur_usd = 60.00`
    );
    const storeId = (await client.query<{ id: string }>(`SELECT id FROM stores WHERE is_active = true LIMIT 1`)).rows[0].id;
    const staffId = (
      await client.query<{ id: string }>(
        `INSERT INTO staff_profiles (full_name, email, role, is_active) VALUES ('FS R404', $1, 'OWNER', true) RETURNING id`,
        [`fs-r404-${Date.now()}@test.local`]
      )
    ).rows[0].id;
    // Cerrar cualquier turno OPEN previo en la sucursal dentro del savepoint/tx para garantizar single-shift
    await client.query(
      `UPDATE cash_shifts SET status = 'CLOSED', closed_at = now()
       WHERE status = 'OPEN' AND register_id IN (SELECT id FROM cash_registers WHERE store_id = $1)`,
      [storeId]
    );
    const regId = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_registers (store_id, name, code, is_active) VALUES ($1, 'Caja FS R404', $2, true) RETURNING id`,
        [storeId, `FS-${Date.now()}`]
      )
    ).rows[0].id;
    const shiftId = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_shifts (register_id, cashier_id, cashier_name, status, opening_balance_primary, opening_balance_secondary)
         VALUES ($1, $2, 'FS R404', 'OPEN', 0, 0) RETURNING id`,
        [regId, staffId]
      )
    ).rows[0].id;

    const prod = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM products WHERE is_active = true AND deleted_at IS NULL LIMIT 1`)).rows[0];
    const zoneId = (await client.query<{ id: string }>(`INSERT INTO fs_zones (store_id, name) VALUES ($1, 'Zona R404') RETURNING id`, [storeId])).rows[0].id;
    const tableId = (await client.query<{ id: string }>(`INSERT INTO fs_tables (zone_id, store_id, label, seats, status) VALUES ($1, $2, 'Mesa R404', 4, 'OCCUPIED') RETURNING id`, [zoneId, storeId])).rows[0].id;
    const ticketId = (await client.query<{ id: string }>(`INSERT INTO fs_table_tickets (table_id, opened_by, covers, status) VALUES ($1, $2, 2, 'OPEN') RETURNING id`, [tableId, staffId])).rows[0].id;
    const ordId = (
      await client.query<{ id: string }>(
        `INSERT INTO orders (order_number, store_id, customer_name, customer_phone, status, delivery_type, subtotal_primary, total_primary, total_secondary, exchange_rate_applied)
         VALUES ($1, $2, 'Mesa 1', '0000000000', 'CONFIRMED', 'DINE_IN', 120, 120, 6000, 50) RETURNING id`,
        [`ORD-FS-${Date.now()}`, storeId]
      )
    ).rows[0].id;
    await client.query(`INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price_primary, total_price_primary) VALUES ($1, $2, $3, 1, 120, 120)`, [ordId, prod.id, prod.name]);
    await client.query(`INSERT INTO fs_ticket_orders (ticket_id, order_id) VALUES ($1, $2)`, [ticketId, ordId]);

    const fsPay = await client.query<{ res: { success: boolean; payment_currency: string } }>(
      `SELECT platform.rpc_fs_pay_table($1, $2, 'FULL', '[]'::jsonb, 0, 'CASH_EUR', 50, $3, 'REF-FS-EUR', false, $4) AS res`,
      [SCHEMA_SHOP, ticketId, staffId, crypto.randomUUID()]
    );
    assert.equal(fsPay.rows[0].res.success, true);
    assert.equal(fsPay.rows[0].res.payment_currency, 'EUR');

    const pyRow = (await client.query<{ currency: string; amount: string }>(`SELECT currency, amount::text FROM payments WHERE order_id = $1`, [ordId])).rows[0];
    assert.equal(pyRow.currency, 'EUR');
    assert.equal(Number(pyRow.amount), 100, '120 USD DINE_IN en CASH_EUR @ 50/60 debe cobrar 100 EUR');

    const expFs = await client.query<{ res: { expectedByMethod: Record<string, number>; totalCollectedPrimary: number; salesCount: number } }>(
      `SELECT platform.rpc_core_compute_shift_expected($1, $2) AS res`,
      [SCHEMA_SHOP, shiftId]
    );
    assert.equal(expFs.rows[0].res.salesCount, 1);
    assert.equal(expFs.rows[0].res.expectedByMethod.CASH_EUR, 100);
    assert.equal(expFs.rows[0].res.totalCollectedPrimary, 120, 'DINE_IN orphan shift_id debe incluirse en arqueo');

    // DINE_IN creada 1h antes de abrir el turno pero pagada dentro del turno debe contabilizarse
    const oldOrdId = (
      await client.query<{ id: string }>(
        `INSERT INTO orders (order_number, store_id, customer_name, customer_phone, status, delivery_type, subtotal_primary, total_primary, total_secondary, exchange_rate_applied, created_at)
         VALUES ($1, $2, 'Mesa Antigua', '0000000000', 'DELIVERED', 'DINE_IN', 40, 40, 2000, 50, now() - interval '2 hours') RETURNING id`,
        [`ORD-FS-OLD-${Date.now()}`, storeId]
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO payments (order_id, method, amount, currency, exchange_rate, status, created_at, verified_at)
       VALUES ($1, 'CASH_USD', 40, 'USD', 50, 'VERIFIED', now(), now())`,
      [oldOrdId]
    );
    const expFsOld = await client.query<{ res: { expectedByMethod: Record<string, number>; salesCount: number } }>(
      `SELECT platform.rpc_core_compute_shift_expected($1, $2) AS res`,
      [SCHEMA_SHOP, shiftId]
    );
    assert.equal(expFsOld.rows[0].res.salesCount, 2);
    assert.equal(expFsOld.rows[0].res.expectedByMethod.CASH_USD, 40);
  });

  // 3. Reasignación de turno cerrado en /api/pos/sync (integración) + replay sin duplicar audit + batch mixto preFailedDetails
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { POST: posSyncPost } = await import('@/app/api/pos/sync/route');

  const client = await pool.connect();
  const createdIds: {
    staffId?: string;
    regId?: string;
    closedShiftId?: string;
    orderRefs: string[];
    batchHashes: string[];
  } = { orderRefs: [], batchHashes: [] };
  try {
    const hdId = (await client.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = 'homedeluxe2026' LIMIT 1`)).rows[0].id;
    const storeId = (await client.query<{ id: string }>(`SELECT id FROM "${SCHEMA_HD}".stores WHERE is_active = true LIMIT 1`)).rows[0].id;
    const prod = (await client.query<{ id: string; name: string; price_primary: string }>(
      `SELECT p.id, p.name, p.price_primary
       FROM "${SCHEMA_HD}".products p
       JOIN "${SCHEMA_HD}".inventory i ON i.product_id = p.id AND i.store_id = $1
       WHERE p.is_active = true AND p.deleted_at IS NULL AND i.quantity >= 5
       ORDER BY i.quantity DESC LIMIT 1`,
      [storeId]
    )).rows[0];
    const staffId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_HD}".staff_profiles (full_name, email, role, is_active, assigned_store_id)
         VALUES ('Sync R404', $1, 'OWNER', true, $2) RETURNING id`,
        [`sync-r404-${Date.now()}@test.local`, storeId]
      )
    ).rows[0].id;
    createdIds.staffId = staffId;
    const regId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_HD}".cash_registers (store_id, name, code, is_active)
         VALUES ($1, 'Reg Sync R404', $2, true) RETURNING id`,
        [storeId, `SYNC-${Date.now()}`]
      )
    ).rows[0].id;
    createdIds.regId = regId;
    const closedShiftId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_HD}".cash_shifts (register_id, cashier_id, cashier_name, status, opened_at, closed_at, opening_balance_primary, opening_balance_secondary)
         VALUES ($1, $2, 'Sync R404', 'CLOSED', now() - interval '2 hours', now() - interval '1 hour', 0, 0) RETURNING id`,
        [regId, staffId]
      )
    ).rows[0].id;
    createdIds.closedShiftId = closedShiftId;

    const offlineRef = `OFF-R404-${Date.now()}`;
    createdIds.orderRefs.push(offlineRef);
    const batchHash = crypto.createHash('sha256').update(offlineRef).digest('hex');
    createdIds.batchHashes.push(batchHash);
    const unitPri = Number(prod.price_primary);
    const cookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
      kind: 'tenant_staff',
      staffId,
      tenantSlug: 'homedeluxe2026',
      schemaName: SCHEMA_HD,
      role: 'OWNER',
      email: `sync-r404@test.local`,
      fullName: 'Sync R404',
      ver: 1,
    })}`;
    const res = await withNextRequestCookies(cookie, () =>
      posSyncPost(
        new NextRequest('http://localhost/api/pos/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            tenant_slug: 'homedeluxe2026',
            batch_hash: batchHash,
            sales_batch: [
              {
                store_id: storeId,
                customer_name: 'Cliente Offline Shift',
                offline_ticket_ref: offlineRef,
                is_offline_sale: true,
                shift_id: closedShiftId,
                subtotal_primary: unitPri,
                total_primary: unitPri,
                exchange_rate_applied: 50,
                payment: { method: 'CASH_USD', amount: unitPri, currency: 'USD' },
                items: [{ product_id: prod.id, product_name: prod.name, quantity: 1, unit_price_primary: unitPri, total_price_primary: unitPri }],
              },
            ],
          }),
        })
      )
    );
    assert.equal(res.status, 200);
    const ord = (
      await client.query<{ shift_id: string | null; internal_notes: string | null }>(
        `SELECT shift_id, internal_notes FROM "${SCHEMA_HD}".orders WHERE offline_ticket_ref = $1 LIMIT 1`,
        [offlineRef]
      )
    ).rows[0];
    assert.notEqual(ord.shift_id, closedShiftId, 'Venta offline no debe quedar asociada a un turno CLOSED');
    assert.match(ord.internal_notes || '', new RegExp(`SHIFT_REASSIGNED_FROM:${closedShiftId}`));
    const audit = await client.query(
      `SELECT 1 FROM "${SCHEMA_HD}".audit_logs WHERE action = 'POS_OFFLINE_CLOSED_SHIFT_REASSIGNED' AND entity_id = $1`,
      [offlineRef]
    );
    assert.equal(audit.rowCount, 1);

    // Replay del mismo offlineRef con otro batch_hash no debe duplicar POS_OFFLINE_CLOSED_SHIFT_REASSIGNED
    const replayHash = crypto.createHash('sha256').update(`${offlineRef}:replay`).digest('hex');
    createdIds.batchHashes.push(replayHash);
    const replayRes = await withNextRequestCookies(cookie, () =>
      posSyncPost(
        new NextRequest('http://localhost/api/pos/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            tenant_slug: 'homedeluxe2026',
            batch_hash: replayHash,
            sales_batch: [
              {
                store_id: storeId,
                customer_name: 'Cliente Offline Shift',
                offline_ticket_ref: offlineRef,
                is_offline_sale: true,
                shift_id: closedShiftId,
                subtotal_primary: unitPri,
                total_primary: unitPri,
                exchange_rate_applied: 50,
                payment: { method: 'CASH_USD', amount: unitPri, currency: 'USD' },
                items: [{ product_id: prod.id, product_name: prod.name, quantity: 1, unit_price_primary: unitPri, total_price_primary: unitPri }],
              },
            ],
          }),
        })
      )
    );
    assert.equal(replayRes.status, 200);
    const auditAfterReplay = await client.query(
      `SELECT 1 FROM "${SCHEMA_HD}".audit_logs WHERE action = 'POS_OFFLINE_CLOSED_SHIFT_REASSIGNED' AND entity_id = $1`,
      [offlineRef]
    );
    assert.equal(auditAfterReplay.rowCount, 1, 'Replay idempotente no debe duplicar audit_logs de reasignación');

    // Lote mixto (1 venta válida + 1 venta fallida en pre-validación -> success=false y sin sellar batch_hash)
    const okRef = `OFF-PARTIAL-OK-${Date.now()}`;
    const badRef = `OFF-PARTIAL-BAD-${Date.now()}`;
    createdIds.orderRefs.push(okRef, badRef);
    const partialHash = crypto.createHash('sha256').update(`partial:${okRef}`).digest('hex');
    createdIds.batchHashes.push(partialHash);
    const partialRes = await withNextRequestCookies(cookie, () =>
      posSyncPost(
        new NextRequest('http://localhost/api/pos/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            tenant_slug: 'homedeluxe2026',
            batch_hash: partialHash,
            sales_batch: [
              {
                store_id: storeId,
                customer_name: 'Cliente Valido Parcial',
                offline_ticket_ref: okRef,
                is_offline_sale: true,
                shift_id: closedShiftId,
                subtotal_primary: unitPri,
                total_primary: unitPri,
                exchange_rate_applied: 50,
                payment: { method: 'CASH_USD', amount: unitPri, currency: 'USD' },
                items: [{ product_id: prod.id, product_name: prod.name, quantity: 1, unit_price_primary: unitPri, total_price_primary: unitPri }],
              },
              {
                store_id: storeId,
                customer_name: 'Cliente Fallido Parcial',
                offline_ticket_ref: badRef,
                is_offline_sale: true,
                shift_id: closedShiftId,
                subtotal_primary: 10,
                total_primary: 10,
                exchange_rate_applied: 50,
                payment: { method: 'CASH_USD', amount: 10, currency: 'USD' },
                items: [{ product_id: 'not-a-uuid', product_name: 'Bad', quantity: 1, unit_price_primary: 10, total_price_primary: 10 }],
              },
            ],
          }),
        })
      )
    );
    assert.equal(partialRes.status, 200);
    const partialJson = (await partialRes.json()) as {
      success: boolean;
      reconciled_count: number;
      failed_count: number;
    };
    assert.equal(partialJson.success, false, 'preFailedDetails > 0 debe forzar success: false');
    assert.equal(partialJson.reconciled_count, 1);
    assert.equal(partialJson.failed_count, 1);
    const sealedCheck = await client.query(
      `SELECT 1 FROM "${SCHEMA_HD}".offline_batches_processed WHERE batch_hash = $1`,
      [partialHash]
    );
    assert.equal(sealedCheck.rowCount, 0, 'Lote parcial fallido no debe sellar batch_hash');
    assert.ok(hdId);
  } finally {
    if (createdIds.orderRefs.length > 0) {
      const ordMeta = await client
        .query<{ id: string; order_number: string }>(
          `SELECT id, order_number FROM "${SCHEMA_HD}".orders WHERE offline_ticket_ref = ANY($1::text[])`,
          [createdIds.orderRefs]
        )
        .catch(() => ({ rows: [] as Array<{ id: string; order_number: string }> }));
      const ordNums = ordMeta.rows.map((r) => r.order_number);
      const ordIds = ordMeta.rows.map((r) => r.id);
      if (ordNums.length > 0) {
        const movItems = await client
          .query<{ product_id: string; store_id: string; quantity_change: string }>(
            `DELETE FROM "${SCHEMA_HD}".inventory_movements WHERE reference_id = ANY($1::text[]) RETURNING product_id, store_id, quantity_change::text`,
            [ordNums]
          )
          .catch(() => ({ rows: [] as Array<{ product_id: string; store_id: string; quantity_change: string }> }));
        for (const m of movItems.rows) {
          const revertQty = -Number(m.quantity_change);
          if (revertQty !== 0) {
            await client.query(`UPDATE "${SCHEMA_HD}".inventory SET quantity = quantity + $1 WHERE product_id = $2 AND store_id = $3`, [revertQty, m.product_id, m.store_id]).catch(() => {});
            await client.query(`UPDATE "${SCHEMA_HD}".products SET current_stock = current_stock + $1 WHERE id = $2`, [revertQty, m.product_id]).catch(() => {});
          }
        }
      }
      await client.query(`DELETE FROM "${SCHEMA_HD}".audit_logs WHERE action = 'POS_OFFLINE_CLOSED_SHIFT_REASSIGNED' AND entity_id = ANY($1::text[])`, [createdIds.orderRefs]).catch(() => {});
      if (ordIds.length > 0) {
        await client.query(`DELETE FROM "${SCHEMA_HD}".payments WHERE order_id = ANY($1::uuid[])`, [ordIds]).catch(() => {});
        await client.query(`DELETE FROM "${SCHEMA_HD}".order_items WHERE order_id = ANY($1::uuid[])`, [ordIds]).catch(() => {});
        await client.query(`DELETE FROM "${SCHEMA_HD}".orders WHERE id = ANY($1::uuid[])`, [ordIds]).catch(() => {});
      }
    }
    if (createdIds.batchHashes.length > 0) {
      await client.query(`DELETE FROM "${SCHEMA_HD}".offline_batches_processed WHERE batch_hash = ANY($1::text[])`, [createdIds.batchHashes]).catch(() => {});
    }
    if (createdIds.closedShiftId) await client.query(`DELETE FROM "${SCHEMA_HD}".cash_shifts WHERE id = $1`, [createdIds.closedShiftId]).catch(() => {});
    if (createdIds.regId) await client.query(`DELETE FROM "${SCHEMA_HD}".cash_registers WHERE id = $1`, [createdIds.regId]).catch(() => {});
    if (createdIds.staffId) await client.query(`DELETE FROM "${SCHEMA_HD}".staff_profiles WHERE id = $1`, [createdIds.staffId]).catch(() => {});
    client.release();
  }
});

test('R4-05 Concurrencia PoolClient, p_seal_batch offline y lock offline_ticket_ref', async () => {
  for (const rel of [
    'app/t/[slug]/(storefront)/order-success/[orderId]/page.tsx',
    'app/t/[slug]/(storefront)/checkout/page.tsx',
    'app/t/[slug]/(pos)/layout.tsx',
  ]) {
    const src = readApp(rel);
    assert.doesNotMatch(
      src,
      /Promise\.all\(\s*\[[^\]]*(?:client\.query|fetchTenantPaymentMethods\(client)/,
      `${rel} no debe ejecutar consultas concurrentes sobre un mismo PoolClient`
    );
  }
  assert.match(readApp('app/t/[slug]/(pos)/layout.tsx'), /\bcache\(/);

  await runRolledBack(async (client) => {
    const createDef = await client.query<{ def: string }>(
      `SELECT pg_get_functiondef(p.oid) AS def
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'platform' AND p.proname = 'rpc_core_create_order' LIMIT 1`
    );
    assert.match(createDef.rows[0].def, /pg_advisory_xact_lock\(hashtext\(v_schema \|\| ':ord_off:' \|\| v_offline_ticket_ref\)\)/);

    const storeId = (
      await client.query<{ id: string }>(`SELECT id FROM "${SCHEMA_SHOP}".stores WHERE is_active = true LIMIT 1`)
    ).rows[0].id;
    const batchHash = crypto.createHash('sha256').update(`r405-batch-${Date.now()}`).digest('hex');

    const unsealed = await client.query<{ res: { success: boolean } }>(
      `SELECT platform.rpc_core_reconcile_offline_sales($1, '[]'::jsonb, $2, $3::uuid, false) AS res`,
      [SCHEMA_SHOP, batchHash, storeId]
    );
    assert.equal(unsealed.rows[0].res.success, true);

    const checkBefore = await client.query(
      `SELECT 1 FROM "${SCHEMA_SHOP}".offline_batches_processed WHERE batch_hash = $1`,
      [batchHash]
    );
    assert.equal(checkBefore.rowCount, 0, 'Con p_seal_batch=false no se debe sellar el lote');

    const sealed = await client.query<{ res: { success: boolean; status?: string } }>(
      `SELECT platform.rpc_core_reconcile_offline_sales($1, '[]'::jsonb, $2, $3::uuid, true) AS res`,
      [SCHEMA_SHOP, batchHash, storeId]
    );
    assert.equal(sealed.rows[0].res.success, true);
    assert.notEqual(sealed.rows[0].res.status, 'ALREADY_PROCESSED');

    // Retry por idempotency_key después de cerrar turno debe devolver orden idempotente y no SHIFT_CLOSED
    const prod = (
      await client.query<{ id: string; name: string; price_primary: string }>(
        `SELECT id, name, price_primary FROM "${SCHEMA_SHOP}".products WHERE is_active = true AND deleted_at IS NULL LIMIT 1`
      )
    ).rows[0];
    const staffId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_SHOP}".staff_profiles (full_name, email, role, is_active) VALUES ('Idemp R405', $1, 'OWNER', true) RETURNING id`,
        [`idemp-r405-${Date.now()}@test.local`]
      )
    ).rows[0].id;
    const regId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_SHOP}".cash_registers (store_id, name, code, is_active) VALUES ($1, 'Reg Idemp R405', $2, true) RETURNING id`,
        [storeId, `IDEMP-${Date.now()}`]
      )
    ).rows[0].id;
    const shiftId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_SHOP}".cash_shifts (register_id, cashier_id, cashier_name, status, opening_balance_primary, opening_balance_secondary)
         VALUES ($1, $2, 'Idemp R405', 'OPEN', 0, 0) RETURNING id`,
        [regId, staffId]
      )
    ).rows[0].id;
    const ordIdempKey = `idemp-r405-${Date.now()}`;
    const unitPri = Number(prod.price_primary);
    const ordPayload = JSON.stringify({
      store_id: storeId,
      customer_name: 'Cliente Idemp',
      delivery_type: 'POS_DESK',
      shift_id: shiftId,
      idempotency_key: ordIdempKey,
      is_offline_sale: false,
      subtotal_primary: unitPri,
      total_primary: unitPri,
      items: [{ product_id: prod.id, product_name: prod.name, quantity: 1, unit_price_primary: unitPri, total_price_primary: unitPri }],
    });
    const firstOrd = await client.query<{ res: { order_id: string } }>(
      `SELECT platform.rpc_core_create_order($1, $2::jsonb) AS res`,
      [SCHEMA_SHOP, ordPayload]
    );
    await client.query(`UPDATE "${SCHEMA_SHOP}".cash_shifts SET status = 'CLOSED', closed_at = now() WHERE id = $1`, [shiftId]);
    const retryOrd = await client.query<{ res: { success: boolean; idempotent: boolean; order_id: string } }>(
      `SELECT platform.rpc_core_create_order($1, $2::jsonb) AS res`,
      [SCHEMA_SHOP, ordPayload]
    );
    assert.equal(retryOrd.rows[0].res.success, true);
    assert.equal(retryOrd.rows[0].res.idempotent, true);
    assert.equal(retryOrd.rows[0].res.order_id, firstOrd.rows[0].res.order_id);
  });
});

test('R4-06 Cancelación de apartados con abonos parciales y desglose IVA + UUID idempotente CxP', async () => {
  const { cancelOrderInventoryAndDocsInTx, OrderCancellationConflictError } = await import(
    '@/lib/orders/cancel-order'
  );
  const { deterministicFiscalUuid } = await import('@/lib/fiscal/crypto');

  const cxpRouteSrc = readApp('app/api/admin/[slug]/cxp/payments/route.ts');
  const cxcRouteSrc = readApp('app/api/admin/[slug]/cxc/accounts/[id]/route.ts');
  assert.match(cxpRouteSrc, /subtotal_exempt_primary/);
  assert.match(cxpRouteSrc, /deterministicFiscalUuid/);
  assert.match(cxcRouteSrc, /allowLayawayForfeiture:\s*true/);
  assert.match(cxcRouteSrc, /balance_primary\s*=\s*0\.00/);

  await runRolledBack(async (client) => {
    await client.query(`SET LOCAL search_path TO "${SCHEMA_HD}", platform, public, pg_temp`);

    const storeId = (await client.query<{ id: string }>(`SELECT id FROM stores WHERE is_active = true LIMIT 1`)).rows[0].id;
    const custId = (await client.query<{ id: string }>(`SELECT id FROM customers LIMIT 1`)).rows[0].id;
    const prod = (
      await client.query<{ id: string; name: string; price_primary: string }>(
        `SELECT p.id, p.name, p.price_primary
         FROM products p
         JOIN inventory i ON i.product_id = p.id AND i.store_id = $1
         WHERE p.is_active = true AND p.deleted_at IS NULL AND i.quantity >= 1
         ORDER BY i.quantity DESC LIMIT 1`,
        [storeId]
      )
    ).rows[0];
    const unitPri = Number(prod.price_primary);

    const ordRes = await client.query<{ res: { order_id: string; order_number: string } }>(
      `SELECT platform.rpc_core_create_order($1, $2::jsonb) AS res`,
      [
        SCHEMA_HD,
        JSON.stringify({
          store_id: storeId,
          customer_id: custId,
          customer_name: 'Cliente Apartado R406',
          delivery_type: 'PICKUP',
          subtotal_primary: unitPri,
          total_primary: unitPri,
          items: [{ product_id: prod.id, product_name: prod.name, quantity: 1, unit_price_primary: unitPri, total_price_primary: unitPri }],
        }),
      ]
    );
    const { order_id: orderId, order_number: orderNumber } = ordRes.rows[0].res;

    const accRes = await client.query<{ id: string }>(
      `INSERT INTO cxc_accounts (
         account_number, order_id, customer_id, account_type, document_type, custody_status,
         original_amount_primary, down_payment_primary, financed_amount_primary, balance_primary, total_paid_primary,
         due_date, status
       ) VALUES ($1, $2, $3, 'LAYAWAY', 'COMMERCIAL_NOTE', 'IN_CUSTODY', 100, 20, 80, 50, 50, CURRENT_DATE + 30, 'CURRENT')
       RETURNING id`,
      [`CXC-R406-${Date.now()}`, orderId, custId]
    );
    const accId = accRes.rows[0].id;
    await client.query(
      `INSERT INTO cxc_payments (
         receipt_number, account_id, amount_primary, amount_original, currency, exchange_rate_applied,
         payment_method, balance_before_primary, balance_after_primary, is_down_payment
       ) VALUES ($1, $2, 30, 30, 'USD', 1, 'CASH_USD', 80, 50, false)`,
      [`REC-R406-${Date.now()}`, accId]
    );

    await expectSpRejects(
      client,
      'sp_r406_block',
      () =>
        cancelOrderInventoryAndDocsInTx(client, {
          schemaName: SCHEMA_HD,
          orderId,
          orderNumber,
          staffId: null,
          voidDocuments: false,
        }),
      OrderCancellationConflictError
    );

    await cancelOrderInventoryAndDocsInTx(client, {
      schemaName: SCHEMA_HD,
      orderId,
      orderNumber,
      staffId: null,
      voidDocuments: false,
      allowLayawayForfeiture: true,
    });
    const accAfter = (
      await client.query<{ status: string; balance_primary: string; custody_status: string }>(
        `SELECT status, balance_primary::text, custody_status FROM cxc_accounts WHERE id = $1`,
        [accId]
      )
    ).rows[0];
    assert.equal(accAfter.status, 'CANCELLED');
    assert.equal(Number(accAfter.balance_primary), 0);
    assert.equal(accAfter.custody_status, 'CANCELLED_FORFEITED');

    // CxP breakdown IVA real en rpc_core_issue_document + deterministicFiscalUuid válido
    const idempUuid = deterministicFiscalUuid(`r406-cxp-${Date.now()}:doc`);
    const supId = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_suppliers (name, phone, category, is_active) VALUES ('Prov R406', '04140004060', 'MERCHANDISE', true) RETURNING id`
      )
    ).rows[0].id;
    const cxpBillId = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_bills (
           internal_number, supplier_bill_number, supplier_id, issue_date, due_date,
           total_primary, total_usd, balance_primary, balance_usd,
           subtotal_exempt_primary, subtotal_taxable_primary, tax_amount_primary, status
         ) VALUES ($1, $2, $3, CURRENT_DATE, CURRENT_DATE + 10, 156, 156, 156, 156, 40, 100, 16, 'OPEN')
         RETURNING id`,
        [`CXP-R406-${Date.now()}`, `FAC-${Date.now()}`, supId]
      )
    ).rows[0].id;
    const docRes = await client.query<{
      res: {
        success: boolean;
        document: {
          subtotal_exempt_primary: string;
          subtotal_taxable_primary: string;
          line_tax_total_primary: string;
          total_primary: string;
          idempotency_key: string;
        };
      };
    }>(`SELECT platform.rpc_core_issue_document($1, $2::jsonb, NULL) AS res`, [
      SCHEMA_HD,
      JSON.stringify({
        direction: 'PURCHASE',
        document_type: 'INVOICE',
        source_cxp_bill_id: cxpBillId,
        idempotency_key: idempUuid,
      }),
    ]);
    assert.equal(docRes.rows[0].res.success, true);
    assert.equal(Number(docRes.rows[0].res.document.subtotal_taxable_primary), 100);
    assert.equal(Number(docRes.rows[0].res.document.line_tax_total_primary), 16);
    assert.equal(Number(docRes.rows[0].res.document.subtotal_exempt_primary), 40);
    assert.equal(Number(docRes.rows[0].res.document.total_primary), 156);
    assert.equal(docRes.rows[0].res.document.idempotency_key, idempUuid);

    // Fallback cuando subtotal_exempt_primary está en default 0.00 de BD (total=156, taxable=100, tax=16 -> exempt=40)
    const idempDefUuid = deterministicFiscalUuid(`r406-cxp-def-${Date.now()}:doc`);
    const defBillId = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_bills (
           internal_number, supplier_bill_number, supplier_id, issue_date, due_date,
           total_primary, total_usd, balance_primary, balance_usd,
           subtotal_taxable_primary, tax_amount_primary, status
         ) VALUES ($1, $2, $3, CURRENT_DATE, CURRENT_DATE + 10, 156, 156, 156, 156, 100, 16, 'OPEN')
         RETURNING id`,
        [`CXP-DEF-${Date.now()}`, `FAC-DEF-${Date.now()}`, supId]
      )
    ).rows[0].id;
    const defDocRes = await client.query<{
      res: {
        success: boolean;
        document: {
          subtotal_exempt_primary: string;
          subtotal_taxable_primary: string;
          line_tax_total_primary: string;
          total_primary: string;
        };
      };
    }>(`SELECT platform.rpc_core_issue_document($1, $2::jsonb, NULL) AS res`, [
      SCHEMA_HD,
      JSON.stringify({
        direction: 'PURCHASE',
        document_type: 'INVOICE',
        source_cxp_bill_id: defBillId,
        idempotency_key: idempDefUuid,
      }),
    ]);
    assert.equal(defDocRes.rows[0].res.success, true);
    assert.equal(Number(defDocRes.rows[0].res.document.subtotal_exempt_primary), 40);
    assert.equal(Number(defDocRes.rows[0].res.document.total_primary), 156);
  });

  // PATCH /api/admin/[slug]/cxc/accounts/[id] CANCEL_APARTADO rechaza DELIVERED, SETTLED y no-LAYAWAY (400)
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { PATCH: cxcAccountPatch } = await import('@/app/api/admin/[slug]/cxc/accounts/[id]/route');
  const client = await pool.connect();
  const cleanupCxc: { staffId?: string; custId?: string; accIds: string[] } = { accIds: [] };
  try {
    const staffId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_HD}".staff_profiles (full_name, email, role, is_active, assigned_store_id)
         VALUES ('CxC R406', $1, 'OWNER', true, NULL) RETURNING id`,
        [`cxc-r406-${Date.now()}@test.local`]
      )
    ).rows[0].id;
    cleanupCxc.staffId = staffId;
    const custId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_HD}".customers (name, phone) VALUES ('Cust R406 Route', $1) RETURNING id`,
        [`0414${String(Date.now()).slice(-7)}`]
      )
    ).rows[0].id;
    cleanupCxc.custId = custId;
    const delivAccId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_HD}".cxc_accounts (
           account_number, customer_id, account_type, document_type, custody_status,
           original_amount_primary, down_payment_primary, financed_amount_primary, balance_primary, total_paid_primary,
           due_date, status
         ) VALUES ($1, $2, 'LAYAWAY', 'COMMERCIAL_NOTE', 'DELIVERED', 100, 100, 0, 0, 100, CURRENT_DATE + 30, 'SETTLED')
         RETURNING id`,
        [`CXC-DELIV-${Date.now()}`, custId]
      )
    ).rows[0].id;
    const creditAccId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA_HD}".cxc_accounts (
           account_number, customer_id, account_type, document_type, custody_status,
           original_amount_primary, down_payment_primary, financed_amount_primary, balance_primary, total_paid_primary,
           due_date, status
         ) VALUES ($1, $2, 'DIRECT_CREDIT', 'COMMERCIAL_NOTE', 'NOT_APPLICABLE', 100, 0, 100, 100, 0, CURRENT_DATE + 15, 'CURRENT')
         RETURNING id`,
        [`CXC-CRED-${Date.now()}`, custId]
      )
    ).rows[0].id;
    cleanupCxc.accIds.push(delivAccId, creditAccId);

    const cookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
      kind: 'tenant_staff',
      staffId,
      tenantSlug: 'homedeluxe2026',
      schemaName: SCHEMA_HD,
      role: 'OWNER',
      email: 'cxc-r406@test.local',
      fullName: 'CxC R406',
      ver: 1,
    })}`;
    for (const targetAccId of [delivAccId, creditAccId]) {
      const res = await withNextRequestCookies(cookie, () =>
        cxcAccountPatch(
          new NextRequest(`http://localhost/api/admin/homedeluxe2026/cxc/accounts/${targetAccId}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json', cookie },
            body: JSON.stringify({ action: 'CANCEL_APARTADO', cancellation_reason: 'Intento inválido' }),
          }),
          { params: Promise.resolve({ slug: 'homedeluxe2026', id: targetAccId }) }
        )
      );
      assert.equal(res.status, 400, `CANCEL_APARTADO debe rechazar cuenta ${targetAccId}`);
    }
  } finally {
    if (cleanupCxc.accIds.length > 0) {
      await client.query(`DELETE FROM "${SCHEMA_HD}".cxc_accounts WHERE id = ANY($1::uuid[])`, [cleanupCxc.accIds]).catch(() => {});
    }
    if (cleanupCxc.custId) await client.query(`DELETE FROM "${SCHEMA_HD}".customers WHERE id = $1`, [cleanupCxc.custId]).catch(() => {});
    if (cleanupCxc.staffId) await client.query(`DELETE FROM "${SCHEMA_HD}".staff_profiles WHERE id = $1`, [cleanupCxc.staffId]).catch(() => {});
    client.release();
  }
});
