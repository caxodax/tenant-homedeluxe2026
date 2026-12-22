'use client';

import { memo, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Package,
  Image as ImageIcon,
  RotateCcw,
  Edit2,
  Power,
  ShieldAlert,
  Trash2,
  Tag,
  Plus,
  Minus,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn, getCurrencySymbol } from '@/lib/utils';
import { buildResponsiveMediaSrcSet } from '@/lib/media/responsive-image';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableHeader,
  TableMobileSortBar,
  TableSortHeader,
  TableSelectionBar,
} from '@/components/ui/table';
import {
  downloadRowsCsv,
  pruneSelectedIds,
  toggleAllRowIds,
  toggleRowId,
  type SortState,
} from '@/lib/ui/table-helpers';
import { InventoryGridCard } from './inventory-grid-card';
import type { Product } from './inventory-types';

export { InventoryCatalogControls, InventoryPagination } from './inventory-catalog-controls';

export type InvSortKey = 'name' | 'category' | 'price' | 'stock' | 'status';

interface ItemCallbacks {
  slug: string;
  exchangeRate: number;
  currencySymbol: string;
  secondaryCurrency?: string | null;
  secondarySymbol?: string;
  showSecondary?: boolean;
  adjustingId?: string | null;
  onQuickStockAdjust?: (prod: Product, delta: -1 | 1) => void;
  openEditModal: (prod: Product) => void;
  handleToggleActive: (prod: Product) => void;
  handleRestoreProduct: (prod: Product) => void;
  onStockOps: (prod: Product) => void;
  onDelete: (prod: Product) => void;
}

