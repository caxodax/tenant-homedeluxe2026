import Dexie, { type Table } from 'dexie';
import type { AutoEmitDocMode, TenantBillingPolicy } from '@/lib/fiscal/types';

export interface OfflineSale {
  id?: number;
  tenant_slug?: string;
  offline_ticket_ref: string;
  offline_timestamp: number; // ms desde epoch
  store_id: string;
  customer_name: string;
  customer_phone: string;
  fiscal_document_type?: AutoEmitDocMode;
  customer_tax_id_type?: string | null;
  customer_tax_id_number?: string | null;
  items: Array<{
    product_id: string;
    product_name: string;
    quantity: number;
    unit_price_primary?: number;
    total_price_primary?: number;
    unit_price_usd: number;
    total_price_usd: number;
    metadata?: Record<string, unknown>;
  }>;
  subtotal_usd: number;
  subtotal_primary?: number;
  discount_usd: number;
  discount_primary?: number;
  tax_usd: number;
  tax_primary?: number;
  shipping_usd: number;
  shipping_primary?: number;
  total_usd: number;
  total_primary?: number;
  total_secondary?: number | null;
  exchange_rate_applied: number;
  discounts_applied?: Array<{
    id?: string;
    name: string;
    type: 'PERCENTAGE' | 'FIXED_AMOUNT';
    value: number;
    amount_primary: number;
  }>;
  payment: {
    method: string;
    amount: number;
    currency: string;
    reference_number?: string;
  };
  cxc_data?: {
    account_type: 'LAYAWAY' | 'BNPL_FINANCING' | 'DIRECT_CREDIT';
    document_type: 'FISCAL_INVOICE' | 'COMMERCIAL_NOTE';
    financing_provider?: string | null;
    external_reference?: string | null;
    down_payment_primary?: number;
    down_payment_usd: number;
    down_payment_method?: string;
    term_days: number;
    notes?: string | null;
    customer_id_number?: string | null;
  } | null;
  sales_rep_id?: string | null;
  quote_id?: string | null;
  shift_id?: string | null;
  internal_notes?: string | null;
  notes?: string;
  sync_status: 'pending' | 'syncing' | 'synced' | 'failed';
  sync_attempts: number;
  next_retry_at?: number | null;
  last_error?: string;
}

export interface OfflineState {
  key: string;
  value: unknown;
}

export interface CachedPosProductRow {
  cache_key: string;
  id: string;
  updated_at: number;
  data: Record<string, unknown>;
}

export interface CachedPosCatalog {
  slug: string;
  products: Array<{
    id: string;
    name: string;
    sku: string;
    barcode?: string;
    price_usd: string;
    current_stock: string;
    min_stock_alert: string;
    category_id: string;
    image_url?: string;
  }>;
  payment_methods: Array<{
    code: string;
    name: string;
    requires_reference?: boolean;
  }>;
  settings: {
    business_name: string;
    primary_currency: string;
    secondary_currency?: string | null;
    exchange_rate?: number | null;
    store_id?: string | null;
    logo_url?: string | null;
    primary_color?: string | null;
    secondary_color?: string | null;
    accent_color?: string | null;
    discount_settings?: {
      allow_stacked: boolean;
      presets: Array<{
        id: string;
        name: string;
        type: 'PERCENTAGE' | 'FIXED_AMOUNT';
        value: number;
        is_active: boolean;
      }>;
    };
    billing_policy?: TenantBillingPolicy;
  };
  updated_at: number;
}

export interface OfflineShiftMovement {
  id?: number;
  tenant_slug?: string;
  client_movement_id: string;
  shift_id: string;
  store_id: string;
  movement_type: 'CASH_IN' | 'CASH_OUT_EXPENSE' | 'SAFE_DROP';
  method: string;
  currency: string;
  amount_original: number;
  amount_primary?: number;
  amount_secondary?: number;
  exchange_rate_applied: number;
  reason_category: string;
  notes: string;
  proof_image_url?: string | null;
  created_at_ms: number;
  sync_status: 'pending' | 'syncing' | 'synced' | 'failed';
  sync_attempts: number;
  next_retry_at?: number | null;
  last_error?: string;
}

export function normalizePosTenantSlug(tenantSlug?: string | null): string | null {
  const clean = typeof tenantSlug === 'string' ? tenantSlug.trim().toLowerCase() : '';
  return clean ? clean : null;
}

class PosOfflineDatabase extends Dexie {
  sales!: Table<OfflineSale, number>;
  state!: Table<OfflineState, string>;
  catalog_cache!: Table<CachedPosCatalog, string>;
  catalog_products!: Table<CachedPosProductRow, [string, string]>;
  shift_movements!: Table<OfflineShiftMovement, number>;

