import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-arc03-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');
const WORKSPACE_ROOT = path.resolve(ROOT, '..');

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
  const { pool: cpPool } = await import('../../../marketos-control-plane/src/lib/db');
  await cpPool.end();
});

test('ARC-03: bloquea SQL libre (403), valida checksum del catálogo firmado y elimina textarea DDL', async () => {
  const envKeys = ['ALLOWED_ADMIN_EMAILS', 'CP_REQUIRE_MFA'];
  const prevEnv = saveEnv(envKeys);

  const { pool: cpPool } = await import('../../../marketos-control-plane/src/lib/db');
  const { CP_SESSION_COOKIE, createControlPlaneSessionToken, hashPassword } = await import(
    '../../../marketos-control-plane/src/lib/auth/session'
  );
  const { encryptTotpSecret, generateTotpSecret } = await import(
    '../../../marketos-control-plane/src/lib/auth/totp'
  );
  const { listSignedMigrations } = await import(
    '../../../marketos-control-plane/src/lib/migrations/catalog'
  );
  const { POST: applyPost } = await import(
    '../../../marketos-control-plane/src/app/api/admin/migrations/apply/route'
  );
  const { POST: retryPost } = await import(
    '../../../marketos-control-plane/src/app/api/admin/migrations/retry/route'
  );

  const adminEmail = `arc03-cat-${Date.now()}@marketos.test`;
  process.env.ALLOWED_ADMIN_EMAILS = adminEmail;
  process.env.CP_REQUIRE_MFA = 'true';

  const passHash = await hashPassword('SuperSecretControl2026!');
  const totpEnc = encryptTotpSecret(generateTotpSecret());
  const ins = await cpPool.query<{ id: string }>(
    `INSERT INTO platform.super_admins
       (email, full_name, password_hash, is_active, must_change_password, mfa_totp_secret_enc, mfa_enabled)
     VALUES ($1, 'ARC03 Catalog Admin', $2, true, false, $3, true)
     RETURNING id`,
    [adminEmail, passHash, totpEnc]
  );
  const adminId = ins.rows[0].id;
  const aal2Cookie = `${CP_SESSION_COOKIE}=${createControlPlaneSessionToken({
    adminId,
    email: adminEmail,
    fullName: 'ARC03 Catalog Admin',
    ver: 1,
    aal: 'aal2',
    mfaVerifiedAt: Math.floor(Date.now() / 1000),
  })}`;

  try {
    // Asegurar limpieza previa si hubo ejecución previa abortada
    await cpPool.query(
      `DELETE FROM platform.schema_migrations WHERE migration_name = 'arc03_orders_status_created_idx'`
    );

    // 1. POST /apply con SQL libre -> 403
    const rawSqlRes = await withNextRequestCookies(aal2Cookie, () =>
      applyPost(
        new NextRequest('http://localhost/api/admin/migrations/apply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            migration_name: 'hack_raw_ddl',
            ddl_template: 'ALTER TABLE %I.orders ADD COLUMN evil TEXT;',
          }),
        })
      )
    );
    assert.equal(rawSqlRes.status, 403);

    // 2. POST /retry con SQL libre -> 403
    const retryRawRes = await withNextRequestCookies(aal2Cookie, () =>
      retryPost(
        new NextRequest('http://localhost/api/admin/migrations/retry', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            migration_id: 'arc03_orders_status_created_idx',
            ddl_template: 'DROP TABLE platform.super_admins; -- %I',
          }),
        })
      )
    );
    assert.equal(retryRawRes.status, 403);

    // 3. migration_id fuera del catálogo firmado -> 403
    const unknownRes = await withNextRequestCookies(aal2Cookie, () =>
      applyPost(
        new NextRequest('http://localhost/api/admin/migrations/apply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ migration_id: 'no_existe_en_catalogo' }),
        })
      )
    );
    assert.equal(unknownRes.status, 403);

    // 4. Checksum adulterado -> 403
    const badChecksumRes = await withNextRequestCookies(aal2Cookie, () =>
      applyPost(
        new NextRequest('http://localhost/api/admin/migrations/apply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            migration_id: 'arc03_orders_status_created_idx',
            checksum_sha256: '0'.repeat(64),
          }),
        })
      )
    );
    assert.equal(badChecksumRes.status, 403);

    // 5. Migración del catálogo con checksum SHA-256 válido -> 200 y aplica a tenants reales
    const catalogItem = listSignedMigrations().find(
      (m) => m.id === 'arc03_orders_status_created_idx'
    )!;
    assert.ok(catalogItem);

    const okRes = await withNextRequestCookies(aal2Cookie, () =>
      applyPost(
        new NextRequest('http://localhost/api/admin/migrations/apply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            migration_id: catalogItem.id,
            checksum_sha256: catalogItem.checksum_sha256,
          }),
        })
      )
    );
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as {
      success: boolean;
      checksum: string;
      result: { success: boolean; fail_count: number; success_count: number };
    };
    assert.equal(okJson.success, true);
    assert.equal(okJson.checksum, catalogItem.checksum_sha256);
    assert.equal(okJson.result.success, true);
    assert.equal(okJson.result.fail_count, 0);
    assert.ok(okJson.result.success_count >= 1);

    // 6. MigrationsConsole ya no tiene campo libre <textarea> ni ddl_template editable
    const uiSrc = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'marketos-control-plane/src/components/migrations-console.tsx'),
      'utf8'
    );
    assert.equal(/<textarea\b/i.test(uiSrc), false);
    assert.equal(uiSrc.includes('ddl_template'), false);
    assert.match(uiSrc, /migration_id/);
  } finally {
    await cpPool
      .query(
        `DELETE FROM platform.schema_migrations WHERE migration_name = 'arc03_orders_status_created_idx'`
      )
      .catch(() => {});
    await cpPool
      .query(`DELETE FROM platform.global_audit_logs WHERE actor_id = $1`, [adminId])
      .catch(() => {});
    await cpPool.query(`DELETE FROM platform.super_admins WHERE id = $1`, [adminId]).catch(() => {});
    restoreEnv(prevEnv);
  }
});