const InventoryMobileCard = memo(function InventoryMobileCard({
  prod,
  slug,
  exchangeRate,
  currencySymbol,
  secondarySymbol = '',
  showSecondary = false,
  adjustingId,
  onQuickStockAdjust,
  openEditModal,
  handleToggleActive,
  handleRestoreProduct,
  onStockOps,
  onDelete,
}: ItemCallbacks & { prod: Product }) {
  const canQuickStock =
    !prod.deleted_at && !prod.is_batch_tracked && (!prod.variants || prod.variants.length === 0);
  const priceNum =
    typeof prod.price_usd === 'number' ? prod.price_usd : parseFloat(prod.price_usd || '0');
  const priceVes = exchangeRate > 0 ? priceNum * exchangeRate : 0;
  const stockNum = Number(prod.current_stock || 0);
  const isArchived = !!prod.deleted_at;

  return (
    <div
      className={cn(
        'p-4 rounded-2xl bg-white dark:bg-[#121214] border border-stone-200/80 dark:border-zinc-800/80 shadow-xs space-y-3',
        isArchived && 'opacity-70 bg-rose-50/10'
      )}
    >
      <div className="flex items-start gap-3">
        <div className="w-14 h-14 rounded-xl bg-stone-100 dark:bg-zinc-800/60 border border-stone-200 dark:border-zinc-700/60 flex items-center justify-center shrink-0 overflow-hidden">
          {prod.image_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={prod.image_url} alt={prod.name} loading="lazy" decoding="async" srcSet={buildResponsiveMediaSrcSet(prod.image_url, [256, 384, 640])} sizes="80px" className="w-full h-full object-cover" />
          ) : (
            <ImageIcon className="w-5 h-5 text-stone-400 dark:text-zinc-500" />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            {isArchived ? (
              <p className="font-bold text-sm leading-tight truncate line-through text-stone-500">
                {prod.name}
              </p>
            ) : (
              <Link
                href={`/t/${slug}/admin/inventory/${prod.id}`}
                className="font-bold text-sm leading-tight truncate text-stone-950 dark:text-white hover:underline"
              >
                {prod.name}
              </Link>
            )}
            <span
              className={cn(
                'px-2 py-0.5 rounded-full text-[10px] font-black uppercase shrink-0',
                isArchived
                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                  : prod.is_active
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : 'bg-stone-500/15 text-stone-700 dark:text-zinc-400'
              )}
            >
              {isArchived ? 'ARCHIVADO' : prod.is_active ? 'ACTIVO' : 'INACTIVO'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-mono text-stone-500 dark:text-zinc-400">
            {prod.category_name && (
              <span className="text-rose-600 dark:text-rose-400 font-bold">
                🏷️ {prod.category_name}
              </span>
            )}
            {prod.sku && <span>SKU: {prod.sku}</span>}
          </div>

          <p className="text-sm font-black font-mono text-stone-950 dark:text-white">
            {currencySymbol}
            {priceNum.toFixed(2)}{' '}
            {showSecondary && priceVes > 0 && (
              <span className="text-xs font-bold text-stone-500 dark:text-zinc-400 font-mono">
                ({secondarySymbol} {priceVes.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
              </span>
            )}
          </p>
        </div>
      </div>

      <div className="flex flex-col pt-2 border-t border-stone-100 dark:border-zinc-800/80 gap-2">
        <div className="flex flex-wrap items-center gap-1.5 font-mono">
          <span className="text-[11px] text-stone-500 font-sans">Stock:</span>
          <span
            className={cn(
              'px-2.5 py-0.5 rounded-md font-extrabold text-xs',
              stockNum === 0
                ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 border border-rose-200 dark:border-rose-900/40'
                : stockNum <= prod.min_stock_alert
                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 border border-amber-200 dark:border-amber-900/40'
                : 'bg-stone-100 dark:bg-zinc-800 text-stone-800 dark:text-zinc-200 border border-stone-200/60 dark:border-zinc-700/60'
            )}
          >
            {stockNum} uds.
          </span>
          {canQuickStock && onQuickStockAdjust && (
            <div className="inline-flex items-center gap-1 ml-1">
              <button
                type="button"
                disabled={adjustingId === prod.id || stockNum <= 0}
                onClick={() => onQuickStockAdjust(prod, -1)}
                aria-label={`Disminuir stock de ${prod.name}`}
                className="min-w-11 min-h-11 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-40 inline-flex items-center justify-center text-stone-700 dark:text-zinc-200 cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={adjustingId === prod.id}
                onClick={() => onQuickStockAdjust(prod, 1)}
                aria-label={`Aumentar stock de ${prod.name}`}
                className="min-w-11 min-h-11 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-40 inline-flex items-center justify-center text-stone-700 dark:text-zinc-200 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {Number(prod.in_transit_quantity || 0) > 0 && (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-500/10 text-sky-600">
              Tránsito: {Number(prod.in_transit_quantity)}
            </span>
          )}
          {Number(prod.quarantine_quantity || 0) > 0 && (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-600">
              Cuar.: {Number(prod.quarantine_quantity)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 w-full pt-1">
          {isArchived ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => handleRestoreProduct(prod)}
              className="min-h-11 px-3 rounded-xl text-xs font-bold text-emerald-600"
            >
              Restaurar
            </Button>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openEditModal(prod)}
                className="min-h-11 px-3 rounded-xl text-xs font-bold cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5 mr-1 text-stone-500" />
                Editar
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => handleToggleActive(prod)}
                className="min-h-11 px-3 rounded-xl text-xs font-semibold text-stone-700 dark:text-zinc-300 cursor-pointer"
                title={prod.is_active ? 'Pausar visibilidad' : 'Reactivar en vitrina'}
              >
                <Power className="w-3.5 h-3.5 mr-1" />
                {prod.is_active ? 'Pausar' : 'Activar'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onStockOps(prod)}
                className="min-h-11 px-3 rounded-xl text-xs font-semibold text-amber-600 cursor-pointer"
                title="Cuarentena / Merma"
              >
                <ShieldAlert className="w-3.5 h-3.5 mr-1" />
                Cuarentena
              </Button>
              <button
                type="button"
                onClick={() => onDelete(prod)}
                className="ml-auto min-h-11 min-w-11 rounded-xl border border-rose-200 dark:border-rose-900/50 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 flex items-center justify-center cursor-pointer"
                title="Mover a papelera"
                aria-label={`Mover ${prod.name} a papelera`}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
});

const InventoryDesktopRow = memo(function InventoryDesktopRow({
  prod,
  slug,
  exchangeRate,
  currencySymbol,
  secondarySymbol = '',
  showSecondary = false,
  selected,
  onToggleSelect,
  openEditModal,
  handleToggleActive,
  handleRestoreProduct,
  onStockOps,
  onDelete,
}: ItemCallbacks & {
  prod: Product;
  selected: boolean;
  onToggleSelect: (id: string) => void;
}) {
  const priceNum =
    typeof prod.price_usd === 'number' ? prod.price_usd : parseFloat(prod.price_usd || '0');
  const priceVes = exchangeRate > 0 ? priceNum * exchangeRate : 0;
  const stockNum = Number(prod.current_stock || 0);
  const isArchived = !!prod.deleted_at;

  return (
    <tr
      className={cn(
        'hover:bg-stone-50/60 dark:hover:bg-zinc-900/40 transition-colors',
        selected && 'bg-emerald-50/40 dark:bg-emerald-950/20',
        isArchived
          ? 'bg-rose-50/20 dark:bg-rose-950/10'
          : !prod.is_active
          ? 'bg-stone-50/60 dark:bg-zinc-900/30 opacity-75'
          : ''
      )}
    >
<<<<<<< ours
      <td className="w-10 py-3 px-3">
        <input
          type="checkbox"
          aria-label={`Seleccionar ${prod.name}`}
          checked={selected}
          onChange={() => onToggleSelect(prod.id)}
          className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-emerald-600 cursor-pointer"
        />
=======
      <td className="w-11 py-1.5 px-2">
        <label className="inline-flex min-h-11 min-w-11 items-center justify-center cursor-pointer">
          <input
            type="checkbox"
            aria-label={`Seleccionar ${prod.name}`}
            checked={selected}
            onChange={() => onToggleSelect(prod.id)}
            className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-emerald-600 cursor-pointer"
          />
        </label>
>>>>>>> theirs
      </td>
      <td className="py-3 px-4">
        <div className="w-10 h-10 rounded-xl bg-stone-100 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 overflow-hidden flex items-center justify-center shrink-0">
          {prod.image_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={prod.image_url} alt={prod.name} loading="lazy" decoding="async" srcSet={buildResponsiveMediaSrcSet(prod.image_url, [256, 384, 640])} sizes="80px" className="w-full h-full object-cover" />
          ) : (
            <ImageIcon className="w-4 h-4 text-stone-400 dark:text-zinc-600" />
          )}
        </div>
      </td>

      <td className="py-3 px-4">
        <div className="space-y-0.5">
          {isArchived ? (
            <p className="font-bold text-sm leading-snug text-stone-500 dark:text-zinc-400 line-through">
              {prod.name}
            </p>
          ) : (
            <Link
              href={`/t/${slug}/admin/inventory/${prod.id}`}
              className="font-bold text-sm leading-snug text-stone-900 dark:text-white hover:underline inline-block"
            >
              {prod.name}
            </Link>
          )}
          <div className="flex items-center gap-2 text-[11px] text-stone-500 dark:text-zinc-400 font-mono">
            {prod.sku && <span>SKU: {prod.sku}</span>}
            {prod.sku && prod.barcode && <span>·</span>}
            {prod.barcode && <span>Barra: {prod.barcode}</span>}
            {!prod.sku && !prod.barcode && <span className="italic">Sin código</span>}
          </div>
        </div>
      </td>

      <td className="py-3 px-4">
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border border-rose-200 dark:border-rose-950/60 bg-rose-50/60 dark:bg-rose-950/20 text-rose-700 dark:text-rose-400">
          <Tag className="w-3 h-3" />
          {prod.category_name || 'Sin categoría'}
        </span>
      </td>

      <td className="py-3 px-4 font-mono font-black text-sm text-stone-900 dark:text-white">
        {currencySymbol}
        {priceNum.toFixed(2)}
      </td>

      {showSecondary && (
        <td className="py-3 px-4 font-mono text-xs font-bold text-stone-700 dark:text-zinc-300">
          {priceVes > 0 ? (
            <>
              {secondarySymbol} {priceVes.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </>
          ) : (
            '—'
          )}
        </td>
      )}

      <td className="py-3 px-4 text-center">
        <div className="flex flex-col items-center gap-1">
          <span
            className={cn(
              'inline-flex items-center justify-center px-2.5 py-1 rounded-lg font-mono font-extrabold text-xs',
              stockNum === 0
                ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/40'
                : stockNum <= prod.min_stock_alert
                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-900/40'
                : 'bg-stone-100 dark:bg-zinc-800 text-stone-900 dark:text-zinc-100 border border-stone-200/60 dark:border-zinc-700/60'
            )}
          >
            {stockNum} uds.
          </span>
          {(Number(prod.in_transit_quantity || 0) > 0 ||
            Number(prod.quarantine_quantity || 0) > 0) && (
            <div className="flex items-center gap-1 text-[10px] font-mono">
              {Number(prod.in_transit_quantity || 0) > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-600 font-bold">
                  Tr: {Number(prod.in_transit_quantity)}
                </span>
              )}
              {Number(prod.quarantine_quantity || 0) > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 font-bold">
                  Cu: {Number(prod.quarantine_quantity)}
                </span>
              )}
            </div>
          )}
        </div>
      </td>

      <td className="py-3 px-4 text-center">
        {isArchived ? (
          <Badge
            variant="outline"
            className="text-[10px] text-rose-600 border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 uppercase font-bold"
          >
            Papelera
          </Badge>
        ) : prod.is_active ? (
          <Badge
            variant="outline"
            className="text-[10px] text-emerald-600 border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 uppercase font-bold"
          >
            Activo
          </Badge>
        ) : (
          <Badge
            variant="outline"
            className="text-[10px] text-amber-600 border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 uppercase font-bold"
          >
            Pausado
          </Badge>
        )}
      </td>

      <td className="py-3 px-4 text-right">
        <div className="flex items-center justify-end gap-1.5">
          {isArchived ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleRestoreProduct(prod)}
              className="h-7.5 px-2.5 text-xs border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg font-bold cursor-pointer transition flex items-center gap-1"
              title="Restaurar al catálogo activo"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restaurar</span>
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onStockOps(prod)}
                className="h-7.5 px-2 text-xs text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-lg cursor-pointer"
                title="Cuarentena 3D / Merma"
                aria-label="Cuarentena 3D / Merma"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => openEditModal(prod)}
                className="h-7.5 px-2 text-xs text-stone-700 dark:text-zinc-300 hover:bg-stone-200/60 dark:hover:bg-zinc-800 rounded-lg font-medium cursor-pointer"
                title="Editar producto"
              >
                <Edit2 className="w-3.5 h-3.5 mr-1 text-stone-500" />
                Editar
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => handleToggleActive(prod)}
                className="h-7.5 px-2 text-xs text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-white rounded-lg cursor-pointer"
                title={prod.is_active ? 'Pausar visibilidad' : 'Reactivar en vitrina'}
                aria-label={prod.is_active ? 'Pausar visibilidad' : 'Reactivar en vitrina'}
              >
                <Power className="w-3.5 h-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onDelete(prod)}
                className="h-7.5 px-2 text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg cursor-pointer"
                title="Mover a la papelera (soft-delete)"
                aria-label="Mover a la papelera"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
});

export function InventoryProductList({
  slug,
  selectedStoreId = '',
  paginatedProducts,
  filteredCount,
  searchQuery,
  activeTab,
  viewMode,
  primaryCurrency,
  secondaryCurrency = null,
  currencySymbol,
  exchangeRate,
  sort,
  onSort,
  onStockAdjusted,
  openEditModal,
  handleToggleActive,
  handleRestoreProduct,
  onStockOps,
  onDelete,
}: Omit<ItemCallbacks, 'adjustingId' | 'onQuickStockAdjust'> & {
  selectedStoreId?: string;
  paginatedProducts: Product[];
  filteredCount: number;
  searchQuery: string;
  activeTab: 'active' | 'archived';
  viewMode: 'list' | 'grid';
  primaryCurrency: string;
  sort: SortState<InvSortKey>;
  onSort: (key: InvSortKey) => void;
  onStockAdjusted?: (productId: string, nextStock: number) => void;
}) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [adjustingId, setAdjustingId] = useState<string | null>(null);
  const sortedProducts = paginatedProducts;
  const showSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency && exchangeRate > 0);
  const secondarySymbol = secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';

  const handleQuickStockAdjust = async (prod: Product, delta: -1 | 1) => {
    const current = Math.max(0, Number(prod.current_stock || 0));
    const nextStock = Math.max(0, current + delta);
    if (nextStock === current || adjustingId === prod.id) return;
    setAdjustingId(prod.id);
    try {
      const res = await fetch(`/api/admin/${slug}/products/${prod.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_stock: nextStock, store_id: selectedStoreId || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo ajustar el stock');
      onStockAdjusted?.(prod.id, nextStock);
      toast.success(`${prod.name}: stock en ${nextStock} uds.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error ajustando stock');
    } finally {
      setAdjustingId(null);
    }
  };

  useEffect(() => {
    const id = window.setTimeout(() => {
      setSelectedIds((prev) => pruneSelectedIds(prev, paginatedProducts.map((p) => p.id)));
    }, 0);
    return () => window.clearTimeout(id);
  }, [paginatedProducts]);

  const visibleIds = sortedProducts.map((p) => p.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  return (
    <>
      <TableMobileSortBar
        options={[
          { value: 'name' as InvSortKey, label: 'Nombre' },
          { value: 'stock' as InvSortKey, label: 'Stock' },
          { value: 'price' as InvSortKey, label: 'Precio' },
          { value: 'category' as InvSortKey, label: 'Categoría' },
          { value: 'status' as InvSortKey, label: 'Estado' },
        ]}
        sort={sort}
        onSort={(k) => onSort(k)}
      />

      <div className="lg:hidden space-y-3">
        {sortedProducts.length === 0 ? (
          <div className="py-12 text-center text-stone-500 dark:text-zinc-400 bg-white dark:bg-[#121214] rounded-2xl border border-stone-200/80 dark:border-zinc-800 p-6">
            <Package className="w-8 h-8 text-stone-300 dark:text-zinc-600 mx-auto mb-2" />
            <p className="font-bold text-sm text-stone-700 dark:text-zinc-300">
              {searchQuery ? 'Sin productos coincidentes con la búsqueda' : 'No hay productos en esta sección'}
            </p>
          </div>
        ) : (
          sortedProducts.map((prod) => (
            <InventoryMobileCard
              key={prod.id}
              prod={prod}
              slug={slug}
              exchangeRate={exchangeRate}
              currencySymbol={currencySymbol}
              secondarySymbol={secondarySymbol}
              showSecondary={showSecondary}
              adjustingId={adjustingId}
              onQuickStockAdjust={handleQuickStockAdjust}
              openEditModal={openEditModal}
              handleToggleActive={handleToggleActive}
              handleRestoreProduct={handleRestoreProduct}
              onStockOps={onStockOps}
              onDelete={onDelete}
            />
          ))
        )}
      </div>

      <div className="hidden lg:block space-y-4">
        {viewMode === 'list' && (
          <>
            <TableSelectionBar
              selectedCount={selectedIds.size}
              onClear={() => setSelectedIds(new Set())}
              onExportCsv={() => {
                const chosen = sortedProducts.filter((p) => selectedIds.has(p.id));
                downloadRowsCsv(
                  'inventario-seleccionado.csv',
                  ['Nombre', 'SKU', 'Barra', 'Categoría', `Precio (${primaryCurrency})`, 'Stock', 'Estado'],
                  chosen.map((p) => [
                    p.name,
                    p.sku || '',
                    p.barcode || '',
                    p.category_name || 'Sin categoría',
                    Number(p.price_usd || 0).toFixed(2),
                    Number(p.current_stock || 0),
                    p.deleted_at ? 'Papelera' : p.is_active ? 'Activo' : 'Pausado',
                  ])
                );
              }}
            />

            <Card className="border-stone-200/80 dark:border-zinc-800/80 overflow-hidden shadow-xs">
              <Table wrapperClassName="max-h-[70dvh]" className="text-left text-xs">
                <TableHeader
                  sticky
                  className="bg-stone-50/95 dark:bg-zinc-900/95 border-b border-stone-200/80 dark:border-zinc-800 text-[11px] font-black uppercase tracking-wider text-stone-500 dark:text-zinc-400"
                >
                  <tr>
                    <th className="w-10 py-3.5 px-3">
                      <input
                        type="checkbox"
                        aria-label="Seleccionar todos los productos visibles"
                        checked={allVisibleSelected}
                        onChange={() => setSelectedIds((p) => toggleAllRowIds(p, visibleIds))}
                        className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-emerald-600 cursor-pointer"
                      />
                    </th>
                    <th className="py-3.5 px-4 w-14">Foto</th>
                    <TableSortHeader sortKey="name" sort={sort} onSort={(k) => onSort(k as InvSortKey)} className="py-3.5 px-4">
                      Producto & Códigos
                    </TableSortHeader>
                    <TableSortHeader sortKey="category" sort={sort} onSort={(k) => onSort(k as InvSortKey)} className="py-3.5 px-4">
                      Categoría
                    </TableSortHeader>
                    <TableSortHeader sortKey="price" sort={sort} onSort={(k) => onSort(k as InvSortKey)} className="py-3.5 px-4">
                      Precio ({primaryCurrency})
                    </TableSortHeader>
                    {showSecondary && (
                      <th className="py-3.5 px-4">Precio ({secondaryCurrency})</th>
                    )}
                    <TableSortHeader sortKey="stock" sort={sort} onSort={(k) => onSort(k as InvSortKey)} align="center" className="py-3.5 px-4">
                      Stock / Control
                    </TableSortHeader>
                    <TableSortHeader sortKey="status" sort={sort} onSort={(k) => onSort(k as InvSortKey)} align="center" className="py-3.5 px-4">
                      Estado
                    </TableSortHeader>
                    <th className="py-3.5 px-4 text-right">Acción</th>
                  </tr>
                </TableHeader>
                <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/80">
                  {filteredCount === 0 ? (
                    <tr>
                      <td colSpan={showSecondary ? 9 : 8} className="py-12 text-center text-stone-500 dark:text-zinc-400">
                        <Package className="w-8 h-8 text-stone-300 dark:text-zinc-600 mx-auto mb-2" />
                        <p className="font-bold text-sm text-stone-700 dark:text-zinc-300">
                          {searchQuery ? 'Sin productos coincidentes con la búsqueda' : 'No hay productos en esta sección'}
                        </p>
                        <p className="text-xs text-stone-400 mt-1">
                          {activeTab === 'active'
                            ? 'Crea un nuevo producto o importa tu catálogo mediante Excel.'
                            : 'No tienes productos archivados en la papelera.'}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    sortedProducts.map((prod) => (
                      <InventoryDesktopRow
                        key={prod.id}
                        prod={prod}
                        slug={slug}
                        exchangeRate={exchangeRate}
                        currencySymbol={currencySymbol}
                        secondarySymbol={secondarySymbol}
                        showSecondary={showSecondary}
                        selected={selectedIds.has(prod.id)}
                        onToggleSelect={(id) => setSelectedIds((p) => toggleRowId(p, id))}
                        openEditModal={openEditModal}
                        handleToggleActive={handleToggleActive}
                        handleRestoreProduct={handleRestoreProduct}
                        onStockOps={onStockOps}
                        onDelete={onDelete}
                      />
                    ))
                  )}
                </tbody>
              </Table>
            </Card>
          </>
        )}

        {viewMode === 'grid' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {sortedProducts.map((prod) => (
              <InventoryGridCard
                key={prod.id}
                prod={prod}
                exchangeRate={exchangeRate}
                currencySymbol={currencySymbol}
                secondarySymbol={secondarySymbol}
                showSecondary={showSecondary}
                openEditModal={openEditModal}
                handleRestoreProduct={handleRestoreProduct}
                onDelete={onDelete}
              />
            ))}
          </div>
        )}
      </div>
    </>
  );
}
