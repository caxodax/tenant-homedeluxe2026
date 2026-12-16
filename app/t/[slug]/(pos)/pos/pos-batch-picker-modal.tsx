'use client';

import { useEffect, useState } from 'react';
import { Calendar, Layers, Loader2 } from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';

export interface PosPickedBatch {
  id: string;
  batch_number: string;
  current_quantity: number;
  expiration_date: string | null;
}

export function PosBatchPickerModal({
  slug,
  storeId,
  product,
  onClose,
  onSelect,
}: {
  slug: string;
  storeId: string | null;
  product: { id: string; name: string; variant_id?: string } | null;
  onClose: () => void;
  onSelect: (batch: PosPickedBatch) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [batches, setBatches] = useState<PosPickedBatch[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!product) return;
    let cancelled = false;
    const qs = new URLSearchParams({ mode: 'pos_picker', product_id: product.id });
    if (storeId) qs.set('store_id', storeId);
    if (product.variant_id) qs.set('variant_id', product.variant_id);

    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setError(null);
      try {
        const r = await fetch(`/api/tenant/${slug}/inventory/batches?${qs}`, { cache: 'no-store' });
        const data = await r.json();
        if (cancelled) return;
        if (!data.success) throw new Error(data.error || 'Error cargando lotes');
        setBatches(
          (data.batches || []).map((b: Record<string, unknown>) => ({
            id: String(b.id),
            batch_number: String(b.batch_number),
            current_quantity: Number(b.current_quantity || 0),
            expiration_date: b.expiration_date ? String(b.expiration_date) : null,
          }))
        );
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Sin conexión');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [slug, storeId, product]);

  if (!product) return null;

  return (
    <ModalPortal isOpen={Boolean(product)} onClose={onClose}>
      <div className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 rounded-2xl w-full max-w-md p-5 space-y-3 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-stone-950 dark:text-white flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-emerald-600" /> Seleccionar Lote
            </h3>
            <p className="text-xs text-stone-500 truncate max-w-[280px]">{product.name}</p>
          </div>
          <button type="button" onClick={onClose} className="text-xs font-bold text-stone-400 hover:text-stone-700 cursor-pointer">
            ✕
          </button>
        </div>

        {loading ? (
          <div className="py-6 flex items-center justify-center text-xs text-stone-500">
            <Loader2 className="w-4 h-4 animate-spin mr-2" /> Cargando lotes activos...
          </div>
        ) : error ? (
          <p className="text-xs text-rose-600 py-3">{error}</p>
        ) : batches.length === 0 ? (
          <p className="text-xs text-amber-600 py-3">Sin lotes vendibles disponibles en esta sucursal.</p>
        ) : (
          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {batches.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => onSelect(b)}
                className="w-full flex items-center justify-between p-2.5 rounded-xl border border-stone-200 dark:border-zinc-800 hover:border-emerald-500 hover:bg-emerald-500/5 text-left transition cursor-pointer"
              >
                <div>
                  <div className="text-xs font-mono font-bold text-stone-950 dark:text-white">{b.batch_number}</div>
                  {b.expiration_date && (
                    <div className="text-[11px] text-stone-500 flex items-center gap-1 mt-0.5">
                      <Calendar className="w-3 h-3" /> Vence: {b.expiration_date}
                    </div>
                  )}
                </div>
                <span className="text-xs font-mono font-extrabold text-emerald-700 dark:text-emerald-400">
                  Disp: {b.current_quantity}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </ModalPortal>
  );
}
