'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { AlertTriangle, Package, ArrowRight } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  TENANT_LOW_STOCK_DOM_EVENT,
  useAdminNavBadges,
} from '@/app/t/[slug]/(admin)/components/admin-nav-shared';

export { TENANT_LOW_STOCK_DOM_EVENT };

export function useLowStockCountBadge(slug: string): number {
  void slug;
  const { lowStockCount } = useAdminNavBadges();
  return lowStockCount;
}

interface LowStockItem {
  id: string;
  name: string;
  sku: string;
  current_stock: number;
  min_stock_alert: number;
  image_url: string | null;
  category_name: string | null;
}

export function LowStockNotification({
  slug,
  className,
}: {
  slug: string;
  className?: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const { lowStockCount: count, setLowStockCount } = useAdminNavBadges();
  const [items, setItems] = useState<LowStockItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const fetchAlerts = useCallback(async () => {
    try {
      setLoading(true);
      setFetchError(null);
      const res = await fetch(`/api/admin/${slug}/inventory/alerts`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'No se pudieron consultar las alertas');
      }
      const alertCount = Number(data.count || 0);
      setLowStockCount(alertCount);
      setItems(data.products || []);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(TENANT_LOW_STOCK_DOM_EVENT, { detail: { slug, count: alertCount } })
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de conexión al consultar alertas';
      setFetchError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [slug, setLowStockCount]);

  // Cerrar dropdown al hacer click afuera o presionar Escape
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setIsOpen(false);
    }

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div className={cn('relative', className)} ref={containerRef}>
      <button
        type="button"
        onClick={() => {
          const nextOpen = !isOpen;
          setIsOpen(nextOpen);
          if (nextOpen) void fetchAlerts();
        }}
        className={cn(
          'relative min-w-11 min-h-11 sm:min-w-9 sm:min-h-9 p-2 rounded-xl transition-all duration-200 cursor-pointer flex items-center justify-center',
          count > 0
            ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30'
            : 'bg-stone-100 hover:bg-stone-200/80 dark:bg-zinc-800 dark:hover:bg-zinc-700/80 text-stone-500 dark:text-zinc-400 border border-transparent'
        )}
        title={count > 0 ? `${count} productos con stock mínimo o agotados` : 'Inventario en orden'}
        aria-label="Alertas de stock mínimo"
      >
        <AlertTriangle className={cn('w-4 h-4', count > 0 && 'animate-pulse')} />

        {count > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[1.125rem] h-[1.125rem] px-1 rounded-full bg-amber-600 dark:bg-amber-500 text-white font-mono font-black text-[10px] flex items-center justify-center shadow-xs">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="fixed inset-x-3 top-[calc(4rem+env(safe-area-inset-top))] w-auto sm:absolute sm:inset-auto sm:right-0 sm:mt-2 sm:w-96 rounded-2xl bg-white dark:bg-[#121214] border border-stone-200 dark:border-zinc-800 shadow-2xl z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          <div className="p-3.5 sm:p-4 border-b border-stone-100 dark:border-zinc-800 flex items-center justify-between bg-stone-50/50 dark:bg-zinc-900/30">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                <AlertTriangle className="w-3.5 h-3.5" />
              </div>
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-stone-900 dark:text-white">
                  Stock Mínimo y Crítico
                </h4>
                <p className="text-[11px] text-stone-500 dark:text-zinc-400">
                  {count === 0
                    ? 'No hay productos bajo alerta'
                    : `${count} ${count === 1 ? 'producto requiere' : 'productos requieren'} reposición`}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void fetchAlerts()}
              className="min-h-11 sm:min-h-0 px-2 text-[10px] font-bold text-stone-400 hover:text-stone-700 dark:hover:text-zinc-200 cursor-pointer"
            >
              {loading ? 'Cargando...' : 'Actualizar'}
            </button>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-stone-100 dark:divide-zinc-800/60 overscroll-contain">
            {loading && items.length === 0 ? (
              <div className="py-8 text-center px-4 text-xs font-medium text-stone-500 dark:text-zinc-400">
                Consultando detalle de alertas...
              </div>
            ) : fetchError ? (
              <div className="py-8 text-center px-4 space-y-2.5">
                <AlertTriangle className="w-7 h-7 text-rose-500 mx-auto" />
                <p className="text-xs font-bold text-rose-700 dark:text-rose-300">{fetchError}</p>
                <button
                  type="button"
                  onClick={() => void fetchAlerts()}
                  className="min-h-11 sm:min-h-9 px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                >
                  Reintentar
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="py-8 text-center px-4">
                <Package className="w-8 h-8 text-stone-300 dark:text-zinc-600 mx-auto mb-2" />
                <p className="text-xs font-bold text-stone-700 dark:text-zinc-300">
                  Todo el inventario está al día
                </p>
                <p className="text-[11px] text-stone-400 dark:text-zinc-500 mt-0.5">
                  Ningún producto ha caído por debajo de su umbral mínimo.
                </p>
              </div>
            ) : (
              items.map((prod) => {
                const isZero = prod.current_stock <= 0;
                return (
                  <Link
                    key={`${prod.id}-${prod.sku || ''}-${prod.name}`}
                    href={`/t/${slug}/admin/inventory/${prod.id}?tab=inventory`}
                    onClick={() => setIsOpen(false)}
                    className="p-3 flex items-center justify-between gap-3 hover:bg-stone-50 dark:hover:bg-zinc-900/60 transition group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-stone-100 dark:bg-zinc-800 overflow-hidden flex items-center justify-center shrink-0 border border-stone-200/60 dark:border-zinc-700/60">
                        {prod.image_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={prod.image_url} alt={prod.name} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                        ) : (
                          <Package className="w-4 h-4 text-stone-400 dark:text-zinc-500" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-stone-900 dark:text-white truncate group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                          {prod.name}
                        </p>
                        <p className="text-[10px] font-mono text-stone-400 dark:text-zinc-500 truncate">
                          SKU: {prod.sku || 'N/A'} · Mín: {prod.min_stock_alert} uds
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span
                        className={cn(
                          'inline-block px-2 py-0.5 rounded-full text-[10px] font-mono font-black',
                          isZero
                            ? 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/20'
                            : 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20'
                        )}
                      >
                        {prod.current_stock} uds
                      </span>
                    </div>
                  </Link>
                );
              })
            )}
          </div>

          <div className="p-2.5 border-t border-stone-100 dark:border-zinc-800 bg-stone-50/50 dark:bg-zinc-900/30">
            <Link
              href={`/t/${slug}/admin/inventory?filter=low_stock`}
              onClick={() => setIsOpen(false)}
              className="w-full min-h-11 py-2 px-3 rounded-xl bg-stone-100 hover:bg-stone-200/80 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-stone-800 dark:text-zinc-200 text-xs font-bold transition flex items-center justify-center gap-1.5"
            >
              <span>Gestionar en Inventario</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
