'use client';

import {
  ArrowUpDown,
  ChevronDown,
  Heart,
  LayoutGrid,
  List,
  MapPin,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';

export interface StorefrontFilterStoreOption {
  id: string;
  name: string;
}

export interface StorefrontFilterCategory {
  id: string;
  name: string;
}

export type StorefrontSortOption = 'default' | 'price_asc' | 'price_desc' | 'name_asc';

interface StorefrontCatalogFiltersProps {
  stores: StorefrontFilterStoreOption[];
  selectedStoreId: string;
  onSelectStore: (storeId: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  businessName: string;
  selectedCategory: string;
  onSelectCategory: (catName: string) => void;
  onOpenCategoryModal: () => void;
  sortBy: StorefrontSortOption;
  onSortChange: (sort: StorefrontSortOption) => void;
  inStockOnly: boolean;
  onToggleInStock: () => void;
  isFavoritesOnly: boolean;
  onToggleFavorites: () => void;
  favoritesCount: number;
  categories: StorefrontFilterCategory[];
  totalProducts: number;
  onResetFilters: () => void;
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
}

export function StorefrontCatalogFilters({
  stores,
  selectedStoreId,
  onSelectStore,
  searchQuery,
  onSearchChange,
  businessName,
  selectedCategory,
  onSelectCategory,
  onOpenCategoryModal,
  sortBy,
  onSortChange,
  inStockOnly,
  onToggleInStock,
  isFavoritesOnly,
  onToggleFavorites,
  favoritesCount,
  categories,
  totalProducts,
  onResetFilters,
  viewMode,
  onViewModeChange,
}: StorefrontCatalogFiltersProps) {
  return (
    <>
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
            aria-label="Seleccionar sucursal"
            value={selectedStoreId}
            onChange={(e) => onSelectStore(e.target.value)}
            className="min-h-11 sm:min-h-0 text-base sm:text-xs bg-[var(--tenant-card-bg,#ffffff)] dark:bg-zinc-900 rounded-md px-1 font-bold text-stone-900 dark:text-zinc-100 focus:outline-none cursor-pointer truncate max-w-[220px] sm:max-w-xs"
          >
            {stores.map((st) => (
              <option key={st.id} value={st.id} className="bg-white dark:bg-zinc-900">
                {st.name}
              </option>
            ))}
          </select>
        </div>
      )}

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
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={`Buscar en ${businessName}...`}
          className="w-full h-12 pl-12 pr-11 rounded-full border text-stone-900 dark:text-white placeholder:text-stone-500/80 dark:placeholder:text-zinc-400 text-base sm:text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[var(--tenant-primary)]/25 focus:border-[var(--tenant-primary)] transition-all bg-[color-mix(in_srgb,var(--tenant-primary)_7%,var(--tenant-card-bg))] border-[color-mix(in_srgb,var(--tenant-primary)_22%,transparent)] hover:border-[color-mix(in_srgb,var(--tenant-primary)_40%,transparent)] focus:bg-[var(--tenant-card-bg)]"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange('')}
            aria-label="Limpiar búsqueda"
            className="absolute right-0.5 sm:right-2.5 top-1/2 -translate-y-1/2 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 sm:w-7 sm:h-7 rounded-full flex items-center justify-center cursor-pointer transition hover:brightness-95"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--tenant-primary, #dc2626) 16%, transparent)',
              color: 'var(--tenant-primary, #dc2626)',
            }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          type="button"
          onClick={onOpenCategoryModal}
          className={`min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer active:scale-[0.98] ${
            selectedCategory !== 'all'
              ? 'tenant-primary-bg border-transparent shadow-xs'
              : 'bg-[var(--tenant-card-bg)] border-[color-mix(in_srgb,var(--tenant-primary)_22%,transparent)] text-stone-800 dark:text-zinc-200 hover:border-[var(--tenant-primary)] hover:text-[var(--tenant-primary)]'
          }`}
        >
          <SlidersHorizontal className={`w-3.5 h-3.5 ${selectedCategory === 'all' ? 'tenant-primary-text' : ''}`} />
          <span>{selectedCategory === 'all' ? 'Categorías' : selectedCategory}</span>
          <ChevronDown className="w-3.5 h-3.5 opacity-75" />
        </button>

        <div className="relative shrink-0">
          <ArrowUpDown
            className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${
              sortBy !== 'default' ? 'text-[var(--tenant-contrast)]' : 'tenant-primary-text'
            }`}
          />
          <select
            aria-label="Ordenar productos"
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as StorefrontSortOption)}
            className={`min-h-11 sm:min-h-0 sm:h-9 pl-8 pr-7 rounded-full border text-base sm:text-xs font-bold appearance-none cursor-pointer focus:outline-none transition ${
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

        <button
          type="button"
          onClick={onToggleInStock}
          className={`min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer active:scale-[0.98] ${
            inStockOnly
              ? 'tenant-secondary-surface border-transparent shadow-xs'
              : 'bg-[var(--tenant-card-bg)] border-[color-mix(in_srgb,var(--tenant-primary)_22%,transparent)] text-stone-700 dark:text-zinc-300 hover:border-[var(--tenant-primary)] hover:text-[var(--tenant-primary)]'
          }`}
        >
          <span>En stock</span>
        </button>

        <button
          type="button"
          onClick={onToggleFavorites}
          className={`min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer active:scale-[0.98] ${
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

        {categories.slice(0, 8).map((cat) => {
          const active = selectedCategory === cat.name && !isFavoritesOnly;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => onSelectCategory(active ? 'all' : cat.name)}
              className={`min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-full border text-xs font-bold shrink-0 transition cursor-pointer active:scale-[0.98] ${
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

      <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
        <div className="flex items-center gap-2 text-stone-500 dark:text-zinc-400 font-semibold">
          <span>
            <strong className="font-extrabold tenant-brand-heading">{totalProducts}</strong>{' '}
            {totalProducts === 1 ? 'resultado' : 'resultados'}
          </span>
          {(selectedCategory !== 'all' || isFavoritesOnly || inStockOnly || sortBy !== 'default' || searchQuery) && (
            <button
              type="button"
              onClick={onResetFilters}
              className="min-h-11 sm:min-h-0 px-2 inline-flex items-center text-[11px] font-bold tenant-primary-text hover:underline cursor-pointer"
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
            onClick={() => onViewModeChange('grid')}
            aria-label="Vista en cuadrícula"
            aria-pressed={viewMode === 'grid'}
            className={`min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 p-1.5 rounded-lg inline-flex items-center justify-center transition cursor-pointer ${
              viewMode === 'grid'
                ? 'tenant-primary-bg shadow-2xs'
                : 'text-stone-500 dark:text-zinc-400 hover:text-[var(--tenant-primary)]'
            }`}
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange('list')}
            aria-label="Vista en lista"
            aria-pressed={viewMode === 'list'}
            className={`min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 p-1.5 rounded-lg inline-flex items-center justify-center transition cursor-pointer ${
              viewMode === 'list'
                ? 'tenant-primary-bg shadow-2xs'
                : 'text-stone-500 dark:text-zinc-400 hover:text-[var(--tenant-primary)]'
            }`}
          >
            <List className="w-4 h-4" />
          </button>
        </div>
      </div>
    </>
  );
}