test('ARC-03: guardia SQL anti-DDL global en apply/rollback/retry rechaza evasiones con comentarios y comillas', async () => {
  const { pool: cpPool } = await import('../../../marketos-control-plane/src/lib/db');

  const maliciousPayloads = [
    'DROP /*x*/ TABLE platform.super_admins; -- %I',
    'CREATE TABLE "platform".evil (id int); -- %I',
    'ALTER ROLE marketos SUPERUSER; -- %I',
    'UPDATE super_admins SET is_active = true; -- %I',
    'GRANT ALL ON SCHEMA platform TO PUBLIC; -- %I',
    'SELECT set_config(\'search_path\', \'platform\', true); -- %I',
  ];

  for (const ddl of maliciousPayloads) {
    await assert.rejects(
      () => cpPool.query(`SELECT platform._fn_assert_safe_tenant_ddl($1)`, [ddl]),
      /Seguridad Multi-Tenant/
    );
    await assert.rejects(
      () =>
        cpPool.query(`SELECT platform.rpc_apply_migration_to_all_tenants('arc03_evil', $1, true)`, [
          ddl,
        ]),
      /Seguridad Multi-Tenant/
    );
    await assert.rejects(
      () =>
        cpPool.query(`SELECT platform.rpc_rollback_migration('arc03_evil', $1, true)`, [ddl]),
      /Seguridad Multi-Tenant/
    );
    await assert.rejects(
      () =>
        cpPool.query(`SELECT platform.rpc_retry_failed_migrations('arc03_evil', $1, true)`, [ddl]),
      /Seguridad Multi-Tenant/
    );
  }
});

