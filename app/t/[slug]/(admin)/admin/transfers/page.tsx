'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowLeftRight, Plus, Send, PackageCheck, Truck, X, Trash2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TransferReceiveModal } from './transfer-receive-modal';

const WaybillIssueModal = dynamic(() =>
  import('@/components/fiscal/waybill-issue-modal').then((m) => m.WaybillIssueModal)
);

interface StoreOption {
  id: string;
  name: string;
  code: string;
  store_type?: 'STORE' | 'WAREHOUSE_HUB' | 'DARK_STORE';
  resupply_from_store_id?: string | null;
}

interface OriginProductOption {
  id: string;
  name: string;
  sku: string | null;
  available_quantity: string | number;
  variants: Array<{
    id: string;
    name: string;
    sku: string | null;
    available_quantity: string | number;
  }>;
}

type TransferStatus =
  | 'REQUESTED'
  | 'DRAFT'
  | 'DISPATCHED'
  | 'RECEIVED_PARTIAL'
  | 'RECEIVED'
  | 'REJECTED'
  | 'CANCELLED';

interface TransferRow {
  id: string;
  transfer_number: string;
  origin_store_id: string;
  destination_store_id: string;
  origin_store_name: string;
  destination_store_name: string;
  status: TransferStatus;
  origin_type?: 'MANUAL' | 'AUTO_RESUPPLY' | 'BACKORDER';
  total_cost_primary?: string | number;
  notes: string | null;
  created_at: string;
  items: Array<{
    id: string;
    product_id: string;
    product_name: string;
    variant_name: string | null;
    quantity_requested?: string | number | null;
    quantity_dispatched: string | number;
    quantity_received: string | number | null;
    unit_cost_primary?: string | number;
    discrepancy_resolution?: 'NONE' | 'SHRINKAGE' | 'BACKORDER' | null;
    discrepancy_reason?: string | null;
  }>;
}

const STATUS_BADGE: Record<TransferStatus, { label: string; cls: string }> = {
  REQUESTED: { label: 'Solicitado (Pull)', cls: 'bg-sky-500/10 text-sky-600' },
  DRAFT: { label: 'Borrador', cls: 'bg-zinc-500/10 text-zinc-600' },
  DISPATCHED: { label: 'En Tránsito', cls: 'bg-amber-500/10 text-amber-600' },
  RECEIVED_PARTIAL: { label: 'Recibido Parcial', cls: 'bg-orange-500/10 text-orange-600' },
  RECEIVED: { label: 'Recibido', cls: 'bg-emerald-500/10 text-emerald-600' },
  REJECTED: { label: 'Rechazado', cls: 'bg-rose-500/10 text-rose-600' },
  CANCELLED: { label: 'Cancelado', cls: 'bg-muted text-muted-foreground' },
};

