import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { NextRequest } from 'next/server';
import RedisCacheHandler, {
  closeAllRedisCacheClients,
  createRedisClient,
} from '@/cache-handler.mjs';
import {
  buildResponsiveMediaSrcSet,
  buildResponsiveMediaUrl,
  clampImageQuality,
  isOptimizablePublicMediaUrl,
  snapResponsiveWidth,
} from '@/lib/media/responsive-image';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-arc06-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');
const REDIS_URL = process.env.ARC06_TEST_REDIS_URL || 'redis://127.0.0.1:6379/7';

test.after(async () => {
  await closeAllRedisCacheClients();
});

test('ARC-06 (1): RedisCacheHandler sincroniza APP_PAGE/APP_ROUTE/FETCH entre 2 instancias e invalida por tag al instante', async () => {
  const prefix = `marketos:arc06test:${Date.now()}:`;
  const cleanupRedis = createRedisClient(REDIS_URL);
  const handlerA = new RedisCacheHandler({ redisUrl: REDIS_URL, prefix });
  const handlerB = new RedisCacheHandler({ redisUrl: REDIS_URL, prefix });

  try {
    const rscBuf = Buffer.from('0:["$","div",null,{"children":"$285.00"}]');
    const segBuf = Buffer.from('segment-payload-bytes');
    const routeBody = Buffer.from('{"ok":true,"rate":924.35}');

    await handlerA.set(
      'route:/t/homedeluxe2026',
      {
        kind: 'APP_PAGE',
        html: '<html><body><div>$285.00</div></body></html>',
        rscData: rscBuf,
        segmentData: new Map([['__PAGE__', segBuf]]),
        headers: { 'x-next-cache-tags': 'tenant-catalog-homedeluxe2026,tenant-homedeluxe2026' },
        status: 200,
      },
      { route: '/t/homedeluxe2026', cacheControl: { revalidate: 60 } }
    );

    await handlerA.set(
      'fetch:bcv-rate',
      {
        kind: 'FETCH',
        data: { headers: {}, body: 'OTAw', status: 200, url: 'https://bcv.local' },
        revalidate: 120,
      },
      { fetchCache: true, tags: ['tenant-settings-homedeluxe2026'] }
    );

    await handlerA.set(
      'route:/api/health',
      {
        kind: 'APP_ROUTE',
        body: routeBody,
        headers: { 'x-next-cache-tags': 'health-tag' },
        status: 200,
      },
      { route: '/api/health', cacheControl: { revalidate: 60 } }
    );

    // Instancia B lee directamente desde Redis (sin compartir memoria)
    handlerB.memory.entries.clear();
    const hitPage = await handlerB.get('route:/t/homedeluxe2026', {});
    assert.ok(hitPage && hitPage.value?.kind === 'APP_PAGE');
    assert.equal(Buffer.isBuffer(hitPage.value.rscData), true);
    assert.equal(hitPage.value.rscData.toString(), rscBuf.toString());
    assert.equal(hitPage.value.segmentData instanceof Map, true);
    assert.equal(hitPage.value.segmentData.get('__PAGE__')?.toString(), segBuf.toString());

    const hitFetch = await handlerB.get('fetch:bcv-rate', { tags: ['tenant-settings-homedeluxe2026'] });
    assert.ok(hitFetch && hitFetch.value?.kind === 'FETCH');

    const hitRoute = await handlerB.get('route:/api/health', {});
    assert.ok(hitRoute && hitRoute.value?.kind === 'APP_ROUTE');
    assert.equal(Buffer.isBuffer(hitRoute.value.body), true);
    assert.equal(hitRoute.value.body.toString(), routeBody.toString());

    // Invalidación inmediata desde Instancia A expira en Instancia B al instante
    await handlerA.revalidateTag(['tenant-catalog-homedeluxe2026', 'tenant-settings-homedeluxe2026'], {
      expire: 0,
    });

    assert.equal(await handlerB.get('route:/t/homedeluxe2026', {}), null);
    assert.equal(
      await handlerB.get('fetch:bcv-rate', { tags: ['tenant-settings-homedeluxe2026'] }),
      null
    );
    // Otros tags no afectados siguen en caché
    assert.ok(await handlerB.get('route:/api/health', {}));

    // Re-escritura con nueva versión vuelve a quedar activa
    await handlerA.set(
      'fetch:bcv-rate',
      {
        kind: 'FETCH',
        data: { headers: {}, body: 'OTUw', status: 200, url: 'https://bcv.local' },
        revalidate: 120,
      },
      { fetchCache: true, tags: ['tenant-settings-homedeluxe2026'] }
    );
    const refreshedFetch = await handlerB.get('fetch:bcv-rate', {
      tags: ['tenant-settings-homedeluxe2026'],
    });
    assert.ok(refreshedFetch && refreshedFetch.value?.kind === 'FETCH');
    assert.equal(refreshedFetch.value.data.body, 'OTUw');

    // Fallback en memoria cuando REDIS_URL está vacío
    const memHandler = new RedisCacheHandler({ redisUrl: '', prefix: `mem:${Date.now()}:` });
    await memHandler.set(
      'mem:k1',
      { kind: 'FETCH', data: { headers: {}, body: 'b2s=', status: 200, url: 'local' }, revalidate: 60 },
      { fetchCache: true, tags: ['mem-tag'] }
    );
    assert.ok(await memHandler.get('mem:k1', { tags: ['mem-tag'] }));
    await memHandler.revalidateTag('mem-tag', { expire: 0 });
    assert.equal(await memHandler.get('mem:k1', { tags: ['mem-tag'] }), null);
  } finally {
    await cleanupRedis
      .command(
        'DEL',
        `${prefix}entry:route:/t/homedeluxe2026`,
        `${prefix}entry:fetch:bcv-rate`,
        `${prefix}entry:route:/api/health`,
        `${prefix}tagver`,
        `${prefix}tagstale`
      )
      .catch(() => {});
    await cleanupRedis.quit();
  }
});

