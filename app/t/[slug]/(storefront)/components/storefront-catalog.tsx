'use client';

import { useState, useMemo, useEffect } from 'react';
import { ProductCard, StorefrontProduct } from './product-card';
import { CategorySelectionModal } from './category-selection-modal';
import { FloatingCartBar } from './floating-cart-bar';
import { useFavorites } from '@/lib/favorites/favorites-store';
import { useCart } from '@/lib/cart/cart-store';
import {
  Search,
  PackageX,
  Sparkles,
  ChevronDown,
  LayoutGrid,
  List,
  SlidersHorizontal,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Heart,
  X,
  Flame,
  Zap,
  Truck,
  ShieldCheck,
  MapPin,
} from 'lucide-react';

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
  categories: Category[];
  stores?: StoreOption[];
  isFoodServiceActive?: boolean;
  businessName: string;
  logoUrl?: string | null;
  bannerUrl?: string | null;
  bannerStyle?: 'clean' | 'card';
  exchangeRate?: number | null;
  primaryCurrency?: string;
  slug: string;
}

export function StorefrontCatalog({
  products,
  categories,
  stores = [],
  isFoodServiceActive = false,
  businessName,
  logoUrl,
  bannerUrl,
  bannerStyle = 'clean',
  exchangeRate,
  primaryCurrency = 'USD',
  slug,
}: StorefrontCatalogProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'default' | 'price_asc' | 'price_desc' | 'name_asc'>('default');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);

  // Selector de sucursal y Overlay ligero (activo en multisede Y en monosede con food_service para fs_daily_86)
  const [selectedStoreId, setSelectedStoreId] = useState<string>(() => stores[0]?.id || '');
  const [storeOverlay, setStoreOverlay] = useState<StoreOverlayData | null>(null);
  const syncStoreOverlay = useCart((s) => s.syncStoreOverlay);

  const basePriceByProduct = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of products) {
      map[p.id] = Number(p.price_usd || 0);
    }
    return map;
  }, [products]);

  useEffect(() => {
    if (stores.length <= 1 || typeof window === 'undefined') return;
    const saved = window.localStorage.getItem(`marketos_store_${slug}`);
    if (saved && stores.some((s) => s.id === saved)) {
      setSelectedStoreId(saved);
    }
  }, [slug, stores]);

  useEffect(() => {
    const shouldFetchOverlay = Boolean(selectedStoreId) && (stores.length > 1 || isFoodServiceActive);
    if (!shouldFetchOverlay) {
      setStoreOverlay(null);
      return;
    }
    if (typeof window !== 'undefined' && stores.length > 1) {
      window.localStorage.setItem(`marketos_store_${slug}`, selectedStoreId);
    }
    let cancelled = false;
    fetch(`/api/tenant/${slug}/storefront/overlay?store_id=${selectedStoreId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data && !data.error) {
          setStoreOverlay(data);
          syncStoreOverlay(slug, selectedStoreId, data, basePriceByProduct, stores.length > 1);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [slug, stores.length, isFoodServiceActive, selectedStoreId, syncStoreOverlay, basePriceByProduct]);

  const scopedProducts = useMemo(() => {
    if (!storeOverlay) return products;
    const excluded = new Set(storeOverlay.excluded_product_ids || []);
    const unavailable = new Set(storeOverlay.unavailable_product_ids || []);
    const daily86 = new Set(storeOverlay.daily_86_product_ids || []);
    const isMultiStore = stores.length > 1;

    return products
      .filter((p) => !excluded.has(p.id) && !unavailable.has(p.id))
      .map((p) => {
        const overridePrice = storeOverlay.price_overrides?.[p.id];
        const hasStockEntry = isMultiStore && storeOverlay.stock_by_product && p.id in storeOverlay.stock_by_product;
        const localStock = daily86.has(p.id)
          ? '0'
          : hasStockEntry
            ? String(storeOverlay.stock_by_product[p.id])
            : p.current_stock;

        return {
          ...p,
          price_usd: overridePrice !== undefined ? String(overridePrice) : p.price_usd,
          current_stock: localStock,
        };
      });
  }, [products, stores.length, storeOverlay]);

  // Paginación reactiva adaptada a cuadrícula de 2 columnas
  const [pageSize, setPageSize] = useState<number>(24);
  const [currentPage, setCurrentPage] = useState<number>(1);

  const {
    favorites,
    favoritesCount,
    isFavoritesOnly,
    setIsFavoritesOnly,
    syncWithAvailableProducts,
    clearFavorites,
  } = useFavorites();

  // Depurar y reconciliar favoritos huérfanos con los productos reales y activos del catálogo
  useEffect(() => {
    if (products && products.length > 0) {
      syncWithAvailableProducts(products.map((p) => p.id));
    }
  }, [products, syncWithAvailableProducts]);

  // Si la URL contiene ?filter=favorites, activar reactivamente
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('filter') === 'favorites') {
        setIsFavoritesOnly(true);
      }
    }
  }, [setIsFavoritesOnly]);

  // Reset de página al cambiar filtros
  useEffect(() => {
    setCurrentPage(1);
  }, [selectedCategory, isFavoritesOnly, searchQuery, sortBy, inStockOnly, pageSize]);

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
    return products.filter((p) => p.category_name === catName).length;
  }

  return (
    <div className="space-y-6 sm:space-y-8 pb-32 sm:pb-20">
      {/* Hero Banner de la Vitrina (Proporción Natural Fluida 100% de Ancho, Cero Zoom Forzado) */}
      {bannerUrl && bannerStyle !== 'card' ? (
        <section className="relative w-full rounded-2xl sm:rounded-3xl overflow-hidden border border-stone-200/90 dark:border-zinc-800/80 shadow-xs transition-all bg-stone-100 dark:bg-zinc-900">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={bannerUrl}
            alt={`Banner oficial de ${businessName}`}
            className="w-full h-auto block object-contain object-center"
            loading="eager"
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
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={bannerUrl}
                alt={`Banner de ${businessName}`}
                className="w-full h-full object-cover opacity-15 dark:opacity-10"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-white via-white/85 to-transparent dark:from-[#141416] dark:via-[#141416]/90" />
            </div>
          )}

          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="max-w-2xl space-y-3.5">
              {/* Micro-badge de bienvenida / tipo de servicio */}
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-stone-100 dark:bg-zinc-800/90 border border-stone-200/70 dark:border-zinc-700/70 text-[11px] font-extrabold text-stone-700 dark:text-zinc-200 shadow-2xs">
                <Flame className="w-3.5 h-3.5 tenant-primary-text" />
                <span>Menú Digital & Pedidos Directos</span>
              </div>

              <div className="space-y-1.5">
                <h1 className="text-2xl sm:text-4xl font-black tracking-tight leading-tight text-stone-950 dark:text-white">
                  {businessName}
                </h1>
                <p className="text-xs sm:text-sm text-stone-600 dark:text-zinc-400 font-medium leading-relaxed max-w-xl">
                  Arma tu pedido al momento con ingredientes de calidad. Selecciona tus opciones favoritas y retira en tienda o recíbelo por delivery.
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
                  Precios Claros en USD y BCV
                </span>
              </div>
            </div>

            {logoUrl && (
              <div className="hidden md:flex w-24 h-24 sm:w-28 sm:h-28 rounded-2xl sm:rounded-3xl bg-white dark:bg-zinc-900 p-3 items-center justify-center shrink-0 shadow-md border border-stone-200/90 dark:border-zinc-700/80">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={logoUrl} alt={businessName} className="w-full h-full object-contain" />
              </div>
            )}
          </div>
        </section>
      )}

      {/* BARRA STICKY FIJA AL HACER SCROLL (Buscador + Filtros con Paleta de Marca del Comercio) */}
      <div 
        id="catalog-filters-sticky"
        className="sticky top-[70px] z-30 rounded-2xl sm:rounded-3xl backdrop-blur-md p-3 sm:p-4 border shadow-[0_8px_28px_-10px_rgba(0,0,0,0.08)] space-y-2.5 transition-colors"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--tenant-card-bg, #ffffff) 94%, var(--tenant-accent, #fce8c8) 6%)',
          borderColor: 'color-mix(in srgb, var(--tenant-primary, #dc2626) 18%, var(--tenant-card-border, rgba(0,0,0,0.08)))',
        }}
      >
        {/* Selector de Sucursal en Vitrina (Solo Multisede) */}
        {stores.length > 1 && (
          <div
            className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border text-xs"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--tenant-primary, #dc2626) 6%, var(--tenant-card-bg, #ffffff))',
              borderColor: 'color-mix(in srgb, var(--tenant-primary, #dc2626) 18%, transparent)',
            }}
          >
            <span className="flex items-center gap-1.5 font-semibold text-stone-600 dark:text-zinc-300 shrink-0">
              <MapPin className="w-3.5 h-3.5 tenant-primary-text" />
              Sucursal:
            </span>
            <select
              value={selectedStoreId}
              onChange={(e) => setSelectedStoreId(e.target.value)}
              className="bg-transparent font-bold text-stone-900 dark:text-zinc-100 focus:outline-none cursor-pointer truncate max-w-[220px] sm:max-w-xs"
            >
              {stores.map((st) => (
                <option key={st.id} value={st.id} className="bg-white dark:bg-zinc-900">
                  {st.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Buscador reactivo pill con identidad visual de marca (Img 3 After + Paleta del Comercio) */}
        <div className="relative w-full group">
          <span
            aria-hidden="true"
            className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center shadow-xs pointer-events-none transition-transform duration-200 group-focus-within:scale-105"
            style={{
              backgroundColor: 'var(--tenant-primary, #dc2626)',
              color: 'var(--tenant-contrast, #ffffff)',
            }}
          >
            <Search className="w-3.5 h-3.5" />
          </span>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Buscar en ${businessName}...`}
            className="w-full h-12 pl-12 pr-11 rounded-full border text-stone-900 dark:text-white placeholder:text-stone-500/80 dark:placeholder:text-zinc-400 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[var(--tenant-primary)]/25 focus:border-[var(--tenant-primary)] transition-all bg-[color-mix(in_srgb,var(--tenant-primary)_7%,var(--tenant-card-bg))] border-[color-mix(in_srgb,var(--tenant-primary)_22%,transparent)] hover:border-[color-mix(in_srgb,var(--tenant-primary)_40%,transparent)] focus:bg-[var(--tenant-card-bg)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Limpiar búsqueda"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition hover:brightness-95"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--tenant-primary, #dc2626) 16%, transparent)',
                color: 'var(--tenant-primary, #dc2626)',
              }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Barra de Chips Horizontales de Filtros y Orden (Img 4 After + Paleta del Comercio) */}
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {/* Botón Modal Categorías (híbrido para comercios con muchas categorías) */}
          <button
            type="button"
            onClick={() => setIsCategoryModalOpen(true)}
            className={`h-9 px-3.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer active:scale-[0.98] ${
              selectedCategory !== 'all'
                ? 'tenant-primary-bg border-transparent shadow-xs'
                : 'bg-[var(--tenant-card-bg)] border-[color-mix(in_srgb,var(--tenant-primary)_22%,transparent)] text-stone-800 dark:text-zinc-200 hover:border-[var(--tenant-primary)] hover:text-[var(--tenant-primary)]'
            }`}
          >
            <SlidersHorizontal className={`w-3.5 h-3.5 ${selectedCategory === 'all' ? 'tenant-primary-text' : ''}`} />
            <span>{selectedCategory === 'all' ? 'Categorías' : selectedCategory}</span>
            <ChevronDown className="w-3.5 h-3.5 opacity-75" />
          </button>

          {/* Chip Ordenar */}
          <div className="relative shrink-0">
            <ArrowUpDown
              className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${
                sortBy !== 'default' ? 'text-[var(--tenant-contrast)]' : 'tenant-primary-text'
              }`}
            />
            <select
              aria-label="Ordenar productos"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'default' | 'price_asc' | 'price_desc' | 'name_asc')}
              className={`h-9 pl-8 pr-7 rounded-full border text-xs font-bold appearance-none cursor-pointer focus:outline-none transition ${
                sortBy !== 'default'
                  ? 'tenant-primary-bg border-transparent shadow-xs'
                  : 'bg-[var(--tenant-card-bg)] border-[color-mix(in_srgb,var(--tenant-primary)_22%,transparent)] text-stone-800 dark:text-zinc-200 hover:border-[var(--tenant-primary)]'
              }`}
            >
              <option value="default" className="bg-white dark:bg-zinc-900 text-stone-900 dark:text-white">Ordenar</option>
              <option value="price_asc" className="bg-white dark:bg-zinc-900 text-stone-900 dark:text-white">Menor precio</option>
              <option value="price_desc" className="bg-white dark:bg-zinc-900 text-stone-900 dark:text-white">Mayor precio</option>
              <option value="name_asc" className="bg-white dark:bg-zinc-900 text-stone-900 dark:text-white">Nombre A–Z</option>
            </select>
            <ChevronDown
              className={`w-3.5 h-3.5 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${
                sortBy !== 'default' ? 'text-[var(--tenant-contrast)] opacity-85' : 'opacity-60'
              }`}
            />
          </div>

          {/* Chip En Stock */}
          <button
            type="button"
            onClick={() => setInStockOnly((v) => !v)}
            className={`h-9 px-3.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer active:scale-[0.98] ${
              inStockOnly
                ? 'tenant-secondary-surface border-transparent shadow-xs'
                : 'bg-[var(--tenant-card-bg)] border-[color-mix(in_srgb,var(--tenant-primary)_22%,transparent)] text-stone-700 dark:text-zinc-300 hover:border-[var(--tenant-primary)] hover:text-[var(--tenant-primary)]'
            }`}
          >
            <span>En stock</span>
          </button>

          {/* Chip Favoritos */}
          <button
            type="button"
            onClick={() => setIsFavoritesOnly(!isFavoritesOnly)}
            className={`h-9 px-3.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer active:scale-[0.98] ${
              isFavoritesOnly
                ? 'bg-rose-500 text-white border-rose-500 shadow-xs'
                : 'bg-[var(--tenant-card-bg)] border-[color-mix(in_srgb,var(--tenant-primary)_22%,transparent)] text-stone-700 dark:text-zinc-300 hover:text-rose-500 hover:border-rose-300'
            }`}
            title="Filtrar por favoritos"
          >
            <Heart className={`w-3.5 h-3.5 ${isFavoritesOnly ? 'fill-white' : 'text-rose-500/80'}`} />
            <span>Favoritos</span>
            {favoritesCount > 0 && <span className="font-mono text-[11px]">{favoritesCount}</span>}
          </button>

          {/* Chips rápidos de categorías (cambio en 1 toque) */}
          {categories.slice(0, 8).map((cat) => {
            const active = selectedCategory === cat.name && !isFavoritesOnly;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setIsFavoritesOnly(false);
                  setSelectedCategory(active ? 'all' : cat.name);
                }}
                className={`h-9 px-3.5 rounded-full border text-xs font-bold shrink-0 transition cursor-pointer active:scale-[0.98] ${
                  active
                    ? 'tenant-primary-bg border-transparent shadow-xs'
                    : 'bg-[var(--tenant-card-bg)] border-[color-mix(in_srgb,var(--tenant-primary)_18%,transparent)] text-stone-700 dark:text-zinc-300 hover:border-[var(--tenant-primary)] hover:text-[var(--tenant-primary)]'
                }`}
              >
                {cat.name}
              </button>
            );
          })}
        </div>

        {/* Sub-barra minimalista: conteo limpio + Toggle Cuadrícula / Lista (Img 4 After) */}
        <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
          <div className="flex items-center gap-2 text-stone-500 dark:text-zinc-400 font-semibold">
            <span>
              <strong className="font-extrabold tenant-brand-heading">{totalProducts}</strong>{' '}
              {totalProducts === 1 ? 'resultado' : 'resultados'}
            </span>
            {(selectedCategory !== 'all' || isFavoritesOnly || inStockOnly || sortBy !== 'default' || searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('all');
                  setIsFavoritesOnly(false);
                  setInStockOnly(false);
                  setSortBy('default');
                  setSearchQuery('');
                }}
                className="text-[11px] font-bold tenant-primary-text hover:underline cursor-pointer"
              >
                · Limpiar
              </button>
            )}
          </div>

          <div
            className="inline-flex items-center rounded-xl p-0.5 border"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--tenant-primary, #dc2626) 8%, var(--tenant-card-bg, #ffffff))',
              borderColor: 'color-mix(in srgb, var(--tenant-primary, #dc2626) 20%, transparent)',
            }}
            role="group"
            aria-label="Cambiar vista del catálogo"
          >
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Vista en cuadrícula"
              aria-pressed={viewMode === 'grid'}
              className={`p-1.5 rounded-lg transition cursor-pointer ${
                viewMode === 'grid'
                  ? 'tenant-primary-bg shadow-2xs'
                  : 'text-stone-500 dark:text-zinc-400 hover:text-[var(--tenant-primary)]'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="Vista en lista"
              aria-pressed={viewMode === 'list'}
              className={`p-1.5 rounded-lg transition cursor-pointer ${
                viewMode === 'list'
                  ? 'tenant-primary-bg shadow-2xs'
                  : 'text-stone-500 dark:text-zinc-400 hover:text-[var(--tenant-primary)]'
              }`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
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
                viewMode={viewMode}
              />
            ))}
          </div>
        )}

        {/* BARRA DE PAGINACIÓN RESPONSIVA (Alto Contraste Impeccable) */}
        {totalProducts > 0 && (
          <div className="mt-8 p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-[#141416] border border-stone-300/90 dark:border-zinc-800 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-xs">
            {/* Selector de cantidad por página */}
            <div className="flex items-center gap-2 text-xs w-full sm:w-auto justify-between sm:justify-start">
              <span className="font-bold text-stone-700 dark:text-zinc-300">
                Mostrar:
              </span>
              <div className="flex items-center gap-1 bg-stone-100 dark:bg-zinc-900 p-1 rounded-xl border border-stone-200 dark:border-zinc-800">
                {[12, 24, 48].map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => {
                      setPageSize(size);
                      const el = document.getElementById('catalog-filters-sticky');
                      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className={`px-3 py-1 rounded-lg font-black text-xs transition cursor-pointer ${
                      pageSize === size
                        ? 'tenant-primary-bg text-white shadow-2xs'
                        : 'text-stone-700 dark:text-zinc-300 hover:text-stone-950 dark:hover:text-white hover:bg-stone-200/60 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {size}
                  </button>
                ))}
              </div>
            </div>

            {/* Contador de rango */}
            <div className="text-xs text-stone-700 dark:text-zinc-300 font-semibold text-center">
              Mostrando{' '}
              <span className="font-extrabold text-stone-950 dark:text-white">
                {(currentPage - 1) * pageSize + 1}
              </span>{' '}
              -{' '}
              <span className="font-extrabold text-stone-950 dark:text-white">
                {Math.min(currentPage * pageSize, totalProducts)}
              </span>{' '}
              de{' '}
              <span className="font-extrabold text-stone-950 dark:text-white">{totalProducts}</span> productos
            </div>

            {/* Botones de Navegación de Alto Contraste */}
            <div className="flex items-center gap-2 w-full sm:w-auto justify-center sm:justify-end">
              <button
                type="button"
                onClick={() => {
                  setCurrentPage((p) => Math.max(1, p - 1));
                  const el = document.getElementById('catalog-filters-sticky');
                  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                disabled={currentPage === 1}
                className="h-9 px-3.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-stone-100 dark:hover:bg-zinc-700 text-xs font-extrabold text-stone-950 dark:text-white shadow-2xs disabled:opacity-35 disabled:cursor-not-allowed disabled:bg-stone-100/60 dark:disabled:bg-zinc-900/60 disabled:border-stone-200 dark:disabled:border-zinc-800 transition flex items-center gap-1 cursor-pointer select-none"
              >
                <ChevronLeft className="w-4 h-4 stroke-[2.5]" />
                <span>Anterior</span>
              </button>

              <div className="px-3.5 py-1.5 rounded-xl bg-stone-100 dark:bg-zinc-800 border border-stone-300 dark:border-zinc-700 text-xs font-mono font-black text-stone-950 dark:text-white min-w-[70px] text-center shadow-2xs">
                {currentPage} / {totalPages}
              </div>

              <button
                type="button"
                onClick={() => {
                  setCurrentPage((p) => Math.min(totalPages, p + 1));
                  const el = document.getElementById('catalog-filters-sticky');
                  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                disabled={currentPage === totalPages}
                className="h-9 px-3.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-stone-100 dark:hover:bg-zinc-700 text-xs font-extrabold text-stone-950 dark:text-white shadow-2xs disabled:opacity-35 disabled:cursor-not-allowed disabled:bg-stone-100/60 dark:disabled:bg-zinc-900/60 disabled:border-stone-200 dark:disabled:border-zinc-800 transition flex items-center gap-1 cursor-pointer select-none"
              >
                <span>Siguiente</span>
                <ChevronRight className="w-4 h-4 stroke-[2.5]" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Modal / Bottom-Sheet de Selección de Categoría */}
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
        totalProductsCount={products.length}
        favoritesCount={favoritesCount}
        getProductCountByCategory={getProductCountByCategory}
      />

      {/* Barra Inferior Flotante Móvil de Carrito */}
      <FloatingCartBar
        slug={slug}
        exchangeRate={exchangeRate}
        primaryCurrency={primaryCurrency}
      />
    </div>
  );
}
