'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { PackageCheck, AlertTriangle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ModalPortal } from '@/components/ui/modal-portal';

export interface ReceiveModalTransferItem {
  id: string;
  product_id: string;
  product_name: string;
  variant_name: string | null;
  quantity_dispatched: string | number;
  unit_cost_primary?: string | number;
}

export interface ReceiveModalTransfer {
  id: string;
  transfer_number: string;
  origin_store_name: string;
  destination_store_name: string;
  items: ReceiveModalTransferItem[];
}

interface ReceiveLineState {
  item_id: string;
  dispatched: number;
  quantity_received: number;
  discrepancy_resolution: 'NONE' | 'SHRINKAGE' | 'BACKORDER';
  discrepancy_reason: string;
}

export function TransferReceiveModal({
  slug,
  transfer,
  onClose,
  onReceived,
}: {
  slug: string;
  transfer: ReceiveModalTransfer;
  onClose: () => void;
  onReceived: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [lines, setLines] = useState<Record<string, ReceiveLineState>>(() =>
    Object.fromEntries(
      transfer.items.map((it) => {
        const qty = Number(it.quantity_dispatched || 0);
        return [
          it.id,
          {
            item_id: it.id,
            dispatched: qty,
            quantity_received: qty,
            discrepancy_resolution: 'NONE',
            discrepancy_reason: '',
          },
        ];
      })
    )
  );

  const updateLine = (itemId: string, patch: Partial<ReceiveLineState>) => {
    setLines((prev) => {
      const current = prev[itemId];
      if (!current) return prev;
      const next = { ...current, ...patch };
      if (next.quantity_received >= next.dispatched) {
        next.discrepancy_resolution = 'NONE';
        next.discrepancy_reason = '';
      } else if (next.discrepancy_resolution === 'NONE') {
        next.discrepancy_resolution = 'BACKORDER';
      }
      return { ...prev, [itemId]: next };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payloadItems = transfer.items.map((it) => {
      const st = lines[it.id];
      return {
        item_id: it.id,
        quantity_received: Number(st.quantity_received),
        discrepancy_resolution: st.quantity_received < st.dispatched ? st.discrepancy_resolution : 'NONE',
        discrepancy_reason: st.quantity_received < st.dispatched ? st.discrepancy_reason.trim() : null,
      };
    });

    for (const item of payloadItems) {
      const dispatched = lines[item.item_id].dispatched;
      if (Number.isNaN(item.quantity_received) || item.quantity_received < 0 || item.quantity_received > dispatched) {
        toast.error('La cantidad recibida debe estar entre 0 y lo despachado');
        return;
      }
      if (item.quantity_received < dispatched && (!item.discrepancy_reason || item.discrepancy_reason.length < 3)) {
        toast.error('Indica el motivo obligatorio para las líneas con faltante');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/transfers`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'RECEIVE',
          transfer_id: transfer.id,
          items_received: payloadItems,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.error || 'Error al confirmar recepción');
        return;
      }

      if (data.backorder_transfer?.transfer_number) {
        toast.success(
          `Recepción parcial confirmada. Backorder automático creado: ${data.backorder_transfer.transfer_number}`
        );
      } else {
        toast.success(`Traslado ${transfer.transfer_number} recibido en inventario destino`);
      }
      onReceived();
    } catch {
      toast.error('Error de conexión al recibir traslado');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !submitting && onClose()}
      closeOnBackdropClick={!submitting}
      closeOnEscape={!submitting}
    >
      <div className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 text-stone-950 dark:text-zinc-100 rounded-2xl w-full max-w-2xl p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <PackageCheck className="h-5 w-5 text-emerald-600" />
              Confirmar Recepción — {transfer.transfer_number}
            </h2>
            <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5">
              {transfer.origin_store_name} → {transfer.destination_store_name}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar recepción de traslado" className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-stone-500 dark:text-zinc-400 hover:text-stone-950 dark:hover:text-white cursor-pointer">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="space-y-2.5">
            {transfer.items.map((it) => {
              const st = lines[it.id];
              const diff = Math.max(0, Number((st.dispatched - st.quantity_received).toFixed(3)));
              return (
                <div key={it.id} className="rounded-lg border border-stone-200 dark:border-zinc-800 p-3 space-y-2 bg-stone-50 dark:bg-zinc-900/60">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {it.product_name} {it.variant_name ? `(${it.variant_name})` : ''}
                      </p>
                      <p className="text-xs text-stone-500 dark:text-zinc-400">
                        Despachado: <strong>{st.dispatched}</strong> und
                        {Number(it.unit_cost_primary || 0) > 0 && ` · Costo: $${Number(it.unit_cost_primary).toFixed(2)}/und`}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-xs text-stone-500 dark:text-zinc-400">Recibido:</label>
                      <Input
                        type="number"
                        min={0}
                        max={st.dispatched}
                        step="any"
                        className="w-24 h-8 text-right font-mono"
                        value={st.quantity_received}
                        onChange={(e) => updateLine(it.id, { quantity_received: Number(e.target.value) })}
                      />
                    </div>
                  </div>

                  {diff > 0 && (
                    <div className="rounded-md bg-amber-500/10 border border-amber-500/30 p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Faltante de {diff} und — Resolución:
                        </span>
                        <select
                          value={st.discrepancy_resolution}
                          onChange={(e) =>
                            updateLine(it.id, {
                              discrepancy_resolution: e.target.value as 'SHRINKAGE' | 'BACKORDER',
                            })
                          }
                          className="h-8 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-base sm:text-xs font-medium"
                        >
                          <option value="BACKORDER">Backorder (Pendiente por enviar)</option>
                          <option value="SHRINKAGE">Merma en Ruta (Pérdida / Avería)</option>
                        </select>
                      </div>
                      <Input
                        required
                        placeholder="Motivo obligatorio del faltante (ej. caja dañada en transporte)"
                        value={st.discrepancy_reason}
                        onChange={(e) => updateLine(it.id, { discrepancy_reason: e.target.value })}
                        className="h-8 sm:text-xs bg-white dark:bg-zinc-900 border-stone-300 dark:border-zinc-700"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
              Cancelar
            </Button>
            <Button type="submit" disabled={submitting} className="gap-1.5">
              <PackageCheck className="h-4 w-4" />
              {submitting ? 'Confirmando...' : 'Cerrar Recepción'}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