test('ARC-06 (2): helper responsivo, next.config.ts con cacheHandler/custom loader y contratos UI', async () => {
  assert.equal(snapResponsiveWidth(160), 256);
  assert.equal(snapResponsiveWidth(375), 384);
  assert.equal(snapResponsiveWidth(700), 960);
  assert.equal(snapResponsiveWidth(2400), 1280);
  assert.equal(clampImageQuality(30), 65);
  assert.equal(clampImageQuality(72), 75);
  assert.equal(clampImageQuality(99), 85);

  assert.equal(
    isOptimizablePublicMediaUrl('/api/media/homedeluxe2026/products/item.webp'),
    true
  );
  assert.equal(isOptimizablePublicMediaUrl('/api/media/homedeluxe2026/proofs/receipt.webp'), false);
  assert.equal(isOptimizablePublicMediaUrl('/api/media/homedeluxe2026/products/anim.gif'), false);
  assert.equal(isOptimizablePublicMediaUrl('https://cdn.example.com/a.webp'), false);

  assert.equal(
    buildResponsiveMediaUrl('/api/media/homedeluxe2026/products/item.webp', 350, 72),
    '/api/media/homedeluxe2026/products/item.webp?w=384&q=75'
  );
  assert.equal(
    buildResponsiveMediaSrcSet('/api/media/homedeluxe2026/products/item.webp', [256, 384, 640]),
    '/api/media/homedeluxe2026/products/item.webp?w=256&q=75 256w, /api/media/homedeluxe2026/products/item.webp?w=384&q=75 384w, /api/media/homedeluxe2026/products/item.webp?w=640&q=75 640w'
  );

  const nextConfig = (await import('../../next.config')).default;
  assert.equal(nextConfig.output, 'standalone');
  assert.ok(String(nextConfig.cacheHandler || '').endsWith('cache-handler.mjs'));
  assert.equal(nextConfig.cacheMaxMemorySize, 0);
  assert.equal(nextConfig.images?.loader, 'custom');
  assert.equal(nextConfig.images?.loaderFile, './lib/media/image-loader.ts');
  assert.equal((nextConfig.images as { unoptimized?: boolean })?.unoptimized, undefined);

  const cardSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/components/product-card.tsx'),
    'utf8'
  );
  assert.match(cardSrc, /import Image from 'next\/image'/);
  assert.match(cardSrc, /<Image[\s\S]*?sizes=/);

  const posSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(pos)/pos/pos-catalog-grid.tsx'),
    'utf8'
  );
  assert.match(posSrc, /buildResponsiveMediaSrcSet/);
  assert.match(posSrc, /sizes=/);

  const invSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/inventory/inventory-product-list.tsx'),
    'utf8'
  );
  assert.match(invSrc, /buildResponsiveMediaSrcSet/);

  const bcvSrc = fs.readFileSync(path.join(ROOT, 'lib/plugins/bcv-sync-server.ts'), 'utf8');
  assert.match(bcvSrc, /invalidateTenantCache\(tenant\.slug,\s*'settings',\s*'immediate'\)/);
});

