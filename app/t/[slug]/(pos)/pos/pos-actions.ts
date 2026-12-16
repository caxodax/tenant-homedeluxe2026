'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { generateIdempotencyKey } from '@/lib/idempotency';
import { startPosHeartbeat, stopPosHeartbeat, refreshPosPendingCount } from '@/lib/pos/heartbeat';
import { generateOfflineTicketRef } from '@/lib/pos/offline-numbering';
import { buildPosCatalogCacheKey, buildPosShiftCacheKey, posDb } from '@/lib/pos/offline-db';
import { warmPosServiceWorkerShell } from '@/lib/pos/offline-purge';
import { enqueueOfflineSale, processSyncQueue } from '@/lib/pos/sync-queue';
import { getBnplLabel } from '@/lib/utils';
import type { PosPickedBatch } from './pos-batch-picker-modal';
import type { ShiftMovementRow } from './pos-shift-movements-modal';
import type { CustomizerResult } from '@/components/food-service/food-product-customizer-modal';
import {
  DEFAULT_POS_METHODS,
  buildPosSaleRecord,
  type ActiveShift,
  type AppliedDiscount,
  type CompletedSale,
  type DeliveryZoneItem,
  type FoodServiceTableItem,
  type PosCheckoutPayload,
  type PosPaymentMethod,
  type PosSettings,
  type Product,
  type ShiftSummary,
  type TicketItem,
} from './pos-types';

export interface PosCatalogMeta {
  categories: Array<{ id: string; name: string }>;
  paymentMethods: PosPaymentMethod[];
  defaultPaymentMethod: string;
  isDeliveryActive: boolean;
  isFoodServiceActive: boolean;
  tablesEnabled: boolean;
  foodServiceTables: FoodServiceTableItem[];
  daily86Ids: string[];
  deliveryZones: DeliveryZoneItem[];
  isSalesTeamActive: boolean;
  isInventoryBatchesActive: boolean;
  isCreditCxcActive: boolean;
  salesReps: Array<{ id: string; full_name: string }>;
}

export const INITIAL_CATALOG_META: PosCatalogMeta = {
  categories: [],
  paymentMethods: DEFAULT_POS_METHODS,
  defaultPaymentMethod: 'CASH_USD',
  isDeliveryActive: false,
  isFoodServiceActive: false,
  tablesEnabled: true,
  foodServiceTables: [],
  daily86Ids: [],
  deliveryZones: [],
  isSalesTeamActive: false,
  isInventoryBatchesActive: false,
  isCreditCxcActive: false,
  salesReps: [],
};

export interface PosShiftSnapshot {
  activeShift: ActiveShift | null;
  shiftSummary: ShiftSummary | null;
  shiftMovements: ShiftMovementRow[];
  drawerAlertThreshold: number | null;
  maxNoApprovalPrimary: number;
  operator?: { full_name: string; role: string } | null;
}

export async function persistPosShiftSnapshot(
  slug: string,
  snapshot: PosShiftSnapshot | null
): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const key = buildPosShiftCacheKey(slug);
    if (snapshot?.activeShift) {
      await posDb.state.put({
        key,
        value: {
          activeShift: snapshot.activeShift,
          shiftSummary: snapshot.shiftSummary,
          shiftMovements: snapshot.shiftMovements,
          drawerAlertThreshold: snapshot.drawerAlertThreshold,
          maxNoApprovalPrimary: snapshot.maxNoApprovalPrimary,
          updated_at: Date.now(),
        },
      });
    } else {
      await posDb.state.delete(key);
    }
  } catch {
    // ignore IndexedDB errors
  }
}

export async function fetchPosShiftSnapshot(slug: string): Promise<PosShiftSnapshot | null> {
  const res = await fetch(`/api/tenant/${slug}/pos/shift`, { cache: 'no-store' });
  if (!res.ok) return null;
  const data = await res.json();
  return {
    activeShift: data.active_shift || null,
    shiftSummary: data.active_summary || null,
    shiftMovements: data.shift_movements || [],
    drawerAlertThreshold:
      typeof data.drawer_alert_threshold_primary === 'number'
        ? data.drawer_alert_threshold_primary
        : null,
    maxNoApprovalPrimary:
      typeof data.max_cash_out_no_approval_primary === 'number'
        ? data.max_cash_out_no_approval_primary
        : 50,
    operator: data.operator || null,
  };
}

