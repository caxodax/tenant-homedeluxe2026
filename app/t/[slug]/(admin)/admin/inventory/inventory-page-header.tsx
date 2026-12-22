'use client';

import Link from 'next/link';
import { ExternalLink, RefreshCw, ShieldAlert, Store } from 'lucide-react';
import { getCurrencySymbol, getRateLabel } from '@/lib/utils';
import { writeClientAdminStoreCookie } from '@/lib/admin/admin-shell-logic';

interface StoreOption {
  id: string;
  name: string;
  code: string;
}

interface InventoryPageHeaderProps {
  slug: string;
  stores: StoreOption[];
  selectedStoreId: string;
  canSwitchStore: boolean;
  primaryCurrency: string;
  secondaryCurrency: string | null;
  exchangeRate: number;
  pendingShrinkagesCount: number;
  onStoreChange: (nextId: string) => void;
  onOpenShrinkages: () => void;
}

export function InventoryPageHeader({
  slug,
  stores,
  selectedStoreId,
  canSwitchStore,
  primaryCurrency,
  secondaryCurrency,
  exchangeRate,
  pendingShrinkagesCount,
  onStoreChange,
  onOpenShrinkages,
}: InventoryPageHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-2 border-b border-stone-200/80 dark:border-zinc-800">
      <div>
        <h1 className="text-xl sm:text-2xl font-black text-stone-900 dark:text-white tracking-tight">
          Inventario en Tienda
        </h1>
        <p className="text-xs sm:text-sm text-stone-500 dark:text-zinc-400">
          Catálogo de productos, existencias y precios en tiempo real
        </p>
      </div>

      <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
        {stores.length > 1 && (
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xs">
            <Store className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <select
              aria-label="Seleccionar sucursal"
              value={selectedStoreId}
              disabled={!canSwitchStore}
              onChange={(e) => {
                const nextId = e.target.value;
                writeClientAdminStoreCookie(slug, nextId);
                onStoreChange(nextId);
              }}
              className="bg-white dark:bg-zinc-900 text-base sm:text-xs font-bold text-stone-800 dark:text-zinc-100 focus:outline-none disabled:opacity-70 cursor-pointer"
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id} className="bg-white dark:bg-zinc-900">
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </div>
        )}

        {secondaryCurrency && secondaryCurrency !== primaryCurrency && exchangeRate > 0 && (
          <Link
            href={`/t/${slug}/admin/rates`}
            className="px-3 py-1.5 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-xs flex items-center gap-1.5 font-bold font-mono text-stone-800 dark:text-zinc-200 shadow-2xs transition cursor-pointer"
            title={`Ver monitor de ${getRateLabel(secondaryCurrency === 'VES')}`}
          >
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
              {getCurrencySymbol(secondaryCurrency)}
            </span>
            <span>
              {exchangeRate.toLocaleString('es-ES', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </span>
            <RefreshCw className="w-3 h-3 text-stone-400 ml-0.5" />
          </Link>
        )}

        <button
          type="button"
          onClick={onOpenShrinkages}
          className="min-h-11 sm:min-h-0 sm:h-8.5 px-3 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-xs font-bold text-stone-700 dark:text-zinc-300 flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
          title="Bandeja de aprobación de mermas pendientes"
        >
          <ShieldAlert className={`w-3.5 h-3.5 ${pendingShrinkagesCount > 0 ? 'text-amber-500' : 'text-stone-400'}`} />
          <span>Mermas</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-black leading-none ${
              pendingShrinkagesCount > 0
                ? 'bg-amber-500 text-white'
                : 'bg-stone-100 dark:bg-zinc-800 text-stone-500 dark:text-zinc-400'
            }`}
          >
            {pendingShrinkagesCount}
          </span>
        </button>

        <Link
          href={`/t/${slug}`}
          target="_blank"
          className="min-h-11 sm:min-h-0 sm:h-8.5 px-3 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-xs font-bold text-stone-700 dark:text-zinc-300 flex items-center gap-1.5 transition shadow-2xs"
        >
          <span>Catálogo</span>
          <ExternalLink className="w-3 h-3 text-stone-400" />
        </Link>
      </div>
    </div>
  );
}
