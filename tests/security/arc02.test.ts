import { withNextRequestCookies } from '../helpers/next-request-context';
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { S3Client } from '@aws-sdk/client-s3';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-arc02-test-key';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const TINY_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');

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

test('ARC-02: separación estricta de buckets public vs private, fail-closed en colisión y nulidad de R2_PUBLIC_DOMAIN', async () => {
  const { resolvePublicMediaCdnUrl, resolveR2BucketForFolder } = await import('@/lib/r2');

  const env = {
    R2_PUBLIC_BUCKET_NAME: 'marketos-pub-test',
    R2_PRIVATE_BUCKET_NAME: 'marketos-priv-test',
    R2_PUBLIC_DOMAIN: 'https://assets.marketos.test',
  };

  for (const folder of ['products', 'categories', 'logos', 'banners', 'branding']) {
    const resolved = resolveR2BucketForFolder(folder, env);
    assert.deepEqual(resolved, { visibility: 'public', bucket: 'marketos-pub-test' });
    assert.equal(
      resolvePublicMediaCdnUrl(`tienda-a/${folder}/img.webp`, folder, env),
      `https://assets.marketos.test/tienda-a/${folder}/img.webp`
    );
  }

  for (const folder of ['proofs', 'payment-proofs', 'payroll', 'treasury', 'shrinkages', 'fiscal']) {
    const resolved = resolveR2BucketForFolder(folder, env);
    assert.deepEqual(resolved, { visibility: 'private', bucket: 'marketos-priv-test' });
    assert.equal(resolvePublicMediaCdnUrl(`tienda-a/${folder}/doc.pdf`, folder, env), null);
  }

  assert.equal(resolvePublicMediaCdnUrl('tienda-a/general/a.webp', 'general', env), null);

  assert.throws(
    () =>
      resolveR2BucketForFolder('payroll', {
        R2_PUBLIC_BUCKET_NAME: 'shared-bucket',
        R2_PRIVATE_BUCKET_NAME: 'shared-bucket',
      }),
    /ARC-02 Config Error/
  );
  assert.throws(() => resolveR2BucketForFolder('secrets', env), /Carpeta multimedia no permitida/);
});