export const POS_CATALOG_PAGE_SIZE = 500;

export function mergeIncrementalPosCatalog(
  base: Product[],
  upserts: Product[],
  removedIds: string[] = []
): Product[] {
  const removed = new Set(removedIds);
  const byId = new Map<string, Product>();
  for (const p of base) {
    if (!removed.has(p.id)) byId.set(p.id, p);
  }
  let needsSort = false;
  for (const p of upserts) {
    if (removed.has(p.id)) continue;
    const prev = byId.get(p.id);
    if (!prev || prev.name !== p.name) {
      needsSort = true;
    }
    byId.set(p.id, p);
  }
  const merged = Array.from(byId.values());
  return needsSort ? merged.sort((a, b) => a.name.localeCompare(b.name, 'es')) : merged;
}

export async function fetchPosCatalogSnapshot(
  slug: string,
  prevMeta: PosCatalogMeta,
  options?: {
    cachedProducts?: Product[];
    lastSyncedAt?: string | null;
    storeId?: string | null;
    fetchImpl?: typeof fetch;
  }
): Promise<{
  products: Product[];
  settings: PosSettings;
  nextMeta: PosCatalogMeta;
  syncedAt?: string;
  defaultTableId?: string;
  defaultZoneId?: string;
} | null> {
  const fetcher = options?.fetchImpl ?? fetch;
  let baseProducts: Product[] = options?.cachedProducts ? [...options.cachedProducts] : [];
  let lastSyncedAt: string | null = options?.lastSyncedAt ?? null;
  let cachedStoreId: string | null = options?.storeId ?? null;

  if (typeof indexedDB !== 'undefined' && (!options?.cachedProducts || lastSyncedAt === null)) {
    try {
      const hintKey = buildPosCatalogCacheKey(slug, cachedStoreId);
      const cachedRow =
        (await posDb.catalog_cache.get(hintKey)) ??
        (await posDb.catalog_cache.where('slug').startsWith(`${slug}:`).first());
      const resolvedKey = cachedRow?.slug || hintKey;
      if (baseProducts.length === 0) {
        const perSkuRows = await posDb.catalog_products
          .where('cache_key')
          .equals(resolvedKey)
          .toArray();
        if (perSkuRows.length > 0) {
          baseProducts = perSkuRows
            .map((r) => r.data as unknown as Product)
            .sort((a, b) => a.name.localeCompare(b.name, 'es'));
        } else if (cachedRow && Array.isArray(cachedRow.products) && cachedRow.products.length > 0) {
          baseProducts = cachedRow.products;
        }
      }
      if (cachedRow) {
        cachedStoreId = cachedRow.settings?.store_id ?? cachedStoreId;
      }
      const syncState = await posDb.state.get(`pos_catalog_sync_${resolvedKey}`);
      const syncVal = syncState?.value as { synced_at?: string; store_id?: string | null } | undefined;
      if (!lastSyncedAt && syncVal?.synced_at) {
        lastSyncedAt = syncVal.synced_at;
      }
    } catch {
      // ignore IndexedDB read errors
    }
  }

  const canIncremental = Boolean(lastSyncedAt && baseProducts.length > 0);
  const buildUrl = (cursor: string | null, skipMeta: boolean, since: string | null) => {
    const qs = new URLSearchParams({
      keyset: '1',
      limit: String(POS_CATALOG_PAGE_SIZE),
    });
    if (cursor) qs.set('cursor', cursor);
    if (skipMeta) qs.set('skip_meta', '1');
    if (since) qs.set('updated_since', since);
    if (cachedStoreId) qs.set('store_id', cachedStoreId);
    return `/api/tenant/${slug}/pos/products?${qs.toString()}`;
  };

  let sinceParam: string | null = canIncremental ? lastSyncedAt : null;
  let res = await fetcher(buildUrl(null, false, sinceParam), { cache: 'no-store' });
  if (!res.ok) return null;
  let data = await res.json();

  // Si cambió la sucursal respecto a la caché previa, forzar descarga completa paginada
  if (sinceParam && data.store_id && cachedStoreId && data.store_id !== cachedStoreId) {
    sinceParam = null;
    baseProducts = [];
    res = await fetcher(buildUrl(null, false, null), { cache: 'no-store' });
    if (!res.ok) return null;
    data = await res.json();
  }

  const fetchedProducts: Product[] = [...(data.products || [])];
  const removedIds: string[] = Array.isArray(data.removed_ids) ? [...data.removed_ids] : [];
  let cursor: string | null =
    typeof data.next_cursor === 'string' && data.next_cursor ? data.next_cursor : null;
  let hasMore = Boolean(data.has_more && cursor);

  while (hasMore && cursor) {
    const pageRes = await fetcher(buildUrl(cursor, true, sinceParam), { cache: 'no-store' });
    if (!pageRes.ok) break;
    const pageData = await pageRes.json();
    if (Array.isArray(pageData.products)) {
      fetchedProducts.push(...pageData.products);
    }
    if (Array.isArray(pageData.removed_ids)) {
      removedIds.push(...pageData.removed_ids);
    }
    cursor =
      typeof pageData.next_cursor === 'string' && pageData.next_cursor
        ? pageData.next_cursor
        : null;
    hasMore = Boolean(pageData.has_more && cursor);
  }

  const loadedProducts: Product[] = sinceParam
    ? mergeIncrementalPosCatalog(baseProducts, fetchedProducts, removedIds)
    : fetchedProducts;
  const nextSyncedAt: string =
    typeof data.synced_at === 'string' && data.synced_at
      ? data.synced_at
      : new Date().toISOString();

  const loadedMethods: PosPaymentMethod[] =
    Array.isArray(data.payment_methods) && data.payment_methods.length > 0
      ? data.payment_methods
      : prevMeta.paymentMethods;

  const tables: FoodServiceTableItem[] = Array.isArray(data.food_service_tables)
    ? data.food_service_tables
    : prevMeta.foodServiceTables;
  const zones: DeliveryZoneItem[] = Array.isArray(data.delivery_zones)
    ? data.delivery_zones
    : prevMeta.deliveryZones;

  const nextSettings: PosSettings = {
    business_name: data.business_name || 'Mi Comercio',
    primary_currency: data.currency || 'USD',
    secondary_currency: data.secondary_currency || (data.is_local_venezuela ? 'VES' : null),
    is_local_venezuela: Boolean(data.is_local_venezuela),
    exchange_rate: data.exchange_rate ? Number(data.exchange_rate) : null,
    store_id: data.store_id || null,
    logo_url: data.logo_url || null,
    primary_color: data.primary_color || null,
    secondary_color: data.secondary_color || null,
    accent_color: data.accent_color || null,
    tax_enabled: data.tax_settings?.tax_enabled ?? true,
    tax_rate: typeof data.tax_settings?.tax_rate === 'number' ? data.tax_settings.tax_rate : 16.0,
    prices_include_tax: Boolean(data.tax_settings?.prices_include_tax),
    discount_settings: data.discount_settings || { allow_stacked: false, presets: [] },
    billing_policy: data.billing_policy,
  };

  const resolvedCacheKey = buildPosCatalogCacheKey(slug, nextSettings.store_id);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(`marketos_pos_brand_${resolvedCacheKey}`, JSON.stringify(nextSettings));
    } catch {
      // ignore quota errors
    }
  }
  if (typeof indexedDB !== 'undefined') {
    const nowMs = Date.now();
    posDb
      .transaction('rw', posDb.catalog_products, posDb.catalog_cache, posDb.state, async () => {
        if (sinceParam) {
          if (fetchedProducts.length > 0) {
            await posDb.catalog_products.bulkPut(
              fetchedProducts.map((p) => ({
                cache_key: resolvedCacheKey,
                id: p.id,
                updated_at: nowMs,
                data: p as unknown as Record<string, unknown>,
              }))
            );
          }
          if (removedIds.length > 0) {
            await posDb.catalog_products.bulkDelete(
              removedIds.map((id) => [resolvedCacheKey, id] as [string, string])
            );
          }
        } else {
          await posDb.catalog_products.where('cache_key').equals(resolvedCacheKey).delete();
          if (loadedProducts.length > 0) {
            await posDb.catalog_products.bulkPut(
              loadedProducts.map((p) => ({
                cache_key: resolvedCacheKey,
                id: p.id,
                updated_at: nowMs,
                data: p as unknown as Record<string, unknown>,
              }))
            );
          }
        }
        await posDb.catalog_cache.put({
          slug: resolvedCacheKey,
          products: [],
          payment_methods: loadedMethods,
          settings: nextSettings,
          updated_at: nowMs,
        });
        await posDb.state.put({
          key: `pos_catalog_sync_${resolvedCacheKey}`,
          value: { synced_at: nextSyncedAt, store_id: nextSettings.store_id },
        });
      })
      .catch(() => {});
  }

  const nextDefaultMethod = loadedMethods.some((m) => m.code === prevMeta.defaultPaymentMethod)
    ? prevMeta.defaultPaymentMethod
    : loadedMethods[0].code;

  return {
    products: loadedProducts,
    settings: nextSettings,
    syncedAt: nextSyncedAt,
    nextMeta: {
      categories:
        Array.isArray(data.categories) && data.categories.length > 0
          ? data.categories
          : prevMeta.categories,
      paymentMethods: loadedMethods,
      defaultPaymentMethod: nextDefaultMethod,
      isDeliveryActive:
        typeof data.is_delivery_active === 'boolean'
          ? data.is_delivery_active
          : prevMeta.isDeliveryActive,
      isFoodServiceActive:
        typeof data.is_food_service_active === 'boolean'
          ? data.is_food_service_active
          : prevMeta.isFoodServiceActive,
      tablesEnabled:
        typeof data.tables_enabled === 'boolean' ? data.tables_enabled : prevMeta.tablesEnabled,
      foodServiceTables: tables,
      daily86Ids: Array.isArray(data.daily_86_ids) ? data.daily_86_ids : prevMeta.daily86Ids,
      deliveryZones: zones,
      isSalesTeamActive:
        typeof data.is_sales_team_active === 'boolean'
          ? data.is_sales_team_active
          : prevMeta.isSalesTeamActive,
      isInventoryBatchesActive:
        typeof data.is_inventory_batches_active === 'boolean'
          ? data.is_inventory_batches_active
          : prevMeta.isInventoryBatchesActive,
      isCreditCxcActive:
        typeof data.is_credit_cxc_active === 'boolean'
          ? data.is_credit_cxc_active
          : prevMeta.isCreditCxcActive,
      salesReps: Array.isArray(data.sales_reps) ? data.sales_reps : prevMeta.salesReps,
    },
    defaultTableId: tables[0]?.id,
    defaultZoneId: zones[0]?.id,
  };
}

