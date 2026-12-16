import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-sec07-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');
const WORKSPACE_ROOT = path.resolve(ROOT, '..');
const TEST_IP_LOGIN = '198.51.100.71';
const TEST_IP_TRACK = '198.51.100.72';
const TEST_IP_SLOTS = '198.51.100.73';
const TEST_IP_MEDIA = '198.51.100.74';

const createdBucketPrefixes = ['sec07:', `login-ip:${TEST_IP_LOGIN}`, `login-id:${TEST_IP_LOGIN}:`, `track:homedeluxe2026:${TEST_IP_TRACK}`, `appt-slots:homedeluxe2026:${TEST_IP_SLOTS}`, `media-proof:homedeluxe2026:${TEST_IP_MEDIA}`];

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool
    .query(
      `DELETE FROM platform.rate_limit_buckets WHERE ${createdBucketPrefixes
        .map((_, idx) => `bucket_key LIKE $${idx + 1}`)
        .join(' OR ')}`,
      createdBucketPrefixes.map((p) => `${p}%`)
    )
    .catch(() => {});
  await pool.end();
});

test('SEC-07: getTrustedClientIp ignora X-Forwarded-For falsificado y checkRateLimit distribuido PG responde 429', async () => {
  const { checkRateLimit, getTrustedClientIp, rateLimitExceededResponse } = await import('@/lib/rate-limit');

  // Spoofing en el primer salto de X-Forwarded-For no altera la IP cuando existe x-real-ip / x-vercel-forwarded-for
  const h1 = new Headers({
    'x-forwarded-for': '1.2.3.4, 203.0.113.50',
    'x-real-ip': TEST_IP_LOGIN,
  });
  const h2 = new Headers({
    'x-forwarded-for': '9.9.9.9, 203.0.113.50',
    'x-real-ip': TEST_IP_LOGIN,
  });
  assert.equal(getTrustedClientIp(h1), TEST_IP_LOGIN);
  assert.equal(getTrustedClientIp(h2), TEST_IP_LOGIN);

  // Sin x-real-ip, toma el último hop agregado por el proxy, no index[0] falsificado por el cliente
  assert.equal(
    getTrustedClientIp(new Headers({ 'x-forwarded-for': '8.8.8.8, 203.0.113.99' })),
    '203.0.113.99'
  );
  assert.equal(
    getTrustedClientIp(
      new Headers({
        'x-vercel-forwarded-for': '192.0.2.55',
        'cf-connecting-ip': '192.0.2.99',
        'x-forwarded-for': '1.1.1.1',
      })
    ),
    '192.0.2.55'
  );

  // Rate limit distribuido real en PostgreSQL (platform.rpc_rate_limit_hit)
  const rlKey = `sec07:unit:${Date.now()}`;
  const r1 = await checkRateLimit(rlKey, 2, 60_000);
  const r2 = await checkRateLimit(rlKey, 2, 60_000);
  const r3 = await checkRateLimit(rlKey, 2, 60_000);
  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, true);
  assert.equal(r3.allowed, false);
  assert.equal(r3.remaining, 0);

  const res429 = rateLimitExceededResponse(r3.resetAt);
  assert.equal(res429.status, 429);
  assert.ok(Number(res429.headers.get('Retry-After')) >= 1);
});

