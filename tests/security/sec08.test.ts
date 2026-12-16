import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-sec08-test-key';
delete process.env.IMPERSONATION_SECRET;

const ROOT = path.resolve(import.meta.dirname, '../..');
const WORKSPACE_ROOT = path.resolve(ROOT, '..');

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('SEC-08: scrypt asíncrono y revocación real de sesión mediante token_version tras logout', async () => {
  const { pool } = await import('@/lib/db');
  const {
    createSignedSessionToken,
    hashPassword,
    LOGOUT_FLAG_COOKIE,
    STAFF_SESSION_COOKIE,
    verifyPassword,
    verifySignedSessionToken,
  } = await import('@/lib/auth/session');
  const { POST: logoutPost } = await import('@/app/api/auth/logout/route');

  const hash = await hashPassword('ClaveSegura2026!');
  assert.ok(hash.startsWith('scrypt$'));
  assert.equal(await verifyPassword('ClaveSegura2026!', hash), true);
  assert.equal(await verifyPassword('ClaveIncorrecta', hash), false);

  const tempEmail = `sec08-staff-${Date.now()}@test.local`;
  const insRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_homedeluxe2026".staff_profiles (full_name, email, role, password_hash, is_active)
     VALUES ('SEC08 Staff', $1, 'CASHIER', $2, true)
     RETURNING id`,
    [tempEmail, hash]
  );
  const staffId = insRes.rows[0].id;

  try {
    const tokenV1 = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId,
      email: tempEmail,
      fullName: 'SEC08 Staff',
      role: 'CASHIER',
      tenantSlug: 'homedeluxe2026',
      schemaName: 'tenant_homedeluxe2026',
      ver: 1,
    });
    const decoded = verifySignedSessionToken(tokenV1);
    assert.equal(decoded?.ver, 1);

    const logoutReq = new NextRequest('http://localhost/api/auth/logout', {
      method: 'POST',
      headers: { cookie: `${STAFF_SESSION_COOKIE}=${tokenV1}` },
    });
    const logoutRes = await logoutPost(logoutReq);
    assert.equal(logoutRes.status, 200);
    const setCookies = logoutRes.headers.getSetCookie().join(';');
    assert.ok(setCookies.includes(`${LOGOUT_FLAG_COOKIE}=1`));

    // token_version en BD subió a 2: la cookie robada con ver=1 ya no coincide y queda revocada
    const verRes = await pool.query<{ token_version: number }>(
      `SELECT token_version FROM "tenant_homedeluxe2026".staff_profiles WHERE id = $1`,
      [staffId]
    );
    assert.equal(Number(verRes.rows[0]?.token_version), 2);
  } finally {
    await pool
      .query(`DELETE FROM "tenant_homedeluxe2026".staff_profiles WHERE id = $1`, [staffId])
      .catch(() => {});
  }
});

test('SEC-08: impersonación atómica POST bloquea carrera TOCTOU en jti ([303, 401]), rechaza GET (405) y preserva impersonatedBy', async () => {
  const { pool } = await import('@/lib/db');
  const {
    hashPassword,
    STAFF_SESSION_COOKIE,
    verifySignedSessionToken,
  } = await import('@/lib/auth/session');
  const { GET: impGet, POST: impPost } = await import('@/app/api/auth/impersonate/route');

  const getRes = await impGet();
  assert.equal(getRes.status, 405);

  const adminHash = await hashPassword('SuperAdminPass123!');
  const adminEmail = `sec08-admin-${Date.now()}@marketos.test`;
  const adminRes = await pool.query<{ id: string }>(
    `INSERT INTO platform.super_admins (email, full_name, password_hash, is_active, must_change_password)
     VALUES ($1, 'SEC08 Admin', $2, true, false)
     RETURNING id`,
    [adminEmail, adminHash]
  );
  const adminId = adminRes.rows[0].id;
  const jti = crypto.randomBytes(16).toString('hex');

  try {
    const payload = {
      purpose: 'impersonate',
      jti,
      tenant_slug: 'homedeluxe2026',
      admin_id: adminId,
      admin_email: adminEmail,
      exp: Math.floor(Date.now() / 1000) + 60,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const derivedSecret = crypto
      .createHmac('sha256', process.env.AUTH_SESSION_SECRET!)
      .update('tenant-impersonate:v1:homedeluxe2026')
      .digest('hex');
    const sig = crypto.createHmac('sha256', derivedSecret).update(encoded).digest('base64url');
    const impToken = `${encoded}.${sig}`;

    const mkReq = () =>
      new NextRequest('http://localhost/api/auth/impersonate', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.88' },
        body: JSON.stringify({ token: impToken }),
      });

    const [resA, resB] = await Promise.all([impPost(mkReq()), impPost(mkReq())]);
    const sortedStatuses = [resA.status, resB.status].sort((a, b) => a - b);
    assert.deepEqual(
      sortedStatuses,
      [303, 401],
      `Carrera jti debe dar exactamente [303, 401], obtenido: ${JSON.stringify(sortedStatuses)}`
    );

    const winner = resA.status === 303 ? resA : resB;
    assert.equal(winner.headers.get('Referrer-Policy'), 'no-referrer');
    assert.equal(winner.headers.get('Cache-Control'), 'private, no-store');

    const cookieMatch = winner.headers
      .getSetCookie()
      .join(';')
      .match(new RegExp(`${STAFF_SESSION_COOKIE}=([^;]+)`));
    assert.ok(cookieMatch?.[1], 'Debe emitir STAFF_SESSION_COOKIE en 303');
    const issued = verifySignedSessionToken(cookieMatch[1]);
    assert.equal(issued?.impersonatedBy?.adminId, adminId);
    assert.equal(issued?.impersonatedBy?.adminEmail, adminEmail);
    assert.equal(typeof issued?.ver, 'number');
  } finally {
    await pool
      .query(`DELETE FROM platform.global_audit_logs WHERE details->>'jti' = $1`, [jti])
      .catch(() => {});
    await pool
      .query(`DELETE FROM platform.super_admins WHERE id = $1`, [adminId])
      .catch(() => {});
  }
});

test('SEC-08: login rechaza clave <8 chars (400), valida email_confirmed_at, logout Control Plane y secreto derivado revalidate', async () => {
  const { POST: loginPost } = await import('@/app/api/auth/login/route');

  const shortRes = await loginPost(
    new NextRequest('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'user@example.com', password: '1234' }),
    })
  );
  assert.equal(shortRes.status, 400);

  const guardSrc = fs.readFileSync(path.join(ROOT, 'lib/auth/tenant-guard.ts'), 'utf8');
  assert.match(guardSrc, /Boolean\(user\.email_confirmed_at\)/);
  assert.match(guardSrc, /isAllowedSuperAdminEmail/);
  assert.match(guardSrc, /sessionPayload\.ver === Number\(/);

  const cpLogoutSrc = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'marketos-control-plane/src/app/api/auth/logout/route.ts'),
    'utf8'
  );
  assert.match(cpLogoutSrc, /supabase\.auth\.signOut/);
  assert.match(cpLogoutSrc, /token_version = token_version \+ 1/);
  assert.match(cpLogoutSrc, /CP_LOGOUT_FLAG_COOKIE/);

  const cpLoginSrc = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'marketos-control-plane/src/app/api/auth/login/route.ts'),
    'utf8'
  );
  assert.match(cpLoginSrc, /GENERIC_AUTH_ERROR = 'Credenciales inválidas\.'/);
  assert.match(cpLoginSrc, /MUST_CHANGE_PASSWORD/);

  const pluginsSrc = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'marketos-control-plane/src/app/api/admin/tenants/[deploymentId]/plugins/route.ts'),
    'utf8'
  );
  const cpRevalidateHelperSrc = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'marketos-control-plane/src/lib/deploy/revalidate-tenant.ts'),
    'utf8'
  );
  assert.match(pluginsSrc, /triggerRemoteTenantRevalidate|deriveTenantRevalidateSecret/);
  assert.match(cpRevalidateHelperSrc, /deriveTenantRevalidateSecret/);

  const revSrc = fs.readFileSync(path.join(ROOT, 'app/api/tenant/[slug]/revalidate/route.ts'), 'utf8');
  assert.match(revSrc, /tenant-revalidate:v1:/);
});
