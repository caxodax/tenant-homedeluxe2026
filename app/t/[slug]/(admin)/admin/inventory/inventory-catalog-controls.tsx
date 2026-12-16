'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Archive,
  ChevronDown,
  FileSpreadsheet,
  LayoutGrid,
  List,
  MoreVertical,
  Package,
  Plus,
  Search,
  Tag,
  UploadCloud,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TablePaginationBar } from '@/components/ui/table';
import type { TenantPlanInfo } from './inventory-types';

export function InventoryCatalogControls({
  slug,
  planInfo,
  activeCount,
  archivedCount,
  activeTab,
  lowStockOnly = false,
  viewMode,
  searchQuery,
  selectedCategory,
  categoriesFilterOptions,
  onDownloadTemplate,
  onTriggerImport,
  onCreateProduct,
  onTabChange,
  onLowStockToggle,
  onViewModeChange,
  onSearchChange,
  onCategoryChange,
  onClearSearch,
}: {
  slug: string;
  planInfo: TenantPlanInfo;
  activeCount: number;
  archivedCount: number;
  activeTab: 'active' | 'archived';
  lowStockOnly?: boolean;
  viewMode: 'list' | 'grid';
  searchQuery: string;
  selectedCategory: string;
  categoriesFilterOptions: Array<{ id: string; name: string; count: number }>;
  onDownloadTemplate: () => void;
  onTriggerImport: () => void;
  onCreateProduct: () => void;
  onTabChange: (tab: 'active' | 'archived') => void;
  onLowStockToggle?: () => void;
  onViewModeChange: (mode: 'list' | 'grid') => void;
  onSearchChange: (q: string) => void;
  onCategoryChange: (cat: string) => void;
  onClearSearch: () => void;
}) {
  const [showMobileQuota, setShowMobileQuota] = useState(false);
  const maxProducts = planInfo.max_products || 300;
  const usagePercentage = Math.min(100, Math.round((activeCount / maxProducts) * 100));
  const remainingSlots = Math.max(0, maxProducts - activeCount);

  return (
    <>
      <Card className="border-stone-200/90 dark:border-zinc-800/90 shadow-xs">
        <CardContent className="p-3.5 sm:p-5 space-y-3 sm:space-y-4">
          <div className="flex items-center justify-between gap-2 sm:hidden">
            <button
              type="button"
              onClick={() => setShowMobileQuota((v) => !v)}
              aria-expanded={showMobileQuota}
              className="min-h-11 px-2.5 rounded-xl bg-stone-50 dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 inline-flex items-center gap-1.5 text-xs font-bold text-stone-700 dark:text-zinc-200 cursor-pointer"
            >
              <Package className="w-3.5 h-3.5 text-emerald-600" />
              <span>{activeCount}/{maxProducts} uds</span>
              <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', showMobileQuota && 'rotate-180')} />
            </button>
            <div className="flex items-center gap-1.5">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    aria-label="Herramientas de inventario"
                    className="min-w-11 min-h-11 px-2.5 rounded-xl text-xs font-bold border-stone-200 dark:border-zinc-800 cursor-pointer"
                  >
                    <MoreVertical className="w-4 h-4" />
                    <span>Herramientas</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={onDownloadTemplate} className="min-h-11 gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                    <span>Plantilla Excel</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={onTriggerImport} className="min-h-11 gap-2">
                    <UploadCloud className="w-4 h-4 text-blue-600" />
                    <span>Importar Excel</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href={`/t/${slug}/admin/categories`} className="flex items-center min-h-11 gap-2">
                      <Tag className="w-4 h-4 text-rose-500" />
                      <span>Categorías</span>
                    </Link>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                type="button"
                onClick={onCreateProduct}
                className="min-h-11 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-sm flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Nuevo</span>
              </Button>
            </div>
          </div>

          <div className="hidden sm:flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400">
                  <Package className="w-4 h-4" />
                </span>
                <h2 className="font-black text-base text-stone-900 dark:text-white">
                  Catálogo & Control de Inventario
                </h2>
              </div>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Administra existencias, códigos de barra, precios y catálogo de productos.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <Button
                type="button"
                variant="outline"
                onClick={onDownloadTemplate}
                className="min-h-11 sm:min-h-0 sm:h-9 px-3 text-xs font-bold rounded-xl border-stone-200 dark:border-zinc-800 text-stone-700 dark:text-zinc-300 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer flex items-center gap-1.5 shadow-2xs"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                <span>Plantilla Excel</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={onTriggerImport}
                className="min-h-11 sm:min-h-0 sm:h-9 px-3 text-xs font-bold rounded-xl border-stone-200 dark:border-zinc-800 text-stone-700 dark:text-zinc-300 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer flex items-center gap-1.5 shadow-2xs"
              >
                <UploadCloud className="w-3.5 h-3.5 text-blue-600" />
                <span>Importar Excel</span>
              </Button>

              <Link
                href={`/t/${slug}/admin/categories`}
                className="min-h-11 sm:min-h-0 sm:h-9 px-3 text-xs font-bold rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-stone-700 dark:text-zinc-300 hover:bg-stone-100 dark:hover:bg-zinc-800 flex items-center gap-1.5 transition shadow-2xs"
              >
                <Tag className="w-3.5 h-3.5 text-rose-500" />
                <span>Categorías</span>
              </Link>

              <Button
                type="button"
                onClick={onCreateProduct}
                className="min-h-11 sm:min-h-0 sm:h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-sm hover:shadow transition flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Nuevo Producto</span>
              </Button>
            </div>
          </div>

          <div
            className={cn(
              showMobileQuota ? 'block' : 'hidden sm:block',
              'p-3.5 rounded-2xl bg-stone-50 dark:bg-zinc-900/60 border border-stone-200/80 dark:border-zinc-800/80 space-y-2'
            )}
          >
            <div className="flex items-center justify-between text-xs font-bold">
              <div className="flex items-center gap-2">
                <span className="text-stone-900 dark:text-white">
                  Capacidad de Catálogo ({activeCount} / {maxProducts} productos)
                </span>
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">
                  {usagePercentage}% EN USO
                </span>
              </div>
              <span className="text-[11px] text-stone-400 font-normal">
                Plan actual: <strong className="text-stone-700 dark:text-zinc-300 font-semibold">{planInfo.plan_name}</strong>
              </span>
            </div>

            <div className="w-full h-2 rounded-full bg-stone-200 dark:bg-zinc-800 overflow-hidden">
              <div
                className={cn(
                  'h-full transition-all duration-300 rounded-full',
                  usagePercentage > 90 ? 'bg-rose-500' : usagePercentage > 75 ? 'bg-amber-500' : 'bg-emerald-500'
                )}
                style={{ width: `${Math.max(2, usagePercentage)}%` }}
              />
            </div>
            <p className="text-[11px] text-stone-500 dark:text-zinc-400">
              Te quedan <strong className="text-stone-800 dark:text-zinc-200">{remainingSlots}</strong> espacios para nuevos productos en tu catálogo.
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 dark:border-zinc-800 pb-2">
        <div className="flex items-center gap-2 overflow-x-auto flex-nowrap max-w-full">
          <button
            type="button"
            onClick={() => onTabChange('active')}
            className={cn(
              'shrink-0 whitespace-nowrap min-h-11 sm:min-h-0 px-4 py-2 text-xs font-bold rounded-xl transition flex items-center gap-2 cursor-pointer',
              activeTab === 'active'
                ? 'bg-stone-900 text-white dark:bg-white dark:text-stone-900 shadow-sm'
                : 'text-stone-600 dark:text-zinc-400 hover:bg-stone-100 dark:hover:bg-zinc-800'
            )}
          >
            <Package className="w-3.5 h-3.5" />
            <span>Catálogo Activo</span>
            <Badge
              variant="neutral"
              className={cn(
                'text-[10px] px-1.5 py-0.2',
                activeTab === 'active'
                  ? 'bg-stone-800 text-white dark:bg-stone-100 dark:text-stone-900'
                  : 'bg-stone-200 dark:bg-zinc-800'
              )}
            >
              {activeCount}
            </Badge>
          </button>

          <button
            type="button"
            onClick={() => onTabChange('archived')}
            className={cn(
              'shrink-0 whitespace-nowrap min-h-11 sm:min-h-0 px-4 py-2 text-xs font-bold rounded-xl transition flex items-center gap-2 cursor-pointer',
              activeTab === 'archived'
                ? 'bg-stone-900 text-white dark:bg-white dark:text-stone-900 shadow-sm'
                : 'text-stone-600 dark:text-zinc-400 hover:bg-stone-100 dark:hover:bg-zinc-800'
            )}
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Papelera / Archivados</span>
            {archivedCount > 0 && (
              <Badge
                variant="outline"
                className="text-[10px] px-1.5 py-0.2 border-amber-300 dark:border-amber-800 text-amber-600 bg-amber-50 dark:bg-amber-950/30"
              >
                {archivedCount}
              </Badge>
            )}
          </button>

          {onLowStockToggle && (
            <button
              type="button"
              onClick={onLowStockToggle}
              className={cn(
                'shrink-0 whitespace-nowrap min-h-11 sm:min-h-0 px-3.5 py-2 text-xs font-bold rounded-xl border transition flex items-center gap-1.5 cursor-pointer',
                lowStockOnly && activeTab === 'active'
                  ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                  : 'border-amber-300/80 dark:border-amber-800/60 text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/20 hover:bg-amber-100 dark:hover:bg-amber-950/40'
              )}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Stock bajo</span>
            </button>
          )}
        </div>

        <div className="hidden md:flex items-center gap-1 p-1 bg-stone-100 dark:bg-zinc-900 rounded-xl border border-stone-200 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => onViewModeChange('list')}
            className={cn(
              'p-1.5 rounded-lg transition cursor-pointer',
              viewMode === 'list'
                ? 'bg-white dark:bg-zinc-800 text-stone-900 dark:text-white shadow-2xs'
                : 'text-stone-400 hover:text-stone-700 dark:hover:text-zinc-200'
            )}
            title="Vista en Lista / Tabla"
            aria-label="Vista en Lista / Tabla"
          >
            <List className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange('grid')}
            className={cn(
              'p-1.5 rounded-lg transition cursor-pointer',
              viewMode === 'grid'
                ? 'bg-white dark:bg-zinc-800 text-stone-900 dark:text-white shadow-2xs'
                : 'text-stone-400 hover:text-stone-700 dark:hover:text-zinc-200'
            )}
            title="Vista en Cuadrícula / Tarjetas"
            aria-label="Vista en Cuadrícula / Tarjetas"
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <Input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Buscar por nombre, SKU, código de barra..."
            className="pl-9.5 min-h-11 sm:min-h-0 sm:h-10 text-base sm:text-sm rounded-xl font-medium bg-white dark:bg-zinc-900 border-stone-200 dark:border-zinc-800"
          />
        </div>

        <div className="w-full sm:w-64">
          <select
            aria-label="Filtrar por categoría"
            value={selectedCategory}
            onChange={(e) => onCategoryChange(e.target.value)}
            className="w-full min-h-11 sm:min-h-0 sm:h-10 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 text-base sm:text-xs text-stone-800 dark:text-zinc-200 font-bold focus:outline-none cursor-pointer"
          >
            <option value="all">Todas las Categorías ({activeCount})</option>
            {categoriesFilterOptions.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name} ({cat.count})
              </option>
            ))}
          </select>
        </div>

        {(searchQuery || lowStockOnly) && (
          <Button
            type="button"
            variant="ghost"
            onClick={onClearSearch}
            className="min-h-11 sm:min-h-0 sm:h-10 text-xs px-3 text-stone-500 hover:text-stone-900 dark:hover:text-white shrink-0"
          >
            Limpiar filtro
          </Button>
        )}
      </div>
    </>
  );
}

export function InventoryPagination({
  currentPage,
  pageSize,
  totalItems,
  totalPages,
  onPageChange,
  onPageSizeChange,
}: {
  currentPage: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
}) {
  if (totalItems === 0) return null;

  return (
    <TablePaginationBar
      page={currentPage}
      totalPages={totalPages}
      totalItems={totalItems}
      pageSize={pageSize}
      pageSizeOptions={[15, 25, 50, 100]}
      onPageChange={onPageChange}
      onPageSizeChange={onPageSizeChange}
      itemLabel="productos"
    />
  );
}
