'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { generateIdempotencyKey } from '@/lib/idempotency';
import { useParams } from 'next/navigation';
import { toast } from 'sonner';
import {
  AlertCircle,
  ArrowLeftRight,
  Plus,
  Send,
  PackageCheck,
  RefreshCw,
  Search,
  Truck,
  X,
  Trash2,
  Sparkles,
} from 'lucide-react';
import { getCurrencySymbol } from '@/lib/utils';
import {
  DISCREPANCY_RESOLUTION_LABELS,
  formatAdminEnum,
} from '@/lib/admin/enum-labels';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ModalPortal } from '@/components/ui/modal-portal';
import { TablePaginationBar } from '@/components/ui/table';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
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
  CANCELLED: { label: 'Cancelado', cls: 'bg-stone-100 dark:bg-zinc-800 text-stone-600 dark:text-zinc-400' },
};

export default function TransfersAdminPage() {
  const params = useParams();
  const slug = (params?.slug as string) || '';

  const [stores, setStores] = useState<StoreOption[]>([]);
  const [allowedStoreIds, setAllowedStoreIds] = useState<string[] | null>(null);
  const [originProducts, setOriginProducts] = useState<OriginProductOption[]>([]);
  const [loadingOriginStock, setLoadingOriginStock] = useState(false);
  const [transfers, setTransfers] = useState<TransferRow[]>([]);
  const [primaryCurrency, setPrimaryCurrency] = useState('USD');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TransferStatus>('ALL');
  const [searchQ, setSearchQ] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [receivingTransfer, setReceivingTransfer] = useState<TransferRow | null>(null);
  const [waybillTransfer, setWaybillTransfer] = useState<TransferRow | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [busyTransferId, setBusyTransferId] = useState<string | null>(null);
  const [confirmCancelTransfer, setConfirmCancelTransfer] = useState<TransferRow | null>(null);
  const createIdempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!modalOpen) {
      createIdempotencyKeyRef.current = null;
    }
  }, [modalOpen]);

  const [originId, setOriginId] = useState('');
  const [destId, setDestId] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<Array<{ product_id: string; variant_id: string; quantity: number }>>([
    { product_id: '', variant_id: '', quantity: 1 },
  ]);
  const initializedStoresRef = useRef(false);
  const loadAbortRef = useRef<AbortController | null>(null);

  const canOperateStore = (storeId: string) =>
    allowedStoreIds === null || allowedStoreIds.includes(storeId);

  const loadData = useCallback(async () => {
    if (!slug) return;
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/tenant/${slug}/transfers?page=${page}&limit=${pageSize}`, {
        signal: controller.signal,
      });
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'No se pudieron cargar los traslados');
      }
      setStores(data.stores || []);
      setAllowedStoreIds(data.allowed_store_ids ?? null);
      setTransfers(data.transfers || []);
      if (data.primary_currency) setPrimaryCurrency(String(data.primary_currency));
      setPagination({
        total: data.pagination?.total ?? (data.transfers?.length || 0),
        totalPages: data.pagination?.totalPages ?? 1,
      });
      if (data.stores?.length >= 2 && !initializedStoresRef.current) {
        initializedStoresRef.current = true;
        const hub = data.stores.find((s: StoreOption) => s.store_type === 'WAREHOUSE_HUB');
        const firstOrigin = hub || data.stores[0];
        const firstDest = data.stores.find((s: StoreOption) => s.id !== firstOrigin.id) || data.stores[1];
        setOriginId(firstOrigin.id);
        setDestId(firstDest.id);
      }
    } catch (err) {
      if ((err instanceof DOMException && err.name === 'AbortError') || controller.signal.aborted) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Error al cargar traslados';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [slug, page, pageSize]);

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
    const id = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => {
      window.clearTimeout(id);
      loadAbortRef.current?.abort();
    };
  }, [loadData]);

  useEffect(() => {
    if (!modalOpen || !originId) return;
    const id = window.setTimeout(() => {
      void loadOriginStock(originId);
    }, 0);
    return () => window.clearTimeout(id);
  }, [modalOpen, originId, loadOriginStock]);

  const handleAction = async (transferId: string, action: 'DISPATCH' | 'CANCEL') => {
    if (busyTransferId === transferId) return;
    setBusyTransferId(transferId);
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
      if (action === 'CANCEL') setConfirmCancelTransfer(null);
      loadData();
    } catch {
      toast.error('Error de conexión');
    } finally {
      setBusyTransferId(null);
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
      const idempotencyKey =
        createIdempotencyKeyRef.current ??
        (createIdempotencyKeyRef.current = generateIdempotencyKey());
      const res = await fetch(`/api/tenant/${slug}/transfers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin_store_id: originId,
          destination_store_id: destId,
          notes: notes || null,
          initial_status: mode === 'REQUESTED' ? 'REQUESTED' : 'DRAFT',
          auto_dispatch: mode === 'DISPATCH_NOW',
          idempotency_key: idempotencyKey,
          items: validItems.map((i) => ({
            product_id: i.product_id,
            variant_id: i.variant_id || null,
            quantity: Number(i.quantity),
          })),
        }),
      });
      if (res.ok || res.status < 500) {
        createIdempotencyKeyRef.current = null;
      }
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
  const priSym = getCurrencySymbol(primaryCurrency);
  const filteredTransfers = transfers.filter((tr) => {
    if (statusFilter !== 'ALL' && tr.status !== statusFilter) return false;
    const q = searchQ.trim().toLowerCase();
    if (!q) return true;
    return (
      tr.transfer_number.toLowerCase().includes(q) ||
      tr.origin_store_name.toLowerCase().includes(q) ||
      tr.destination_store_name.toLowerCase().includes(q)
    );
  });
  const isModalDirty = Boolean(notes.trim() || items.some((i) => Boolean(i.product_id)));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <ArrowLeftRight className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
            Traslados y Tránsito entre Sedes
          </h1>
          <p className="text-sm text-stone-500 dark:text-zinc-400 mt-1">
            Solicitudes Pull, despacho valorizado en tránsito, backorders y mermas en ruta.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasResupplyConfigured && (
            <Button
              variant="outline"
              onClick={handleSmartPull}
              disabled={submitting || stores.length < 2}
              className="min-h-11 sm:min-h-0 sm:h-9 gap-2"
            >
              <Sparkles className="h-4 w-4 text-sky-600" />
              Auto-Reabastecer (Pull)
            </Button>
          )}
          <Button
            onClick={() => setModalOpen(true)}
            disabled={stores.length < 2}
            className="min-h-11 sm:min-h-0 sm:h-9 gap-2"
          >
            <Plus className="h-4 w-4" />
            {stores.length < 2 ? 'Requiere 2+ sucursales' : 'Nuevo Traslado'}
          </Button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            type="text"
            aria-label="Buscar traslado"
            placeholder="Buscar número o sede..."
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            className="pl-9 min-h-11 sm:min-h-0 sm:h-9 text-base sm:text-xs"
          />
        </div>
        <select
          aria-label="Filtrar traslados por estado"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | TransferStatus)}
          className="min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-base sm:text-xs font-medium text-stone-900 dark:text-zinc-100"
        >
          <option value="ALL">Todos los estados</option>
          {(Object.entries(STATUS_BADGE) as Array<[TransferStatus, { label: string; cls: string }]>).map(
            ([key, val]) => (
              <option key={key} value={key}>
                {val.label}
              </option>
            )
          )}
        </select>
      </div>

      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Cargando traslados">
          {[1, 2].map((i) => (
            <div key={i} className="h-28 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] animate-pulse" />
          ))}
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 p-6 text-center space-y-3"
        >
          <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
          <div>
            <p className="font-bold text-sm text-stone-900 dark:text-white">No se pudieron cargar los traslados</p>
            <p className="text-xs text-stone-500 dark:text-zinc-400 mt-1">{loadError}</p>
          </div>
          <Button
            type="button"
            onClick={() => void loadData()}
            className="min-h-11 sm:min-h-9 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Reintentar
          </Button>
        </div>
      ) : filteredTransfers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 dark:border-zinc-700 bg-white/60 dark:bg-[#141416]/60 p-12 text-center text-stone-500 dark:text-zinc-400">
          No hay traslados de mercancía que coincidan con el filtro.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTransfers.map((tr) => {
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
                      <span className="text-xs font-mono text-stone-500 dark:text-zinc-400">
                        Costo: {priSym}{totalCost.toFixed(2)}
                      </span>
                    )}
                  </div>
                  <div className="text-sm font-medium">
                    {tr.origin_store_name} → {tr.destination_store_name}
                  </div>
                </div>

                <div className="text-xs text-stone-500 dark:text-zinc-400 space-y-1">
                  {tr.items.map((it) => (
                    <div key={it.id} className="flex justify-between gap-2 border-b border-stone-200/70 dark:border-zinc-800/70 py-1 last:border-0">
                      <span>
                        {it.product_name} {it.variant_name ? `(${it.variant_name})` : ''}
                        {it.discrepancy_resolution && it.discrepancy_resolution !== 'NONE' && (
                          <span className="ml-2 text-[11px] text-amber-600 font-medium">
                            [{formatAdminEnum(DISCREPANCY_RESOLUTION_LABELS, it.discrepancy_resolution)}]
                          </span>
                        )}
                      </span>
                      <span className="font-mono font-medium text-stone-950 dark:text-white shrink-0">
                        {Number(it.quantity_dispatched)} und
                        {it.quantity_received !== null && ` (Recibido: ${Number(it.quantity_received)})`}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  {canCancel && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busyTransferId === tr.id}
                      onClick={() => setConfirmCancelTransfer(tr)}
                      className="min-h-11 sm:min-h-8"
                    >
                      Cancelar
                    </Button>
                  )}
                  {canDispatch && (
                    <Button
                      size="sm"
                      disabled={busyTransferId === tr.id}
                      onClick={() => handleAction(tr.id, 'DISPATCH')}
                      className="min-h-11 sm:min-h-8 gap-1.5"
                    >
                      <Send className="h-3.5 w-3.5" /> Despachar
                    </Button>
                  )}
                  {canReceive && (
                    <Button size="sm" onClick={() => setReceivingTransfer(tr)} className="min-h-11 sm:min-h-8 gap-1.5">
                      <PackageCheck className="h-3.5 w-3.5" /> Confirmar Recepción
                    </Button>
                  )}
                  {['DISPATCHED', 'RECEIVED_PARTIAL', 'RECEIVED'].includes(tr.status) && (
                    <Button size="sm" variant="outline" onClick={() => setWaybillTransfer(tr)} className="min-h-11 sm:min-h-8 gap-1.5">
                      <Truck className="h-3.5 w-3.5" /> Emitir Guía
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {(pagination.total > 0 || transfers.length > 0) && (
        <TablePaginationBar
          page={page}
          totalPages={pagination.totalPages}
          totalItems={pagination.total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          itemLabel="traslados"
          isLoading={loading}
        />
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
        <ModalPortal
          isOpen={modalOpen}
          onClose={() => !submitting && setModalOpen(false)}
          closeOnBackdropClick={!submitting}
          closeOnEscape={!submitting}
          isDirty={isModalDirty}
          ariaLabel="Nueva Guía de Traslado"
        >
          <div className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 text-stone-950 dark:text-zinc-100 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Nueva Guía de Traslado</h2>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Cerrar guía de traslado" className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-stone-500 dark:text-zinc-400 hover:text-stone-950 dark:hover:text-white cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="transfer-origin" className="text-xs font-medium block mb-1">Sede Origen</label>
                <select
                  id="transfer-origin"
                  className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-base sm:text-sm"
                  value={originId}
                  onChange={(e) => setOriginId(e.target.value)}
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="transfer-dest" className="text-xs font-medium block mb-1">Sede Destino</label>
                <select
                  id="transfer-dest"
                  className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-base sm:text-sm"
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
                  className="min-h-11 sm:min-h-8"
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
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:flex gap-2 sm:items-center p-2.5 sm:p-0 rounded-xl sm:rounded-none border sm:border-0 border-stone-200/80 dark:border-zinc-800/80 bg-stone-50/50 sm:bg-transparent dark:bg-zinc-900/40 sm:dark:bg-transparent"
                  >
                    <select
                      className="w-full sm:flex-1 min-h-11 sm:min-h-0 sm:h-9 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-base sm:text-sm"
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
                        className="w-full sm:w-36 min-h-11 sm:min-h-0 sm:h-9 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-base sm:text-sm"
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

                    <div className="flex items-center gap-2 sm:contents">
                      <Input
                        type="number"
                        min={0.001}
                        step="any"
                        className="flex-1 sm:w-20 min-h-11 sm:min-h-0 text-base sm:text-sm"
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
                          aria-label="Quitar ítem"
                          className="min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center rounded-lg text-stone-500 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div>
              <label htmlFor="transfer-notes" className="text-xs font-medium block mb-1">Notas (Opcional)</label>
              <Input id="transfer-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Motivo del traslado..." className="min-h-11 sm:min-h-0" />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {canOperateStore(destId) && (
                <Button type="button" variant="outline" disabled={submitting} onClick={() => handleCreate('REQUESTED')} className="min-h-11 sm:min-h-9">
                  Solicitar (Pull)
                </Button>
              )}
              {canOperateStore(originId) && (
                <>
                  <Button type="button" variant="outline" disabled={submitting} onClick={() => handleCreate('DRAFT')} className="min-h-11 sm:min-h-9">
                    Guardar Borrador
                  </Button>
                  <Button type="button" disabled={submitting} onClick={() => handleCreate('DISPATCH_NOW')} className="min-h-11 sm:min-h-9">
                    {submitting ? 'Procesando...' : 'Despachar Ahora'}
                  </Button>
                </>
              )}
            </div>
          </div>
        </ModalPortal>
      )}

      <ConfirmDialog
        isOpen={Boolean(confirmCancelTransfer)}
        title="Cancelar traslado entre sedes"
        description={
          confirmCancelTransfer
            ? `¿Seguro que deseas cancelar el traslado ${confirmCancelTransfer.transfer_number} (${confirmCancelTransfer.origin_store_name} → ${confirmCancelTransfer.destination_store_name})?`
            : ''
        }
        confirmLabel="Sí, cancelar traslado"
        variant="danger"
        busy={Boolean(confirmCancelTransfer && busyTransferId === confirmCancelTransfer.id)}
        onConfirm={() => {
          if (confirmCancelTransfer) void handleAction(confirmCancelTransfer.id, 'CANCEL');
        }}
        onCancel={() => {
          if (!busyTransferId) setConfirmCancelTransfer(null);
        }}
      />
    </div>
  );
}