test('ARC-06 (3): /api/media/[...path] genera variantes ?w=384&q=72 reducidas >= 60% con ETag/304', async () => {
  const { GET: mediaGet } = await import('@/app/api/media/[...path]/route');
  const tmpSlug = `__arc06_qa_${Date.now()}`;
  const mediaDir = path.join(ROOT, 'public/media', tmpSlug, 'products');
  const fileName = 'hero-1600.png';
  const fullFile = path.join(mediaDir, fileName);

  await fsp.mkdir(mediaDir, { recursive: true });
  try {
    // Generar imagen PNG sintética detallada de 1600x1600 para comprobar reducción >= 60%
    const width = 1600;
    const height = 1600;
    const rawPixels = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 3;
        rawPixels[idx] = (x * 7 + y * 3) & 0xff;
        rawPixels[idx + 1] = (x * 5 ^ y * 11) & 0xff;
        rawPixels[idx + 2] = (y * 13 - x * 2) & 0xff;
      }
    }
    const bigPng = await sharp(rawPixels, { raw: { width, height, channels: 3 } })
      .png({ compressionLevel: 1 })
      .toBuffer();
    await fsp.writeFile(fullFile, bigPng);

    const origReq = new NextRequest(`http://localhost/api/media/${tmpSlug}/products/${fileName}`);
    const origRes = await mediaGet(origReq, {
      params: Promise.resolve({ path: [tmpSlug, 'products', fileName] }),
    });
    assert.equal(origRes.status, 200);
    const origBytes = Buffer.from(await origRes.arrayBuffer()).length;

    const thumbReq = new NextRequest(
      `http://localhost/api/media/${tmpSlug}/products/${fileName}?w=384&q=75`
    );
    const thumbRes = await mediaGet(thumbReq, {
      params: Promise.resolve({ path: [tmpSlug, 'products', fileName] }),
    });
    assert.equal(thumbRes.status, 200);
    assert.equal(thumbRes.headers.get('content-type'), 'image/webp');
    assert.equal(thumbRes.headers.get('x-image-variant'), 'w=384;q=75');
    const etag = thumbRes.headers.get('etag');
    assert.ok(etag);
    const thumbBytes = Buffer.from(await thumbRes.arrayBuffer()).length;

    const reduction = 1 - thumbBytes / origBytes;
    assert.ok(
      reduction >= 0.6,
      `Se esperaba reducción >= 60%, recibido ${(reduction * 100).toFixed(1)}% (${origBytes} -> ${thumbBytes})`
    );

    const notModifiedReq = new NextRequest(
      `http://localhost/api/media/${tmpSlug}/products/${fileName}?w=384&q=75`,
      { headers: { 'if-none-match': etag } }
    );
    const notModifiedRes = await mediaGet(notModifiedReq, {
      params: Promise.resolve({ path: [tmpSlug, 'products', fileName] }),
    });
    assert.equal(notModifiedRes.status, 304);
  } finally {
    await fsp.rm(path.join(ROOT, 'public/media', tmpSlug), { recursive: true, force: true });
  }
});
