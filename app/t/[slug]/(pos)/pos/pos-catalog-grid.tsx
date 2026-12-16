'use client';

import { memo, useMemo } from 'react';
import { Search, Plus, CheckCircle2, Package, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { buildResponsiveMediaSrcSet } from '@/lib/media/responsive-image';
import { getCurrencySymbol } from '@/lib/utils';
import type { Product } from './pos-types';

interface PosProductCardProps {
  product: Product;
  qtyInTicket: number;
  isDaily86: boolean;
  currencySymbol: string;
  secondaryCurrency?: string | null;
  effectiveRate: number;
  taxEnabled: boolean;
  taxRatePercent: number;
  pricesIncludeTax: boolean;
  onSelectProduct: (product: Product, stock: number) => void;
  onQuickAdd: (product: Product) => void;
}

export const PosProductCard = memo(function PosProductCard({
  product,
  qtyInTicket,
  isDaily86,
  currencySymbol,
  secondaryCurrency = null,
  effectiveRate,
  taxEnabled,
  taxRatePercent,
  pricesIncludeTax,
  onSelectProduct,
  onQuickAdd,
}: PosProductCardProps) {
  const price = Math.max(0, parseFloat(product.price_usd || '0'));
  const stock = Math.max(0, parseFloat(product.current_stock || '0'));
  const isOutOfStock = stock <= 0;
  const isLow = !isOutOfStock && stock <= parseFloat(product.min_stock_alert || '5');
  const inTicket = qtyInTicket > 0;
  const isMaxInTicket = !isOutOfStock && qtyInTicket >= stock;
  const taxRate = taxRatePercent / 100;
  const isExempt = Boolean(product.is_tax_exempt);
  const hasSecondary = Boolean(secondaryCurrency && effectiveRate > 0);
  const secSym = secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';

  let cardTaxUsd = 0;
  if (taxEnabled && !isExempt && taxRate > 0) {
    cardTaxUsd = pricesIncludeTax ? price - price / (1 + taxRate) : price * taxRate;
  }
  const cardTaxSec = hasSecondary ? cardTaxUsd * effectiveRate : 0;

  return (
    <div
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelectProduct(product, stock);
        }
      }}
      onClick={() => onSelectProduct(product, stock)}
      className={`flex flex-col justify-between text-left p-3 sm:p-3.5 rounded-2xl bg-white dark:bg-[#121214] border transition-all group active:scale-[0.98] select-none ${
        isOutOfStock || isDaily86
          ? 'opacity-60 grayscale-[40%] border-rose-300 dark:border-rose-900/60 cursor-not-allowed'
          : inTicket
            ? 'border-lime-500 ring-1 ring-lime-500/30 shadow-sm cursor-pointer'
            : 'border-slate-200 dark:border-zinc-800/80 hover:border-lime-500/50 hover:shadow-md dark:hover:border-lime-500/40 cursor-pointer'
      }`}
    >
      <div>
        <div className="w-full aspect-square rounded-xl bg-slate-100 dark:bg-zinc-800/60 overflow-hidden mb-2.5 flex items-center justify-center relative">
          {isOutOfStock ? (
            <span className="absolute top-2 left-2 z-10 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-rose-600 text-white shadow-xs">
              AGOTADO
            </span>
          ) : isDaily86 ? (
            <span className="absolute top-2 left-2 z-10 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-rose-600 text-white shadow-xs">
              AGOTADO (86)
            </span>
          ) : null}
          {product.image_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={product.image_url}
              srcSet={buildResponsiveMediaSrcSet(product.image_url, [256, 384, 640])}
              sizes="(max-width: 640px) 45vw, 220px"
              alt={product.name}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
              loading="lazy"
              decoding="async"
            />
          ) : (
            <Package className="w-8 h-8 text-slate-400 dark:text-zinc-600" />
          )}
          {inTicket && (
            <span className="absolute top-2 left-2 text-xs font-mono font-black px-2 py-0.5 rounded-md bg-lime-500 text-black shadow-xs">
              ×{qtyInTicket}
            </span>
          )}
          <span
            className={`absolute top-2 right-2 text-[10px] sm:text-[11px] font-mono font-bold px-2 py-0.5 rounded-md shadow-xs backdrop-blur-xs ${
              isOutOfStock
                ? 'bg-rose-600 text-white'
                : isLow
                  ? 'bg-amber-600 text-white'
                  : 'tenant-secondary-surface opacity-90'
            }`}
          >
            {stock} uds
          </span>
        </div>

        <div className="flex items-center justify-between mb-1">
          <span className="text-[10px] sm:text-[11px] font-mono font-bold uppercase text-slate-500 dark:text-zinc-400 truncate">
            {product.sku || 'SKU'}
          </span>
        </div>
        <h3 className="text-xs sm:text-sm font-extrabold text-slate-950 dark:text-white line-clamp-2 leading-snug group-hover:text-lime-700 dark:group-hover:text-lime-400 transition-colors">
          {product.name}
        </h3>
      </div>

      <div className="mt-2.5 pt-2 border-t border-slate-200/70 dark:border-zinc-800/60 flex items-end justify-between gap-1.5">
        <div className="min-w-0 flex-1">
          <p className="text-sm sm:text-base font-black font-mono text-slate-950 dark:text-white leading-none">
            {currencySymbol}
            {price.toFixed(2)}
          </p>
          {hasSecondary && (
            <p className="text-[11px] font-mono font-bold text-lime-700 dark:text-lime-400 mt-0.5 truncate">
              {secSym} {(price * effectiveRate).toFixed(2)}
            </p>
          )}
          {taxEnabled &&
            (isExempt ? (
              <span className="inline-block text-[9px] font-mono font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded mt-0.5">
                Exento IVA
              </span>
            ) : (
              <span className="block text-[9px] font-mono text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                {pricesIncludeTax
                  ? `IVA inc. ${currencySymbol}${cardTaxUsd.toFixed(2)}`
                  : `+IVA ${currencySymbol}${cardTaxUsd.toFixed(2)}`}
                {hasSecondary ? ` · ${secSym} ${cardTaxSec.toFixed(2)}` : ''}
              </span>
            ))}
        </div>
        {isOutOfStock ? (
          <button
            type="button"
            disabled
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-xl bg-slate-100 dark:bg-zinc-800 text-slate-400 dark:text-zinc-600 flex items-center justify-center cursor-not-allowed shrink-0"
            title="Sin existencias"
            aria-label={`Sin existencias de ${product.name}`}
          >
            <Plus className="w-4 h-4" />
          </button>
        ) : isMaxInTicket ? (
          <button
            type="button"
            disabled
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 flex items-center justify-center cursor-not-allowed shrink-0"
            title={`Tope alcanzado en ticket (${stock} uds)`}
            aria-label={`Tope alcanzado en ticket para ${product.name}`}
          >
            <CheckCircle2 className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onQuickAdd(product);
              toast.success(`+1 ${product.name}`, { duration: 1000 });
            }}
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-xl bg-lime-500/15 text-lime-700 dark:text-lime-400 hover:bg-lime-500 hover:text-black flex items-center justify-center transition-all active:scale-90 shrink-0"
            title="Añadir 1 rápido al ticket"
            aria-label={`Añadir 1 ${product.name} al ticket`}
          >
            <Plus className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
});

