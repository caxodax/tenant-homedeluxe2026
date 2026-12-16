'use client';

import { useId, useState } from 'react';
import { Loader2, Layers } from 'lucide-react';
import { toast } from 'sonner';
import { useRemoteProductSearch } from '@/lib/ui/use-remote-product-search';
import { ModalPortal } from '@/components/ui/modal-portal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface BatchProductOption {
  id: string;
  name: string;
  sku?: string | null;
  cost_price?: number | string | null;
  variants?: Array<{ id: string; name: string; sku?: string | null }>;
}

export interface BatchStoreOption {
  id: string;
  name: string;
}

export function BatchCreateModal({
  slug,
  isOpen,
  stores,
  products,
  fixedProduct,
  defaultStoreId,
  currency,
  onClose,
  onCreated,
}: {
  slug: string;
  isOpen: boolean;
  stores: BatchStoreOption[];
  products?: BatchProductOption[];
  fixedProduct?: BatchProductOption;
  defaultStoreId?: string | null;
  currency: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const uid = useId();
  const initialProd = fixedProduct || products?.[0];
  const initialProdId = initialProd?.id || '';
  const initialCostPrimary = String(Number(initialProd?.cost_price || 0) || '');
  const [storeId, setStoreId] = useState(defaultStoreId || stores[0]?.id || '');
  const [productId, setProductId] = useState(initialProdId);
  const [variantId, setVariantId] = useState('');
  const [originType, setOriginType] = useState<'MANUAL' | 'OPENING_BALANCE'>('MANUAL');
  const [quantity, setQuantity] = useState('1');
  const [costPrimary, setCostPrimary] = useState(initialCostPrimary);
  const [batchNumber, setBatchNumber] = useState('');
  const [manufactureDate, setManufactureDate] = useState('');
  const [expirationDate, setExpirationDate] = useState('');
  const [locationBin, setLocationBin] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const searchableProducts = useRemoteProductSearch(
    slug,
    productSearch,
    products || [],
    25,
    isOpen && !fixedProduct
  );

  if (!isOpen) return null;

  const activeProduct = fixedProduct || searchableProducts.find((p) => p.id === productId);
  const variants = activeProduct?.variants || [];
  const isDirty = Boolean(
    batchNumber.trim() ||
      manufactureDate ||
      expirationDate ||
      locationBin.trim() ||
      notes.trim() ||
      variantId ||
      quantity !== '1' ||
      originType !== 'MANUAL' ||
      productId !== initialProdId ||
      costPrimary !== initialCostPrimary
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetProd = fixedProduct?.id || productId;
    const qtyNum = Number(quantity);
    const costNum = Number(costPrimary || 0);
    if (!storeId || !targetProd || !Number.isFinite(qtyNum) || qtyNum <= 0) {
      toast.error('Sucursal, producto y cantidad > 0 son obligatorios.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/inventory/batches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          store_id: storeId,
          product_id: targetProd,
          variant_id: variantId || null,
          origin_type: originType,
          quantity: qtyNum,
          cost_primary: Number.isFinite(costNum) && costNum >= 0 ? costNum : 0,
          batch_number: batchNumber.trim() || null,
          manufacture_date: manufactureDate || null,
          expiration_date: expirationDate || null,
          location_bin: locationBin.trim() || null,
          notes: notes.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast.error(data.error || 'No se pudo registrar el lote');
        return;
      }
      toast.success(`Lote ${data.batch?.batch_number || ''} registrado`);
      onCreated();
      onClose();
    } catch {
      toast.error('Error de conexión al guardar el lote');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalPortal
      isOpen={isOpen}
      onClose={onClose}
      closeOnBackdropClick={!submitting}
      closeOnEscape={!submitting}
      isDirty={isDirty && !submitting}
    >
      <div className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 rounded-2xl w-full max-w-lg p-4 sm:p-5 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-stone-950 dark:text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-600" />
              Registrar Nuevo Lote
            </h3>
            <p className="text-xs text-stone-500 dark:text-zinc-400">
              {originType === 'OPENING_BALANCE'
                ? 'Asigna existencias previas de esta sucursal sin duplicar el Kardex.'
                : 'Ingresa mercancía nueva sumando stock al Kardex en la sucursal.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de nuevo lote"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 inline-flex items-center justify-center rounded-lg text-xs font-bold text-stone-400 hover:text-stone-700 dark:hover:text-zinc-200 cursor-pointer shrink-0"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <Label htmlFor={`${uid}-originType`} className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Modalidad de Ingreso</Label>
              <select
                id={`${uid}-originType`}
                value={originType}
                onChange={(e) => setOriginType(e.target.value as 'MANUAL' | 'OPENING_BALANCE')}
                className="w-full min-h-11 sm:min-h-0 sm:h-9 mt-1 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-base sm:text-xs font-semibold"
              >
                <option value="MANUAL">Entrada Manual (+ Stock Kardex)</option>
                <option value="OPENING_BALANCE">Carga Inicial (Stock Ya Existente)</option>
              </select>
            </div>
            <div>
              <Label htmlFor={`${uid}-storeId`} className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Sucursal *</Label>
              <select
                id={`${uid}-storeId`}
                value={storeId}
                onChange={(e) => setStoreId(e.target.value)}
                className="w-full min-h-11 sm:min-h-0 sm:h-9 mt-1 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-base sm:text-xs font-semibold"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>

          {!fixedProduct && products && (
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-productId`} className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Producto *</Label>
              <Input
                type="search"
                aria-label="Buscar producto por nombre o SKU"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Buscar producto por nombre o SKU..."
                className="min-h-11 sm:min-h-0 sm:h-9 sm:text-xs"
              />
              <select
                id={`${uid}-productId`}
                value={productId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setProductId(nextId);
                  setVariantId('');
                  const nextProd = searchableProducts.find((p) => p.id === nextId);
                  if (nextProd?.cost_price) setCostPrimary(String(Number(nextProd.cost_price)));
                }}
                className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-base sm:text-xs font-semibold"
              >
                {searchableProducts.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} {p.sku ? `(${p.sku})` : ''}</option>
                ))}
              </select>
            </div>
          )}

          {variants.length > 0 && (
            <div>
              <Label htmlFor={`${uid}-variantId`} className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Variante</Label>
              <select
                id={`${uid}-variantId`}
                value={variantId}
                onChange={(e) => setVariantId(e.target.value)}
                className="w-full min-h-11 sm:min-h-0 sm:h-9 mt-1 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-base sm:text-xs font-medium"
              >
                <option value="">Producto base / sin variante</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <Label htmlFor={`${uid}-quantity`} className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Cantidad *</Label>
              <Input id={`${uid}-quantity`} type="number" inputMode="decimal" step="0.001" min="0.001" required value={quantity} onChange={(e) => setQuantity(e.target.value)} className="min-h-11 sm:min-h-0 sm:h-9 mt-1 sm:text-xs font-mono font-bold" />
            </div>
            <div>
              <Label htmlFor={`${uid}-costPrimary`} className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Costo Unit. ({currency}) *</Label>
              <Input id={`${uid}-costPrimary`} type="number" inputMode="decimal" step="0.0001" min="0" required value={costPrimary} onChange={(e) => setCostPrimary(e.target.value)} className="min-h-11 sm:min-h-0 sm:h-9 mt-1 sm:text-xs font-mono font-bold" />
            </div>
            <div>
              <Label htmlFor={`${uid}-batchNumber`} className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">N° Lote (Auto si vacío)</Label>
              <Input id={`${uid}-batchNumber`} value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} placeholder="LOT-2026-001" className="min-h-11 sm:min-h-0 sm:h-9 mt-1 sm:text-xs font-mono" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <Label htmlFor={`${uid}-manufactureDate`} className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Fabricación</Label>
              <Input id={`${uid}-manufactureDate`} type="date" value={manufactureDate} onChange={(e) => setManufactureDate(e.target.value)} className="min-h-11 sm:min-h-0 sm:h-9 mt-1 sm:text-xs font-mono" />
            </div>
            <div>
              <Label htmlFor={`${uid}-expirationDate`} className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Vencimiento</Label>
              <Input id={`${uid}-expirationDate`} type="date" value={expirationDate} onChange={(e) => setExpirationDate(e.target.value)} className="min-h-11 sm:min-h-0 sm:h-9 mt-1 sm:text-xs font-mono" />
            </div>
            <div>
              <Label htmlFor={`${uid}-locationBin`} className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Ubicación / Bin</Label>
              <Input id={`${uid}-locationBin`} value={locationBin} onChange={(e) => setLocationBin(e.target.value)} placeholder="A1-02" className="min-h-11 sm:min-h-0 sm:h-9 mt-1 sm:text-xs" />
            </div>
          </div>

          <div>
            <Label htmlFor={`${uid}-notes`} className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Notas</Label>
            <Input id={`${uid}-notes`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Referencia opcional de carga..." className="min-h-11 sm:min-h-0 sm:h-9 mt-1 sm:text-xs" />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose} className="min-h-11 sm:min-h-0">Cancelar</Button>
            <Button type="submit" size="sm" disabled={submitting} className="min-h-11 sm:min-h-0 bg-emerald-600 hover:bg-emerald-500 text-white font-bold">
              {submitting ? <><Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> Guardando...</> : 'Crear Lote'}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
