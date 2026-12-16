import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { NextRequest } from 'next/server';
import {
  classifySwRequest,
  isNeverCachePath,
  isPosShellPath,
  isPublicStorefrontPath,
  isSensitiveTenantStorageKey,
  isStaticAssetPath,
  purgeSensitiveBrowserStorage,
} from '@/lib/pos/offline-purge';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-arc05-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('ARC-05 (1): política SW nunca cachea /admin, /api, /login, checkout/order-success ni RSC; sí /_next/static y POS shell', () => {
  const swPath = path.join(ROOT, 'public/sw.js');
  execFileSync('node', ['--check', swPath], { encoding: 'utf8' });
  const swSrc = fs.readFileSync(swPath, 'utf8');

  assert.match(swSrc, /MAX_STATIC_ENTRIES\s*=\s*160/);
  assert.match(swSrc, /MAX_POS_ENTRIES\s*=\s*24/);
  assert.match(swSrc, /MAX_PUBLIC_ENTRIES\s*=\s*40/);
  assert.match(swSrc, /WARM_POS_SHELL/);
  assert.match(swSrc, /PURGE_SESSION_CACHES/);
  assert.match(swSrc, /!response\.redirected/);
  assert.match(swSrc, /isNeverCachePath/);
  assert.equal(swSrc.includes("url.pathname.startsWith('/_next/')"), false);

  const neverCachePaths = [
    '/admin',
    '/t/homedeluxe2026/admin',
    '/t/homedeluxe2026/admin/payroll',
    '/t/homedeluxe2026/admin/orders',
    '/api/tenant/homedeluxe2026/orders',
    '/t/homedeluxe2026/login',
    '/login',
    '/t/homedeluxe2026/checkout',
    '/t/homedeluxe2026/order-success/123',
    '/t/homedeluxe2026/track-order',
    '/t/homedeluxe2026/manifest.webmanifest',
  ];
  for (const p of neverCachePaths) {
    assert.equal(isNeverCachePath(p), true, `Esperado nunca cachear ${p}`);
    assert.equal(
      classifySwRequest({
        method: 'GET',
        pathname: p,
        isSameOrigin: true,
        isNavigate: true,
      }),
      'bypass',
      `Esperado bypass para ${p}`
    );
  }

  for (const asset of ['/_next/static/chunks/main.js', '/_next/static/css/app.css', '/icons/icon-192.png']) {
    assert.equal(isStaticAssetPath(asset), true);
    assert.equal(
      classifySwRequest({
        method: 'GET',
        pathname: asset,
        isSameOrigin: true,
        isNavigate: false,
      }),
      'static_swr'
    );
  }

  assert.equal(isPosShellPath('/t/homedeluxe2026/pos'), true);
  assert.equal(
    classifySwRequest({
      method: 'GET',
      pathname: '/t/homedeluxe2026/pos',
      isSameOrigin: true,
      isNavigate: true,
    }),
    'pos_shell_network_first'
  );
  assert.equal(
    classifySwRequest({
      method: 'GET',
      pathname: '/t/homedeluxe2026/pos',
      isSameOrigin: true,
      isNavigate: true,
      hasRscHeader: true,
    }),
    'bypass'
  );

  assert.equal(isPublicStorefrontPath('/t/homedeluxe2026'), true);
  assert.equal(isPublicStorefrontPath('/t/homedeluxe2026/p/laptop'), true);
  assert.equal(isPublicStorefrontPath('/t/homedeluxe2026/admin'), false);
});

test('ARC-05 (2): purga selectiva de storage limpia llaves tenant/PII y preserva tema + device_id', () => {
  const localMap = new Map<string, string>([
    ['marketos-theme', 'dark'],
    ['marketos_pos_device_id', 'ABC123'],
    ['marketos_pos_brand_homedeluxe2026:store-1', '{"business_name":"Home Deluxe"}'],
    ['marketos_store_homedeluxe2026', 'store-1'],
    ['marketos_admin_sound_muted', '1'],
    ['marketos_admin_nav_collapsed', '{"ventas":true}'],
    ['marketos-cart', '{"items":[]}'],
    ['marketos_favorites', '["p1"]'],
    ['sb-project-auth-token', '{"access_token":"secret"}'],
  ]);
  const sessionMap = new Map<string, string>([['marketos_pwa_prompt_dismissed', '1']]);

  const mkStorage = (m: Map<string, string>) => ({
    get length() {
      return m.size;
    },
    key(idx: number) {
      return Array.from(m.keys())[idx] ?? null;
    },
    removeItem(k: string) {
      m.delete(k);
    },
    clear() {
      m.clear();
    },
  });

  assert.equal(isSensitiveTenantStorageKey('marketos-theme'), false);
  assert.equal(isSensitiveTenantStorageKey('marketos_pos_device_id'), false);
  assert.equal(isSensitiveTenantStorageKey('marketos_pos_brand_homedeluxe2026:s1'), true);
  assert.equal(isSensitiveTenantStorageKey('sb-xyz-token'), true);

  const removed = purgeSensitiveBrowserStorage(mkStorage(localMap), mkStorage(sessionMap));
  assert.equal(removed.length, 7);
  assert.equal(localMap.get('marketos-theme'), 'dark');
  assert.equal(localMap.get('marketos_pos_device_id'), 'ABC123');
  assert.equal(localMap.size, 2);
  assert.equal(sessionMap.size, 0);
});

test('ARC-05 (3): /api/auth/logout emite Cache-Control no-store + Clear-Site-Data "cache" (no "storage") y headers en next.config.ts', async () => {
  const { POST: logoutPost } = await import('@/app/api/auth/logout/route');
  const { LOGOUT_FLAG_COOKIE, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const appConfig = (await import('../../next.config')).default;

  const res = await logoutPost(
    new NextRequest('http://localhost/api/auth/logout', { method: 'POST' })
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('clear-site-data'), '"cache"');
  assert.equal(res.headers.get('clear-site-data')?.includes('storage'), false);

  const setCookies = res.headers.getSetCookie().join('\n');
  assert.ok(setCookies.includes(`${STAFF_SESSION_COOKIE}=;`) || setCookies.includes(`${STAFF_SESSION_COOKIE}=`));
  assert.ok(setCookies.includes(`${LOGOUT_FLAG_COOKIE}=1`));

  const rules = await appConfig.headers!();
  const adminRule = rules.find((r) => r.source === '/t/:slug/admin/:path*');
  const swRule = rules.find((r) => r.source === '/sw.js');
  assert.ok(adminRule && swRule);

  const adminHeaders = new Map(adminRule.headers.map((h) => [h.key.toLowerCase(), h.value]));
  const swHeaders = new Map(swRule.headers.map((h) => [h.key.toLowerCase(), h.value]));
  assert.equal(adminHeaders.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(swHeaders.get('cache-control'), 'no-cache, no-store, must-revalidate');
  assert.equal(swHeaders.get('service-worker-allowed'), '/');

  const logoutSrc = fs.readFileSync(path.join(ROOT, 'components/auth/logout-button.tsx'), 'utf8');
  assert.match(logoutSrc, /purgeClientSessionOnLogout/);
  assert.match(logoutSrc, /ConfirmDialog/);
});
