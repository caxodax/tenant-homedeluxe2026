import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface CartModifier {
  id: string;
  name: string;
  price: number;
}

export interface CartItem {
  product_id: string;
  product_name: string;
  product_slug: string;
  price_usd: number;
  image_url?: string;
  quantity: number;
  max_stock: number;
  is_tax_exempt?: boolean;
  item_key?: string;
  variant_id?: string;
  variant_name?: string;
  selected_modifiers?: CartModifier[];
  prep_notes?: string;
  tenant_slug?: string;
}

export function computeCartItemKey(item: {
  product_id: string;
  variant_id?: string;
  selected_modifiers?: Array<{ id: string }>;
}): string {
  const modKey = (item.selected_modifiers || [])
    .map((m) => m.id)
    .sort()
    .join(',');
  return `${item.product_id}_${item.variant_id || 'base'}_${modKey}`;
}

export function getCurrentTenantSlug(): string {
  if (typeof window === 'undefined') return 'default';
  const match = window.location.pathname.match(/^\/t\/([^\/]+)/);
  return match ? match[1] : 'default';
}

interface StoreOverlaySnapshot {
  unavailable_product_ids?: string[];
  excluded_product_ids?: string[];
  daily_86_product_ids?: string[];
  price_overrides?: Record<string, number>;
  stock_by_product?: Record<string, number>;
}

interface CartState {
  // Carritos aislados de forma multi-tenant por comercio
  tenantCarts: Record<string, CartItem[]>;
  tenantStores: Record<string, string>;
  activeSlug: string;
  items: CartItem[];
  setActiveSlug: (slug: string) => void;
  syncStoreOverlay: (
    tenantSlug: string,
    storeId: string,
    overlay: StoreOverlaySnapshot,
    basePrices?: Record<string, number>,
    enforceStoreStock?: boolean
  ) => void;
  addItem: (item: CartItem, tenantSlug?: string) => void;
  removeItem: (itemKeyOrId: string, tenantSlug?: string) => void;
  updateQuantity: (itemKeyOrId: string, quantity: number, tenantSlug?: string) => void;
  clearCart: (tenantSlug?: string | unknown) => void;
  getTotalItems: (tenantSlug?: string) => number;
  getTotalPrice: (tenantSlug?: string) => number;
}

/**
 * PERF-05: Selector primitivo por producto para evitar re-renders globales de Catalogo
 * al agregar o modificar otro producto (Zustand compara número primitivo vía Object.is).
 */
export function selectProductCartQuantity(productId: string) {
  return (state: CartState): number => {
    let total = 0;
    for (const item of state.items) {
      if (item.product_id === productId) {
        total += item.quantity;
      }
    }
    return total;
  };
}

