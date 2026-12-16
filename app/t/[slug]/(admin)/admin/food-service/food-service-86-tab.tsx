'use client';

import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { parsePositiveIntParam, useUrlQuerySync } from '@/lib/ui/use-url-query-state';
import { AlertCircle, Ban, CheckCircle2, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { toast } from 'sonner';
import { getCurrencySymbol } from '@/lib/utils';

interface FoodService86TabProps {
  slug: string;
  primaryCurrency?: string;
  loading86: boolean;
  products86: string[];
  setProducts86: React.Dispatch<React.SetStateAction<string[]>>;
}

interface CatalogProduct86 {
  id: string;
  name: string;
  price_primary: number;
}

export function FoodService86Tab({
  slug,
  primaryCurrency = 'USD',
  loading86,
  products86,
  setProducts86,
}: FoodService86TabProps) {
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const searchParams = useSearchParams();
  const [search86, setSearch86] = useState(() => searchParams.get('q86') ?? '');
  const [page, setPage] = useState(() => parsePositiveIntParam(searchParams.get('page86'), 1));
  useUrlQuerySync(
    { q86: search86.trim(), page86: page },
    { q86: '', page86: 1 }
  );
  const [totalPages, setTotalPages] = useState(1);
  const [totalProducts, setTotalProducts] = useState(0);
  const [catalogProducts, setCatalogProducts] = useState<CatalogProduct86[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [busyProductIds, setBusyProductIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!slug) return;
    const trimmed = search86.trim();
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoadingCatalog(true);
      setCatalogError(null);
      try {
        const qs = new URLSearchParams({
          limit: '48',
          page: String(page),
          skip_meta: '1',
        });
        if (trimmed) qs.set('q', trimmed);
        const res = await fetch(`/api/tenant/${slug}/pos/products?${qs.toString()}`, {
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (!res.ok) {
          throw new Error(data.error || 'Error al cargar productos del menú');
        }
        const list = Array.isArray(data.products) ? data.products : [];
        setCatalogProducts(
          list.map((p: { id: string; name: string; price_primary: unknown }) => ({
            id: p.id,
            name: p.name,
            price_primary: Number(p.price_primary || 0),
          }))
        );
        setTotalPages(Math.max(1, Number(data.pagination?.totalPages ?? 1)));
        setTotalProducts(Number(data.pagination?.total ?? list.length));
      } catch (err) {
        if (!controller.signal.aborted) {
          const msg = err instanceof Error ? err.message : 'Error al cargar productos del menú';
          setCatalogError(msg);
          toast.error(msg);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingCatalog(false);
        }
      }
    }, trimmed ? 250 : 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [slug, page, search86, reloadTick]);

  const handleToggle86 = async (productId: string, currentState: boolean) => {
    if (busyProductIds.has(productId)) return;
    setBusyProductIds((prev) => new Set(prev).add(productId));
    const nextState = !currentState;
    try {
      const res = await fetch(`/api/tenant/${slug}/food-service/86`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product_id: productId, is_86: nextState }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al actualizar estado 86');

      setProducts86((prev) =>
        nextState ? [...prev, productId] : prev.filter((id) => id !== productId)
      );
      toast.success(nextState ? 'Plato marcado como AGOTADO (86)' : 'Plato reactivado en carta');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al cambiar estado 86');
    } finally {
      setBusyProductIds((prev) => {
        const next = new Set(prev);
        next.delete(productId);
        return next;
      });
    }
  };

  const isLoading = loading86 || loadingCatalog;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-zinc-900 p-4 rounded-2xl border border-stone-200 dark:border-zinc-800">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            aria-label="Buscar plato o producto"
            type="text"
            placeholder="Buscar plato o producto para marcar como agotado..."
            value={search86}
            onChange={(e) => {
              setSearch86(e.target.value);
              setPage(1);
            }}
            className="w-full min-h-11 sm:min-h-0 pl-9 pr-3 py-2 text-base sm:text-xs rounded-xl bg-stone-50 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 text-stone-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
          />
        </div>
        <div className="text-xs text-stone-500 dark:text-zinc-400 font-medium flex items-center gap-1.5">
          <AlertCircle className="w-4 h-4 text-amber-500" />
          <span>Los productos marcados como 86 se ocultan automáticamente de la vitrina y POS hoy.</span>
        </div>
      </div>

      {isLoading ? (
        <div className="py-12 text-center text-xs text-stone-500 font-bold">
          Cargando catálogo...
        </div>
      ) : catalogError ? (
        <div className="p-8 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-center space-y-3">
          <AlertCircle className="w-7 h-7 text-rose-500 mx-auto" />
          <p className="text-xs font-bold text-rose-700 dark:text-rose-300">{catalogError}</p>
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            className="min-h-11 sm:min-h-9 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer"
          >
            Reintentar
          </button>
        </div>
      ) : catalogProducts.length === 0 ? (
        <div className="py-12 text-center text-xs text-stone-500 font-medium">
          No se encontraron productos para esta búsqueda.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {catalogProducts.map((product) => {
              const is86 = products86.includes(product.id);
              return (
                <div
                  key={product.id}
                  className={`p-3.5 rounded-2xl border flex items-center justify-between transition-all ${
                    is86
                      ? 'bg-rose-50/70 dark:bg-rose-950/20 border-rose-500/40'
                      : 'bg-white dark:bg-zinc-900 border-stone-200 dark:border-zinc-800'
                  }`}
                >
                  <div className="min-w-0 pr-3">
                    <p
                      className={`font-bold text-xs sm:text-sm truncate ${
                        is86
                          ? 'text-rose-900 dark:text-rose-200 line-through'
                          : 'text-stone-900 dark:text-white'
                      }`}
                    >
                      {product.name}
                    </p>
                    <span className="text-[11px] font-mono font-bold text-stone-500 dark:text-zinc-400">
                      {primarySymbol}{product.price_primary.toFixed(2)}
                    </span>
                  </div>

                  <button
                    type="button"
                    disabled={busyProductIds.has(product.id)}
                    onClick={() => handleToggle86(product.id, is86)}
                    className={`min-h-11 sm:min-h-9 px-3 py-1.5 rounded-xl text-xs font-extrabold transition shrink-0 flex items-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                      is86
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-rose-500/10 hover:bg-rose-500 text-rose-600 dark:text-rose-400 hover:text-white border border-rose-500/30'
                    }`}
                  >
                    {is86 ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Reactivar
                      </>
                    ) : (
                      <>
                        <Ban className="w-3.5 h-3.5" />
                        Marcar 86
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-stone-600 dark:text-zinc-400">
              <span>
                Página {page} de {totalPages} · {totalProducts} productos
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-11 sm:min-h-9 px-3 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-bold disabled:opacity-50 inline-flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-11 sm:min-h-9 px-3 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-bold disabled:opacity-50 inline-flex items-center gap-1"
                >
                  Siguiente
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
