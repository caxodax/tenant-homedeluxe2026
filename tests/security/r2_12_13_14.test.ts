import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import sharp from 'sharp';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-r212-13-14-app-test-key';
delete process.env.IMPERSONATION_SECRET;

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCHEMA = 'tenant_homedeluxe2026';
const SLUG = 'homedeluxe2026';

test.after(async () => {
  const { closeAllRedisCacheClients } = await import('@/cache-handler.mjs');
  const { pool } = await import('@/lib/db');
  await closeAllRedisCacheClients();
  await pool.end();
});

test('R2-12: SQL DDL guard rechaza DO $$/EXECUTE/FUNCTION/ALTER SYSTEM, propagate-core.yml sin inyección, logout impersonado no invalida OWNER y adminVer revoca impersonación', async () => {
  const { pool } = await import('@/lib/db');
  const {
    createSignedSessionToken,
    hashPassword,
    LOGOUT_FLAG_COOKIE,
    STAFF_SESSION_COOKIE,
    verifySignedSessionToken,
  } = await import('@/lib/auth/session');
  const { requireTenantStaffApi, TenantAuthError } = await import('@/lib/auth/tenant-guard');
  const { POST: impersonatePost } = await import('@/app/api/auth/impersonate/route');
  const { POST: logoutPost } = await import('@/app/api/auth/logout/route');

  // 1. Guardia SQL 059: DO $$, EXECUTE, CREATE FUNCTION, ALTER SYSTEM
  const bypassDdls = [
    "DO $$ BEGIN EXECUTE 'SELECT 1'; END $$; -- %1$I",
    "ALTER TABLE %1$I.orders ADD COLUMN IF NOT EXISTS z INT; DO $$ BEGIN EXECUTE 'SELECT 1'; END $$;",
    'DO LANGUAGE plpgsql $b$ BEGIN PERFORM 1; END $b$; ALTER TABLE %1$I.orders ADD COLUMN IF NOT EXISTS z INT;',
    "CREATE OR REPLACE FUNCTION %1$I.h() RETURNS int LANGUAGE sql AS 'SELECT 1';",
    "CREATE INDEX IF NOT EXISTS ix_r212 ON %1$I.orders(id); ALTER SYSTEM SET work_mem = '64MB';",
  ];
  for (const ddl of bypassDdls) {
    await assert.rejects(
      () => pool.query(`SELECT platform._fn_assert_safe_tenant_ddl($1)`, [ddl]),
      /Seguridad Multi-Tenant/
    );
    await assert.rejects(
      () => pool.query(`SELECT platform.rpc_apply_migration_to_all_tenants('r212_evil', $1, true)`, [ddl]),
      /Seguridad Multi-Tenant/
    );
  }
  await pool.query(`SELECT platform._fn_assert_safe_tenant_ddl($1)`, [
    'CREATE INDEX IF NOT EXISTS idx_r212_ok ON %1$I.orders (status);',
  ]);

  // 2. Workflow propagate-core.yml sin interpolación directa en run: ni token en URL
  const wfSrc = fs.readFileSync(path.join(ROOT, '.github/workflows/propagate-core.yml'), 'utf8');
  assert.equal(wfSrc.includes('x-access-token:${GH_TOKEN}@github.com'), false);
  assert.match(wfSrc, /http\.https:\/\/github\.com\/\.extraheader/);
  assert.match(wfSrc, /\^\[A-Za-z0-9\._-\]\{1,100\}\$/);
  const runLines = wfSrc.split('\n');
  let inRun = false;
  let runIndent = 0;
  for (const line of runLines) {
    const m = line.match(/^(\s*)run:\s*\|?\s*(.*)$/);
    if (m) {
      inRun = true;
      runIndent = m[1].length;
      assert.equal(m[2].includes('${{'), false, `Expresión GitHub directa en run: ${line}`);
      continue;
    }
    if (inRun) {
      if (line.trim() === '') continue;
      const leading = line.match(/^(\s*)/)?.[1].length ?? 0;
      if (leading <= runIndent) {
        inRun = false;
      } else {
        assert.equal(line.includes('${{'), false, `Expresión GitHub directa en bloque run: ${line}`);
      }
    }
  }

  // 3. Impersonación guarda adminVer, revoca al incrementar super_admin.token_version y logout impersonado preserva token_version del OWNER
  const prevAllowed = process.env.ALLOWED_ADMIN_EMAILS;
  const adminEmail = `r212-admin-${Date.now()}@marketos.test`;
  process.env.ALLOWED_ADMIN_EMAILS = adminEmail;

  const adminIns = await pool.query<{ id: string }>(
    `INSERT INTO platform.super_admins (email, full_name, password_hash, is_active, must_change_password, token_version)
     VALUES ($1, 'R212 Admin', $2, true, false, 1)
     RETURNING id`,
    [adminEmail, await hashPassword('AdminR212Secret!')]
  );
  const adminId = adminIns.rows[0].id;
  const jti = crypto.randomBytes(16).toString('hex');

  try {
    const ownerBeforeRow = (
      await pool.query<{ id: string; token_version: number }>(
        `SELECT id, token_version FROM "${SCHEMA}".staff_profiles
         WHERE role = 'OWNER' AND is_active = true
         ORDER BY created_at ASC LIMIT 1`
      )
    ).rows[0];
    assert.ok(ownerBeforeRow?.id);
    const ownerVerBefore = Number(ownerBeforeRow.token_version ?? 1);

    const payload = {
      purpose: 'impersonate',
      jti,
      tenant_slug: SLUG,
      admin_id: adminId,
      admin_email: adminEmail,
      exp: Math.floor(Date.now() / 1000) + 60,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const derivedImp = crypto
      .createHmac('sha256', process.env.AUTH_SESSION_SECRET!)
      .update(`tenant-impersonate:v1:${SLUG}`)
      .digest('hex');
    const sig = crypto.createHmac('sha256', derivedImp).update(encoded).digest('base64url');

    const impRes = await impersonatePost(
      new NextRequest('http://localhost/api/auth/impersonate', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.77' },
        body: JSON.stringify({ token: `${encoded}.${sig}` }),
      })
    );
    assert.equal(impRes.status, 303);

    const cookieMatch = impRes.headers
      .getSetCookie()
      .join(';')
      .match(new RegExp(`${STAFF_SESSION_COOKIE}=([^;]+)`));
    assert.ok(cookieMatch?.[1]);
    const rawCookieToken = cookieMatch[1];
    const parsedCookie = verifySignedSessionToken(rawCookieToken);
    assert.equal(parsedCookie?.impersonatedBy?.adminId, adminId);
    assert.equal(parsedCookie?.impersonatedBy?.adminVer, 1);

    const ctxOk = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${rawCookieToken}`, () =>
      requireTenantStaffApi(SLUG)
    );
    assert.equal(ctxOk.impersonatedBy?.adminId, adminId);

    // Logout de sesión impersonada NO incrementa token_version del OWNER real
    const logoutRes = await logoutPost(
      new NextRequest('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { cookie: `${STAFF_SESSION_COOKIE}=${rawCookieToken}` },
      })
    );
    assert.equal(logoutRes.status, 200);
    assert.ok(logoutRes.headers.getSetCookie().join(';').includes(`${LOGOUT_FLAG_COOKIE}=1`));

    const ownerAfterRow = (
      await pool.query<{ token_version: number }>(
        `SELECT token_version FROM "${SCHEMA}".staff_profiles WHERE id = $1`,
        [ownerBeforeRow.id]
      )
    ).rows[0];
    assert.equal(Number(ownerAfterRow.token_version), ownerVerBefore);

    // Subir super_admins.token_version invalida de inmediato la sesión impersonada aún vigente
    await pool.query(`UPDATE platform.super_admins SET token_version = token_version + 1 WHERE id = $1`, [
      adminId,
    ]);
    await assert.rejects(
      () =>
        withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${rawCookieToken}`, () =>
          requireTenantStaffApi(SLUG)
        ),
      (err: unknown) => err instanceof TenantAuthError && err.statusCode === 401
    );

    // Token firmado manualmente sin impersonatedBy sigue siendo revocable al incrementar owner si fuera real
    const normalToken = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: ownerBeforeRow.id,
      email: 'owner@test.local',
      fullName: 'Owner',
      role: 'OWNER',
      tenantSlug: SLUG,
      schemaName: SCHEMA,
      ver: ownerVerBefore,
    });
    const ctxNormal = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${normalToken}`, () =>
      requireTenantStaffApi(SLUG)
    );
    assert.equal(ctxNormal.staff.id, ownerBeforeRow.id);
  } finally {
    if (prevAllowed === undefined) delete process.env.ALLOWED_ADMIN_EMAILS;
    else process.env.ALLOWED_ADMIN_EMAILS = prevAllowed;
    await pool.query(`DELETE FROM platform.global_audit_logs WHERE details->>'jti' = $1`, [jti]).catch(() => {});
    await pool.query(`DELETE FROM platform.super_admins WHERE id = $1`, [adminId]).catch(() => {});
  }
});

test('R2-13: CSRF cross-subdomain y Content-Type, headers DENY/no-store en subdominios, CSP prod, POS shell sin PII y purga sw.js', async () => {
  const { proxy } = await import('@/proxy');
  const { buildAppCsp } = await import('@/lib/security/csrf');
  const appConfig = (await import('../../next.config')).default;
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { GET: shiftGet } = await import('@/app/api/tenant/[slug]/pos/shift/route');

  // 1. CSRF rechazo (403) en same-site cruzado / Origin nulo / cross-site / Content-Type incorrecto
  const crossSubdomain = proxy(
    new NextRequest('https://homedeluxe2026.marketos.app/api/admin/homedeluxe2026/staff', {
      method: 'POST',
      headers: {
        host: 'homedeluxe2026.marketos.app',
        origin: 'https://otro-tenant.marketos.app',
        'sec-fetch-site': 'same-site',
        'content-type': 'application/json',
      },
      body: '{}',
    })
  );
  assert.equal(crossSubdomain.status, 403);

  const nullOrigin = proxy(
    new NextRequest('https://homedeluxe2026.marketos.app/api/admin/homedeluxe2026/staff', {
      method: 'POST',
      headers: {
        host: 'homedeluxe2026.marketos.app',
        origin: 'null',
        'content-type': 'application/json',
      },
      body: '{}',
    })
  );
  assert.equal(nullOrigin.status, 403);

  const crossSite = proxy(
    new NextRequest('https://homedeluxe2026.marketos.app/api/admin/homedeluxe2026/staff', {
      method: 'POST',
      headers: {
        host: 'homedeluxe2026.marketos.app',
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/json',
      },
      body: '{}',
    })
  );
  assert.equal(crossSite.status, 403);

  const sameSiteNoOrigin = proxy(
    new NextRequest('https://homedeluxe2026.marketos.app/api/admin/homedeluxe2026/staff', {
      method: 'POST',
      headers: {
        host: 'homedeluxe2026.marketos.app',
        'sec-fetch-site': 'same-site',
        'content-type': 'application/json',
      },
      body: '{}',
    })
  );
  assert.equal(sameSiteNoOrigin.status, 403);

  const badCt = proxy(
    new NextRequest('https://homedeluxe2026.marketos.app/api/admin/homedeluxe2026/staff', {
      method: 'POST',
      headers: {
        host: 'homedeluxe2026.marketos.app',
        origin: 'https://homedeluxe2026.marketos.app',
        'content-type': 'text/plain',
      },
      body: 'payload',
    })
  );
  assert.equal(badCt.status, 403);

  // Válidos y exentos
  assert.equal(
    proxy(
      new NextRequest('https://homedeluxe2026.marketos.app/api/admin/homedeluxe2026/staff', {
        method: 'POST',
        headers: {
          host: 'homedeluxe2026.marketos.app',
          origin: 'https://homedeluxe2026.marketos.app',
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
        },
        body: '{}',
      })
    ).status,
    200
  );
  assert.equal(
    proxy(
      new NextRequest('https://homedeluxe2026.marketos.app/api/media/upload', {
        method: 'POST',
        headers: {
          host: 'homedeluxe2026.marketos.app',
          origin: 'https://homedeluxe2026.marketos.app',
          'content-type': 'multipart/form-data; boundary=----r213',
        },
        body: 'x',
      })
    ).status,
    200
  );
  assert.equal(
    proxy(
      new NextRequest('https://homedeluxe2026.marketos.app/api/auth/impersonate', {
        method: 'POST',
        headers: {
          host: 'homedeluxe2026.marketos.app',
          origin: 'https://admin.marketos.app',
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: 'token=abc',
      })
    ).status,
    200
  );
  assert.equal(
    proxy(
      new NextRequest('https://homedeluxe2026.marketos.app/api/tenant/homedeluxe2026/revalidate', {
        method: 'POST',
        headers: { host: 'homedeluxe2026.marketos.app', 'content-type': 'application/json' },
        body: '{}',
      })
    ).status,
    200
  );

  // 2. Headers estrictos en rutas directas y subdominios + CSP producción sin unsafe-eval
  const hdrRules = await appConfig.headers!();
  for (const srcPath of [
    '/t/:slug/admin/:path*',
    '/admin/:path*',
    '/t/:slug/pos/:path*',
    '/pos/:path*',
    '/t/:slug/login',
    '/login',
  ]) {
    const rule = hdrRules.find((r) => r.source === srcPath);
    assert.ok(rule, `Falta regla strict header para ${srcPath}`);
    const map = new Map(rule.headers.map((h) => [h.key.toLowerCase(), h.value]));
    assert.equal(map.get('x-frame-options'), 'DENY');
    assert.ok(map.get('content-security-policy')?.includes("frame-ancestors 'none'"));
    assert.equal(map.get('cache-control'), 'private, no-store, max-age=0');
  }
  const prodCsp = buildAppCsp(true);
  assert.equal(prodCsp.includes("'unsafe-eval'"), false);

  const subAdminRes = proxy(
    new NextRequest('https://homedeluxe2026.marketos.app/admin', {
      headers: { host: 'homedeluxe2026.marketos.app' },
    })
  );
  assert.equal(subAdminRes.headers.get('x-frame-options'), 'DENY');
  assert.equal(subAdminRes.headers.get('cache-control'), 'private, no-store, max-age=0');

  // 3. POS shell sin PII del operador en SSR; operador hidratado desde /pos/shift con no-store sin email
  const posLayoutSrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(pos)/layout.tsx'), 'utf8');
  assert.match(posLayoutSrc, /staff:\s*null/);
  assert.equal(posLayoutSrc.includes('staff.email'), false);

  const ownerRow = (
    await pool.query<{ id: string; email: string; full_name: string; role: string; token_version: number }>(
      `SELECT id, email, full_name, role, token_version FROM "${SCHEMA}".staff_profiles
       WHERE is_active = true ORDER BY created_at ASC LIMIT 1`
    )
  ).rows[0];
  const staffToken = createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: ownerRow.id,
    email: ownerRow.email,
    fullName: ownerRow.full_name,
    role: ownerRow.role,
    tenantSlug: SLUG,
    schemaName: SCHEMA,
    ver: Number(ownerRow.token_version ?? 1),
  });
  const shiftRes = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${staffToken}`, () =>
    shiftGet(new NextRequest(`http://localhost/api/tenant/${SLUG}/pos/shift`), {
      params: Promise.resolve({ slug: SLUG }),
    })
  );
  assert.equal(shiftRes.status, 200);
  assert.equal(shiftRes.headers.get('cache-control'), 'private, no-store, max-age=0');
  const shiftJson = await shiftRes.json();
  assert.equal(shiftJson.operator?.full_name, ownerRow.full_name);
  assert.equal(shiftJson.operator?.role, ownerRow.role);
  assert.equal(shiftJson.operator?.email, undefined);

  // 4. sw.js purga POS_SHELL_CACHE ante 401 o redirect a /login
  const swCode = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
  const listeners: Record<string, (ev: unknown) => void> = {};
  const cacheStores = new Map<string, Map<string, unknown>>();
  let mockFetchImpl: (req: unknown) => Promise<unknown> = async () => ({
    status: 200,
    type: 'basic',
    redirected: false,
    clone() {
      return this;
    },
  });

  const sandbox: Record<string, unknown> = {
    URL,
    Response,
    AbortController,
    self: {
      location: { origin: 'https://homedeluxe2026.marketos.app' },
      skipWaiting: () => {},
      clients: { claim: async () => {} },
      addEventListener: (type: string, cb: (ev: unknown) => void) => {
        listeners[type] = cb;
      },
    },
    caches: {
      open: async (name: string) => {
        if (!cacheStores.has(name)) cacheStores.set(name, new Map());
        const m = cacheStores.get(name)!;
        return {
          match: async (k: unknown) => m.get(String((k as { url?: string })?.url ?? k)),
          put: async (k: unknown, v: unknown) => {
            m.set(String((k as { url?: string })?.url ?? k), v);
          },
          delete: async (k: unknown) => m.delete(String((k as { url?: string })?.url ?? k)),
          keys: async () => Array.from(m.keys()),
          addAll: async () => {},
        };
      },
      keys: async () => Array.from(cacheStores.keys()),
      delete: async (name: string) => cacheStores.delete(name),
    },
    fetch: (req: unknown) => mockFetchImpl(req),
  };
  vm.runInNewContext(swCode, sandbox);

  const runNavPos = async (mockRes: Record<string, unknown>) => {
    const posCache = new Map<string, unknown>();
    posCache.set('https://homedeluxe2026.marketos.app/t/homedeluxe2026/pos', { status: 200 });
    cacheStores.set('marketos-pos-shell-v3', posCache);
    mockFetchImpl = async () => mockRes;

    const waits: Promise<unknown>[] = [];
    let responded: Promise<unknown> | null = null;
    listeners.fetch({
      request: {
        method: 'GET',
        mode: 'navigate',
        url: 'https://homedeluxe2026.marketos.app/t/homedeluxe2026/pos',
        headers: new Headers(),
      },
      respondWith: (p: Promise<unknown>) => {
        responded = p;
      },
      waitUntil: (p: Promise<unknown>) => {
        waits.push(p);
      },
    });
    await responded;
    await Promise.all(waits);
    assert.equal(cacheStores.has('marketos-pos-shell-v3'), false);
  };

  await runNavPos({ status: 401, type: 'basic', redirected: false });
  await runNavPos({
    status: 200,
    type: 'basic',
    redirected: true,
    url: 'https://homedeluxe2026.marketos.app/t/homedeluxe2026/login',
  });
});

