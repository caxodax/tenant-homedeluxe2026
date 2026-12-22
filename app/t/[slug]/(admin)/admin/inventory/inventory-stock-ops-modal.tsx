'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ShieldAlert, Flame, Upload, Loader2 } from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { uploadTenantMedia } from '@/lib/media-client';

export interface UpdatedStockBalance {
  store_id: string;
  product_id: string;
  variant_id?: string | null;
  quantity: number;
  in_transit_quantity: number;
  quarantine_quantity: number;
}

export interface StockOpsProduct {
  id: string;
  name: string;
  current_stock: string | number;
  quarantine_quantity?: string | number;
  variants?: Array<{ id: string; name: string; current_stock?: string | number }>;
}

interface ShrinkageReason { code: string; name: string; category: string; requires_photo: boolean; }

export function InventoryStockOpsModal({
  slug, storeId, product, isInventoryBatchesActive = false, onClose, onStockMutated,
}: {
  slug: string; storeId: string; product: StockOpsProduct | null; isInventoryBatchesActive?: boolean; onClose: () => void; onStockMutated: (balances: UpdatedStockBalance[]) => void;
}) {
  const [tab, setTab] = useState<'QUARANTINE' | 'SHRINKAGE'>('QUARANTINE');
  const [direction, setDirection] = useState<'TO_QUARANTINE' | 'RELEASE_TO_SELLABLE'>('TO_QUARANTINE');
  const [variantId, setVariantId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [batches, setBatches] = useState<Array<{ id: string; batch_number: string; variant_id: string | null; current_quantity: string | number; quarantine_quantity: string | number; status: string }>>([]);
  const [quantity, setQuantity] = useState('1');
  const [notes, setNotes] = useState('');
  const [reasons, setReasons] = useState<ShrinkageReason[]>([]);
  const [reasonCode, setReasonCode] = useState('DAMAGED');
  const [fromQuarantine, setFromQuarantine] = useState(false);
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!product) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setVariantId('');
      setBatchId('');
      setBatches([]);
      setQuantity('1');
      setNotes('');
      setFromQuarantine(false);
      setEvidenceUrl('');
      fetch(`/api/tenant/${slug}/inventory/shrinkages?status=POSTED`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (active && d?.reasons?.length) {
            setReasons(d.reasons);
            setReasonCode(d.reasons[0].code);
          }
        })
        .catch(() => {});
      if (isInventoryBatchesActive) {
        fetch(`/api/tenant/${slug}/inventory/batches?product_id=${product.id}${storeId ? `&store_id=${storeId}` : ''}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (active && d?.batches) setBatches(d.batches.filter((b: { status: string }) => b.status !== 'EXHAUSTED'));
          })
          .catch(() => {});
      }
    });
    return () => {
      active = false;
    };
  }, [product, slug, storeId, isInventoryBatchesActive]);

  if (!product) return null;

  const activeReason = reasons.find((r) => r.code === reasonCode);

  const handleUpload = async (file?: File) => {
    if (!file) return;
    setUploading(true);
    try {
      const { url } = await uploadTenantMedia(file, slug, 'shrinkages');
      setEvidenceUrl(url);
      toast.success('Evidencia adjuntada');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error subiendo evidencia');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error('Ingresa una cantidad mayor a 0');
      return;
    }
    if (tab === 'SHRINKAGE' && activeReason?.requires_photo && !evidenceUrl) {
      toast.error(`El motivo "${activeReason.name}" requiere evidencia fotográfica`);
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = tab === 'QUARANTINE' ? `/api/tenant/${slug}/inventory/quarantine` : `/api/tenant/${slug}/inventory/shrinkages`;
      const payload = tab === 'QUARANTINE'
        ? { store_id: storeId, product_id: product.id, variant_id: variantId || null, quantity: qty, direction, notes: notes.trim(), batch_id: batchId || null }
        : { store_id: storeId, product_id: product.id, variant_id: variantId || null, reason_code: reasonCode, quantity: qty, notes: notes.trim(), from_quarantine: fromQuarantine, evidence_image_url: evidenceUrl || null, batch_id: batchId || null };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.error || 'No se pudo completar la operación');
        return;
      }

      if (Array.isArray(data.updated_balances) && data.updated_balances.length > 0) {
        onStockMutated(data.updated_balances);
      }
      toast.success(
        tab === 'QUARANTINE'
          ? 'Movimiento de cuarentena aplicado'
          : data.status === 'PENDING_APPROVAL'
            ? 'Merma enviada a aprobación gerencial'
            : 'Merma contabilizada en Kardex'
      );
      onClose();
    } catch {
      toast.error('Error de conexión');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalPortal isOpen={Boolean(product)} onClose={onClose}>
      <div className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-stone-950 dark:text-white">{product.name}</h3>
            <p className="text-xs text-stone-500">
              Vendible: <strong>{Number(product.current_stock || 0)}</strong> · Cuarentena:{' '}
              <strong>{Number(product.quarantine_quantity || 0)}</strong>
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-xs font-bold text-stone-400 hover:text-stone-700 cursor-pointer">
            ✕
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-stone-100 dark:bg-zinc-900">
          <button
            type="button"
            onClick={() => setTab('QUARANTINE')}
            className={`py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
              tab === 'QUARANTINE' ? 'bg-white dark:bg-zinc-800 shadow-2xs text-amber-600' : 'text-stone-500'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" /> Cuarentena 3D
          </button>
          <button
            type="button"
            onClick={() => setTab('SHRINKAGE')}
            className={`py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
              tab === 'SHRINKAGE' ? 'bg-white dark:bg-zinc-800 shadow-2xs text-rose-600' : 'text-stone-500'
            }`}
          >
            <Flame className="w-3.5 h-3.5" /> Merma / Baja
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {Boolean(product.variants && product.variants.length > 0) && (
            <select
              value={variantId}
              onChange={(e) => setVariantId(e.target.value)}
              className="w-full h-9 rounded-lg border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-base sm:text-xs font-medium"
            >
              <option value="">Producto base / sin variante</option>
              {product.variants!.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} (disp: {Number(v.current_stock ?? 0)})
                </option>
              ))}
            </select>
          )}

          {isInventoryBatchesActive && batches.length > 0 && (
            <select
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              className="w-full h-9 rounded-lg border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-base sm:text-xs font-mono"
            >
              <option value="">Asignación automática FIFO/FEFO (lote opcional)</option>
              {batches
                .filter((b) => !variantId || (b.variant_id || '') === variantId)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    Lote {b.batch_number} · disp: {Number(b.current_quantity)} · cuar: {Number(b.quarantine_quantity)}
                  </option>
                ))}
            </select>
          )}

          {tab === 'QUARANTINE' ? (
            <select
              value={direction}
              onChange={(e) => setDirection(e.target.value as 'TO_QUARANTINE' | 'RELEASE_TO_SELLABLE')}
              className="w-full h-9 rounded-lg border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-base sm:text-xs font-semibold"
            >
              <option value="TO_QUARANTINE">Apartar a Cuarentena (Vendible → Cuarentena)</option>
              <option value="RELEASE_TO_SELLABLE">Liberar a Venta (Cuarentena → Vendible)</option>
            </select>
          ) : (
            <>
              <select
                value={reasonCode}
                onChange={(e) => setReasonCode(e.target.value)}
                className="w-full h-9 rounded-lg border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-base sm:text-xs font-semibold"
              >
                {reasons.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.name} {r.requires_photo ? '(Foto obligatoria)' : ''}
                  </option>
                ))}
              </select>
              {Number(product.quarantine_quantity || 0) > 0 && (
                <label className="min-h-11 sm:min-h-0 flex items-center gap-2.5 text-xs font-medium cursor-pointer">
                  <input type="checkbox" checked={fromQuarantine} onChange={(e) => setFromQuarantine(e.target.checked)} className="h-5 w-5 sm:h-4 sm:w-4 rounded accent-emerald-600 cursor-pointer shrink-0" />
                  Descontar directamente desde stock en Cuarentena
                </label>
              )}
              <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-dashed border-stone-300 dark:border-zinc-700 text-xs cursor-pointer">
                <span className="flex items-center gap-1.5 text-stone-600 dark:text-zinc-300 truncate">
                  {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  {evidenceUrl ? 'Evidencia lista ✓' : `Subir foto${activeReason?.requires_photo ? ' *' : ' (opcional)'}`}
                </span>
                <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => handleUpload(e.target.files?.[0])} />
              </label>
            </>
          )}

          <div className="grid grid-cols-3 gap-2">
            <Input type="number" min={0.001} step="any" required value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="Cant." className="h-9 sm:text-xs font-mono" />
            <Input required value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Motivo detallado *" className="col-span-2 h-9 sm:text-xs" />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancelar</Button>
            <Button type="submit" size="sm" disabled={submitting || uploading}>
              {submitting ? 'Procesando...' : 'Aplicar'}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
