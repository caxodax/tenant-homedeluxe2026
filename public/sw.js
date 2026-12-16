const STATIC_CACHE = 'marketos-static-v3';
const POS_SHELL_CACHE = 'marketos-pos-shell-v3';
const PUBLIC_CACHE = 'marketos-public-v3';
const ALLOWED_CACHES = new Set([STATIC_CACHE, POS_SHELL_CACHE, PUBLIC_CACHE]);

const MAX_STATIC_ENTRIES = 160;
const MAX_POS_ENTRIES = 24;
const MAX_PUBLIC_ENTRIES = 40;

let purgeEpoch = 0;
let activeWarmController = null;

const CORE_ASSETS = [
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

function isNeverCachePath(pathname) {
  if (!pathname) return true;
  return (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/_next/data/') ||
    pathname.endsWith('manifest.webmanifest') ||
    /^\/(?:t\/[^/]+\/)?admin(?:\/|$)/i.test(pathname) ||
    /^\/(?:t\/[^/]+\/)?login(?:\/|$)/i.test(pathname) ||
    /^\/t\/[^/]+\/(?:checkout|order-success|track-order|orders)(?:\/|$)/i.test(pathname)
  );
}

function isImmutableStaticPath(pathname) {
  return Boolean(pathname && pathname.startsWith('/_next/static/'));
}

function isStaticAssetPath(pathname) {
  return (
    isImmutableStaticPath(pathname) ||
    pathname.startsWith('/icons/') ||
    pathname === '/favicon.ico'
  );
}

function isPosShellPath(pathname) {
  return /^(?:\/t\/[a-z0-9_-]+)?\/pos\/?$/i.test(pathname);
}

function isAuthFailureOrLoginRedirect(response) {
  if (!response) return false;
  if (response.type === 'opaqueredirect') return true;
  if (response.status >= 300 && response.status < 400) return true;
  if (response.status === 401 || response.status === 403) return true;
  if (response.redirected && response.url && /\/login(?:[/?#]|$)/i.test(response.url)) {
    return true;
  }
  return false;
}

function isPublicStorefrontPath(pathname) {
  if (isNeverCachePath(pathname)) return false;
  return /^\/t\/[a-z0-9-]+\/?$/i.test(pathname) || /^\/t\/[a-z0-9-]+\/p\/[^/]+\/?$/i.test(pathname);
}

async function trimCacheLru(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  for (let i = 0; i < excess; i += 1) {
    await cache.delete(keys[i]);
  }
}

async function putWithLru(cacheName, cacheKey, response, maxEntries, expectedEpoch = purgeEpoch) {
  if (expectedEpoch !== purgeEpoch) return;
  const cache = await caches.open(cacheName);
  if (expectedEpoch !== purgeEpoch) {
    await caches.delete(cacheName).catch(() => false);
    return;
  }
  await cache.delete(cacheKey).catch(() => false);
  if (expectedEpoch !== purgeEpoch) return;
  await cache.put(cacheKey, response);
  if (expectedEpoch !== purgeEpoch) {
    await caches.delete(cacheName).catch(() => false);
    return;
  }
  await trimCacheLru(cacheName, maxEntries);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(CORE_ASSETS)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => !ALLOWED_CACHES.has(key)).map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const hasRscHeader =
    request.headers.get('RSC') === '1' ||
    Boolean(request.headers.get('Next-Router-Prefetch'));

  if (hasRscHeader || isNeverCachePath(url.pathname)) {
    return;
  }

  // 1. Bundles inmutables /_next/static/* (Cache-First puro) e íconos locales (SWR) con límite LRU
  if (isStaticAssetPath(url.pathname)) {
    const epoch = purgeEpoch;
    if (isImmutableStaticPath(url.pathname)) {
      event.respondWith(
        caches.open(STATIC_CACHE).then(async (cache) => {
          const cached = await cache.match(request);
          if (cached) {
            return cached;
          }
          try {
            const response = await fetch(request);
            if (
              epoch === purgeEpoch &&
              response &&
              response.status === 200 &&
              (response.type === 'basic' || response.type === 'cors')
            ) {
              void putWithLru(STATIC_CACHE, request, response.clone(), MAX_STATIC_ENTRIES, epoch).catch(
                () => undefined
              );
            }
            return response;
          } catch {
            return Response.error();
          }
        })
      );
      return;
    }

    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (
              epoch === purgeEpoch &&
              response &&
              response.status === 200 &&
              (response.type === 'basic' || response.type === 'cors')
            ) {
              void putWithLru(STATIC_CACHE, request, response.clone(), MAX_STATIC_ENTRIES, epoch).catch(
                () => undefined
              );
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        const netRes = await networkPromise;
        return netRes || Response.error();
      })
    );
    return;
  }

  if (request.mode !== 'navigate') return;

  const normalizedKey = url.origin + url.pathname;

  // 2. Shell POS (/t/:slug/pos): Network-First con fallback offline sin respuestas privadas/redirected
  if (isPosShellPath(url.pathname)) {
    const epoch = purgeEpoch;
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isAuthFailureOrLoginRedirect(response)) {
            event.waitUntil(caches.delete(POS_SHELL_CACHE).catch(() => false));
            return response;
          }
          if (
            epoch === purgeEpoch &&
            response &&
            response.status === 200 &&
            response.type === 'basic' &&
            !response.redirected
          ) {
            event.waitUntil(
              putWithLru(POS_SHELL_CACHE, normalizedKey, response.clone(), MAX_POS_ENTRIES, epoch).catch(
                () => undefined
              )
            );
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(POS_SHELL_CACHE);
          return (await cache.match(normalizedKey)) || Response.error();
        })
    );
    return;
  }

  // 3. Vitrina Pública (/t/:slug, /t/:slug/p/*): Network-First acotado LRU
  if (isPublicStorefrontPath(url.pathname)) {
    const epoch = purgeEpoch;
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (
            epoch === purgeEpoch &&
            response &&
            response.status === 200 &&
            response.type === 'basic' &&
            !response.redirected
          ) {
            event.waitUntil(
              putWithLru(PUBLIC_CACHE, normalizedKey, response.clone(), MAX_PUBLIC_ENTRIES, epoch).catch(
                () => undefined
              )
            );
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(PUBLIC_CACHE);
          return (await cache.match(normalizedKey)) || Response.error();
        })
    );
  }
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  const replyPort = event.ports && event.ports[0];

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'PURGE_SESSION_CACHES') {
    purgeEpoch += 1;
    if (activeWarmController) {
      try {
        activeWarmController.abort();
      } catch {
        // ignore abort errors
      }
      activeWarmController = null;
    }
    event.waitUntil(
      caches
        .keys()
        .then(async (keys) => {
          await Promise.all(keys.map((key) => caches.delete(key)));
          if (replyPort) replyPort.postMessage({ ok: true, purged: keys });
        })
        .catch(() => {
          if (replyPort) replyPort.postMessage({ ok: false, purged: [] });
        })
    );
    return;
  }

  if (data.type === 'WARM_POS_SHELL') {
    const epoch = purgeEpoch;
    if (activeWarmController) {
      try {
        activeWarmController.abort();
      } catch {
        // ignore abort errors
      }
    }
    const controller = new AbortController();
    activeWarmController = controller;
    event.waitUntil(
      (async () => {
        try {
          if (epoch !== purgeEpoch || controller.signal.aborted) {
            if (replyPort) replyPort.postMessage({ ok: false, aborted: true });
            return;
          }
          const rawShell = String(data.shellUrl || '');
          const shellUrl = new URL(rawShell, self.location.origin);
          if (shellUrl.origin === self.location.origin && isPosShellPath(shellUrl.pathname)) {
            const shellRes = await fetch(shellUrl.href, {
              credentials: 'same-origin',
              signal: controller.signal,
            });
            if (epoch !== purgeEpoch || controller.signal.aborted) {
              if (replyPort) replyPort.postMessage({ ok: false, aborted: true });
              return;
            }
            if (isAuthFailureOrLoginRedirect(shellRes)) {
              await caches.delete(POS_SHELL_CACHE).catch(() => false);
              if (replyPort) replyPort.postMessage({ ok: false, authInvalid: true });
              return;
            }
            if (
              shellRes &&
              shellRes.status === 200 &&
              shellRes.type === 'basic' &&
              !shellRes.redirected
            ) {
              await putWithLru(
                POS_SHELL_CACHE,
                shellUrl.origin + shellUrl.pathname,
                shellRes,
                MAX_POS_ENTRIES,
                epoch
              );
            }
          }

          if (epoch !== purgeEpoch || controller.signal.aborted) {
            if (replyPort) replyPort.postMessage({ ok: false, aborted: true });
            return;
          }
          const staticCache = await caches.open(STATIC_CACHE);
          if (epoch !== purgeEpoch || controller.signal.aborted) {
            await caches.delete(STATIC_CACHE).catch(() => false);
            if (replyPort) replyPort.postMessage({ ok: false, aborted: true });
            return;
          }
          const rawAssets = Array.isArray(data.assets) ? data.assets.slice(0, 120) : [];
          const validAssetUrls = [];
          for (const rawAsset of rawAssets) {
            const assetUrl = new URL(String(rawAsset || ''), self.location.origin);
            if (assetUrl.origin === self.location.origin && isStaticAssetPath(assetUrl.pathname)) {
              validAssetUrls.push(assetUrl.href);
            }
          }

          const WARM_CONCURRENCY = 6;
          let assetCursor = 0;
          const warmWorker = async () => {
            while (assetCursor < validAssetUrls.length) {
              if (epoch !== purgeEpoch || controller.signal.aborted) return;
              const href = validAssetUrls[assetCursor++];
              const existing = await staticCache.match(href);
              if (existing) continue;
              const res = await fetch(href, {
                credentials: 'same-origin',
                signal: controller.signal,
              }).catch(() => null);
              if (epoch !== purgeEpoch || controller.signal.aborted) return;
              if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
                await staticCache.put(href, res);
              }
            }
          };
          const workerCount = Math.min(WARM_CONCURRENCY, validAssetUrls.length);
          if (workerCount > 0) {
            await Promise.all(Array.from({ length: workerCount }, () => warmWorker()));
            if (epoch !== purgeEpoch || controller.signal.aborted) {
              await caches.delete(STATIC_CACHE).catch(() => false);
              if (replyPort) replyPort.postMessage({ ok: false, aborted: true });
              return;
            }
            await trimCacheLru(STATIC_CACHE, MAX_STATIC_ENTRIES);
          }
          if (replyPort) {
            replyPort.postMessage(
              epoch === purgeEpoch && !controller.signal.aborted
                ? { ok: true }
                : { ok: false, aborted: true }
            );
          }
        } catch {
          if (replyPort) replyPort.postMessage({ ok: false });
        } finally {
          if (activeWarmController === controller) {
            activeWarmController = null;
          }
        }
      })()
    );
  }
});