test('SEC-07: rutas login, track-order, appointments/slots y media/upload (proofs) aplican 429 y proofToken obligatorio', async () => {
  const { POST: loginPost } = await import('@/app/api/auth/login/route');
  const { GET: trackGet } = await import('@/app/api/tenant/[slug]/track-order/route');
  const { GET: slotsGet } = await import('@/app/api/tenant/[slug]/appointments/slots/route');
  const { POST: uploadPost } = await import('@/app/api/media/upload/route');
  const { createProofUploadToken } = await import('@/lib/auth/session');

  // 1. Login: exceder 10 intentos por IP+email debe responder 429 incluso si el atacante cambia x-forwarded-for
  let loginGot429 = false;
  for (let i = 0; i < 12; i++) {
    const req = new NextRequest('http://localhost/api/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-real-ip': TEST_IP_LOGIN,
        'x-forwarded-for': `10.0.0.${i + 1}`,
      },
      body: JSON.stringify({
        email: 'sec07-probe@example.com',
        password: 'invalid-password-123',
      }),
    });
    const res = await loginPost(req);
    if (res.status === 429) {
      loginGot429 = true;
      break;
    }
  }
  assert.equal(loginGot429, true, 'Login debe responder 429 e ignorar spoofing de X-Forwarded-For');

  // 2. track-order: exceder 20 consultas devuelve 429
  let trackGot429 = false;
  for (let i = 0; i < 22; i++) {
    const req = new NextRequest('http://localhost/api/tenant/homedeluxe2026/track-order?order=BAD&phone4=0', {
      headers: {
        'x-real-ip': TEST_IP_TRACK,
        'x-forwarded-for': `172.16.0.${i + 1}`,
      },
    });
    const res = await trackGet(req, { params: Promise.resolve({ slug: 'homedeluxe2026' }) });
    if (res.status === 429) {
      trackGot429 = true;
      break;
    }
  }
  assert.equal(trackGot429, true, 'track-order debe responder 429 tras exceder el límite');

  // 3. appointments/slots: exceder 60 consultas devuelve 429
  let slotsGot429 = false;
  for (let i = 0; i < 62; i++) {
    const req = new NextRequest('http://localhost/api/tenant/homedeluxe2026/appointments/slots', {
      headers: {
        'x-real-ip': TEST_IP_SLOTS,
        'x-forwarded-for': `192.168.1.${(i % 200) + 1}`,
      },
    });
    const res = await slotsGet(req, { params: Promise.resolve({ slug: 'homedeluxe2026' }) });
    if (res.status === 429) {
      slotsGot429 = true;
      break;
    }
  }
  assert.equal(slotsGot429, true, 'appointments/slots debe responder 429 tras exceder el límite');

  // 4. media/upload (folder=proofs): sin proofToken -> 401; token de otro tenant -> 401; 16 intentos -> 429
  const makeProofReq = (proofToken?: string) => {
    const fd = new FormData();
    fd.append('file', new File([Uint8Array.from([1, 2, 3, 4])], 'proof.jpg', { type: 'image/jpeg' }));
    fd.append('folder', 'proofs');
    fd.append('tenantSlug', 'homedeluxe2026');
    if (proofToken) fd.append('proofToken', proofToken);
    return new NextRequest('http://localhost/api/media/upload', {
      method: 'POST',
      headers: { 'x-real-ip': TEST_IP_MEDIA },
      body: fd,
    });
  };

  const noTokRes = await uploadPost(makeProofReq());
  assert.equal(noTokRes.status, 401, 'Upload de proof sin proofToken debe exigir autenticación (401)');

  const otherSlugTok = createProofUploadToken('otro-tenant');
  const badSlugRes = await uploadPost(makeProofReq(otherSlugTok));
  assert.equal(badSlugRes.status, 401, 'Upload de proof con token de otro tenant debe responder 401');

  const validTok = createProofUploadToken('homedeluxe2026');
  const validTokRes = await uploadPost(makeProofReq(validTok));
  // Ya pasa auth/rate-limit y es rechazado recién en validación magic bytes (415) por payload dummy
  assert.equal(validTokRes.status, 415);

  let mediaGot429 = false;
  for (let i = 0; i < 15; i++) {
    const res = await uploadPost(makeProofReq(validTok));
    if (res.status === 429) {
      mediaGot429 = true;
      break;
    }
  }
  assert.equal(mediaGot429, true, 'media/upload (proofs) debe responder 429 tras exceder el límite');
});

test('SEC-07: PATCH /stores respeta max_stores al reactivar sucursal inactiva (403 QUOTA_EXCEEDED) y Control Plane aplica rate limit', async () => {
  const { pool } = await import('@/lib/db');
  const { assertTenantPlanQuota, TenantAuthError } = await import('@/lib/auth/tenant-guard');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tRes = await client.query<{ id: string; plan_id: string | null }>(
      `SELECT id, plan_id FROM platform.tenants WHERE slug = 'homedeluxe2026' LIMIT 1`
    );
    const tenant = tRes.rows[0];
    assert.ok(tenant?.id, 'Tenant homedeluxe2026 debe existir en BD local');

    await client.query(`SET LOCAL search_path TO "tenant_homedeluxe2026", platform, public, pg_temp`);
    const cntRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM stores WHERE is_active = true`
    );
    const activeStores = Number(cntRes.rows[0]?.cnt ?? 1);

    if (tenant.plan_id) {
      await client.query(`UPDATE platform.subscription_plans SET max_stores = $1 WHERE id = $2`, [
        activeStores,
        tenant.plan_id,
      ]);
    }

    await assert.rejects(
      () => assertTenantPlanQuota(client, tenant.id, 'stores', 1),
      (err: unknown) => err instanceof TenantAuthError && err.statusCode === 403 && err.code === 'QUOTA_EXCEEDED'
    );
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }

  const storesSrc = fs.readFileSync(path.join(ROOT, 'app/api/tenant/[slug]/stores/route.ts'), 'utf8');
  assert.match(storesSrc, /!curRes\.rows\[0\]\.is_active && d\.is_active === true/);
  assert.match(storesSrc, /assertTenantPlanQuota\(client, tenant\.id, 'stores', 1\)/);

  const cpLoginSrc = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'marketos-control-plane/src/app/api/auth/login/route.ts'),
    'utf8'
  );
  assert.match(cpLoginSrc, /checkRateLimit/);
  assert.match(cpLoginSrc, /getTrustedClientIp/);
});
