import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-arc04-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');
const WORKSPACE_ROOT = path.resolve(ROOT, '..');

test.after(async () => {
  const { pool: cpPool } = await import('../../../marketos-control-plane/src/lib/db');
  await cpPool.end();
});

test('ARC-04 (1): uq_schema_migration UNIQUE NULLS NOT DISTINCT bloquea duplicar migración PLATFORM con NULL', async () => {
  const { pool: cpPool } = await import('../../../marketos-control-plane/src/lib/db');
  const migName = `arc04_null_dup_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  try {
    await cpPool.query(
      `INSERT INTO platform.schema_migrations (target_type, tenant_schema, migration_name, checksum_sha256, status)
       VALUES ('PLATFORM', NULL, $1, $2, 'APPLIED')`,
      [migName, 'a'.repeat(64)]
    );

    await assert.rejects(
      () =>
        cpPool.query(
          `INSERT INTO platform.schema_migrations (target_type, tenant_schema, migration_name, checksum_sha256, status)
           VALUES ('PLATFORM', NULL, $1, $2, 'APPLIED')`,
          [migName, 'b'.repeat(64)]
        ),
      (err: unknown) => (err as { code?: string })?.code === '23505'
    );
  } finally {
    await cpPool
      .query(
        `DELETE FROM platform.schema_migrations WHERE target_type = 'PLATFORM' AND migration_name = $1`,
        [migName]
      )
      .catch(() => {});
  }
});

test('ARC-04 (2): 70 esquemas sintéticos (incl. suspended y maintenance) aplican en 70 transacciones independientes + guardia HTTP y SQL', async () => {
  const prevAllowed = process.env.ALLOWED_ADMIN_EMAILS;
  const prevMfa = process.env.CP_REQUIRE_MFA;

  const { pool: cpPool } = await import('../../../marketos-control-plane/src/lib/db');
  const { runMigrationPerTenantBatches } = await import(
    '../../../marketos-control-plane/src/lib/migrations/execute-route'
  );
  const { CP_SESSION_COOKIE, createControlPlaneSessionToken, hashPassword } = await import(
    '../../../marketos-control-plane/src/lib/auth/session'
  );
  const { encryptTotpSecret, generateTotpSecret } = await import(
    '../../../marketos-control-plane/src/lib/auth/totp'
  );
  const { GET: migrationsGet } = await import(
    '../../../marketos-control-plane/src/app/api/admin/migrations/route'
  );

  const planRes = await cpPool.query<{ id: string }>(
    `SELECT id FROM platform.subscription_plans WHERE is_active = true ORDER BY id ASC LIMIT 1`
  );
  const planId = planRes.rows[0]?.id;
  assert.ok(planId, 'Debe existir al menos un plan activo en platform.subscription_plans');

  const suffix = `${Date.now()}_${process.pid}`;
  const migrationName = `arc04_bench_70_${suffix}`;
  const ddlTemplate = 'CREATE INDEX IF NOT EXISTS idx_orders_status_created_at ON %1$I.orders (status, created_at DESC);';
  const checksum = crypto.createHash('sha256').update(ddlTemplate, 'utf8').digest('hex');

  const synthTenants: Array<{ slug: string; schema: string; status: string }> = [];
  for (let i = 1; i <= 70; i += 1) {
    const padded = String(i).padStart(2, '0');
    const slug = `arc04-s${padded}-${process.pid}`.slice(0, 50);
    const schema = `tenant_${slug.replace(/-/g, '_')}`;
    const status = i === 69 ? 'suspended' : i === 70 ? 'maintenance' : i % 2 === 0 ? 'trial' : 'active';
    synthTenants.push({ slug, schema, status });
  }
  const synthSchemaSet = new Set(synthTenants.map((t) => t.schema));

  const adminEmail = `arc04-admin-${Date.now()}@marketos.test`;
  process.env.ALLOWED_ADMIN_EMAILS = adminEmail;
  process.env.CP_REQUIRE_MFA = 'true';
  const adminInsert = await cpPool.query<{ id: string }>(
    `INSERT INTO platform.super_admins
       (email, full_name, password_hash, is_active, must_change_password, mfa_totp_secret_enc, mfa_enabled)
     VALUES ($1, 'ARC04 Admin', $2, true, false, $3, true)
     RETURNING id`,
    [adminEmail, await hashPassword('Arc04AdminPass2026!'), encryptTotpSecret(generateTotpSecret())]
  );
  const adminId = adminInsert.rows[0].id;
  const aal2Cookie = `${CP_SESSION_COOKIE}=${createControlPlaneSessionToken({
    adminId,
    email: adminEmail,
    fullName: 'ARC04 Admin',
    ver: 1,
    aal: 'aal2',
    mfaVerifiedAt: Math.floor(Date.now() / 1000),
  })}`;

  try {
    // 1. Crear los 70 esquemas físicos y registrarlos en platform.tenants
    for (const t of synthTenants) {
      await cpPool.query(`
        CREATE SCHEMA IF NOT EXISTS "${t.schema}";
        CREATE TABLE IF NOT EXISTS "${t.schema}".orders (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          status TEXT NOT NULL DEFAULT 'CREATED',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);
      await cpPool.query(
        `INSERT INTO platform.tenants (name, slug, db_schema_name, status, owner_email, plan_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (slug) DO NOTHING`,
        [`ARC04 ${t.slug}`, t.slug, t.schema, t.status, `owner-${t.slug}@marketos.test`, planId]
      );
    }

    // 2. Verificar que GET /api/admin/migrations incluye suspended/maintenance (>= 74 esquemas)
    const getRes = await withNextRequestCookies(aal2Cookie, () => migrationsGet());
    assert.equal(getRes.status, 200);
    const getJson = (await getRes.json()) as { activeTenantsCount: number; totalSchemasCount: number };
    assert.ok(getJson.totalSchemasCount >= 74, `Esperado >= 74 esquemas, recibido ${getJson.totalSchemasCount}`);

    // 3. Ejecutar el runner por transacciones independientes sobre todos los tenants
    const runRes = await runMigrationPerTenantBatches({
      mode: 'apply',
      migrationId: migrationName,
      sqlTemplate: ddlTemplate,
      checksumSha256: checksum,
      stopOnFirstError: false,
      concurrency: 5,
    });

    assert.equal(runRes.execution_mode, 'per_tenant_independent_tx');
    assert.equal(runRes.success, true);
    assert.equal(runRes.fail_count, 0);

    const synthDetails = runRes.details.filter((d) => synthSchemaSet.has(String(d.schema)));
    assert.equal(synthDetails.length, 70, 'Los 70 esquemas sintéticos deben haberse migrado');
    for (const d of synthDetails) {
      assert.equal(d.status, 'APPLIED');
    }

    // Verificar explícitamente los 2 esquemas en suspended / maintenance
    const suspendedSchema = synthTenants[68].schema;
    const maintenanceSchema = synthTenants[69].schema;
    assert.ok(synthDetails.some((d) => d.schema === suspendedSchema && d.status === 'APPLIED'));
    assert.ok(synthDetails.some((d) => d.schema === maintenanceSchema && d.status === 'APPLIED'));

    // 4. Confirmar 70 top-level xact_id distintos (cero pg_subtrans compartido)
    const distinctXids = new Set(synthDetails.map((d) => String(d.xact_id || '')));
    assert.equal(distinctXids.has(''), false);
    assert.equal(distinctXids.size, 70, 'Cada esquema debe confirmar en su propia transacción independiente');

    // 5. Verificar en pg_indexes que los 70 esquemas recibieron el índice
    const idxCountRes = await cpPool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM pg_indexes
       WHERE schemaname = ANY($1)
         AND tablename = 'orders'
         AND indexname = 'idx_orders_status_created_at'`,
      [synthTenants.map((t) => t.schema)]
    );
    assert.equal(idxCountRes.rows[0].cnt, 70);

    // 6. Re-ejecución idempotente: 0 pendientes, 0 fallos
    const rerunRes = await runMigrationPerTenantBatches({
      mode: 'apply',
      migrationId: migrationName,
      sqlTemplate: ddlTemplate,
      checksumSha256: checksum,
      stopOnFirstError: false,
    });
    assert.equal(rerunRes.success, true);
    assert.equal(rerunRes.total_targeted, 0);
    assert.equal(rerunRes.success_count, 0);
    assert.equal(rerunRes.fail_count, 0);

    // 7. Guardia DDL y revocación de privilegios en rpc_apply_migration_to_single_tenant
    await assert.rejects(
      () =>
        cpPool.query(
          `SELECT platform.rpc_apply_migration_to_single_tenant($1, 'arc04_evil', 'DROP TABLE platform.super_admins; -- %I', false)`,
          [synthTenants[0].schema]
        ),
      /Seguridad Multi-Tenant/
    );

    const privRes = await cpPool.query<{ pub_exec: boolean; rt_exec: boolean }>(
      `SELECT
         has_function_privilege('public', 'platform.rpc_apply_migration_to_single_tenant(text,text,text,boolean)', 'EXECUTE') AS pub_exec,
         has_function_privilege('role_tenant_homedeluxe2026', 'platform.rpc_apply_migration_to_single_tenant(text,text,text,boolean)', 'EXECUTE') AS rt_exec`
    );
    assert.equal(privRes.rows[0].pub_exec, false);
    assert.equal(privRes.rows[0].rt_exec, false);

    // Dummy NextRequest reference check (satisfies strict lint if unused import avoided)
    assert.equal(typeof NextRequest, 'function');
  } finally {
    for (const t of synthTenants) {
      await cpPool.query(`DROP SCHEMA IF EXISTS "${t.schema}" CASCADE`).catch(() => {});
    }
    await cpPool
      .query(`DELETE FROM platform.schema_migrations WHERE migration_name = $1 OR tenant_schema = ANY($2)`, [
        migrationName,
        synthTenants.map((t) => t.schema),
      ])
      .catch(() => {});
    await cpPool
      .query(`DELETE FROM platform.tenants WHERE db_schema_name = ANY($1)`, [synthTenants.map((t) => t.schema)])
      .catch(() => {});
    await cpPool.query(`DELETE FROM platform.super_admins WHERE id = $1`, [adminId]).catch(() => {});

    if (prevAllowed === undefined) delete process.env.ALLOWED_ADMIN_EMAILS;
    else process.env.ALLOWED_ADMIN_EMAILS = prevAllowed;
    if (prevMfa === undefined) delete process.env.CP_REQUIRE_MFA;
    else process.env.CP_REQUIRE_MFA = prevMfa;
  }
});

test('ARC-04 (3): rpc_provision_tenant y rpc_install_plugin_tables siembran migraciones base en platform.schema_migrations', async () => {
  const { pool: cpPool } = await import('../../../marketos-control-plane/src/lib/db');
  const planRes = await cpPool.query<{ id: string }>(
    `SELECT id FROM platform.subscription_plans WHERE is_active = true ORDER BY id ASC LIMIT 1`
  );
  const planId = planRes.rows[0]?.id;
  assert.ok(planId);

  const slug = `arc04-seed-${process.pid}`.slice(0, 50);
  const schema = `tenant_${slug.replace(/-/g, '_')}`;
  const roleName = `role_${schema}`;
  let tenantId: string | null = null;

  try {
    const prov = await cpPool.query<{ res: { tenant_id: string; schema_name: string } }>(
      `SELECT platform.rpc_provision_tenant($1, $2, $3, '+584120000000', $4) AS res`,
      [`ARC04 Seed ${slug}`, slug, `owner-${slug}@marketos.test`, planId]
    );
    tenantId = prov.rows[0].res.tenant_id;
    assert.equal(prov.rows[0].res.schema_name, schema);

    const seededCore = await cpPool.query<{ migration_name: string }>(
      `SELECT migration_name
       FROM platform.schema_migrations
       WHERE target_type = 'TENANT' AND tenant_schema = $1 AND status = 'APPLIED'
       ORDER BY migration_name`,
      [schema]
    );
    const names = new Set(seededCore.rows.map((r) => r.migration_name));
    assert.ok(names.size >= 20, `Esperado >= 20 migraciones core sembradas, encontradas ${names.size}`);
    for (const required of [
      '045_fase0_bloque02_data_integrity',
      '046_fase1_bloque11_security_hardening',
      '047_fase1_bloque15_concurrency_idempotency',
      '048_fase1_bloque16_kardex_transfers_appt_payments',
      '051_fase3_arc04_scalable_migrations_and_parity',
    ]) {
      assert.ok(names.has(required), `Falta migración sembrada ${required}`);
    }

    await cpPool.query(`SELECT platform.rpc_install_plugin_tables($1, 'inventory_batches')`, [schema]);
    const pluginSeeded = await cpPool.query<{ status: string }>(
      `SELECT status FROM platform.schema_migrations
       WHERE target_type = 'TENANT' AND tenant_schema = $1 AND migration_name = '042_inventory_batches_plugin_v1'`,
      [schema]
    );
    assert.equal(pluginSeeded.rows[0]?.status, 'APPLIED');
  } finally {
    await cpPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
    await cpPool.query(`DELETE FROM platform.schema_migrations WHERE tenant_schema = $1`, [schema]).catch(() => {});
    if (tenantId) {
      await cpPool.query(`DELETE FROM platform.global_audit_logs WHERE target_tenant_id = $1`, [tenantId]).catch(() => {});
      await cpPool.query(`DELETE FROM platform.tenants WHERE id = $1`, [tenantId]).catch(() => {});
    }
    await cpPool.query(`DROP ROLE IF EXISTS "${roleName}"`).catch(() => {});
  }
});

test('ARC-04 (4): script CI verify-schema-parity.mjs confirma 0 diferencias estructurales esquema-nuevo vs migrados', () => {
  const scriptPath = path.join(WORKSPACE_ROOT, 'scripts/verify-schema-parity.mjs');
  const out = execFileSync('node', [scriptPath], {
    cwd: WORKSPACE_ROOT,
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL,
    },
    encoding: 'utf8',
  });
  assert.match(out, /RESUMEN_PARIDAD: 0 diferencias estructurales totales\./);
});