export const useCart = create<CartState>()(
  persist(
    (set, get) => ({
      tenantCarts: {},
      tenantStores: {},
      activeSlug: typeof window !== 'undefined' ? getCurrentTenantSlug() : 'default',
      items: [],

      setActiveSlug: (slug) => {
        if (!slug) return;
        const currentCarts = get().tenantCarts || {};
        const tenantItems = currentCarts[slug] || [];
        set({
          activeSlug: slug,
          items: tenantItems,
        });
      },

      syncStoreOverlay: (tenantSlug, storeId, overlay, basePrices = {}, enforceStoreStock = false) => {
        if (!tenantSlug || !storeId) return;
        const blocked = new Set([
          ...(overlay.excluded_product_ids || []),
          ...(overlay.unavailable_product_ids || []),
          ...(overlay.daily_86_product_ids || []),
        ]);
        const overrides = overlay.price_overrides || {};
        const stockMap = overlay.stock_by_product || {};

        set((state) => {
          const prevStoreId = state.tenantStores?.[tenantSlug];
          const currentCarts = { ...(state.tenantCarts || {}) };
          const currentItems = currentCarts[tenantSlug] || [];
          const nextStores = { ...(state.tenantStores || {}), [tenantSlug]: storeId };

          if (currentItems.length === 0) {
            return prevStoreId === storeId ? state : { tenantStores: nextStores };
          }

          let changed = prevStoreId !== storeId;
          const reconciled: CartItem[] = [];
          for (const item of currentItems) {
            if (blocked.has(item.product_id)) {
              changed = true;
              continue;
            }
            let nextPrice = item.price_usd;
            // Revalidar precio para ítems sin variante/modificadores si cambió de sede o existe override
            if (!item.variant_id && (!item.selected_modifiers || item.selected_modifiers.length === 0)) {
              const targetPrice = overrides[item.product_id] ?? basePrices[item.product_id];
              if (targetPrice !== undefined && Number(targetPrice) !== item.price_usd) {
                nextPrice = Number(targetPrice);
                changed = true;
              }
            }
            let nextMaxStock = item.max_stock;
            let nextQty = item.quantity;
            if (enforceStoreStock && item.product_id in stockMap) {
              const branchStock = Math.max(0, Math.floor(Number(stockMap[item.product_id]) || 0));
              if (branchStock <= 0) {
                changed = true;
                continue;
              }
              if (branchStock !== nextMaxStock) {
                nextMaxStock = branchStock;
                nextQty = Math.min(nextQty, branchStock);
                changed = true;
              }
            }
            reconciled.push(
              nextPrice !== item.price_usd || nextMaxStock !== item.max_stock || nextQty !== item.quantity
                ? { ...item, price_usd: nextPrice, max_stock: nextMaxStock, quantity: nextQty }
                : item
            );
          }

          if (!changed) return state;
          currentCarts[tenantSlug] = reconciled;
          return {
            tenantStores: nextStores,
            tenantCarts: currentCarts,
            items: tenantSlug === state.activeSlug ? reconciled : state.items,
          };
        });
      },

      addItem: (newItem, tenantSlug) => {
        const targetSlug = typeof tenantSlug === 'string' && tenantSlug ? tenantSlug : get().activeSlug || getCurrentTenantSlug();
        const stockLimit = typeof newItem.max_stock === 'number' ? Math.max(0, newItem.max_stock) : 0;
        if (stockLimit <= 0) {
          return;
        }

        const safePrice = Math.max(0, Number(newItem.price_usd || 0));
        const safeRequestedQty = Math.max(1, Math.floor(Number(newItem.quantity || 1)));

        set((state) => {
          const currentCarts = { ...(state.tenantCarts || {}) };
          const tenantItems = [...(currentCarts[targetSlug] || [])];
          const key = newItem.item_key || computeCartItemKey(newItem);
          const existingIndex = tenantItems.findIndex(
            (item) => (item.item_key || computeCartItemKey(item)) === key
          );

          if (existingIndex >= 0) {
            const existing = tenantItems[existingIndex];
            const max = typeof existing.max_stock === 'number' && existing.max_stock > 0
              ? existing.max_stock
              : stockLimit;
            const newQuantity = Math.min(existing.quantity + safeRequestedQty, max);

            tenantItems[existingIndex] = {
              ...existing,
              price_usd: safePrice,
              max_stock: max,
              quantity: newQuantity,
              tenant_slug: targetSlug,
            };
          } else {
            const clampedQty = Math.min(safeRequestedQty, stockLimit);
            const itemWithKey = {
              ...newItem,
              price_usd: safePrice,
              quantity: clampedQty,
              max_stock: stockLimit,
              item_key: key,
              tenant_slug: targetSlug,
            };
            tenantItems.push(itemWithKey);
          }

          currentCarts[targetSlug] = tenantItems;

          return {
            tenantCarts: currentCarts,
            items: targetSlug === state.activeSlug ? tenantItems : state.items,
          };
        });
      },

      removeItem: (itemKeyOrId, tenantSlug) => {
        const targetSlug = typeof tenantSlug === 'string' && tenantSlug ? tenantSlug : get().activeSlug || getCurrentTenantSlug();
        set((state) => {
          const currentCarts = { ...(state.tenantCarts || {}) };
          const tenantItems = (currentCarts[targetSlug] || []).filter(
            (item) =>
              item.item_key !== itemKeyOrId &&
              item.product_id !== itemKeyOrId
          );
          currentCarts[targetSlug] = tenantItems;

          return {
            tenantCarts: currentCarts,
            items: targetSlug === state.activeSlug ? tenantItems : state.items,
          };
        });
      },

      updateQuantity: (itemKeyOrId, quantity, tenantSlug) => {
        const targetSlug = typeof tenantSlug === 'string' && tenantSlug ? tenantSlug : get().activeSlug || getCurrentTenantSlug();
        const safeQty = Math.floor(quantity);
        if (safeQty <= 0) {
          get().removeItem(itemKeyOrId, targetSlug);
          return;
        }

        set((state) => {
          const currentCarts = { ...(state.tenantCarts || {}) };
          const tenantItems = (currentCarts[targetSlug] || []).map((item) => {
            const match =
              item.item_key === itemKeyOrId ||
              item.product_id === itemKeyOrId;
            if (!match) return item;
            const max = typeof item.max_stock === 'number' && item.max_stock > 0
              ? item.max_stock
              : safeQty;
            return { ...item, quantity: Math.min(safeQty, max) };
          });
          currentCarts[targetSlug] = tenantItems;

          return {
            tenantCarts: currentCarts,
            items: targetSlug === state.activeSlug ? tenantItems : state.items,
          };
        });
      },

      clearCart: (tenantSlug) => {
        const targetSlug = typeof tenantSlug === 'string' && tenantSlug ? tenantSlug : get().activeSlug || getCurrentTenantSlug();
        set((state) => {
          const currentCarts = { ...(state.tenantCarts || {}) };
          currentCarts[targetSlug] = [];
          return {
            tenantCarts: currentCarts,
            items: targetSlug === state.activeSlug ? [] : state.items,
          };
        });
      },

      getTotalItems: (tenantSlug) => {
        const targetSlug = tenantSlug || get().activeSlug || getCurrentTenantSlug();
        const items = get().tenantCarts?.[targetSlug] || (targetSlug === get().activeSlug ? get().items : []) || [];
        return items.reduce((sum, item) => sum + item.quantity, 0);
      },

      getTotalPrice: (tenantSlug) => {
        const targetSlug = tenantSlug || get().activeSlug || getCurrentTenantSlug();
        const items = get().tenantCarts?.[targetSlug] || (targetSlug === get().activeSlug ? get().items : []) || [];
        return items.reduce(
          (sum, item) => sum + item.price_usd * item.quantity,
          0
        );
      },
    }),
    {
      name: 'marketos-cart',
      version: 2,
      migrate: (persistedState: unknown, version: number) => {
        const state = (persistedState && typeof persistedState === 'object'
          ? persistedState
          : null) as Partial<CartState> | null;
        if (!state) return persistedState;

        if (version < 2 || !state.tenantCarts) {
          const activeSlug = typeof window !== 'undefined' ? getCurrentTenantSlug() : 'default';
          const legacyItems: CartItem[] = Array.isArray(state.items) ? state.items : [];
          const tenantCarts: Record<string, CartItem[]> = {};

          for (const item of legacyItems) {
            const assignedSlug = item.tenant_slug || activeSlug;
            if (!tenantCarts[assignedSlug]) {
              tenantCarts[assignedSlug] = [];
            }
            tenantCarts[assignedSlug].push({
              ...item,
              tenant_slug: assignedSlug,
            });
          }

          return {
            ...state,
            tenantCarts,
            activeSlug,
            items: tenantCarts[activeSlug] || [],
          };
        }

        return state;
      },
      onRehydrateStorage: () => (state) => {
        if (state) {
          const slug = typeof window !== 'undefined' ? getCurrentTenantSlug() : state.activeSlug;
          if (slug && state.tenantCarts) {
            state.activeSlug = slug;
            state.items = state.tenantCarts[slug] || [];
          }
        }
      },
    }
  )
);
