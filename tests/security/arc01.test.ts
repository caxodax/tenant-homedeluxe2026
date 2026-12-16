import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';

const MASTER_DB_URL =
  process.env.DATABASE_URL || 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-arc01-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');

async function assertPermissionDenied(fn: () => Promise<unknown>, label: string): Promise<void> {
  await assert.rejects(
    fn,
    (err: unknown) => (err as { code?: string })?.code === '42501',
    `${label} debía fallar con SQLSTATE 42501 (permission denied)`
  );
}

test('ARC-01: role_tenant_a opera su esquema y falla con 42501 en tenant_b, super_admins y migraciones', async () => {
  const admin = new Client({ connectionString: MASTER_DB_URL });
  await admin.connect();

  const { buildTenantDatabaseUrl } = await import(
    '../../../marketos-control-plane/src/lib/deploy/env-template'
  );

  const tenantPassword = crypto.randomBytes(24).toString('base64url');
  const tenantSchema = 'tenant_homedeluxe2026';
  const otherSchema = 'tenant_shopmarket';
  let tenantClient: Client | null = null;

  try {
    const provRes = await admin.query<{ res: { role_name: string; login_enabled: boolean } }>(
      `SELECT platform.rpc_provision_tenant_role($1, $2) AS res`,
      [tenantSchema, tenantPassword]
    );
    assert.equal(provRes.rows[0].res.role_name, `role_${tenantSchema}`);
    assert.equal(provRes.rows[0].res.login_enabled, true);

    const tenantUrl = buildTenantDatabaseUrl(MASTER_DB_URL, tenantSchema, tenantPassword);
    tenantClient = new Client({ connectionString: tenantUrl });
    await tenantClient.connect();

    const who = await tenantClient.query<{ current_user: string }>('SELECT current_user');
    assert.equal(who.rows[0].current_user, `role_${tenantSchema}`);

    // 1. CRUD completo sobre el propio esquema (transacción reversible)
    await tenantClient.query('BEGIN');
    try {
      const uniqueSlug = `arc01-cat-${Date.now()}`;
      const ins = await tenantClient.query<{ id: string }>(
        `INSERT INTO "${tenantSchema}".categories (name, slug) VALUES ('ARC01 Probe', $1) RETURNING id`,
        [uniqueSlug]
      );
      const catId = ins.rows[0].id;
      const sel = await tenantClient.query<{ name: string }>(
        `SELECT name FROM "${tenantSchema}".categories WHERE id = $1`,
        [catId]
      );
      assert.equal(sel.rows[0].name, 'ARC01 Probe');

      await tenantClient.query(
        `UPDATE "${tenantSchema}".categories SET name = 'ARC01 Probe Updated' WHERE id = $1`,
        [catId]
      );
      await tenantClient.query(`DELETE FROM "${tenantSchema}".categories WHERE id = $1`, [catId]);
    } finally {
      await tenantClient.query('ROLLBACK');
    }

    // 2. RLS en platform.tenants y platform.tenant_plugins limita visibilidad al propio tenant
    const visibleTenants = await tenantClient.query<{ id: string; db_schema_name: string }>(
      `SELECT id, db_schema_name FROM platform.tenants`
    );
    assert.equal(visibleTenants.rowCount, 1);
    assert.equal(visibleTenants.rows[0].db_schema_name, tenantSchema);
    const ownTenantId = visibleTenants.rows[0].id;

    const visiblePlugins = await tenantClient.query<{ tenant_id: string }>(
      `SELECT DISTINCT tenant_id FROM platform.tenant_plugins`
    );
    for (const row of visiblePlugins.rows) {
      assert.equal(row.tenant_id, ownTenantId);
    }

    // 3. RPCs operativas sobre su propio esquema + heartbeat/rate-limit funcionan
    const summaryRes = await tenantClient.query<{ summary: unknown }>(
      `SELECT platform.rpc_core_fiscal_summary($1, NULL, NULL, NULL) AS summary`,
      [tenantSchema]
    );
    assert.ok(summaryRes.rows[0]?.summary);

    await tenantClient.query('BEGIN');
    try {
      const hb = await tenantClient.query<{ res: { success: boolean } }>(
        `SELECT platform.rpc_record_pos_heartbeat($1) AS res`,
        [ownTenantId]
      );
      assert.equal(hb.rows[0].res.success, true);
    } finally {
      await tenantClient.query('ROLLBACK');
    }

    const rlRes = await tenantClient.query<{ res: { allowed: boolean } }>(
      `SELECT platform.rpc_rate_limit_hit('arc01-test-key', 5, 60000) AS res`
    );
    assert.equal(rlRes.rows[0].res.allowed, true);

    // 4. Accesos prohibidos -> todos deben fallar con 42501 permission denied
    await assertPermissionDenied(
      () => tenantClient!.query(`SELECT * FROM "${otherSchema}".orders LIMIT 1`),
      'SELECT tenant_b.orders'
    );
    await assertPermissionDenied(
      () => tenantClient!.query(`SELECT * FROM platform.super_admins LIMIT 1`),
      'SELECT platform.super_admins'
    );
    await assertPermissionDenied(
      () => tenantClient!.query(`SELECT * FROM platform.schema_migrations LIMIT 1`),
      'SELECT platform.schema_migrations'
    );
    await assertPermissionDenied(
      () =>
        tenantClient!.query(
          `SELECT platform.rpc_apply_migration_to_all_tenants('arc01_hack', 'SELECT 1')`
        ),
      'rpc_apply_migration_to_all_tenants'
    );
    await assertPermissionDenied(
      () =>
        tenantClient!.query(
          `SELECT platform.rpc_provision_tenant('Hack', 'hack-tenant', 'hack@example.com', NULL, 'STARTER')`
        ),
      'rpc_provision_tenant'
    );
    await assertPermissionDenied(
      () =>
        tenantClient!.query(
          `SELECT platform.rpc_provision_tenant_role($1, '012345678901234567890123')`,
          [otherSchema]
        ),
      'rpc_provision_tenant_role'
    );
    await assertPermissionDenied(
      () =>
        tenantClient!.query(
          `SELECT platform.rpc_core_fiscal_summary($1, NULL, NULL, NULL)`,
          [otherSchema]
        ),
      'rpc_core_fiscal_summary cross-tenant'
    );
    await assertPermissionDenied(
      () => tenantClient!.query(`UPDATE platform.tenants SET plan_id = 'ENTERPRISE'`),
      'UPDATE platform.tenants.plan_id'
    );
  } finally {
    await tenantClient?.end().catch(() => {});
    await admin.query(`ALTER ROLE "role_${tenantSchema}" NOLOGIN`).catch(() => {});
    await admin
      .query(`DELETE FROM platform.rate_limit_buckets WHERE bucket_key = 'arc01-test-key'`)
      .catch(() => {});
    await admin.end();
  }
});

