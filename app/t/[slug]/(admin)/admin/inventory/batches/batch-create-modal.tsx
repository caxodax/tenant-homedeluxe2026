'use client';

import { useState } from 'react';
import { Loader2, Layers } from 'lucide-react';
import { toast } from 'sonner';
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
  const initialProd = fixedProduct || products?.[0];
  const [storeId, setStoreId] = useState(defaultStoreId || stores[0]?.id || '');
  const [productId, setProductId] = useState(initialProd?.id || '');
  const [variantId, setVariantId] = useState('');
  const [originType, setOriginType] = useState<'MANUAL' | 'OPENING_BALANCE'>('MANUAL');
  const [quantity, setQuantity] = useState('1');
  const [costPrimary, setCostPrimary] = useState(String(Number(initialProd?.cost_price || 0) || ''));
  const [batchNumber, setBatchNumber] = useState('');
  const [manufactureDate, setManufactureDate] = useState('');
  const [expirationDate, setExpirationDate] = useState('');
  const [locationBin, setLocationBin] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const activeProduct = fixedProduct || products?.find((p) => p.id === productId);
  const variants = activeProduct?.variants || [];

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
      const data = await res.json();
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
    <ModalPortal isOpen={isOpen} onClose={onClose}>
      <div className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 rounded-2xl w-full max-w-lg p-5 space-y-4 shadow-2xl">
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
          <button type="button" onClick={onClose} className="text-xs font-bold text-stone-400 hover:text-stone-700 cursor-pointer">
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <Label className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Modalidad de Ingreso</Label>
              <select
                value={originType}
                onChange={(e) => setOriginType(e.target.value as 'MANUAL' | 'OPENING_BALANCE')}
                className="w-full h-9 mt-1 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-xs font-semibold"
              >
                <option value="MANUAL">Entrada Manual (+ Stock Kardex)</option>
                <option value="OPENING_BALANCE">Carga Inicial (Stock Ya Existente)</option>
              </select>
            </div>
            <div>
              <Label className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Sucursal *</Label>
              <select
                value={storeId}
                onChange={(e) => setStoreId(e.target.value)}
                className="w-full h-9 mt-1 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-xs font-semibold"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>

          {!fixedProduct && products && (
            <div>
              <Label className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Producto *</Label>
              <select
                value={productId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setProductId(nextId);
                  setVariantId('');
                  const nextProd = products.find((p) => p.id === nextId);
                  if (nextProd?.cost_price) setCostPrimary(String(Number(nextProd.cost_price)));
                }}
                className="w-full h-9 mt-1 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-xs font-semibold"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} {p.sku ? `(${p.sku})` : ''}</option>
                ))}
              </select>
            </div>
          )}

          {variants.length > 0 && (
            <div>
              <Label className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Variante</Label>
              <select
                value={variantId}
                onChange={(e) => setVariantId(e.target.value)}
                className="w-full h-9 mt-1 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-xs font-medium"
              >
                <option value="">Producto base / sin variante</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <Label className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Cantidad *</Label>
              <Input type="number" step="0.001" min="0.001" required value={quantity} onChange={(e) => setQuantity(e.target.value)} className="h-9 mt-1 text-xs font-mono font-bold" />
            </div>
            <div>
              <Label className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Costo Unit. ({currency}) *</Label>
              <Input type="number" step="0.0001" min="0" required value={costPrimary} onChange={(e) => setCostPrimary(e.target.value)} className="h-9 mt-1 text-xs font-mono font-bold" />
            </div>
            <div>
              <Label className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">N° Lote (Auto si vacío)</Label>
              <Input value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} placeholder="LOT-2026-001" className="h-9 mt-1 text-xs font-mono" />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <Label className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Fabricación</Label>
              <Input type="date" value={manufactureDate} onChange={(e) => setManufactureDate(e.target.value)} className="h-9 mt-1 text-xs font-mono" />
            </div>
            <div>
              <Label className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Vencimiento</Label>
              <Input type="date" value={expirationDate} onChange={(e) => setExpirationDate(e.target.value)} className="h-9 mt-1 text-xs font-mono" />
            </div>
            <div>
              <Label className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Ubicación / Bin</Label>
              <Input value={locationBin} onChange={(e) => setLocationBin(e.target.value)} placeholder="A1-02" className="h-9 mt-1 text-xs" />
            </div>
          </div>

          <div>
            <Label className="text-[11px] font-bold text-stone-600 dark:text-zinc-300">Notas</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Referencia opcional de carga..." className="h-9 mt-1 text-xs" />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancelar</Button>
            <Button type="submit" size="sm" disabled={submitting} className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold">
              {submitting ? <><Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> Guardando...</> : 'Crear Lote'}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