  constructor() {
    super('MarketOS_POS_Offline');
    this.version(1).stores({
      sales: '++id, offline_ticket_ref, offline_timestamp, sync_status, store_id',
      state: 'key',
    });
    this.version(2).stores({
      sales: '++id, offline_ticket_ref, offline_timestamp, sync_status, store_id',
      state: 'key',
      catalog_cache: 'slug, updated_at',
    });
    this.version(3).stores({
      sales: '++id, offline_ticket_ref, offline_timestamp, sync_status, store_id',
      state: 'key',
      catalog_cache: 'slug, updated_at',
      shift_movements: '++id, &client_movement_id, shift_id, created_at_ms, sync_status, store_id',
    });
    this.version(4).stores({
      sales: '++id, &offline_ticket_ref, offline_timestamp, sync_status, next_retry_at, store_id',
      state: 'key',
      catalog_cache: 'slug, updated_at',
      shift_movements: '++id, &client_movement_id, shift_id, created_at_ms, sync_status, next_retry_at, store_id',
    });
    this.version(5)
      .stores({
        sales:
          '++id, &offline_ticket_ref, tenant_slug, [tenant_slug+sync_status], offline_timestamp, sync_status, next_retry_at, store_id',
        state: 'key',
        catalog_cache: 'slug, updated_at',
        shift_movements:
          '++id, &client_movement_id, tenant_slug, [tenant_slug+sync_status], shift_id, created_at_ms, sync_status, next_retry_at, store_id',
      })
      .upgrade(async (tx) => {
        await tx
          .table('sales')
          .toCollection()
          .modify((row: { tenant_slug?: string }) => {
            if (!row.tenant_slug) row.tenant_slug = '__legacy__';
          });
        await tx
          .table('shift_movements')
          .toCollection()
          .modify((row: { tenant_slug?: string }) => {
            if (!row.tenant_slug) row.tenant_slug = '__legacy__';
          });
      });
    this.version(6).stores({
      sales:
        '++id, &offline_ticket_ref, tenant_slug, [tenant_slug+sync_status], offline_timestamp, sync_status, next_retry_at, store_id',
      state: 'key',
      catalog_cache: 'slug, updated_at',
      catalog_products: '[cache_key+id], cache_key, updated_at',
      shift_movements:
        '++id, &client_movement_id, tenant_slug, [tenant_slug+sync_status], shift_id, created_at_ms, sync_status, next_retry_at, store_id',
    });
  }
}

export function buildPosCatalogCacheKey(slug: string, storeId?: string | null): string {
  return `${slug}:${storeId || 'default'}`;
}

export function buildPosShiftCacheKey(slug: string): string {
  return `pos_shift:${slug}`;
}

export const posDb = new PosOfflineDatabase();

export interface PendingOfflineCount {
  pendingSales: number;
  pendingMovements: number;
  total: number;
}

export interface PurgeSyncedOfflineResult {
  deletedSales: number;
  deletedMovements: number;
  remainingPending: PendingOfflineCount;
}

const PENDING_SYNC_STATUSES: Array<OfflineSale['sync_status']> = ['pending', 'failed', 'syncing'];

export async function countPendingPosOfflineRecords(
  tenantSlug?: string
): Promise<PendingOfflineCount> {
  if (typeof indexedDB === 'undefined') {
    return { pendingSales: 0, pendingMovements: 0, total: 0 };
  }
  const cleanSlug = normalizePosTenantSlug(tenantSlug);
  try {
    const [pendingSales, pendingMovements] = await Promise.all(
      cleanSlug
        ? [
            posDb.sales
              .where('[tenant_slug+sync_status]')
              .anyOf(PENDING_SYNC_STATUSES.map((s) => [cleanSlug, s]))
              .count(),
            posDb.shift_movements
              .where('[tenant_slug+sync_status]')
              .anyOf(PENDING_SYNC_STATUSES.map((s) => [cleanSlug, s]))
              .count(),
          ]
        : [
            posDb.sales.where('sync_status').anyOf(PENDING_SYNC_STATUSES).count(),
            posDb.shift_movements.where('sync_status').anyOf(PENDING_SYNC_STATUSES).count(),
          ]
    );
    return {
      pendingSales,
      pendingMovements,
      total: pendingSales + pendingMovements,
    };
  } catch {
    return { pendingSales: 0, pendingMovements: 0, total: 0 };
  }
}

export async function purgeSyncedPosOfflineData(
  tenantSlug?: string
): Promise<PurgeSyncedOfflineResult> {
  if (typeof indexedDB === 'undefined') {
    return {
      deletedSales: 0,
      deletedMovements: 0,
      remainingPending: { pendingSales: 0, pendingMovements: 0, total: 0 },
    };
  }
  const cleanSlug = normalizePosTenantSlug(tenantSlug);
  try {
    const [deletedSales, deletedMovements] = await Promise.all(
      cleanSlug
        ? [
            posDb.sales
              .where('[tenant_slug+sync_status]')
              .equals([cleanSlug, 'synced'])
              .delete(),
            posDb.shift_movements
              .where('[tenant_slug+sync_status]')
              .equals([cleanSlug, 'synced'])
              .delete(),
            posDb.catalog_cache.where('slug').startsWith(`${cleanSlug}:`).delete(),
            posDb.catalog_products.where('cache_key').startsWith(`${cleanSlug}:`).delete(),
            posDb.state.delete(buildPosShiftCacheKey(cleanSlug)),
            posDb.state.where('key').startsWith(`pos_catalog_sync_${cleanSlug}:`).delete(),
          ]
        : [
            posDb.sales.where('sync_status').equals('synced').delete(),
            posDb.shift_movements.where('sync_status').equals('synced').delete(),
            posDb.catalog_cache.clear(),
            posDb.catalog_products.clear(),
            posDb.state.clear(),
          ]
    );
    const remainingPending = await countPendingPosOfflineRecords(cleanSlug ?? undefined);
    return { deletedSales, deletedMovements, remainingPending };
  } catch {
    return {
      deletedSales: 0,
      deletedMovements: 0,
      remainingPending: { pendingSales: 0, pendingMovements: 0, total: 0 },
    };
  }
}