test('ARC-02: proofs, payroll y fiscal escriben exclusivamente en R2_PRIVATE_BUCKET_NAME y presign-upload bloquea R2_PUBLIC_DOMAIN', async () => {
  const envKeys = [
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_PUBLIC_BUCKET_NAME',
    'R2_PRIVATE_BUCKET_NAME',
    'R2_PUBLIC_DOMAIN',
  ];
  const prevEnv = saveEnv(envKeys);
  process.env.R2_ACCOUNT_ID = 'acct-arc02';
  process.env.R2_ACCESS_KEY_ID = 'ak-arc02';
  process.env.R2_SECRET_ACCESS_KEY = 'sk-arc02-secret-value';
  process.env.R2_PUBLIC_BUCKET_NAME = 'marketos-pub-arc02';
  process.env.R2_PRIVATE_BUCKET_NAME = 'marketos-priv-arc02';
  process.env.R2_PUBLIC_DOMAIN = 'https://cdn.marketos.test';

  const { pool } = await import('@/lib/db');
  const { createProofUploadToken, createSignedSessionToken, STAFF_SESSION_COOKIE } = await import(
    '@/lib/auth/session'
  );
  const { storePrivateFiscalArtifact } = await import('@/lib/fiscal/edi-dispatcher');
  const { POST: uploadPost } = await import('@/app/api/media/upload/route');
  const { POST: presignPost } = await import('@/app/api/media/presign-upload/route');

  const ownerEmail = `arc02-owner-${Date.now()}@test.local`;
  const staffRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_homedeluxe2026".staff_profiles (full_name, email, role, is_active)
     VALUES ('ARC02 Owner', $1, 'OWNER', true) RETURNING id`,
    [ownerEmail]
  );
  const ownerId = staffRes.rows[0].id;
  const ownerCookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: ownerId,
    email: ownerEmail,
    fullName: 'ARC02 Owner',
    role: 'OWNER',
    tenantSlug: 'homedeluxe2026',
    schemaName: 'tenant_homedeluxe2026',
    ver: 1,
  })}`;

  const s3Calls: Array<{ name: string; input: Record<string, unknown> }> = [];
  const s3Mock = mock.method(
    S3Client.prototype,
    'send',
    async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      s3Calls.push({ name: cmd.constructor.name, input: cmd.input });
      return {};
    }
  );

  try {
    // 1. Subida privada a proofs con proofToken efímero -> R2_PRIVATE_BUCKET_NAME
    const proofFd = new FormData();
    proofFd.append('file', new File([TINY_PNG], 'pago.png', { type: 'image/png' }));
    proofFd.append('folder', 'proofs');
    proofFd.append('tenantSlug', 'homedeluxe2026');
    proofFd.append('proofToken', createProofUploadToken('homedeluxe2026'));

    const proofRes = await uploadPost(
      new NextRequest('http://localhost/api/media/upload', {
        method: 'POST',
        headers: { 'x-real-ip': '198.51.100.120' },
        body: proofFd,
      })
    );
    assert.equal(proofRes.status, 200);
    const proofJson = (await proofRes.json()) as { bucket_scope: string; url: string };
    assert.equal(proofJson.bucket_scope, 'private');
    assert.ok(proofJson.url.startsWith('/api/media/homedeluxe2026/proofs/'));
    assert.equal(s3Calls.at(-1)?.input.Bucket, 'marketos-priv-arc02');
    assert.equal(s3Calls.at(-1)?.input.CacheControl, 'private, no-store');

    // 2. Subida privada a payroll (PDF) autenticada -> R2_PRIVATE_BUCKET_NAME
    const payrollFd = new FormData();
    payrollFd.append('file', new File([TINY_PDF], 'recibo.pdf', { type: 'application/pdf' }));
    payrollFd.append('folder', 'payroll');
    payrollFd.append('tenantSlug', 'homedeluxe2026');

    const payrollRes = await withNextRequestCookies(ownerCookie, () =>
      uploadPost(
        new NextRequest('http://localhost/api/media/upload', {
          method: 'POST',
          body: payrollFd,
        })
      )
    );
    assert.equal(payrollRes.status, 200);
    const payrollJson = (await payrollRes.json()) as { bucket_scope: string; url: string };
    assert.equal(payrollJson.bucket_scope, 'private');
    assert.ok(payrollJson.url.startsWith('/api/media/homedeluxe2026/payroll/'));
    assert.equal(s3Calls.at(-1)?.input.Bucket, 'marketos-priv-arc02');
    assert.equal(s3Calls.at(-1)?.input.ContentType, 'application/pdf');
    assert.equal(s3Calls.at(-1)?.input.CacheControl, 'private, no-store');

    // 3. Artefacto fiscal EDI -> R2_PRIVATE_BUCKET_NAME
    const fiscalKey = await storePrivateFiscalArtifact(
      'homedeluxe2026',
      'doc-001.xml',
      Buffer.from('<Invoice/>', 'utf8'),
      'application/xml'
    );
    assert.equal(fiscalKey, 'homedeluxe2026/fiscal/doc-001.xml');
    assert.equal(s3Calls.at(-1)?.input.Bucket, 'marketos-priv-arc02');
    assert.equal(s3Calls.at(-1)?.input.CacheControl, 'private, no-store');

    // 4. Producto público -> R2_PUBLIC_BUCKET_NAME
    const prodFd = new FormData();
    prodFd.append('file', new File([TINY_PNG], 'prod.png', { type: 'image/png' }));
    prodFd.append('folder', 'products');
    prodFd.append('tenantSlug', 'homedeluxe2026');
    const prodRes = await withNextRequestCookies(ownerCookie, () =>
      uploadPost(
        new NextRequest('http://localhost/api/media/upload', {
          method: 'POST',
          body: prodFd,
        })
      )
    );
    assert.equal(prodRes.status, 200);
    assert.equal(s3Calls.at(-1)?.input.Bucket, 'marketos-pub-arc02');

    // 5. Carpeta no registrada rechazada con 400 (no degrada a público)
    const callsBeforeBad = s3Calls.length;
    const badFd = new FormData();
    badFd.append('file', new File([TINY_PNG], 'secret.png', { type: 'image/png' }));
    badFd.append('folder', 'secrets');
    badFd.append('tenantSlug', 'homedeluxe2026');
    const badRes = await withNextRequestCookies(ownerCookie, () =>
      uploadPost(
        new NextRequest('http://localhost/api/media/upload', {
          method: 'POST',
          body: badFd,
        })
      )
    );
    assert.equal(badRes.status, 400);
    assert.equal(s3Calls.length, callsBeforeBad);

    // 6. presign-upload separa bucket público vs privado y nunca expone R2_PUBLIC_DOMAIN en proofs
    const presignProofRes = await withNextRequestCookies(ownerCookie, () =>
      presignPost(
        new NextRequest('http://localhost/api/media/presign-upload', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            tenant_slug: 'homedeluxe2026',
            filename: 'transfer.webp',
            content_type: 'image/webp',
            content_length: 2048,
            path: 'proofs',
          }),
        })
      )
    );
    assert.equal(presignProofRes.status, 200);
    const ppJson = (await presignProofRes.json()) as {
      presigned_url: string;
      cdn_url: string;
      bucket_scope: string;
    };
    assert.equal(ppJson.bucket_scope, 'private');
    assert.ok(ppJson.presigned_url.includes('marketos-priv-arc02'));
    assert.equal(ppJson.presigned_url.includes('marketos-pub-arc02'), false);
    assert.ok(ppJson.cdn_url.startsWith('/api/media/homedeluxe2026/proofs/'));
    assert.equal(ppJson.cdn_url.includes('cdn.marketos.test'), false);

    const presignProdRes = await withNextRequestCookies(ownerCookie, () =>
      presignPost(
        new NextRequest('http://localhost/api/media/presign-upload', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            tenant_slug: 'homedeluxe2026',
            filename: 'item.webp',
            content_type: 'image/webp',
            content_length: 2048,
            path: 'products',
          }),
        })
      )
    );
    assert.equal(presignProdRes.status, 200);
    const prJson = (await presignProdRes.json()) as {
      presigned_url: string;
      cdn_url: string;
      bucket_scope: string;
    };
    assert.equal(prJson.bucket_scope, 'public');
    assert.ok(prJson.presigned_url.includes('marketos-pub-arc02'));
    assert.ok(prJson.cdn_url.startsWith('https://cdn.marketos.test/homedeluxe2026/products/'));
  } finally {
    s3Mock.mock.restore();
    await pool
      .query(`DELETE FROM "tenant_homedeluxe2026".staff_profiles WHERE id = $1`, [ownerId])
      .catch(() => {});
    await pool
      .query(
        `DELETE FROM platform.rate_limit_buckets WHERE bucket_key LIKE 'media-proof:homedeluxe2026:198.51.100.120%'`
      )
      .catch(() => {});
    restoreEnv(prevEnv);
  }
});