test('R2-14: sharp singleflight + calidad discretizada, /icon enum & escape XML, heartbeat regex/RL y cache-handler TTL/circuit-breaker', async () => {
  const { clampImageQuality } = await import('@/lib/media/responsive-image');
  const { escapeXmlText, getSharpSingleflightStats } = await import('@/lib/media/sharp-guard');
  const { GET: mediaGet } = await import('@/app/api/media/[...path]/route');
  const { GET: iconGet } = await import('@/app/api/tenant/[slug]/icon/route');
  const { POST: heartbeatPost } = await import('@/app/api/pos/heartbeat/route');
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const RedisCacheHandler = (await import('@/cache-handler.mjs')).default;

  // 1. Discretización de calidades estricta a {65, 75, 85}
  for (const raw of [10, 50, 65, 70, 72, 75, 80, 81, 85, 99]) {
    assert.ok([65, 75, 85].includes(clampImageQuality(raw)));
  }

  // 2. 10 peticiones concurrentes a la misma variante fría ejecutan exactamente 1 transformación sharp
  const tmpSlug = `__r214_sf_${Date.now()}`;
  const mediaDir = path.join(ROOT, 'public/media', tmpSlug, 'products');
  const imgFile = path.join(mediaDir, 'sf-test.png');
  await fsp.mkdir(mediaDir, { recursive: true });
  try {
    const pngBuf = await sharp({
      create: { width: 600, height: 600, channels: 3, background: { r: 30, g: 120, b: 200 } },
    })
      .png()
      .toBuffer();
    await fsp.writeFile(imgFile, pngBuf);

    const beforeTransforms = getSharpSingleflightStats().media;
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        mediaGet(new NextRequest(`http://localhost/api/media/${tmpSlug}/products/sf-test.png?w=384&q=75`), {
          params: Promise.resolve({ path: [tmpSlug, 'products', 'sf-test.png'] }),
        })
      )
    );
    for (const res of responses) {
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'image/webp');
    }
    const afterTransforms = getSharpSingleflightStats().media;
    assert.equal(afterTransforms - beforeTransforms, 1);
  } finally {
    await fsp.rm(path.join(ROOT, 'public/media', tmpSlug), { recursive: true, force: true });
  }

  // 3. /icon enum estricto + XML escaping
  assert.equal(escapeXmlText('<"&>\'M'), '&lt;&quot;&amp;&gt;&apos;M');
  assert.equal(
    (
      await iconGet(new NextRequest(`http://localhost/api/tenant/${SLUG}/icon?size=999`), {
        params: Promise.resolve({ slug: SLUG }),
      })
    ).status,
    400
  );
  assert.equal(
    (
      await iconGet(new NextRequest(`http://localhost/api/tenant/${SLUG}/icon?purpose=svg`), {
        params: Promise.resolve({ slug: SLUG }),
      })
    ).status,
    400
  );
  const validIconRes = await iconGet(
    new NextRequest(`http://localhost/api/tenant/${SLUG}/icon?size=192&purpose=any`),
    { params: Promise.resolve({ slug: SLUG }) }
  );
  assert.equal(validIconRes.status, 200);
  assert.equal(validIconRes.headers.get('content-type'), 'image/png');

  // 4. /api/pos/heartbeat valida register_id
  const ownerRow = (
    await pool.query<{ id: string; email: string; full_name: string; role: string; token_version: number }>(
      `SELECT id, email, full_name, role, token_version FROM "${SCHEMA}".staff_profiles
       WHERE is_active = true ORDER BY created_at ASC LIMIT 1`
    )
  ).rows[0];
  const staffCookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: ownerRow.id,
    email: ownerRow.email,
    fullName: ownerRow.full_name,
    role: ownerRow.role,
    tenantSlug: SLUG,
    schemaName: SCHEMA,
    ver: Number(ownerRow.token_version ?? 1),
  })}`;

  const badHb = await withNextRequestCookies(staffCookie, () =>
    heartbeatPost(
      new NextRequest('http://localhost/api/pos/heartbeat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tenant_slug: SLUG, register_id: 'bad;id' }),
      })
    )
  );
  assert.equal(badHb.status, 400);

  const okHb = await withNextRequestCookies(staffCookie, () =>
    heartbeatPost(
      new NextRequest('http://localhost/api/pos/heartbeat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tenant_slug: SLUG, register_id: 'POS-01' }),
      })
    )
  );
  assert.equal(okHb.status, 200);

  // 5. cache-handler.mjs: expiración TTL en memoria + cero fallback stale cuando REDIS_URL cae + circuit breaker
  let fakeNow = 1_700_000_000_000;
  const memHandler = new RedisCacheHandler({
    redisUrl: '',
    prefix: `r214:mem:${Date.now()}:`,
    nowFn: () => fakeNow,
  });
  await memHandler.set(
    'ttl-key',
    { kind: 'FETCH', data: { headers: {}, body: 'b2s=', status: 200, url: 'local' }, revalidate: 60 },
    { fetchCache: true }
  );
  fakeNow += 110_000;
  assert.ok(await memHandler.get('ttl-key'));
  fakeNow += 15_000; // >= 120s (ttlSeconds = revalidate * 2)
  assert.equal(await memHandler.get('ttl-key'), null);

  const brokenRedisHandler = new RedisCacheHandler({
    redisUrl: 'redis://127.0.0.1:1',
    prefix: `r214:broken:${Date.now()}:`,
    nowFn: () => fakeNow,
    redisOptions: { commandTimeoutMs: 60, connectTimeoutMs: 60, circuitBreakerMs: 10_000 },
  });
  brokenRedisHandler.memory.entries.set('stale-key', {
    lastModified: fakeNow,
    expiresAt: fakeNow + 60_000,
    value: { kind: 'FETCH', data: { headers: {}, body: 'c3RhbGU=', status: 200, url: 'stale' } },
    tags: [],
    tagVersions: {},
  });
  assert.equal(await brokenRedisHandler.get('stale-key'), null);
  assert.equal(brokenRedisHandler.redis.isCircuitOpen(), true);

  const t0 = Date.now();
  assert.equal(await brokenRedisHandler.get('stale-key'), null);
  assert.ok(Date.now() - t0 < 20, 'Circuit breaker debe responder en <20ms sin reabrir socket');
  await brokenRedisHandler.redis.quit();
});