test('ARC-01: los 3 helpers internos validan ^tenant_[a-z0-9_]{3,63}$ y son SECURITY INVOKER', async () => {
  const admin = new Client({ connectionString: MASTER_DB_URL });
  await admin.connect();

  try {
    const fnRows = await admin.query<{ proname: string; prosecdef: boolean }>(
      `SELECT p.proname, p.prosecdef
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'platform'
         AND p.proname IN (
           '_fn_consume_document_series',
           '_fn_enqueue_edi_dispatch',
           '_fn_appt_validate_and_lock_slot'
         )
       ORDER BY p.proname`
    );
    assert.equal(fnRows.rowCount, 3);
    for (const row of fnRows.rows) {
      assert.equal(row.prosecdef, false, `${row.proname} debe ser SECURITY INVOKER`);
    }

    const dummyId = '00000000-0000-4000-8000-000000000001';
    for (const badSchema of ['platform', 'public', 'tenant_a; DROP TABLE orders']) {
      await assert.rejects(
        () =>
          admin.query(
            `SELECT platform._fn_consume_document_series($1, $2::uuid, 'WEB', 'INVOICE')`,
            [badSchema, dummyId]
          ),
        /Esquema .* inválido/i
      );
      await assert.rejects(
        () =>
          admin.query(
            `SELECT platform._fn_enqueue_edi_dispatch($1, 'DOCUMENT', $2::uuid, 'ubl_generic', 'ISSUE')`,
            [badSchema, dummyId]
          ),
        /Esquema .* inválido/i
      );
      await assert.rejects(
        () =>
          admin.query(
            `SELECT platform._fn_appt_validate_and_lock_slot($1, $2::uuid, $2::uuid, NULL, NULL, now() + interval '1 day', '12345678', 'RECEPTION')`,
            [badSchema, dummyId]
          ),
        /Esquema .* inválido/i
      );
    }
  } finally {
    await admin.end();
  }
});

test('ARC-01: buildTenantEnvVars omite SUPABASE_SERVICE_ROLE_KEY y construye DATABASE_URL restringido por tenant', async () => {
  const { buildTenantDatabaseUrl, buildTenantEnvVars } = await import(
    '../../../marketos-control-plane/src/lib/deploy/env-template'
  );

  const masterPoolerUrl =
    'postgresql://postgres.projref123:masterSecretPass99@aws-1-us-east-1.pooler.supabase.com:6543/postgres';
  const tenantPass = 'TenantOnlyStrongPassword2026!';

  const prevEnv = {
    DATABASE_URL: process.env.DATABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  };

  process.env.DATABASE_URL = masterPoolerUrl;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb-service-role-secret-must-never-leak';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projref123.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-public-key';

  try {
    const vars = buildTenantEnvVars('Tienda-Demo', 'tenant_tienda_demo', {
      tenantDbPassword: tenantPass,
    });
    const map = new Map(vars.map((v) => [v.key, v.value]));

    assert.equal(map.has('SUPABASE_SERVICE_ROLE_KEY'), false);

    const tenantDbUrl = map.get('DATABASE_URL') || '';
    assert.notEqual(tenantDbUrl, masterPoolerUrl);
    assert.equal(tenantDbUrl.includes('postgres.projref123'), false);
    assert.equal(tenantDbUrl.includes('masterSecretPass99'), false);

    const parsed = new URL(tenantDbUrl);
    assert.equal(parsed.username, 'role_tenant_tienda_demo.projref123');
    assert.equal(parsed.password, tenantPass);
    assert.equal(parsed.port, '6543');

    assert.throws(
      () => buildTenantEnvVars('Tienda-Demo', 'tenant_tienda_demo', { tenantDbPassword: 'short' }),
      /al menos 20 caracteres/
    );
    assert.throws(
      () => buildTenantDatabaseUrl(masterPoolerUrl, 'public', tenantPass),
      /Esquema de tenant inválido/
    );

    const broadcastSrc = fs.readFileSync(
      path.join(ROOT, 'lib/realtime/tenant-broadcast-channel.ts'),
      'utf8'
    );
    assert.equal(broadcastSrc.includes('SUPABASE_SERVICE_ROLE_KEY'), false);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