test('ARC-02: GET /api/media/[...path] lee privados de R2_PRIVATE_BUCKET_NAME solo con firma temporal o RBAC del propio tenant', async () => {
  const envKeys = [
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_PUBLIC_BUCKET_NAME',
    'R2_PRIVATE_BUCKET_NAME',
    'NEXT_PUBLIC_DEFAULT_TENANT_SLUG',
  ];
  const prevEnv = saveEnv(envKeys);
  process.env.R2_ACCOUNT_ID = 'acct-arc02';
  process.env.R2_ACCESS_KEY_ID = 'ak-arc02';
  process.env.R2_SECRET_ACCESS_KEY = 'sk-arc02-secret-value';
  process.env.R2_PUBLIC_BUCKET_NAME = 'marketos-pub-arc02';
  process.env.R2_PRIVATE_BUCKET_NAME = 'marketos-priv-arc02';
  delete process.env.NEXT_PUBLIC_DEFAULT_TENANT_SLUG;

  const { pool } = await import('@/lib/db');
  const { signPrivateMediaUrl } = await import('@/lib/r2');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { GET: mediaGet } = await import('@/app/api/media/[...path]/route');

  const ownerEmail = `arc02-get-owner-${Date.now()}@test.local`;
  const kitchenEmail = `arc02-get-kitchen-${Date.now()}@test.local`;
  const ins = await pool.query<{ id: string; role: string }>(
    `INSERT INTO "tenant_homedeluxe2026".staff_profiles (full_name, email, role, is_active)
     VALUES ('ARC02 Get Owner', $1, 'OWNER', true),
            ('ARC02 Get Kitchen', $2, 'KITCHEN', true)
     RETURNING id, role`,
    [ownerEmail, kitchenEmail]
  );
  const ownerId = ins.rows.find((r) => r.role === 'OWNER')!.id;
  const kitchenId = ins.rows.find((r) => r.role === 'KITCHEN')!.id;

  const ownerCookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: ownerId,
    email: ownerEmail,
    fullName: 'ARC02 Get Owner',
    role: 'OWNER',
    tenantSlug: 'homedeluxe2026',
    schemaName: 'tenant_homedeluxe2026',
    ver: 1,
  })}`;
  const kitchenCookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: kitchenId,
    email: kitchenEmail,
    fullName: 'ARC02 Get Kitchen',
    role: 'KITCHEN',
    tenantSlug: 'homedeluxe2026',
    schemaName: 'tenant_homedeluxe2026',
    ver: 1,
  })}`;

  const getBuckets: Array<{ bucket: unknown; key: unknown }> = [];
  const s3Mock = mock.method(
    S3Client.prototype,
    'send',
    async (cmd: { input: { Bucket?: string; Key?: string } }) => {
      getBuckets.push({ bucket: cmd.input.Bucket, key: cmd.input.Key });
      return {
        ContentType: String(cmd.input.Key || '').endsWith('.pdf')
          ? 'application/pdf'
          : 'image/webp',
        ContentLength: 13,
        Body: {
          transformToWebStream: () =>
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(Buffer.from('PRIVATE_BYTES'));
                controller.close();
              },
            }),
        },
      };
    }
  );

  try {
    // 1. Sin firma ni sesión -> 401 y 0 lecturas a R2
    for (const segs of [
      ['homedeluxe2026', 'proofs', 'comprobante.webp'],
      ['homedeluxe2026', 'payroll', 'recibo.pdf'],
      ['homedeluxe2026', 'fiscal', 'seniat.xml'],
    ]) {
      const res = await withNextRequestCookies('', () =>
        mediaGet(new NextRequest(`http://localhost/api/media/${segs.join('/')}`), {
          params: Promise.resolve({ path: segs }),
        })
      );
      assert.equal(res.status, 401);
    }
    assert.equal(getBuckets.length, 0);

    // 2. Con firma temporal válida solo en homedeluxe2026/proofs -> 200 desde bucket privado
    const signedUrl = signPrivateMediaUrl('/api/media/homedeluxe2026/proofs/comprobante.webp', {
      expectedSlug: 'homedeluxe2026',
    })!;
    assert.ok(signedUrl);
    const okSigned = await withNextRequestCookies('', () =>
      mediaGet(new NextRequest(`http://localhost${signedUrl}`), {
        params: Promise.resolve({ path: ['homedeluxe2026', 'proofs', 'comprobante.webp'] }),
      })
    );
    assert.equal(okSigned.status, 200);
    assert.equal(await okSigned.text(), 'PRIVATE_BYTES');
    assert.equal(getBuckets.at(-1)?.bucket, 'marketos-priv-arc02');

    // Firma de tenant_a no sirve para tenant_b
    const qs = signedUrl.split('?')[1];
    const crossSigned = await withNextRequestCookies('', () =>
      mediaGet(new NextRequest(`http://localhost/api/media/shopmarket/proofs/comprobante.webp?${qs}`), {
        params: Promise.resolve({ path: ['shopmarket', 'proofs', 'comprobante.webp'] }),
      })
    );
    assert.equal(crossSigned.status, 401);

    // 3. Con sesión Staff RBAC (OWNER -> 200 + sandbox headers; KITCHEN -> 403; cross-tenant -> 401)
    const okPayroll = await withNextRequestCookies(ownerCookie, () =>
      mediaGet(new NextRequest('http://localhost/api/media/homedeluxe2026/payroll/recibo.pdf'), {
        params: Promise.resolve({ path: ['homedeluxe2026', 'payroll', 'recibo.pdf'] }),
      })
    );
    assert.equal(okPayroll.status, 200);
    assert.equal(getBuckets.at(-1)?.bucket, 'marketos-priv-arc02');
    assert.equal(
      okPayroll.headers.get('Content-Disposition'),
      'attachment; filename="recibo.pdf"'
    );
    assert.equal(okPayroll.headers.get('Content-Security-Policy'), "sandbox; default-src 'none'");

    const deniedKitchen = await withNextRequestCookies(kitchenCookie, () =>
      mediaGet(new NextRequest('http://localhost/api/media/homedeluxe2026/payroll/recibo.pdf'), {
        params: Promise.resolve({ path: ['homedeluxe2026', 'payroll', 'recibo.pdf'] }),
      })
    );
    assert.equal(deniedKitchen.status, 403);

    const deniedCrossTenant = await withNextRequestCookies(ownerCookie, () =>
      mediaGet(new NextRequest('http://localhost/api/media/shopmarket/payroll/recibo.pdf'), {
        params: Promise.resolve({ path: ['shopmarket', 'payroll', 'recibo.pdf'] }),
      })
    );
    assert.equal(deniedCrossTenant.status, 401);

    // 4. Deployment bloqueado a homedeluxe2026 impide leer hasta públicos de otro comercio
    process.env.NEXT_PUBLIC_DEFAULT_TENANT_SLUG = 'homedeluxe2026';
    const lockedCross = await withNextRequestCookies(ownerCookie, () =>
      mediaGet(new NextRequest('http://localhost/api/media/shopmarket/products/item.webp'), {
        params: Promise.resolve({ path: ['shopmarket', 'products', 'item.webp'] }),
      })
    );
    assert.equal(lockedCross.status, 403);
  } finally {
    s3Mock.mock.restore();
    await pool
      .query(`DELETE FROM "tenant_homedeluxe2026".staff_profiles WHERE id IN ($1, $2)`, [
        ownerId,
        kitchenId,
      ])
      .catch(() => {});
    restoreEnv(prevEnv);
  }
});

