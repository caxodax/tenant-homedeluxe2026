import Dexie, { Table } from 'dexie';
import type { AutoEmitDocMode, TenantBillingPolicy } from '@/lib/fiscal/types';

export interface OfflineSale {
  id?: number;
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
  last_error?: string;
}

export interface OfflineState {
  key: string;
  value: unknown;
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
  last_error?: string;
}

class PosOfflineDatabase extends Dexie {
  sales!: Table<OfflineSale, number>;
  state!: Table<OfflineState, string>;
  catalog_cache!: Table<CachedPosCatalog, string>;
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
  }
}

export function buildPosCatalogCacheKey(slug: string, storeId?: string | null): string {
  return `${slug}:${storeId || 'default'}`;
}

export const posDb = new PosOfflineDatabase();