export default function TransfersAdminPage() {
  const params = useParams();
  const slug = (params?.slug as string) || '';

  const [stores, setStores] = useState<StoreOption[]>([]);
  const [allowedStoreIds, setAllowedStoreIds] = useState<string[] | null>(null);
  const [originProducts, setOriginProducts] = useState<OriginProductOption[]>([]);
  const [loadingOriginStock, setLoadingOriginStock] = useState(false);
  const [transfers, setTransfers] = useState<TransferRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [receivingTransfer, setReceivingTransfer] = useState<TransferRow | null>(null);
  const [waybillTransfer, setWaybillTransfer] = useState<TransferRow | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [originId, setOriginId] = useState('');
  const [destId, setDestId] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<Array<{ product_id: string; variant_id: string; quantity: number }>>([
    { product_id: '', variant_id: '', quantity: 1 },
  ]);

  const canOperateStore = (storeId: string) =>
    allowedStoreIds === null || allowedStoreIds.includes(storeId);

  const loadData = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/transfers`);
      const data = await res.json();
      if (data.success) {
        setStores(data.stores || []);
        setAllowedStoreIds(data.allowed_store_ids ?? null);
        setTransfers(data.transfers || []);
        if (data.stores?.length >= 2 && !originId) {
          const hub = data.stores.find((s: StoreOption) => s.store_type === 'WAREHOUSE_HUB');
          const firstOrigin = hub || data.stores[0];
          const firstDest = data.stores.find((s: StoreOption) => s.id !== firstOrigin.id) || data.stores[1];
          setOriginId(firstOrigin.id);
          setDestId(firstDest.id);
        }
      }
    } catch {
      toast.error('Error al cargar traslados');
    } finally {
      setLoading(false);
    }
  }, [slug, originId]);

  const loadOriginStock = useCallback(async (targetOriginId: string) => {
    if (!slug || !targetOriginId) return;
    setLoadingOriginStock(true);
    try {
      const res = await fetch(
        `/api/tenant/${slug}/transfers?mode=origin_stock&origin_store_id=${encodeURIComponent(targetOriginId)}`
      );
      const data = await res.json();
      if (data.success) {
        setOriginProducts(data.products || []);
      }
    } catch {
      toast.error('Error al consultar stock disponible de origen');
    } finally {
      setLoadingOriginStock(false);
    }
  }, [slug]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (modalOpen && originId) {
      loadOriginStock(originId);
    }
  }, [modalOpen, originId, loadOriginStock]);

  const handleAction = async (transferId: string, action: 'DISPATCH' | 'CANCEL') => {
    try {
      const res = await fetch(`/api/tenant/${slug}/transfers`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, transfer_id: transferId }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'No se pudo procesar la acción');
        return;
      }
      toast.success(
        action === 'DISPATCH'
          ? 'Mercancía despachada hacia Tránsito'
          : 'Traslado cancelado'
      );
      loadData();
    } catch {
      toast.error('Error de conexión');
    }
  };

  const handleSmartPull = async () => {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/transfers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'GENERATE_RESUPPLY' }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Error ejecutando Smart Pull');
        return;
      }
      const createdCount = Array.isArray(data.created_transfers) ? data.created_transfers.length : 0;
      const shortageCount = Array.isArray(data.shortage_for_purchase) ? data.shortage_for_purchase.length : 0;
      if (createdCount === 0 && shortageCount === 0) {
        toast.info('Sin reposiciones pendientes: el stock + tránsito cubre tus mínimos');
      } else {
        toast.success(
          `Smart Pull: ${createdCount} solicitud(es) creada(s)${shortageCount > 0 ? `, ${shortageCount} con déficit en CEDIS` : ''}`
        );
      }
      loadData();
    } catch {
      toast.error('Error de conexión');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreate = async (mode: 'REQUESTED' | 'DRAFT' | 'DISPATCH_NOW') => {
    const validItems = items.filter((i) => i.product_id && i.quantity > 0);
    if (!originId || !destId || originId === destId) {
      toast.error('Selecciona sedes de origen y destino distintas');
      return;
    }
    if (validItems.length === 0) {
      toast.error('Agrega al menos un producto válido');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/transfers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin_store_id: originId,
          destination_store_id: destId,
          notes: notes || null,
          initial_status: mode === 'REQUESTED' ? 'REQUESTED' : 'DRAFT',
          auto_dispatch: mode === 'DISPATCH_NOW',
          items: validItems.map((i) => ({
            product_id: i.product_id,
            variant_id: i.variant_id || null,
            quantity: Number(i.quantity),
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Error al crear traslado');
        return;
      }
      toast.success(
        mode === 'DISPATCH_NOW'
          ? 'Traslado despachado hacia Tránsito'
          : mode === 'REQUESTED'
            ? 'Solicitud de reabastecimiento enviada'
            : 'Borrador de traslado guardado'
      );
      setModalOpen(false);
      setNotes('');
      setItems([{ product_id: '', variant_id: '', quantity: 1 }]);
      loadData();
    } catch {
      toast.error('Error de conexión');
    } finally {
      setSubmitting(false);
    }
  };

  const hasResupplyConfigured = stores.some((s) => Boolean(s.resupply_from_store_id));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <ArrowLeftRight className="h-6 w-6 text-primary" />
            Traslados y Tránsito entre Sedes
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Solicitudes Pull, despacho valorizado en tránsito, backorders y mermas en ruta.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasResupplyConfigured && (
            <Button
              variant="outline"
              onClick={handleSmartPull}
              disabled={submitting || stores.length < 2}
              className="gap-2"
            >
              <Sparkles className="h-4 w-4 text-sky-600" />
              Auto-Reabastecer (Pull)
            </Button>
          )}
          <Button
            onClick={() => setModalOpen(true)}
            disabled={stores.length < 2}
            className="gap-2"
          >
            <Plus className="h-4 w-4" />
            {stores.length < 2 ? 'Requiere 2+ sucursales' : 'Nuevo Traslado'}
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-28 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] animate-pulse" />
          ))}
        </div>
      ) : transfers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 dark:border-zinc-700 bg-white/60 dark:bg-[#141416]/60 p-12 text-center text-muted-foreground">
          No hay traslados de mercancía registrados aún.
        </div>
      ) : (
        <div className="space-y-3">
          {transfers.map((tr) => {
            const badge = STATUS_BADGE[tr.status] || STATUS_BADGE.DRAFT;
            const totalCost = Number(tr.total_cost_primary || 0);
            const canDispatch =
              (tr.status === 'DRAFT' || tr.status === 'REQUESTED') && canOperateStore(tr.origin_store_id);
            const canCancel =
              (tr.status === 'DRAFT' && canOperateStore(tr.origin_store_id)) ||
              (tr.status === 'REQUESTED' && (canOperateStore(tr.origin_store_id) || canOperateStore(tr.destination_store_id)));
            const canReceive = tr.status === 'DISPATCHED' && canOperateStore(tr.destination_store_id);

            return (
              <div key={tr.id} className="rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] p-5 space-y-3 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-sm">{tr.transfer_number}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.cls}`}>
                      {badge.label}
                    </span>
                    {tr.origin_type === 'AUTO_RESUPPLY' && (
                      <span className="rounded-full bg-sky-500/10 text-sky-600 px-2 py-0.5 text-[11px] font-medium">
                        Smart Pull
                      </span>
                    )}
                    {tr.origin_type === 'BACKORDER' && (
                      <span className="rounded-full bg-purple-500/10 text-purple-600 px-2 py-0.5 text-[11px] font-medium">
                        Backorder
                      </span>
                    )}
                    {totalCost > 0 && (
                      <span className="text-xs font-mono text-muted-foreground">
                        Costo: {totalCost.toFixed(2)}
                      </span>
                    )}
                  </div>
                  <div className="text-sm font-medium">
                    {tr.origin_store_name} → {tr.destination_store_name}
                  </div>
                </div>

                <div className="text-xs text-muted-foreground space-y-1">
                  {tr.items.map((it) => (
                    <div key={it.id} className="flex justify-between gap-2 border-b border-border/40 py-1 last:border-0">
                      <span>
                        {it.product_name} {it.variant_name ? `(${it.variant_name})` : ''}
                        {it.discrepancy_resolution && it.discrepancy_resolution !== 'NONE' && (
                          <span className="ml-2 text-[11px] text-amber-600 font-medium">
                            [{it.discrepancy_resolution}]
                          </span>
                        )}
                      </span>
                      <span className="font-mono font-medium text-foreground shrink-0">
                        {Number(it.quantity_dispatched)} und
                        {it.quantity_received !== null && ` (Recibido: ${Number(it.quantity_received)})`}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  {canCancel && (
                    <Button size="sm" variant="ghost" onClick={() => handleAction(tr.id, 'CANCEL')}>
                      Cancelar
                    </Button>
                  )}
                  {canDispatch && (
                    <Button size="sm" onClick={() => handleAction(tr.id, 'DISPATCH')} className="gap-1.5">
                      <Send className="h-3.5 w-3.5" /> Despachar
                    </Button>
                  )}
                  {canReceive && (
                    <Button size="sm" onClick={() => setReceivingTransfer(tr)} className="gap-1.5">
                      <PackageCheck className="h-3.5 w-3.5" /> Confirmar Recepción
                    </Button>
                  )}
                  {['DISPATCHED', 'RECEIVED_PARTIAL', 'RECEIVED'].includes(tr.status) && (
                    <Button size="sm" variant="outline" onClick={() => setWaybillTransfer(tr)} className="gap-1.5">
                      <Truck className="h-3.5 w-3.5" /> Emitir Guía
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {receivingTransfer && (
        <TransferReceiveModal
          slug={slug}
          transfer={receivingTransfer}
          onClose={() => setReceivingTransfer(null)}
          onReceived={() => {
            setReceivingTransfer(null);
            loadData();
          }}
        />
      )}

      {waybillTransfer && (
        <WaybillIssueModal
          slug={slug}
          stockTransferId={waybillTransfer.id}
          defaultRecipientName={waybillTransfer.destination_store_name}
          onClose={() => setWaybillTransfer(null)}
          onIssued={() => setWaybillTransfer(null)}
        />
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 text-stone-950 dark:text-zinc-100 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Nueva Guía de Traslado</h2>
              <button onClick={() => setModalOpen(false)} className="text-muted-foreground hover:text-foreground">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium">Sede Origen</label>
                <select
                  className="w-full h-9 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-sm"
                  value={originId}
                  onChange={(e) => setOriginId(e.target.value)}
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium">Sede Destino</label>
                <select
                  className="w-full h-9 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-sm"
                  value={destId}
                  onChange={(e) => setDestId(e.target.value)}
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium">
                  Productos a trasladar {loadingOriginStock ? '(cargando stock...)' : ''}
                </label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setItems([...items, { product_id: '', variant_id: '', quantity: 1 }])}
                >
                  + Agregar ítem
                </Button>
              </div>
              {!loadingOriginStock && originProducts.length === 0 && (
                <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 rounded-lg px-3 py-2">
                  La sede origen no tiene productos con existencias físicas ni seguimiento de inventario activo.
                </p>
              )}
              {items.map((it, idx) => {
                const prod = originProducts.find((p) => p.id === it.product_id);
                return (
                  <div key={idx} className="flex gap-2 items-center">
                    <select
                      className="flex-1 h-9 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-sm"
                      value={it.product_id}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx] = { ...next[idx], product_id: e.target.value, variant_id: '' };
                        setItems(next);
                      }}
                    >
                      <option value="">Seleccionar producto...</option>
                      {originProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (disp: {Number(p.available_quantity)})
                        </option>
                      ))}
                    </select>

                    {prod && prod.variants.length > 0 && (
                      <select
                        className="w-36 h-9 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-sm"
                        value={it.variant_id}
                        onChange={(e) => {
                          const next = [...items];
                          next[idx] = { ...next[idx], variant_id: e.target.value };
                          setItems(next);
                        }}
                      >
                        <option value="">Base</option>
                        {prod.variants.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name} ({Number(v.available_quantity)})
                          </option>
                        ))}
                      </select>
                    )}

                    <Input
                      type="number"
                      min={0.001}
                      step="any"
                      className="w-20"
                      value={it.quantity}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx] = { ...next[idx], quantity: Number(e.target.value) };
                        setItems(next);
                      }}
                    />

                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setItems(items.filter((_, i) => i !== idx))}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div>
              <label className="text-xs font-medium">Notas (Opcional)</label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Motivo del traslado..." />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {canOperateStore(destId) && (
                <Button type="button" variant="outline" disabled={submitting} onClick={() => handleCreate('REQUESTED')}>
                  Solicitar (Pull)
                </Button>
              )}
              {canOperateStore(originId) && (
                <>
                  <Button type="button" variant="outline" disabled={submitting} onClick={() => handleCreate('DRAFT')}>
                    Guardar Borrador
                  </Button>
                  <Button type="button" disabled={submitting} onClick={() => handleCreate('DISPATCH_NOW')}>
                    {submitting ? 'Procesando...' : 'Despachar Ahora'}
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