interface PosCatalogGridProps {
  loading: boolean;
  businessName: string;
  products: Product[];
  filteredProducts: Product[];
  availableCategories: Array<{ id: string; name: string }>;
  searchQuery: string;
  selectedCategory: string;
  ticketQtyByProductId: Map<string, number>;
  daily86Set: Set<string>;
  currencySymbol: string;
  secondaryCurrency?: string | null;
  effectiveRate: number;
  taxEnabled: boolean;
  taxRatePercent: number;
  pricesIncludeTax: boolean;
  onSearchChange: (q: string) => void;
  onSearchEnter: () => void;
  onCategoryChange: (catId: string) => void;
  onSelectProduct: (product: Product, stock: number) => void;
  onQuickAdd: (product: Product) => void;
}

export const PosCatalogGrid = memo(function PosCatalogGrid({
  loading,
  businessName,
  products,
  filteredProducts,
  availableCategories,
  searchQuery,
  selectedCategory,
  ticketQtyByProductId,
  daily86Set,
  currencySymbol,
  secondaryCurrency = null,
  effectiveRate,
  taxEnabled,
  taxRatePercent,
  pricesIncludeTax,
  onSearchChange,
  onSearchEnter,
  onCategoryChange,
  onSelectProduct,
  onQuickAdd,
}: PosCatalogGridProps) {
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of products) {
      if (p.category_id) {
        counts.set(p.category_id, (counts.get(p.category_id) || 0) + 1);
      }
    }
    return counts;
  }, [products]);

  return (
    <section className="lg:col-span-7 xl:col-span-8 flex flex-col gap-4">
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-2xl p-2.5 sm:p-3 shadow-xs">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 dark:text-zinc-400" />
          <input
            aria-label="Buscar producto por nombre, marca, SKU o código de barras"
            type="text"
            placeholder="Buscar por producto, marca, SKU o código de barras (Enter para agregar)..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onSearchEnter();
              }
            }}
            className="w-full min-h-11 sm:min-h-0 pl-10 pr-4 py-2 sm:py-2.5 bg-slate-50 dark:bg-zinc-900/80 border border-slate-300 dark:border-zinc-800 rounded-xl text-base sm:text-sm font-medium text-slate-950 dark:text-white placeholder:text-slate-500 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500 select-text"
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="relative flex-1 sm:w-56">
            <select
              aria-label="Filtrar catálogo por categoría"
              value={selectedCategory}
              onChange={(e) => onCategoryChange(e.target.value)}
              className="w-full min-h-11 sm:min-h-0 py-2 sm:py-2.5 pl-3 pr-8 bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 rounded-xl text-base sm:text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500 appearance-none cursor-pointer truncate"
            >
              <option value="ALL">Todas las Categorías ({products.length})</option>
              {availableCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({categoryCounts.get(c.id) || 0})
                </option>
              ))}
            </select>
            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-500 dark:text-zinc-400">
              <ChevronDown className="w-4 h-4" />
            </div>
          </div>

          <span className="text-xs font-bold tenant-secondary-badge border font-mono px-3 py-2 sm:py-2.5 rounded-xl shrink-0">
            {filteredProducts.length} {filteredProducts.length === 1 ? 'prod.' : 'prods.'}
          </span>
        </div>
      </div>

      {loading ? (
        <div className="flex-1 flex items-center justify-center p-12 bg-white dark:bg-[#121214] rounded-2xl border border-slate-200 dark:border-zinc-800">
          <div className="text-center space-y-2">
            <div className="w-8 h-8 border-2 border-lime-500 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">
              Cargando catálogo de {businessName}...
            </p>
          </div>
        </div>
      ) : filteredProducts.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-12 bg-white dark:bg-[#121214] rounded-2xl border border-slate-200 dark:border-zinc-800 text-center">
          <Package className="w-10 h-10 text-slate-400 dark:text-zinc-600 mb-2" />
          <p className="text-base font-bold text-slate-800 dark:text-zinc-200">
            No se encontraron productos
          </p>
          <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
            Prueba con otro término de búsqueda.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-3.5 lg:overflow-y-auto lg:max-h-[calc(100dvh-14.5rem)] lg:pr-1">
          {filteredProducts.map((product) => (
            <PosProductCard
              key={product.id}
              product={product}
              qtyInTicket={ticketQtyByProductId.get(product.id) || 0}
              isDaily86={daily86Set.has(product.id)}
              currencySymbol={currencySymbol}
              secondaryCurrency={secondaryCurrency}
              effectiveRate={effectiveRate}
              taxEnabled={taxEnabled}
              taxRatePercent={taxRatePercent}
              pricesIncludeTax={pricesIncludeTax}
              onSelectProduct={onSelectProduct}
              onQuickAdd={onQuickAdd}
            />
          ))}
        </div>
      )}
    </section>
  );
});