export function usePosShiftAndCatalog(
  slug: string,
  brandContext: {
    business_name?: string | null;
    store_id?: string | null;
    logo_url?: string | null;
    primary_color?: string | null;
    secondary_color?: string | null;
    accent_color?: string | null;
    setStaff?: (staff: { full_name: string; role: string } | null) => void;
  } | null | undefined,
  onDefaultsResolved: (defaults: { tableId?: string; zoneId?: string }) => void
) {
  const [products, setProducts] = useState<Product[]>([]);
  const [meta, setMeta] = useState<PosCatalogMeta>(INITIAL_CATALOG_META);
  const metaRef = useRef<PosCatalogMeta>(INITIAL_CATALOG_META);
  const [settings, setSettings] = useState<PosSettings>({
    business_name: brandContext?.business_name || 'Mi Comercio',
    primary_currency: 'USD',
    store_id: brandContext?.store_id || null,
    logo_url: brandContext?.logo_url || null,
    primary_color: brandContext?.primary_color || null,
    secondary_color: brandContext?.secondary_color || null,
    accent_color: brandContext?.accent_color || null,
  });
  const [loading, setLoading] = useState(true);
  const [activeShift, setActiveShift] = useState<ActiveShift | null>(null);
  const [shiftSummary, setShiftSummary] = useState<ShiftSummary | null>(null);
  const [shiftMovements, setShiftMovements] = useState<ShiftMovementRow[]>([]);
  const [drawerAlertThreshold, setDrawerAlertThreshold] = useState<number | null>(null);
  const [maxNoApprovalPrimary, setMaxNoApprovalPrimary] = useState(50);

  const hasServerShiftRef = useRef(false);
  const brandContextRef = useRef(brandContext);
  useEffect(() => {
    brandContextRef.current = brandContext;
  }, [brandContext]);
  const onDefaultsRef = useRef(onDefaultsResolved);
  useEffect(() => {
    onDefaultsRef.current = onDefaultsResolved;
  }, [onDefaultsResolved]);

  const loadShift = useCallback(async () => {
    try {
      const snap = await fetchPosShiftSnapshot(slug);
      if (!snap) return;
      hasServerShiftRef.current = true;
      setActiveShift(snap.activeShift);
      setShiftSummary(snap.shiftSummary);
      setShiftMovements(snap.shiftMovements);
      setDrawerAlertThreshold(snap.drawerAlertThreshold);
      setMaxNoApprovalPrimary(snap.maxNoApprovalPrimary);
      if (snap.operator) {
        brandContextRef.current?.setStaff?.(snap.operator);
      }
      void persistPosShiftSnapshot(slug, snap);
    } catch {
      // ignore when offline
    }
  }, [slug]);

  const loadProducts = useCallback(
    async (silent = false) => {
      try {
        const result = await fetchPosCatalogSnapshot(slug, metaRef.current);
        if (result) {
          metaRef.current = result.nextMeta;
          setProducts(result.products);
          setSettings(result.settings);
          setMeta(result.nextMeta);
          onDefaultsRef.current({
            tableId: result.defaultTableId,
            zoneId: result.defaultZoneId,
          });
        }
      } catch (err) {
        console.error('Error loading POS catalog:', err);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [slug]
  );

  useEffect(() => {
    let isDisposed = false;
    const cacheKey = buildPosCatalogCacheKey(slug, brandContext?.store_id);
    const brandCacheTimer = window.setTimeout(() => {
      if (isDisposed) return;
      try {
        const cached = localStorage.getItem(`marketos_pos_brand_${cacheKey}`);
        if (cached) setSettings((prev) => ({ ...prev, ...JSON.parse(cached) }));
      } catch {
        // ignore localStorage errors
      }
    }, 0);

    posDb.catalog_cache
      .get(cacheKey)
      .then((row) => row ?? posDb.catalog_cache.where('slug').startsWith(`${slug}:`).first())
      .then(async (cachedCatalog) => {
        if (isDisposed) return;
        const resolvedKey = cachedCatalog?.slug || cacheKey;
        const [perSkuRows, cachedShiftEntry] = await Promise.all([
          posDb.catalog_products.where('cache_key').equals(resolvedKey).toArray(),
          posDb.state.get(buildPosShiftCacheKey(slug)),
        ]);
        if (isDisposed) return;

        const hydratedProducts =
          perSkuRows.length > 0
            ? perSkuRows
                .map((r) => r.data as unknown as Product)
                .sort((a, b) => a.name.localeCompare(b.name, 'es'))
            : cachedCatalog?.products || [];

        if (cachedCatalog || hydratedProducts.length > 0) {
          if (hydratedProducts.length > 0) {
            setProducts((prev) => (prev.length === 0 ? hydratedProducts : prev));
          }
          if (cachedCatalog?.payment_methods?.length) {
            setMeta((prev) => ({ ...prev, paymentMethods: cachedCatalog.payment_methods }));
          }
          if (cachedCatalog?.settings) {
            setSettings((prev) => ({ ...prev, ...cachedCatalog.settings }));
          }
          setLoading(false);
        }

        const shiftSnap = cachedShiftEntry?.value as Partial<PosShiftSnapshot> | undefined;
        if (!hasServerShiftRef.current && shiftSnap?.activeShift) {
          setActiveShift(shiftSnap.activeShift);
          if (shiftSnap.shiftSummary !== undefined) setShiftSummary(shiftSnap.shiftSummary);
          if (Array.isArray(shiftSnap.shiftMovements)) setShiftMovements(shiftSnap.shiftMovements);
          if (shiftSnap.drawerAlertThreshold !== undefined) {
            setDrawerAlertThreshold(shiftSnap.drawerAlertThreshold);
          }
          if (typeof shiftSnap.maxNoApprovalPrimary === 'number') {
            setMaxNoApprovalPrimary(shiftSnap.maxNoApprovalPrimary);
          }
        }
      })
      .catch(() => {});

    startPosHeartbeat(slug, 'POS-01');
    const warmShellAndChunks = () => {
      if (isDisposed || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
      void Promise.allSettled([
        import('./pos-checkout-modal'),
        import('./pos-secondary-modals'),
        import('./pos-completed-sale-modal'),
        import('./pos-shift-modal'),
      ]).then(() => {
        if (isDisposed) return;
        return warmPosServiceWorkerShell(window.location.pathname);
      });
    };

    const bootTimer = window.setTimeout(() => {
      if (isDisposed) return;
      void loadShift();
      void loadProducts(false).then(() => {
        if (isDisposed) return;
        warmShellAndChunks();
      });
    }, 0);

    const handleSwControllerChange = () => {
      if (!isDisposed) warmShellAndChunks();
    };
    const handleOnline = () => {
      if (isDisposed) return;
      void processSyncQueue(slug)
        .then(() => refreshPosPendingCount(slug))
        .then(() => Promise.all([loadShift(), loadProducts(true)]))
        .catch(() => {});
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', handleSwControllerChange);
    }
    window.addEventListener('online', handleOnline);

    return () => {
      isDisposed = true;
      window.clearTimeout(brandCacheTimer);
      window.clearTimeout(bootTimer);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', handleSwControllerChange);
      }
      window.removeEventListener('online', handleOnline);
      stopPosHeartbeat();
    };
  }, [slug, brandContext?.store_id, loadShift, loadProducts]);

  return {
    products,
    meta,
    settings,
    loading,
    activeShift,
    setActiveShift,
    shiftSummary,
    setShiftSummary,
    shiftMovements,
    setShiftMovements,
    drawerAlertThreshold,
    maxNoApprovalPrimary,
    loadShift,
    loadProducts,
  };
}

export function addProductToTicketList(
  prev: TicketItem[],
  product: Product,
  batchMax: number,
  pickedBatch?: PosPickedBatch
): TicketItem[] {
  const itemKey = pickedBatch ? `${product.id}_batch_${pickedBatch.id}` : product.id;
  const existing = prev.find((item) => (item.ticket_item_id || item.product.id) === itemKey);
  if (existing) {
    if (existing.quantity >= batchMax) {
      toast.warning(`Tope alcanzado: Solo hay ${batchMax} uds disponibles.`);
      return prev;
    }
    return prev.map((item) =>
      (item.ticket_item_id || item.product.id) === itemKey
        ? { ...item, quantity: Math.min(item.quantity + 1, batchMax) }
        : item
    );
  }
  return [
    ...prev,
    {
      ticket_item_id: pickedBatch ? itemKey : undefined,
      product,
      quantity: 1,
      batch_id: pickedBatch?.id,
      batch_number: pickedBatch?.batch_number,
    },
  ];
}

export function applyCustomizerToTicketList(
  prev: TicketItem[],
  p: Product,
  res: CustomizerResult,
  maxCap: number,
  pickedBatch?: PosPickedBatch
): TicketItem[] {
  const baseKey = `${res.product_id}_${res.variant_id || 'base'}_${(res.selected_modifiers || [])
    .map((m) => m.id)
    .sort()
    .join(',')}`;
  const itemKey = pickedBatch ? `${baseKey}_batch_${pickedBatch.id}` : baseKey;

  const existingIdx = prev.findIndex((item) => (item.ticket_item_id || item.product.id) === itemKey);
  if (existingIdx >= 0) {
    const existing = prev[existingIdx];
    if (existing.quantity >= maxCap) {
      toast.warning(`Tope alcanzado: Solo hay ${maxCap} unidades disponibles de "${p.name}".`);
      return prev;
    }
    const next = [...prev];
    next[existingIdx] = {
      ...existing,
      quantity: Math.min(existing.quantity + res.quantity, maxCap),
    };
    return next;
  }
  return [
    ...prev,
    {
      ticket_item_id: itemKey,
      product: p,
      quantity: Math.min(res.quantity, maxCap),
      variant_id: res.variant_id,
      variant_name: res.variant_name,
      unit_price: res.unit_price,
      selected_modifiers: res.selected_modifiers,
      prep_notes: res.prep_notes,
      batch_id: pickedBatch?.id,
      batch_number: pickedBatch?.batch_number,
    },
  ];
}

export function changeTicketItemQty(
  prev: TicketItem[],
  itemKeyOrId: string,
  delta: number
): TicketItem[] {
  return prev
    .map((item) => {
      if ((item.ticket_item_id || item.product.id) !== itemKeyOrId) return item;
      const stock = Math.max(0, parseFloat(item.product.current_stock || '0'));
      const newQty = item.quantity + delta;
      if (newQty <= 0) return null;
      if (delta > 0 && stock > 0 && newQty > stock) {
        toast.warning(
          `Tope alcanzado: Solo hay ${stock} unidades disponibles de "${item.product.name}".`
        );
        return { ...item, quantity: stock };
      }
      return { ...item, quantity: stock > 0 ? Math.min(newQty, stock) : newQty };
    })
    .filter(Boolean) as TicketItem[];
}

export function setExactTicketItemQty(
  prev: TicketItem[],
  products: Product[],
  itemKeyOrId: string,
  newQty: number
): TicketItem[] {
  if (!Number.isInteger(newQty) || newQty < 1) return prev;
  const existing = prev.find((item) => (item.ticket_item_id || item.product.id) === itemKeyOrId);
  if (existing) {
    const stock = Math.max(0, parseFloat(existing.product.current_stock || '0'));
    const clamped = stock > 0 ? Math.min(newQty, stock) : newQty;
    return prev.map((item) =>
      (item.ticket_item_id || item.product.id) === itemKeyOrId
        ? { ...item, quantity: clamped }
        : item
    );
  }
  const targetProd = products.find((p) => p.id === itemKeyOrId);
  const stock = targetProd ? Math.max(0, parseFloat(targetProd.current_stock || '0')) : 9999;
  const clamped = stock > 0 ? Math.min(newQty, stock) : newQty;
  return targetProd && clamped > 0 ? [...prev, { product: targetProd, quantity: clamped }] : prev;
}

export function buildValidatedDiscountEntry(
  rawSubtotal: number,
  name: string,
  type: 'PERCENTAGE' | 'FIXED_AMOUNT',
  val: number,
  id?: string
): AppliedDiscount | null {
  if (rawSubtotal <= 0) {
    toast.error('Agrega productos al ticket antes de aplicar un descuento');
    return null;
  }
  if (isNaN(val) || val <= 0) {
    toast.error('Ingresa un valor de descuento válido');
    return null;
  }
  if (type === 'PERCENTAGE' && val > 100) {
    toast.error('El porcentaje no puede ser mayor a 100%');
    return null;
  }
  const amt =
    type === 'PERCENTAGE'
      ? Number(((rawSubtotal * val) / 100).toFixed(2))
      : Number(Math.min(val, rawSubtotal).toFixed(2));
  return { id: id || `manual_${Date.now()}`, name, type, value: val, amount_primary: amt };
}

export function validateCheckoutCreditPayload(
  payload: PosCheckoutPayload,
  isLocalVenezuela = false
): boolean {
  if (payload.saleCategory !== 'CREDIT_CARTERA') return true;
  const cleanName = payload.customerName.trim();
  if (!cleanName || cleanName === 'Cliente Mostrador') {
    toast.error('Datos del Cliente Requeridos', {
      description: 'Ingresa el nombre o razón social del cliente para registrar el crédito / apartado.',
    });
    return false;
  }
  if (payload.customerPhone.replace(/\D/g, '').length < 7) {
    toast.error('Teléfono Requerido', {
      description: 'Ingresa un número de teléfono válido para la ficha de cobranza.',
    });
    return false;
  }
  if (payload.cxcAccountType === 'BNPL_FINANCING' && !payload.cxcExternalRef.trim()) {
    const bnplLabel = getBnplLabel(isLocalVenezuela);
    toast.error(`Código ${bnplLabel} Requerido`, {
      description: `Ingresa el código de aprobación de ${bnplLabel}.`,
    });
    return false;
  }
  return true;
}

export async function dispatchPosTableOrder(params: {
  slug: string;
  selectedTableId: string;
  ticket: TicketItem[];
  customerName: string;
  posNotes: string;
  keyRef: { current: string | null };
}): Promise<boolean> {
  const { slug, selectedTableId, ticket, customerName, posNotes, keyRef } = params;
  const idempotencyKey = keyRef.current ?? (keyRef.current = generateIdempotencyKey());
  const res = await fetch(`/api/tenant/${slug}/food-service/tables/${selectedTableId}/order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: ticket.map((item) => ({
        product_id: item.product.id,
        variant_id: item.variant_id || null,
        product_name: item.product.name,
        quantity: item.quantity,
        unit_price_primary: parseFloat(item.product.price_usd || '0'),
        modifiers: item.selected_modifiers || [],
        prep_notes: item.prep_notes || null,
      })),
      customer_name: customerName.trim() || undefined,
      notes: posNotes.trim() || undefined,
      idempotency_key: idempotencyKey,
    }),
  });
  if (res.ok || res.status < 500) keyRef.current = null;
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Error enviando comanda a mesa');
  toast.success(
    `Comanda #${data.order_number} enviada a Cocina (Mesa ${data.table_label} · Ronda ${data.round})`
  );
  return true;
}

export async function enqueueAndSyncPosSale(params: {
  slug: string;
  ticket: TicketItem[];
  payload: PosCheckoutPayload;
  settings: PosSettings;
  effectiveRate: number;
  appliedDiscounts: AppliedDiscount[];
  posDeliveryType: 'PICKUP' | 'DELIVERY' | 'DINE_IN';
  posDeliveryRate: number;
  selectedPosZone: DeliveryZoneItem | null;
  posDeliveryAddress: string;
  selectedTable: FoodServiceTableItem | null;
  posNotes: string;
  selectedSalesRepId: string;
  activeQuoteId: string | null;
  activeShift: ActiveShift;
}): Promise<{ completedSale: CompletedSale; shouldRefreshAfterSync: boolean }> {
  const { slug, activeShift } = params;
  const ticketRef = await generateOfflineTicketRef(activeShift.register_code || 'POS-01');
  const { saleRecord, completedSaleBase } = buildPosSaleRecord({
    ticketRef,
    ticket: params.ticket,
    payload: params.payload,
    settings: params.settings,
    effectiveRate: params.effectiveRate,
    appliedDiscounts: params.appliedDiscounts,
    posDeliveryType: params.posDeliveryType,
    posDeliveryRate: params.posDeliveryRate,
    selectedPosZone: params.selectedPosZone,
    posDeliveryAddress: params.posDeliveryAddress,
    selectedTable: params.selectedTable,
    posNotes: params.posNotes,
    selectedSalesRepId: params.selectedSalesRepId,
    activeQuoteId: params.activeQuoteId,
    shiftId: activeShift.id,
    timestamp: new Date().toLocaleString('es-ES'),
  });

  await enqueueOfflineSale({ ...saleRecord, tenant_slug: slug });

  let syncStatus: 'synced' | 'pending' | 'error' = 'pending';
  let issuedFiscalDoc: { id: string; document_number: string; document_type: string } | undefined;
  let shouldRefreshAfterSync = false;

  if (typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const syncRes = await processSyncQueue(slug);
      if (syncRes.success && syncRes.failed === 0) {
        syncStatus = 'synced';
        shouldRefreshAfterSync = true;
        if (Array.isArray(syncRes.details)) {
          for (const batchRes of syncRes.details as Array<{
            details?: Array<{
              offline_ref?: string;
              fiscal_document?: { id: string; document_number: string; document_type: string };
            }>;
          }>) {
            const matched = batchRes?.details?.find(
              (d) => d.offline_ref === ticketRef && d.fiscal_document
            );
            if (matched?.fiscal_document) {
              issuedFiscalDoc = matched.fiscal_document;
              break;
            }
          }
        }
      } else {
        syncStatus = 'error';
      }
    } catch (err) {
      console.warn('Sync queued for next cycle:', err);
      syncStatus = 'pending';
    }
  }
  await refreshPosPendingCount(slug);

  return {
    completedSale: { ...completedSaleBase, fiscalDocument: issuedFiscalDoc, syncStatus },
    shouldRefreshAfterSync,
  };
}

export {
  deriveAvailableCategories,
  filterPosProducts,
  findPosEnterMatch,
  buildTicketQtyMap,
} from './pos-types';