test('ARC-02: buildTenantEnvVars retira llaves R2 globales/privadas y /api/internal/media-proxy aísla prefijos por tenant', async () => {
  const envKeys = [
    'DATABASE_URL',
    'R2_ACCOUNT_ID',
    'CLOUDFLARE_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_NAME',
    'R2_PUBLIC_BUCKET_NAME',
    'R2_PRIVATE_BUCKET_NAME',
    'R2_PUBLIC_DOMAIN',
    'CONTROL_PLANE_INTERNAL_URL',
    'R2_PUBLIC_ACCESS_KEY_ID',
    'R2_PUBLIC_SECRET_ACCESS_KEY',
    'MEDIA_PROXY_MASTER_SECRET',
  ];
  const prevEnv = saveEnv(envKeys);

  process.env.DATABASE_URL =
    'postgresql://postgres.projref123:masterSecretPass99@aws-1-us-east-1.pooler.supabase.com:6543/postgres';
  process.env.R2_ACCOUNT_ID = 'acct-cp-001';
  process.env.CLOUDFLARE_ACCOUNT_ID = 'acct-cp-001';
  process.env.R2_ACCESS_KEY_ID = 'global-admin-ak';
  process.env.R2_SECRET_ACCESS_KEY = 'global-admin-sk';
  process.env.R2_PUBLIC_BUCKET_NAME = 'marketos-pub-cp';
  process.env.R2_PRIVATE_BUCKET_NAME = 'marketos-priv-cp';
  process.env.R2_PUBLIC_DOMAIN = 'https://assets.marketos.app';
  process.env.CONTROL_PLANE_INTERNAL_URL = 'https://control.marketos.app';
  delete process.env.R2_PUBLIC_ACCESS_KEY_ID;
  delete process.env.R2_PUBLIC_SECRET_ACCESS_KEY;

  const { signMediaProxyHeaders } = await import('@/lib/r2');
  const { buildTenantEnvVars } = await import(
    '../../../marketos-control-plane/src/lib/deploy/env-template'
  );
  const { deriveTenantMediaProxySecret } = await import(
    '../../../marketos-control-plane/src/lib/auth/session'
  );
  const { GET: proxyGet, PUT: proxyPut } = await import(
    '../../../marketos-control-plane/src/app/api/internal/media-proxy/route'
  );

  const fetchedUrls: Array<{ url: string; auth: string }> = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const hdrs = new Headers(init?.headers);
    fetchedUrls.push({ url, auth: hdrs.get('Authorization') || '' });
    if (init?.method === 'PUT') {
      return new Response(null, { status: 200 });
    }
    return new Response(TINY_PDF, {
      status: 200,
      headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(TINY_PDF.length) },
    });
  }) as typeof fetch;

  try {
    const vars = buildTenantEnvVars('tienda-a', 'tenant_tienda_a', {
      tenantDbPassword: 'TenantOnlyStrongPassword2026!',
    });
    const map = new Map(vars.map((v) => [v.key, v.value]));

    for (const forbidden of [
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_PRIVATE_ACCESS_KEY_ID',
      'R2_PRIVATE_SECRET_ACCESS_KEY',
      'R2_BUCKET_NAME',
      'CLOUDFLARE_ACCOUNT_ID',
    ]) {
      assert.equal(map.has(forbidden), false, `buildTenantEnvVars no debe exponer ${forbidden}`);
    }

    assert.equal(map.get('R2_PUBLIC_BUCKET_NAME'), 'marketos-pub-cp');
    assert.equal(map.get('R2_PRIVATE_BUCKET_NAME'), 'marketos-priv-cp');
    assert.equal(map.get('MEDIA_PROXY_URL'), 'https://control.marketos.app/api/internal/media-proxy');
    assert.equal(map.get('MEDIA_PROXY_SECRET'), deriveTenantMediaProxySecret('tienda-a'));

    const secretA = map.get('MEDIA_PROXY_SECRET')!;
    const putHeaders = signMediaProxyHeaders({
      method: 'PUT',
      tenantSlug: 'tienda-a',
      visibility: 'private',
      key: 'tienda-a/payroll/recibo.pdf',
      secret: secretA,
    });

    // 1. Escritura autorizada para propio prefijo privado
    const okPut = await proxyPut(
      new NextRequest(
        'https://control.marketos.app/api/internal/media-proxy?visibility=private&key=tienda-a/payroll/recibo.pdf',
        {
          method: 'PUT',
          headers: { ...putHeaders, 'Content-Type': 'application/pdf' },
          body: TINY_PDF,
        }
      )
    );
    assert.equal(okPut.status, 200);
    assert.equal(
      fetchedUrls.at(-1)?.url,
      'https://acct-cp-001.r2.cloudflarestorage.com/marketos-priv-cp/tienda-a/payroll/recibo.pdf'
    );
    assert.ok(fetchedUrls.at(-1)?.auth.startsWith('AWS4-HMAC-SHA256 '));

    // 2. Lectura autorizada para propio prefijo privado
    const getHeaders = signMediaProxyHeaders({
      method: 'GET',
      tenantSlug: 'tienda-a',
      visibility: 'private',
      key: 'tienda-a/payroll/recibo.pdf',
      secret: secretA,
    });
    const okGet = await proxyGet(
      new NextRequest(
        'https://control.marketos.app/api/internal/media-proxy?visibility=private&key=tienda-a/payroll/recibo.pdf',
        { method: 'GET', headers: getHeaders }
      )
    );
    assert.equal(okGet.status, 200);
    assert.equal(okGet.headers.get('Cache-Control'), 'private, no-store, max-age=0');

    // 3. Firma válida de tienda-a intentando acceder a tienda-b o cruzar visibilidad -> 403
    const callsBeforeCross = fetchedUrls.length;
    const crossHeaders = signMediaProxyHeaders({
      method: 'GET',
      tenantSlug: 'tienda-a',
      visibility: 'private',
      key: 'tienda-b/payroll/recibo.pdf',
      secret: secretA,
    });
    const crossRes = await proxyGet(
      new NextRequest(
        'https://control.marketos.app/api/internal/media-proxy?visibility=private&key=tienda-b/payroll/recibo.pdf',
        { method: 'GET', headers: crossHeaders }
      )
    );
    assert.equal(crossRes.status, 403);

    const mixVisHeaders = signMediaProxyHeaders({
      method: 'PUT',
      tenantSlug: 'tienda-a',
      visibility: 'public',
      key: 'tienda-a/payroll/recibo.pdf',
      secret: secretA,
    });
    const mixVisRes = await proxyPut(
      new NextRequest(
        'https://control.marketos.app/api/internal/media-proxy?visibility=public&key=tienda-a/payroll/recibo.pdf',
        { method: 'PUT', headers: mixVisHeaders, body: TINY_PDF }
      )
    );
    assert.equal(mixVisRes.status, 403);
    assert.equal(fetchedUrls.length, callsBeforeCross);

    // 4. Firma manipulada o expirada -> 401
    const staleHeaders = signMediaProxyHeaders({
      method: 'GET',
      tenantSlug: 'tienda-a',
      visibility: 'private',
      key: 'tienda-a/payroll/recibo.pdf',
      secret: secretA,
      timestampSec: Math.floor(Date.now() / 1000) - 300,
    });
    const staleRes = await proxyGet(
      new NextRequest(
        'https://control.marketos.app/api/internal/media-proxy?visibility=private&key=tienda-a/payroll/recibo.pdf',
        { method: 'GET', headers: staleHeaders }
      )
    );
    assert.equal(staleRes.status, 401);
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv(prevEnv);
  }
});
