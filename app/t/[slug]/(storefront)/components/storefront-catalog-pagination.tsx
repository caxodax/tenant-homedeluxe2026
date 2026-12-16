'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';

interface StorefrontCatalogPaginationProps {
  currentPage: number;
  pageSize: number;
  totalProducts: number;
  totalPages: number;
  onPageSizeChange: (size: number) => void;
  onPageChange: (updater: (prev: number) => number) => void;
  hasMoreCatalog: boolean;
  loadingMoreCatalog: boolean;
  onLoadMoreCatalog: () => void;
}

export function StorefrontCatalogPagination({
  currentPage,
  pageSize,
  totalProducts,
  totalPages,
  onPageSizeChange,
  onPageChange,
  hasMoreCatalog,
  loadingMoreCatalog,
  onLoadMoreCatalog,
}: StorefrontCatalogPaginationProps) {
  if (totalProducts <= 0) return null;

  const scrollToFilters = () => {
    const el = document.getElementById('catalog-filters-sticky');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="mt-8 p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-[#141416] border border-stone-300/90 dark:border-zinc-800 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-xs">
      <div className="flex items-center gap-2 text-xs w-full sm:w-auto justify-between sm:justify-start">
        <span className="font-bold text-stone-700 dark:text-zinc-300">Mostrar:</span>
        <div className="flex items-center gap-1 bg-stone-100 dark:bg-zinc-900 p-1 rounded-xl border border-stone-200 dark:border-zinc-800">
          {[12, 24, 48].map((size) => (
            <button
              key={size}
              type="button"
              onClick={() => {
                onPageSizeChange(size);
                scrollToFilters();
              }}
              className={`min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 px-3 py-1 rounded-lg font-black text-xs transition cursor-pointer ${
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

      <div className="flex items-center gap-2 w-full sm:w-auto justify-center sm:justify-end">
        <button
          type="button"
          onClick={() => {
            onPageChange((p) => Math.max(1, p - 1));
            scrollToFilters();
          }}
          disabled={currentPage === 1}
          className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-stone-100 dark:hover:bg-zinc-700 text-xs font-extrabold text-stone-950 dark:text-white shadow-2xs disabled:opacity-35 disabled:cursor-not-allowed disabled:bg-stone-100/60 dark:disabled:bg-zinc-900/60 disabled:border-stone-200 dark:disabled:border-zinc-800 transition flex items-center gap-1 cursor-pointer select-none"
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
            onPageChange((p) => Math.min(totalPages, p + 1));
            scrollToFilters();
          }}
          disabled={currentPage === totalPages}
          className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-stone-100 dark:hover:bg-zinc-700 text-xs font-extrabold text-stone-950 dark:text-white shadow-2xs disabled:opacity-35 disabled:cursor-not-allowed disabled:bg-stone-100/60 dark:disabled:bg-zinc-900/60 disabled:border-stone-200 dark:disabled:border-zinc-800 transition flex items-center gap-1 cursor-pointer select-none"
        >
          <span>Siguiente</span>
          <ChevronRight className="w-4 h-4 stroke-[2.5]" />
        </button>

        {hasMoreCatalog && (
          <button
            type="button"
            onClick={onLoadMoreCatalog}
            disabled={loadingMoreCatalog}
            className="min-h-11 sm:min-h-9 sm:h-9 px-3.5 rounded-xl tenant-primary-bg text-xs font-extrabold shadow-2xs disabled:opacity-60 transition cursor-pointer"
          >
            {loadingMoreCatalog ? 'Cargando...' : 'Cargar más catálogo'}
          </button>
        )}
      </div>
    </div>
  );
}
