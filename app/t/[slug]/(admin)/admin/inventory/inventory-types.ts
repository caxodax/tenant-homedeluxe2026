import type { AdminVariantItem } from '@/components/admin/food-service-product-section';

export interface ProductVariantRecord {
  id: string;
  name: string;
  price_adjustment_primary?: number | string;
  current_stock?: number;
  attributes?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface Product {
  id: string;
  name: string;
  slug: string;
  sku: string | null;
  barcode: string | null;
  price_primary?: number | string;
  price_usd: number | string;
  cost_price?: number | string | null;
  current_stock: number;
  min_stock_alert: number;
  is_active: boolean;
  is_tax_exempt?: boolean;
  deleted_at?: string | null;
  category_id: string | null;
  category_name: string | null;
  image_url: string | null;
  description?: string | null;
  variants?: ProductVariantRecord[];
  modifier_group_ids?: string[];
  has_recipe?: boolean;
  is_batch_tracked?: boolean;
  price_override?: number | string | null;
  store_is_available?: boolean;
  in_transit_quantity?: number | string;
  quarantine_quantity?: number | string;
}

export interface BranchStoreItem {
  id: string;
  name: string;
  code: string;
  is_default: boolean;
}

export interface TenantPlanInfo {
  plan_name: string;
  max_products: number;
}

export interface FoodServiceInventoryData {
  isActive: boolean;
  config: {
    stock_control_mode?: 'SIMPLE' | 'UNLIMITED' | 'RAW_MATERIAL';
    [key: string]: unknown;
  };
  modifierGroups: Array<{
    id: string;
    name: string;
    min_select: number;
    max_select: number;
  }>;
  rawMaterials: Array<{
    id: string;
    name: string;
    unit: string;
    cost_per_unit_primary: number;
    current_stock: number;
  }>;
  recipes: Array<Record<string, unknown>>;
}

export type StockControlMode = 'SIMPLE' | 'UNLIMITED' | 'RAW_MATERIAL';
export type { AdminVariantItem };
