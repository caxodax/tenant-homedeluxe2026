'use client';

import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { ProductCard, StorefrontProduct } from './product-card';
import { FloatingCartBar } from './floating-cart-bar';
import { StorefrontCatalogFilters } from './storefront-catalog-filters';
import { StorefrontCatalogPagination } from './storefront-catalog-pagination';
import { useFavorites } from '@/lib/favorites/favorites-store';
import { useCart } from '@/lib/cart/cart-store';
import {
  PackageX,
  Heart,
<<<<<<< ours
  Flame,
=======
>>>>>>> theirs
  Zap,
  Truck,
  ShieldCheck,
} from 'lucide-react';

const CategorySelectionModal = dynamic(
  () => import('./category-selection-modal').then((m) => m.CategorySelectionModal),
  { ssr: false }
);

interface StoreOption {
  id: string;
  name: string;
  address: string;
  is_default: boolean;
}

interface StoreOverlayData {
  unavailable_product_ids: string[];
  excluded_product_ids: string[];
  daily_86_product_ids: string[];
  price_overrides: Record<string, number>;
  stock_by_product: Record<string, number>;
}

interface Category {
  id: string;
  name: string;
  slug: string;
}

interface StorefrontCatalogProps {
  products: StorefrontProduct[];
  initialTotalProducts?: number;
  initialHasMore?: boolean;
  categories: Category[];
  stores?: StoreOption[];
  isFoodServiceActive?: boolean;
  businessName: string;
  logoUrl?: string | null;
  bannerUrl?: string | null;
  bannerStyle?: 'clean' | 'card';
  exchangeRate?: number | null;
  primaryCurrency?: string;
  secondaryCurrency?: string | null;
  isLocalVenezuela?: boolean;
  slug: string;
}

