import {
  countPendingPosOfflineRecords,
  purgeSyncedPosOfflineData,
  type PurgeSyncedOfflineResult,
} from './offline-db';

export type SwCacheStrategy =
  | 'bypass'
  | 'static_swr'
  | 'pos_shell_network_first'
  | 'public_network_first';

export interface SwRouteInput {
  method: string;
  pathname: string;
  isSameOrigin: boolean;
  isNavigate: boolean;
  hasRscHeader?: boolean;
}

const PRESERVED_LOCAL_STORAGE_KEYS = new Set(['marketos-theme', 'marketos_pos_device_id']);
const SENSITIVE_STORAGE_PREFIXES = [
  'marketos_pos_brand_',
  'marketos_store_',
  'marketos_admin_',
  'sb-',
];
const SENSITIVE_STORAGE_EXACT_KEYS = new Set([
  'marketos-cart',
  'marketos_favorites',
  'marketos_pwa_prompt_dismissed',
]);

export function isNeverCachePath(pathname: string): boolean {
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

export function isStaticAssetPath(pathname: string): boolean {
  return (
    pathname.startsWith('/_next/static/') ||
    pathname.startsWith('/icons/') ||
    pathname === '/favicon.ico'
  );
}

export function isPosShellPath(pathname: string): boolean {
  return /^(?:\/t\/[a-z0-9_-]+)?\/pos\/?$/i.test(pathname);
}

export function isPublicStorefrontPath(pathname: string): boolean {
  if (isNeverCachePath(pathname)) return false;
  return /^\/t\/[a-z0-9-]+\/?$/i.test(pathname) || /^\/t\/[a-z0-9-]+\/p\/[^/]+\/?$/i.test(pathname);
}

export function classifySwRequest(input: SwRouteInput): SwCacheStrategy {
  if (input.method !== 'GET' || !input.isSameOrigin || input.hasRscHeader) {
    return 'bypass';
  }
  if (isNeverCachePath(input.pathname)) {
    return 'bypass';
  }
  if (isStaticAssetPath(input.pathname)) {
    return 'static_swr';
  }
  if (input.isNavigate && isPosShellPath(input.pathname)) {
    return 'pos_shell_network_first';
  }
  if (input.isNavigate && isPublicStorefrontPath(input.pathname)) {
    return 'public_network_first';
  }
  return 'bypass';
}

export function isSensitiveTenantStorageKey(key: string): boolean {
  if (!key || PRESERVED_LOCAL_STORAGE_KEYS.has(key)) return false;
  if (SENSITIVE_STORAGE_EXACT_KEYS.has(key)) return true;
  return SENSITIVE_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

export interface StorageLike {
  length: number;
  key(index: number): string | null;
  removeItem(key: string): void;
  clear?: () => void;
}

export function purgeSensitiveBrowserStorage(
  localStore: StorageLike | null | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : null,
  sessionStore: StorageLike | null | undefined = typeof window !== 'undefined'
    ? window.sessionStorage
    : null
): string[] {
  const removedStorageKeys: string[] = [];
  if (localStore) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < localStore.length; i += 1) {
        const k = localStore.key(i);
        if (k) keys.push(k);
      }
      for (const k of keys) {
        if (isSensitiveTenantStorageKey(k)) {
          localStore.removeItem(k);
          removedStorageKeys.push(k);
        }
      }
    } catch {
      // ignore storage errors
    }
  }
  if (sessionStore?.clear) {
    try {
      sessionStore.clear();
    } catch {
      // ignore sessionStorage errors
    }
  }
  return removedStorageKeys;
}

async function getActiveServiceWorker(): Promise<ServiceWorker | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  if (navigator.serviceWorker.controller) return navigator.serviceWorker.controller;
  try {
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
    ]);
    return reg?.active ?? reg?.waiting ?? reg?.installing ?? null;
  } catch {
    return null;
  }
}

function sendSwMessageWithAck(
  worker: ServiceWorker,
  payload: Record<string, unknown>,
  timeoutMs = 800
): Promise<unknown> {
  return new Promise((resolve) => {
    try {
      const channel = new MessageChannel();
      const timer = setTimeout(() => resolve(null), timeoutMs);
      channel.port1.onmessage = (event) => {
        clearTimeout(timer);
        resolve(event.data);
      };
      worker.postMessage(payload, [channel.port2]);
    } catch {
      resolve(null);
    }
  });
}

export function collectLoadedStaticAssetPaths(): string[] {
  if (typeof window === 'undefined' || typeof document === 'undefined') return [];
  const origin = window.location.origin;
  const assetSet = new Set<string>();

  const addCandidate = (rawUrl: string | null | undefined) => {
    if (!rawUrl) return;
    try {
      const url = new URL(rawUrl, origin);
      if (url.origin === origin && isStaticAssetPath(url.pathname)) {
        assetSet.add(url.pathname + url.search);
      }
    } catch {
      // ignore invalid URL
    }
  };

  for (const el of document.querySelectorAll('script[src]')) {
    addCandidate(el.getAttribute('src'));
  }
  for (const el of document.querySelectorAll('link[rel="stylesheet"][href], link[rel="preload"][href]')) {
    addCandidate(el.getAttribute('href'));
  }
  if (typeof performance !== 'undefined' && performance.getEntriesByType) {
    for (const entry of performance.getEntriesByType('resource')) {
      addCandidate(entry.name);
    }
  }

  return Array.from(assetSet).slice(0, 120);
}

export async function warmPosServiceWorkerShell(pathname: string): Promise<void> {
  if (!isPosShellPath(pathname)) return;
  const worker = await getActiveServiceWorker();
  if (!worker) return;
  const assets = collectLoadedStaticAssetPaths();
  await sendSwMessageWithAck(worker, {
    type: 'WARM_POS_SHELL',
    shellUrl: pathname,
    assets,
  });
}

export async function purgeServiceWorkerCaches(): Promise<string[]> {
  const worker = await getActiveServiceWorker();
  const purged = new Set<string>();
  if (worker) {
    const ack = (await sendSwMessageWithAck(worker, {
      type: 'PURGE_SESSION_CACHES',
    })) as { purged?: string[] } | null;
    if (Array.isArray(ack?.purged)) {
      for (const k of ack.purged) purged.add(k);
    }
  }

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const keys = await window.caches.keys();
      await Promise.all(
        keys.map(async (k) => {
          await window.caches.delete(k);
          purged.add(k);
        })
      );
    } catch {
      // ignore CacheStorage errors
    }
  }

  return Array.from(purged);
}

export interface LogoutPurgeSummary extends PurgeSyncedOfflineResult {
  purgedCaches: string[];
  removedStorageKeys: string[];
}

export async function purgeClientSessionOnLogout(slug?: string): Promise<LogoutPurgeSummary> {
  const [idbRes, purgedCaches] = await Promise.all([
    purgeSyncedPosOfflineData(slug),
    purgeServiceWorkerCaches(),
  ]);
  const removedStorageKeys = purgeSensitiveBrowserStorage();
  return {
    ...idbRes,
    purgedCaches,
    removedStorageKeys,
  };
}

export { countPendingPosOfflineRecords };