test('ARC-03: MFA TOTP obligatorio (AAL2), anti-replay y seed CHANGE_ME_IMMEDIATELY bloqueado', async () => {
  const envKeys = ['ALLOWED_ADMIN_EMAILS', 'CP_REQUIRE_MFA'];
  const prevEnv = saveEnv(envKeys);

  const { pool: cpPool } = await import('../../../marketos-control-plane/src/lib/db');
  const {
    CP_SESSION_COOKIE,
    createControlPlaneSessionToken,
    hashPassword,
    verifyControlPlaneSessionToken,
  } = await import('../../../marketos-control-plane/src/lib/auth/session');
  const { computeTotpCode } = await import('../../../marketos-control-plane/src/lib/auth/totp');
  const { GET: migrationsGet } = await import(
    '../../../marketos-control-plane/src/app/api/admin/migrations/route'
  );
  const { POST: cpLoginPost } = await import(
    '../../../marketos-control-plane/src/app/api/auth/login/route'
  );

  const adminEmail = `arc03-mfa-${Date.now()}@marketos.test`;
  const testPassword = 'ControlPlanePassword2026!';
  const testIp = '198.51.100.130';
  process.env.ALLOWED_ADMIN_EMAILS = adminEmail;
  process.env.CP_REQUIRE_MFA = 'true';

  const ins = await cpPool.query<{ id: string }>(
    `INSERT INTO platform.super_admins (email, full_name, password_hash, is_active, must_change_password, mfa_enabled)
     VALUES ($1, 'ARC03 MFA Admin', $2, true, false, false)
     RETURNING id`,
    [adminEmail, await hashPassword(testPassword)]
  );
  const adminId = ins.rows[0].id;

  try {
    // 1. Sesión AAL1 sin MFA debe ser rechazada con 403 en rutas protegidas del Control Plane
    const aal1Cookie = `${CP_SESSION_COOKIE}=${createControlPlaneSessionToken({
      adminId,
      email: adminEmail,
      fullName: 'ARC03 MFA Admin',
      ver: 1,
      aal: 'aal1',
    })}`;
    const noMfaGet = await withNextRequestCookies(aal1Cookie, () => migrationsGet());
    assert.equal(noMfaGet.status, 403);

    // 2. Primer login sin totp_code -> 403 MFA_ENROLL_REQUIRED con secreto TOTP y sin cookie
    const enrollRes = await cpLoginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': testIp },
        body: JSON.stringify({ email: adminEmail, password: testPassword }),
      })
    );
    assert.equal(enrollRes.status, 403);
    assert.equal(enrollRes.headers.getSetCookie().length, 0);
    const enrollJson = (await enrollRes.json()) as {
      code: string;
      mfa_setup: { secret_base32: string; otpauth_uri: string };
    };
    assert.equal(enrollJson.code, 'MFA_ENROLL_REQUIRED');
    assert.ok(enrollJson.mfa_setup.secret_base32.length >= 16);
    assert.ok(enrollJson.mfa_setup.otpauth_uri.startsWith('otpauth://totp/'));

    // 3. Código TOTP inválido -> 401
    const badCodeRes = await cpLoginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': testIp },
        body: JSON.stringify({
          email: adminEmail,
          password: testPassword,
          totp_code: '000000',
        }),
      })
    );
    assert.equal(badCodeRes.status, 401);

    // 4. Código TOTP RFC 6238 válido -> 200 con cookie AAL2 y enrolamiento persistido
    const validCode = computeTotpCode(enrollJson.mfa_setup.secret_base32);
    const okLoginRes = await cpLoginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': testIp },
        body: JSON.stringify({
          email: adminEmail,
          password: testPassword,
          totp_code: validCode,
        }),
      })
    );
    assert.equal(okLoginRes.status, 200);
    const cookieMatch = okLoginRes.headers
      .getSetCookie()
      .join(';')
      .match(new RegExp(`${CP_SESSION_COOKIE}=([^;]+)`));
    assert.ok(cookieMatch?.[1]);
    const issuedPayload = verifyControlPlaneSessionToken(cookieMatch[1]);
    assert.equal(issuedPayload?.aal, 'aal2');

    // 5. Anti-replay: reutilizar exactamente el mismo código TOTP en la misma ventana -> 401
    const replayRes = await cpLoginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': testIp },
        body: JSON.stringify({
          email: adminEmail,
          password: testPassword,
          totp_code: validCode,
        }),
      })
    );
    assert.equal(replayRes.status, 401);

    // 6. Sesión AAL2 sí accede a /api/admin/migrations y recibe catalog
    const okGet = await withNextRequestCookies(`${CP_SESSION_COOKIE}=${cookieMatch[1]}`, () =>
      migrationsGet()
    );
    assert.equal(okGet.status, 200);
    const okGetJson = (await okGet.json()) as { catalog: unknown[] };
    assert.ok(Array.isArray(okGetJson.catalog) && okGetJson.catalog.length >= 3);

    // 7. Seed admin@marketos.app neutralizado y CHANGE_ME_IMMEDIATELY ausente en 01_PLATFORM_SCHEMA.sql
    const seedRes = await cpPool.query<{ is_active: boolean; must_change_password: boolean }>(
      `SELECT is_active, must_change_password FROM platform.super_admins WHERE lower(email) = 'admin@marketos.app'`
    );
    assert.equal(seedRes.rows[0]?.is_active, false);
    assert.equal(seedRes.rows[0]?.must_change_password, true);

    const schemaSql = fs.readFileSync(path.join(WORKSPACE_ROOT, '01_PLATFORM_SCHEMA.sql'), 'utf8');
    assert.equal(schemaSql.includes('CHANGE_ME_IMMEDIATELY'), false);
  } finally {
    await cpPool
      .query(`DELETE FROM platform.rate_limit_buckets WHERE bucket_key LIKE $1`, [
        `cp-login-%${testIp}%`,
      ])
      .catch(() => {});
    await cpPool.query(`DELETE FROM platform.super_admins WHERE id = $1`, [adminId]).catch(() => {});
    restoreEnv(prevEnv);
  }
});