export function StorefrontCatalog({
  products,
  initialTotalProducts,
  initialHasMore = false,
  categories,
  stores = [],
  isFoodServiceActive = false,
  businessName,
  logoUrl,
  bannerUrl,
  bannerStyle = 'clean',
  exchangeRate,
  primaryCurrency = 'USD',
  secondaryCurrency = null,
  isLocalVenezuela = false,
  slug,
}: StorefrontCatalogProps) {
  const hasSecondaryCurrency = Boolean(
    secondaryCurrency && secondaryCurrency !== primaryCurrency && Number(exchangeRate || 0) > 0
  );
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'default' | 'price_asc' | 'price_desc' | 'name_asc'>('default');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);

  const [extraCatalog, setExtraCatalog] = useState<{
    slug: string;
    items: StorefrontProduct[];
    nextOffset: number;
    hasMore: boolean;
    totalCount: number;
  }>({
    slug,
    items: [],
    nextOffset: products.length,
    hasMore: initialHasMore,
    totalCount: initialTotalProducts ?? products.length,
  });
  const [loadingMoreCatalog, setLoadingMoreCatalog] = useState(false);
  const remoteSearchAbortRef = useRef<AbortController | null>(null);

  const activeExtra = extraCatalog.slug === slug ? extraCatalog : null;
  const catalogProducts = useMemo(() => {
    if (!activeExtra || activeExtra.items.length === 0) return products;
    const byId = new Map<string, StorefrontProduct>();
    for (const p of products) byId.set(p.id, p);
    for (const p of activeExtra.items) {
      if (!byId.has(p.id)) byId.set(p.id, p);
    }
    return Array.from(byId.values());
  }, [products, activeExtra]);

  const hasMoreCatalog = activeExtra ? activeExtra.hasMore : initialHasMore;
  const nextCatalogOffset = activeExtra ? activeExtra.nextOffset : products.length;
  const catalogTotalCount = activeExtra
    ? Math.max(activeExtra.totalCount, catalogProducts.length)
    : (initialTotalProducts ?? products.length);

  const loadMoreCatalogProducts = useCallback(async () => {
    if (!slug || !hasMoreCatalog || loadingMoreCatalog) return;
    setLoadingMoreCatalog(true);
    try {
      const res = await fetch(
        `/api/tenant/${slug}/storefront/products?offset=${nextCatalogOffset}&limit=96`
      );
      if (!res.ok) return;
      const data = await res.json();
      const incoming: StorefrontProduct[] = Array.isArray(data.products) ? data.products : [];
      setExtraCatalog((prev) => {
        const baseItems = prev.slug === slug ? prev.items : [];
        return {
          slug,
          items: [...baseItems, ...incoming],
          nextOffset: nextCatalogOffset + incoming.length,
          hasMore: Boolean(data.hasMore) && incoming.length > 0,
          totalCount: Number(data.totalCount ?? (baseItems.length + incoming.length)),
        };
      });
    } catch {
      // keep existing catalog rendered
    } finally {
      setLoadingMoreCatalog(false);
    }
  }, [slug, hasMoreCatalog, loadingMoreCatalog, nextCatalogOffset]);

  // Selector de sucursal y Overlay ligero (activo en multisede Y en monosede con food_service para fs_daily_86)
  const [selectedStoreId, setSelectedStoreId] = useState<string>(() => stores[0]?.id || '');
  const [storeOverlay, setStoreOverlay] = useState<StoreOverlayData | null>(null);
  const syncStoreOverlay = useCart((s) => s.syncStoreOverlay);
  const hydratedSlugRef = useRef<string | null>(null);
  const isMultiStore = stores.length > 1;
  const storesRef = useRef(stores);
  useEffect(() => {
    storesRef.current = stores;
  }, [stores]);
  const initialProductsRef = useRef(products);
  useEffect(() => {
    initialProductsRef.current = products;
  }, [products]);

  const basePriceByProduct = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of catalogProducts) {
      map[p.id] = Number(p.price_usd || 0);
    }
    return map;
  }, [catalogProducts]);

  const basePriceByProductRef = useRef(basePriceByProduct);
  useEffect(() => {
    basePriceByProductRef.current = basePriceByProduct;
  }, [basePriceByProduct]);

  const shouldFetchOverlay = Boolean(selectedStoreId) && (isMultiStore || isFoodServiceActive);

  useEffect(() => {
    if (!slug) return;
    const currentStores = storesRef.current;
    if (isMultiStore && hydratedSlugRef.current !== slug && typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(`marketos_store_${slug}`);
      if (saved && saved !== selectedStoreId && currentStores.some((s) => s.id === saved)) {
        const id = window.setTimeout(() => {
          hydratedSlugRef.current = slug;
          setSelectedStoreId(saved);
        }, 0);
        return () => window.clearTimeout(id);
      }
      hydratedSlugRef.current = slug;
    }

    if (!shouldFetchOverlay) return;
    if (typeof window !== 'undefined' && isMultiStore) {
      window.localStorage.setItem(`marketos_store_${slug}`, selectedStoreId);
    }
    const controller = new AbortController();
    fetch(`/api/tenant/${slug}/storefront/overlay?store_id=${selectedStoreId}`, {
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!controller.signal.aborted && data && !data.error) {
          setStoreOverlay(data);
          syncStoreOverlay(slug, selectedStoreId, data, basePriceByProductRef.current, isMultiStore);
        }
      })
      .catch(() => {});
    return () => {
      controller.abort();
    };
  }, [slug, isMultiStore, shouldFetchOverlay, selectedStoreId, syncStoreOverlay]);

  const activeStoreOverlay = shouldFetchOverlay ? storeOverlay : null;

  const scopedProducts = useMemo(() => {
    if (!activeStoreOverlay) return catalogProducts;
    const excluded = new Set(activeStoreOverlay.excluded_product_ids || []);
    const unavailable = new Set(activeStoreOverlay.unavailable_product_ids || []);
    const daily86 = new Set(activeStoreOverlay.daily_86_product_ids || []);
    const isMultiStore = stores.length > 1;

    return catalogProducts
      .filter((p) => !excluded.has(p.id) && !unavailable.has(p.id))
      .map((p) => {
        const overridePrice = activeStoreOverlay.price_overrides?.[p.id];
        const hasStockEntry = isMultiStore && activeStoreOverlay.stock_by_product && p.id in activeStoreOverlay.stock_by_product;
        const localStock = daily86.has(p.id)
          ? '0'
          : hasStockEntry
            ? String(activeStoreOverlay.stock_by_product[p.id])
            : p.current_stock;

        return {
          ...p,
          price_usd: overridePrice !== undefined ? String(overridePrice) : p.price_usd,
          current_stock: localStock,
        };
      });
  }, [catalogProducts, stores.length, activeStoreOverlay]);

  // Cuando el catálogo supera el límite SSR inicial (120 SKUs), buscar/filtrar contra /storefront/products
  useEffect(() => {
    if (!slug || !hasMoreCatalog) return;
    const trimmed = searchQuery.trim();
    if (!trimmed && selectedCategory === 'all') return;
    const timer = window.setTimeout(() => {
      remoteSearchAbortRef.current?.abort();
      const controller = new AbortController();
      remoteSearchAbortRef.current = controller;
      const qs = new URLSearchParams({ page: '1', limit: '96' });
      if (trimmed) qs.set('q', trimmed);
      if (selectedCategory !== 'all') qs.set('category', selectedCategory);
      fetch(`/api/tenant/${slug}/storefront/products?${qs.toString()}`, {
        signal: controller.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (
            controller.signal.aborted ||
            !data ||
            !Array.isArray(data.products) ||
            data.products.length === 0
          ) {
            return;
          }
          setExtraCatalog((prev) => {
            const baseItems = prev.slug === slug ? prev.items : [];
            const seen = new Set<string>();
            for (const p of initialProductsRef.current) seen.add(p.id);
            for (const p of baseItems) seen.add(p.id);
            const novel = (data.products as StorefrontProduct[]).filter((p) => !seen.has(p.id));
            if (novel.length === 0) return prev;
            return {
              ...prev,
              slug,
              items: [...baseItems, ...novel],
            };
          });
        })
        .catch(() => {});
    }, 250);
    return () => {
      window.clearTimeout(timer);
      remoteSearchAbortRef.current?.abort();
    };
  }, [slug, hasMoreCatalog, searchQuery, selectedCategory]);

  // Paginación reactiva adaptada a cuadrícula de 2 columnas (reset automático por clave de filtro)
  const [pageSize, setPageSize] = useState<number>(24);
  const {
    favorites,
    favoritesCount,
    isFavoritesOnly,
    setIsFavoritesOnly,
    syncWithAvailableProducts,
    clearFavorites,
  } = useFavorites();

  const filterKey = `${selectedCategory}|${isFavoritesOnly}|${searchQuery}|${sortBy}|${inStockOnly}|${pageSize}`;
  const [pagination, setPagination] = useState<{ key: string; page: number }>({
    key: filterKey,
    page: 1,
  });
  const currentPage = pagination.key === filterKey ? pagination.page : 1;
  const setCurrentPage = (updater: number | ((p: number) => number)) => {
    setPagination((prev) => {
      const base = prev.key === filterKey ? prev.page : 1;
      return {
        key: filterKey,
        page: typeof updater === 'function' ? updater(base) : updater,
      };
    });
  };

  // Depurar y reconciliar favoritos huérfanos solo cuando ya está cargado el catálogo completo
  useEffect(() => {
    if (!hasMoreCatalog && catalogProducts.length > 0) {
      syncWithAvailableProducts(catalogProducts.map((p) => p.id));
    }
  }, [hasMoreCatalog, catalogProducts, syncWithAvailableProducts]);

  // Si la URL contiene ?filter=favorites, activar reactivamente
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('filter') === 'favorites') {
        setIsFavoritesOnly(true);
      }
    }
  }, [setIsFavoritesOnly]);

  // Filtrado y ordenamiento reactivo en cliente (instantáneo, <1ms)
  const filteredProducts = useMemo(() => {
    const filtered = scopedProducts.filter((product) => {
      if (isFavoritesOnly && !favorites.includes(product.id)) {
        return false;
      }
      if (inStockOnly && parseFloat(product.current_stock || '0') <= 0) {
        return false;
      }
      const matchesCategory =
        selectedCategory === 'all' || product.category_name === selectedCategory;

      const query = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !query ||
        product.name.toLowerCase().includes(query) ||
        (product.sku && product.sku.toLowerCase().includes(query)) ||
        (product.barcode && product.barcode.toLowerCase().includes(query));

      return matchesCategory && matchesSearch;
    });

    if (sortBy === 'price_asc') {
      return [...filtered].sort((a, b) => parseFloat(a.price_usd || '0') - parseFloat(b.price_usd || '0'));
    }
    if (sortBy === 'price_desc') {
      return [...filtered].sort((a, b) => parseFloat(b.price_usd || '0') - parseFloat(a.price_usd || '0'));
    }
    if (sortBy === 'name_asc') {
      return [...filtered].sort((a, b) => a.name.localeCompare(b.name, 'es'));
    }
    return filtered;
  }, [scopedProducts, selectedCategory, isFavoritesOnly, inStockOnly, searchQuery, sortBy, favorites]);

  // Cálculo de paginación
  const totalProducts = filteredProducts.length;
  const totalPages = Math.max(1, Math.ceil(totalProducts / pageSize));
  const paginatedProducts = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredProducts.slice(start, start + pageSize);
  }, [filteredProducts, currentPage, pageSize]);

  function getProductCountByCategory(catName: string): number {
    return catalogProducts.filter((p) => p.category_name === catName).length;
  }

  return (
    <div className="space-y-6 sm:space-y-8 pb-32 sm:pb-20">
      {/* Hero Banner de la Vitrina (Proporción Natural Fluida 100% de Ancho, Cero Zoom Forzado) */}
      {bannerUrl && bannerStyle !== 'card' ? (
        <section className="relative w-full rounded-2xl sm:rounded-3xl overflow-hidden border border-stone-200/90 dark:border-zinc-800/80 shadow-xs transition-all bg-stone-100 dark:bg-zinc-900">
          <Image
            src={bannerUrl}
            width={1280}
            height={480}
            sizes="100vw"
            alt={`Banner oficial de ${businessName}`}
            className="w-full h-auto block object-contain object-center"
            priority
            fetchPriority="high"
          />
        </section>
      ) : (
        /* Tarjeta Informativa Editorial (Fallback cuando no hay banner o modo 'card') */
        <section 
          className="relative rounded-3xl overflow-hidden bg-white dark:bg-[#141416] border border-stone-200/90 dark:border-zinc-800/80 p-6 sm:p-8 md:p-10 shadow-sm border-l-6 transition-all"
          style={{ borderLeftColor: 'var(--tenant-primary, #dc2626)' }}
        >
          {/* Glow ambiental sutil de fondo */}
          <div 
            className="absolute -top-24 -right-24 w-80 h-80 rounded-full blur-3xl opacity-10 pointer-events-none"
            style={{ backgroundColor: 'var(--tenant-primary, #dc2626)' }}
          />

          {bannerUrl && (
            <div className="absolute inset-0 pointer-events-none">
              <Image
                src={bannerUrl}
                fill
                sizes="100vw"
                alt={`Banner de ${businessName}`}
                className="object-cover opacity-15 dark:opacity-10"
                priority
                fetchPriority="high"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-white via-white/85 to-transparent dark:from-[#141416] dark:via-[#141416]/90" />
            </div>
          )}

          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="max-w-2xl space-y-3.5">
<<<<<<< ours
              {/* Micro-badge de bienvenida / tipo de servicio */}
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-stone-100 dark:bg-zinc-800/90 border border-stone-200/70 dark:border-zinc-700/70 text-[11px] font-extrabold text-stone-700 dark:text-zinc-200 shadow-2xs">
                <Flame className="w-3.5 h-3.5 tenant-primary-text" />
                <span>{isFoodServiceActive ? 'Menú Digital & Pedidos Directos' : 'Catálogo Digital & Pedidos Directos'}</span>
              </div>

=======
>>>>>>> theirs
              <div className="space-y-1.5">
                <h1 className="text-2xl sm:text-4xl font-black tracking-tight leading-tight text-stone-950 dark:text-white">
                  {businessName}
                </h1>
                <p className="text-xs sm:text-sm text-stone-600 dark:text-zinc-400 font-medium leading-relaxed max-w-xl">
                  {isFoodServiceActive
                    ? 'Arma tu pedido al momento con ingredientes de calidad. Selecciona tus opciones favoritas y retira en tienda o recíbelo por delivery.'
                    : 'Explora nuestro catálogo actualizado, elige tus productos favoritos y retira en tienda o recíbelo por delivery.'}
                </p>
              </div>

              {/* Badges de servicio rápidos */}
              <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 pt-1 text-[11px] font-bold text-stone-600 dark:text-zinc-400">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-stone-100/80 dark:bg-zinc-900 border border-stone-200/60 dark:border-zinc-800">
                  <Zap className="w-3 h-3 text-amber-500" />
                  Atención en Vivo
                </span>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-stone-100/80 dark:bg-zinc-900 border border-stone-200/60 dark:border-zinc-800">
                  <Truck className="w-3 h-3 text-emerald-500" />
                  Pick-up & Delivery
                </span>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-stone-100/80 dark:bg-zinc-900 border border-stone-200/60 dark:border-zinc-800">
                  <ShieldCheck className="w-3 h-3 text-blue-500" />
                  {hasSecondaryCurrency
                    ? `Precios en ${primaryCurrency} y ${isLocalVenezuela ? 'BCV' : secondaryCurrency}`
                    : `Precios Claros en ${primaryCurrency}`}
                </span>
              </div>
            </div>

            {logoUrl && (
              <div className="hidden md:flex w-24 h-24 sm:w-28 sm:h-28 rounded-2xl sm:rounded-3xl bg-white dark:bg-zinc-900 p-3 items-center justify-center shrink-0 shadow-md border border-stone-200/90 dark:border-zinc-700/80">
                <Image
                  src={logoUrl}
                  width={112}
                  height={112}
                  sizes="112px"
                  alt={businessName}
                  className="w-full h-full object-contain"
                />
              </div>
            )}
          </div>
        </section>
      )}

      {/* BARRA STICKY FIJA AL HACER SCROLL (Buscador + Filtros con Paleta de Marca del Comercio) */}
      <div
        id="catalog-filters-sticky"
        className="sticky top-[60px] sm:top-[70px] z-30 rounded-2xl sm:rounded-3xl backdrop-blur-md p-3 sm:p-4 border shadow-[0_8px_28px_-10px_rgba(0,0,0,0.08)] space-y-2.5 transition-colors"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--tenant-card-bg, #ffffff) 94%, var(--tenant-accent, #fce8c8) 6%)',
          borderColor: 'color-mix(in srgb, var(--tenant-primary, #dc2626) 18%, var(--tenant-card-border, rgba(0,0,0,0.08)))',
        }}
      >
        <StorefrontCatalogFilters
          stores={stores}
          selectedStoreId={selectedStoreId}
          onSelectStore={setSelectedStoreId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          businessName={businessName}
          selectedCategory={selectedCategory}
          onSelectCategory={(catName) => {
            setIsFavoritesOnly(false);
            setSelectedCategory(catName);
          }}
          onOpenCategoryModal={() => setIsCategoryModalOpen(true)}
          sortBy={sortBy}
          onSortChange={setSortBy}
          inStockOnly={inStockOnly}
          onToggleInStock={() => setInStockOnly((v) => !v)}
          isFavoritesOnly={isFavoritesOnly}
          onToggleFavorites={() => setIsFavoritesOnly(!isFavoritesOnly)}
          favoritesCount={favoritesCount}
          categories={categories}
          totalProducts={totalProducts}
          onResetFilters={() => {
            setSelectedCategory('all');
            setIsFavoritesOnly(false);
            setInStockOnly(false);
            setSortBy('default');
            setSearchQuery('');
          }}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
        />
      </div>

      {/* Grid de Productos (2 Columnas en móvil, 3 en tablet, 4 en desktop) */}
      <section className="space-y-6">
        {isFavoritesOnly && (
          <div className="flex items-center justify-between gap-3 p-3.5 sm:p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/40 text-rose-900 dark:text-rose-200 animate-in fade-in duration-200">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-rose-500/10 dark:bg-rose-500/20 flex items-center justify-center shrink-0">
                <Heart className="w-4 h-4 fill-rose-500 text-rose-500" />
              </div>
              <div className="truncate">
                <p className="text-xs sm:text-sm font-extrabold tracking-tight">
                  Tus Productos Favoritos ({totalProducts})
                </p>
                <p className="text-[11px] text-stone-500 dark:text-zinc-400 truncate">
                  {totalProducts === 0 
                    ? 'No has marcado productos todavía' 
                    : 'Filtrando solo los productos que te gustan'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsFavoritesOnly(false)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 text-stone-700 dark:text-zinc-200 hover:bg-stone-50 dark:hover:bg-zinc-700 transition shrink-0 cursor-pointer shadow-2xs"
            >
              Ver Todo el Catálogo
            </button>
          </div>
        )}

        {totalProducts === 0 ? (
          <div className="py-16 text-center rounded-3xl border border-dashed border-stone-200 dark:border-zinc-800 bg-stone-50/50 dark:bg-zinc-900/30 p-8 max-w-md mx-auto space-y-3">
            <PackageX className="w-12 h-12 text-stone-300 dark:text-zinc-600 mx-auto" />
            <h3 className="font-extrabold text-base text-stone-800 dark:text-zinc-200">
              {isFavoritesOnly ? 'Aún no tienes productos favoritos guardados' : 'No se encontraron productos'}
            </h3>
            <p className="text-xs text-stone-500 dark:text-zinc-400">
              {isFavoritesOnly
                ? 'Presiona el corazón en cualquier producto para guardarlo en tu lista.'
                : 'Intenta con otro término de búsqueda o selecciona otra categoría.'}
            </p>
            {(selectedCategory !== 'all' || isFavoritesOnly || inStockOnly || sortBy !== 'default' || searchQuery) && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('all');
                    setIsFavoritesOnly(false);
                    setInStockOnly(false);
                    setSortBy('default');
                    setSearchQuery('');
                  }}
                  className="px-4 py-2 rounded-xl tenant-primary-bg text-white text-xs font-bold shadow-xs cursor-pointer"
                >
                  Restablecer Filtros
                </button>
                {isFavoritesOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      clearFavorites();
                      setIsFavoritesOnly(false);
                    }}
                    className="px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/20 text-xs font-bold transition cursor-pointer"
                  >
                    Vaciar lista de favoritos
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div
            className={
              viewMode === 'list'
                ? 'grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 animate-in fade-in duration-200'
                : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5 animate-in fade-in duration-200'
            }
          >
            {paginatedProducts.map((product, idx) => (
              <ProductCard
                key={product.id}
                product={product}
                priority={idx < 4}
                exchangeRate={exchangeRate}
                primaryCurrency={primaryCurrency}
                secondaryCurrency={secondaryCurrency}
                viewMode={viewMode}
              />
            ))}
          </div>
        )}

        <StorefrontCatalogPagination
          currentPage={currentPage}
          pageSize={pageSize}
          totalProducts={totalProducts}
          totalPages={totalPages}
          onPageSizeChange={setPageSize}
          onPageChange={setCurrentPage}
          hasMoreCatalog={hasMoreCatalog}
          loadingMoreCatalog={loadingMoreCatalog}
          onLoadMoreCatalog={() => void loadMoreCatalogProducts()}
        />
      </section>

      {isCategoryModalOpen && (
        <CategorySelectionModal
          isOpen={isCategoryModalOpen}
          onClose={() => setIsCategoryModalOpen(false)}
          categories={categories}
          selectedCategory={selectedCategory}
          isFavoritesOnly={isFavoritesOnly}
          onSelectCategory={(catName) => {
            setSelectedCategory(catName);
            setIsCategoryModalOpen(false);
          }}
          onToggleFavorites={() => {
            setIsFavoritesOnly(!isFavoritesOnly);
            if (!isFavoritesOnly) setSelectedCategory('all');
          }}
          totalProductsCount={catalogTotalCount}
          favoritesCount={favoritesCount}
          getProductCountByCategory={getProductCountByCategory}
        />
      )}

      {/* Barra Inferior Flotante Móvil de Carrito */}
      <FloatingCartBar
        slug={slug}
        exchangeRate={exchangeRate}
        primaryCurrency={primaryCurrency}
        secondaryCurrency={secondaryCurrency}
      />
    </div>
  );
}
