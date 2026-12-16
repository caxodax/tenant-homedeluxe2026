'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface FavoritesStoreState {
  activeSlug: string;
  bySlug: Record<string, string[]>;
  isFavoritesOnly: boolean;
  isInitialized: boolean;
  setActiveSlug: (slug: string) => void;
  setInitialized: () => void;
  toggleFavorite: (productId: string) => void;
  clearFavorites: () => void;
  setIsFavoritesOnly: (value: boolean) => void;
  toggleFavoritesOnly: () => void;
  syncWithAvailableProducts: (availableProductIds: string[]) => void;
}

export const useFavoritesStore = create<FavoritesStoreState>()(
  persist(
    (set, get) => ({
      activeSlug: 'default',
      bySlug: {},
      isFavoritesOnly: false,
      isInitialized: false,

      setActiveSlug: (slug) => {
        if (!slug) return;
        set({ activeSlug: slug, isInitialized: true });
      },

      setInitialized: () => set({ isInitialized: true }),

      toggleFavorite: (productId) => {
        const cleanId = typeof productId === 'string' ? productId.trim() : '';
        if (!cleanId) return;
        if (typeof window !== 'undefined' && 'vibrate' in navigator) {
          try {
            navigator.vibrate(10);
          } catch {
            // ignore
          }
        }
        set((state) => {
          const slug = state.activeSlug || 'default';
          const prev = state.bySlug[slug] || [];
          const next = prev.includes(cleanId)
            ? prev.filter((id) => id !== cleanId)
            : [...prev, cleanId];
          return { bySlug: { ...state.bySlug, [slug]: next } };
        });
      },

      clearFavorites: () =>
        set((state) => ({
          bySlug: { ...state.bySlug, [state.activeSlug || 'default']: [] },
        })),

      setIsFavoritesOnly: (value) => set({ isFavoritesOnly: value }),

      toggleFavoritesOnly: () => set((state) => ({ isFavoritesOnly: !state.isFavoritesOnly })),

      syncWithAvailableProducts: (availableProductIds) => {
        const { isInitialized, activeSlug, bySlug } = get();
        if (!isInitialized || !availableProductIds?.length) return;
        const validSet = new Set(
          availableProductIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
        );
        const slug = activeSlug || 'default';
        const prev = bySlug[slug] || [];
        const purged = prev.filter((id) => validSet.has(id));
        if (purged.length !== prev.length) {
          set({ bySlug: { ...bySlug, [slug]: purged } });
        }
      },
    }),
    {
      name: 'marketos_favorites',
      partialize: (s) => ({ bySlug: s.bySlug }),
      onRehydrateStorage: () => (state) => {
        state?.setInitialized();
      },
    }
  )
);

export function selectIsProductFavorite(productId: string) {
  const cleanId = productId.trim();
  return (state: FavoritesStoreState): boolean => {
    if (!cleanId) return false;
    const favs = state.bySlug[state.activeSlug];
    return Boolean(favs && favs.includes(cleanId));
  };
}

export function useIsFavorite(productId: string): boolean {
  return useFavoritesStore(selectIsProductFavorite(productId));
}

export function toggleFavoriteProduct(productId: string): void {
  useFavoritesStore.getState().toggleFavorite(productId);
}

export function useFavorites() {
  const store = useFavoritesStore();
  const favorites = store.bySlug[store.activeSlug] || [];
  return {
    favorites,
    isFavorite: (productId: string) => Boolean(productId && favorites.includes(productId.trim())),
    toggleFavorite: store.toggleFavorite,
    favoritesCount: favorites.length,
    clearFavorites: store.clearFavorites,
    isFavoritesOnly: store.isFavoritesOnly,
    setIsFavoritesOnly: store.setIsFavoritesOnly,
    toggleFavoritesOnly: store.toggleFavoritesOnly,
    syncWithAvailableProducts: store.syncWithAvailableProducts,
    isInitialized: store.isInitialized,
  };
}
