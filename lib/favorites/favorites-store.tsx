'use client';

import React, { useEffect } from 'react';
import { useFavoritesStore } from './favorites-store-core';

export {
  useFavoritesStore,
  selectIsProductFavorite,
  useIsFavorite,
  toggleFavoriteProduct,
  useFavorites,
  type FavoritesStoreState,
} from './favorites-store-core';

export function FavoritesProvider({ children, slug }: { children: React.ReactNode; slug: string }) {
  const setActiveSlug = useFavoritesStore((s) => s.setActiveSlug);
  useEffect(() => {
    setActiveSlug(slug);
  }, [slug, setActiveSlug]);
  return <>{children}</>;
}
