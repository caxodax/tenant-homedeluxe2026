'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ModalPortal } from '@/components/ui/modal-portal';

export interface PendingShrinkageItem {
  id: string;
  shrinkage_number: string;
  store_id: string;
  store_name: string;
  product_id: string;
  product_name: string;
  variant_id: string | null;
  variant_name: string | null;
  reason_code: string;
  reason_name: string;
  quantity: string | number;
  notes: string;
  from_quarantine: boolean;
  evidence_image_url: string | null;
  reported_by_name: string;
  status: string;
  created_at: string;
}

export function ShrinkageApprovalsModal({
  isOpen,
  slug,
  storeId,
  onClose,
  onResolved,
}: {
  isOpen: boolean;
  slug: string;
  storeId?: string;
  onClose: () => void;
  onResolved: () => void;
}) {
  const [items, setItems] = useState<PendingShrinkageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);

  const loadPending = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setLoadError(null);
    try {
      const qs = new URLSearchParams({ status: 'PENDING_APPROVAL', limit: '50' });
      if (storeId) qs.set('store_id', storeId);
      const res = await fetch(`/api/tenant/${slug}/inventory/shrinkages?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'No se pudieron cargar las mermas pendientes');
      }
      setItems(Array.isArray(data.shrinkages) ? data.shrinkages : []);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de conexión';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [slug, storeId]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadPending();
    });
    return () => {
      active = false;
    };
  }, [isOpen, loadPending]);

  const handleDecision = async (shrinkageId: string, decision: 'APPROVE' | 'REJECT') => {
    if (processingId) return;
    setProcessingId(shrinkageId);
    try {
      const res = await fetch(`/api/tenant/${slug}/inventory/shrinkages`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shrinkage_id: shrinkageId, decision }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'No se pudo procesar la merma');
      }

      setItems((prev) => prev.filter((item) => item.id !== shrinkageId));
      toast.success(
        decision === 'APPROVE'
          ? 'Merma aprobada y contabilizada en Kardex'
          : 'Merma rechazada'
      );
      onResolved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error procesando merma');
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <ModalPortal
      isOpen={isOpen}
      onClose={() => !processingId && onClose()}
      closeOnBackdropClick={!processingId}
      closeOnEscape={!processingId}
      ariaLabel="Bandeja de aprobación de mermas"
    >
      <div className="bg-white dark:bg-[#121214] border border-stone-200 dark:border-zinc-800 rounded-3xl max-w-2xl w-full shadow-2xl flex flex-col max-h-[calc(100dvh-2rem)] overflow-hidden animate-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between p-5 sm:p-6 pb-3.5 border-b border-stone-200/80 dark:border-zinc-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-400">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold text-base text-stone-900 dark:text-white leading-tight">
                Aprobación de Mermas Pendientes
              </h2>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Revisa y autoriza o rechaza las bajas de inventario en espera de gerencia
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(processingId)}
            aria-label="Cerrar bandeja de mermas"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full bg-stone-100 dark:bg-zinc-800 text-stone-500 hover:text-stone-900 dark:hover:text-white flex items-center justify-center cursor-pointer transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto space-y-3">
          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-stone-500 dark:text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
              <span>Consultando mermas pendientes...</span>
            </div>
          ) : loadError ? (
            <div className="p-6 text-center rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 space-y-3">
              <p className="text-xs text-rose-700 dark:text-rose-300 font-semibold">{loadError}</p>
              <Button
                type="button"
                size="sm"
                onClick={() => void loadPending()}
                className="min-h-11 sm:min-h-9 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
              >
                Reintentar
              </Button>
            </div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center space-y-2 rounded-2xl border border-dashed border-stone-200 dark:border-zinc-800">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
              <p className="text-sm font-bold text-stone-900 dark:text-white">
                No hay mermas pendientes por aprobar
              </p>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Todas las solicitudes de merma han sido procesadas.
              </p>
            </div>
          ) : (
            items.map((item) => {
              const isBusy = processingId === item.id;
              return (
                <div
                  key={item.id}
                  className="p-4 rounded-2xl border border-stone-200/80 dark:border-zinc-800 bg-stone-50/60 dark:bg-zinc-900/50 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-mono font-bold text-stone-500 dark:text-zinc-400">
                          {item.shrinkage_number}
                        </span>
                        <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[10px] font-bold">
                          {item.reason_name || item.reason_code}
                        </Badge>
                        {item.from_quarantine && (
                          <Badge variant="outline" className="text-[10px] font-bold border-purple-300 text-purple-700 dark:text-purple-300">
                            Desde Cuarentena
                          </Badge>
                        )}
                      </div>
                      <h3 className="font-bold text-sm text-stone-900 dark:text-white">
                        {item.product_name}
                        {item.variant_name ? ` — ${item.variant_name}` : ''}
                      </h3>
                      <p className="text-[11px] text-stone-500 dark:text-zinc-400">
                        Sede: <strong className="text-stone-700 dark:text-zinc-300">{item.store_name}</strong> • Reportado por{' '}
                        <strong className="text-stone-700 dark:text-zinc-300">{item.reported_by_name}</strong> •{' '}
                        {new Date(item.created_at).toLocaleString('es-ES')}
                      </p>
                    </div>

                    <div className="sm:text-right shrink-0">
                      <span className="text-[10px] uppercase font-bold text-stone-400 block">
                        Cantidad
                      </span>
                      <span className="text-lg font-black font-mono text-rose-600 dark:text-rose-400">
                        -{Number(item.quantity).toLocaleString('es-ES', { maximumFractionDigits: 3 })}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-stone-700 dark:text-zinc-300 bg-white dark:bg-zinc-950 p-2.5 rounded-xl border border-stone-200/70 dark:border-zinc-800">
                    {item.notes}
                  </p>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                    <div>
                      {item.evidence_image_url && (
                        <a
                          href={item.evidence_image_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 min-h-11 sm:min-h-0 text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Ver evidencia adjunta
                        </a>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={Boolean(processingId)}
                        onClick={() => void handleDecision(item.id, 'REJECT')}
                        className="min-h-11 sm:min-h-9 flex-1 sm:flex-initial text-xs font-bold border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 gap-1.5"
                      >
                        {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <XCircle className="w-3.5 h-3.5" />}
                        Rechazar
                      </Button>
                      <Button
                        type="button"
                        disabled={Boolean(processingId)}
                        onClick={() => void handleDecision(item.id, 'APPROVE')}
                        className="min-h-11 sm:min-h-9 flex-1 sm:flex-initial bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold gap-1.5"
                      >
                        {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        Aprobar
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </ModalPortal>
  );
}
