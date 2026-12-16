'use client';

import { useId, useState } from 'react';
import { useRemoteProductSearch } from '@/lib/ui/use-remote-product-search';
import { Plus, AlertCircle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import {
  sanitizeDecimalInput,
  parseDecimalForDb,
  sanitizeIntegerInput,
} from '@/lib/utils/input-sanitizers';
import type { ProductItem, StoreItem, SupplierItem } from './cxp-types';

// -----------------------------------------------------------------------------
// MODAL DE RECEPCIÓN DE MERCANCÍA (AL KARDEX)
// -----------------------------------------------------------------------------
export function GoodsReceiptModal({
  slug,
  suppliers,
  products,
  stores,
  isInventoryBatchesActive,
  primaryCurrency,
  currencySymbol,
  onClose,
  onSuccess,
}: {
  slug: string;
  suppliers: SupplierItem[];
  products: ProductItem[];
  stores: StoreItem[];
  isInventoryBatchesActive: boolean;
  primaryCurrency: string;
  currencySymbol: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const uid = useId();
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || '');
  const [storeId] = useState(stores[0]?.id || '');
  const [supplierBillNumber, setSupplierBillNumber] = useState('');
  const [notes] = useState('');
  const [withStockEntry] = useState(true);
  const [items, setItems] = useState<Array<{
    product_id: string;
    variant_id: string;
    quantity: string;
    unit_cost_primary: string;
    batch_number: string;
    expiration_date: string;
    location_bin: string;
  }>>([
    { product_id: products[0]?.id || '', variant_id: '', quantity: '1', unit_cost_primary: '0', batch_number: '', expiration_date: '', location_bin: '' },
  ]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [productSearch, setProductSearch] = useState('');
  const searchableProducts = useRemoteProductSearch(slug, productSearch, products, 25, true);

  const addItem = () => {
    setItems([...items, { product_id: products[0]?.id || '', variant_id: '', quantity: '1', unit_cost_primary: '0', batch_number: '', expiration_date: '', location_bin: '' }]);
  };

  const removeItem = (idx: number) => {
    if (items.length > 1) {
      setItems(items.filter((_, i) => i !== idx));
    }
  };

  const totalCalculated = items.reduce((acc, it) => {
    const q = parseDecimalForDb(it.quantity);
    const c = parseDecimalForDb(it.unit_cost_primary);
    return acc + q * c;
  }, 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (totalCalculated <= 0) {
      setError('El total de la compra debe ser mayor a 0');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const payloadItems = items.map((it) => {
        const cost = parseDecimalForDb(it.unit_cost_primary);
        return {
          product_id: it.product_id,
          variant_id: it.variant_id || null,
          quantity: parseDecimalForDb(it.quantity),
          unit_cost_primary: cost,
          unit_cost_usd: cost,
          batch_number: it.batch_number.trim() || null,
          expiration_date: it.expiration_date || null,
          location_bin: it.location_bin.trim() || null,
        };
      });

      const res = await fetch(`/api/admin/${slug}/cxp/receipts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplier_id: supplierId,
          store_id: storeId,
          supplier_bill_number: supplierBillNumber.trim() || undefined,
          with_stock_entry: withStockEntry,
          notes: notes.trim() || undefined,
          items: payloadItems,
          auto_confirm: true,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Error al registrar recepción');

      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isFormDirty = Boolean(
    supplierBillNumber.trim() ||
      items.length > 1 ||
      items.some(
        (it) =>
          it.quantity !== '1' ||
          it.unit_cost_primary !== '0' ||
          it.batch_number.trim() ||
          it.expiration_date ||
          it.location_bin.trim() ||
          it.variant_id
      )
  );

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !isSubmitting && onClose()}
      closeOnBackdropClick={!isSubmitting}
      closeOnEscape={!isSubmitting}
      isDirty={isFormDirty && !isSubmitting}
    >
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl w-full max-w-xl overflow-y-auto max-h-[90dvh] shadow-2xl my-0 sm:my-6">
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              Recepción de Mercancía e Inventario
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Registra la llegada de mercancía o insumos desde tus proveedores.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de recepción"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-slate-400 dark:text-zinc-500 hover:text-slate-600 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
          {error && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200/70 dark:border-rose-900/50 text-rose-700 dark:text-rose-300 text-xs rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor={`${uid}-supplierId`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Proveedor
              </Label>
              <select
                id={`${uid}-supplierId`}
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-slate-900 dark:text-white text-base sm:text-xs font-semibold"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.payment_terms_days}d plazo)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor={`${uid}-supplierBill`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                N° Nota / Factura del Proveedor
              </Label>
              <Input
                id={`${uid}-supplierBill`}
                value={supplierBillNumber}
                onChange={(e) => setSupplierBillNumber(e.target.value)}
                placeholder="Ej. Nota #482 o Factura #190"
                className="h-11 sm:text-xs"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor={`${uid}-productSearch`} className="text-xs font-bold text-slate-700 dark:text-zinc-300">
                Productos / Ítems a Ingresar al Kardex
              </Label>
              <button
                type="button"
                onClick={addItem}
                className="min-h-11 sm:min-h-0 px-2 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Agregar Ítem
              </button>
            </div>

            <Input
              id={`${uid}-productSearch`}
              type="search"
              placeholder="Buscar producto por nombre o SKU..."
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
              className="h-11 sm:h-9 sm:text-xs"
            />

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {items.map((it, idx) => {
                const prodVars = searchableProducts.find((p) => p.id === it.product_id)?.variants || [];
                return (
                  <div key={idx} className="space-y-2 bg-slate-50 dark:bg-zinc-950 p-2 rounded-xl border border-slate-200 dark:border-zinc-800">
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_4.5rem_6.5rem_auto] gap-2 items-stretch sm:items-center">
                      <select
                        aria-label={`Producto del ítem ${idx + 1}`}
                        value={it.product_id}
                        onChange={(e) => {
                          const updated = [...items];
                          updated[idx].product_id = e.target.value;
                          updated[idx].variant_id = '';
                          setItems(updated);
                        }}
                        className="w-full min-w-0 min-h-11 sm:min-h-0 sm:h-10 px-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-900 dark:text-white text-base sm:text-xs font-semibold"
                      >
                        {searchableProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} (Stock: {p.current_stock})
                          </option>
                        ))}
                      </select>

                      <Input
                        aria-label={`Cantidad del ítem ${idx + 1}`}
                        type="text"
                        inputMode="numeric"
                        placeholder="Cant."
                        value={it.quantity}
                        onChange={(e) => {
                          const updated = [...items];
                          updated[idx].quantity = sanitizeIntegerInput(e.target.value);
                          setItems(updated);
                        }}
                        className="w-full sm:w-16 min-h-11 sm:min-h-0 sm:h-10 sm:text-xs font-mono font-bold text-center"
                      />

                      <div className="relative w-full sm:w-24">
                        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-xs">{currencySymbol}</span>
                        <Input
                          aria-label={`Costo del ítem ${idx + 1}`}
                          type="text"
                          inputMode="decimal"
                          placeholder="Costo"
                          value={it.unit_cost_primary}
                          onChange={(e) => {
                            const updated = [...items];
                            updated[idx].unit_cost_primary = sanitizeDecimalInput(e.target.value, 2);
                            setItems(updated);
                          }}
                          className="pl-5 min-h-11 sm:min-h-0 sm:h-10 sm:text-xs font-mono font-bold"
                        />
                      </div>

                      {items.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeItem(idx)}
                          aria-label="Eliminar ítem de recepción"
                          className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center justify-self-end sm:justify-self-auto"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    {isInventoryBatchesActive && (
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-1.5">
                        {prodVars.length > 0 && (
                          <select
                            aria-label={`Variante del ítem ${idx + 1}`}
                            value={it.variant_id}
                            onChange={(e) => {
                              const updated = [...items];
                              updated[idx].variant_id = e.target.value;
                              setItems(updated);
                            }}
                            className="min-h-11 sm:min-h-0 sm:h-8 px-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-900 dark:text-white text-base sm:text-[11px]"
                          >
                            <option value="">Base / Sin variante</option>
                            {prodVars.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                          </select>
                        )}
                        <Input
                          aria-label={`Número de lote del ítem ${idx + 1}`}
                          value={it.batch_number}
                          onChange={(e) => {
                            const updated = [...items];
                            updated[idx].batch_number = e.target.value;
                            setItems(updated);
                          }}
                          placeholder="N° Lote (Auto)"
                          className="min-h-11 sm:min-h-0 sm:h-8 sm:text-[11px] font-mono"
                        />
                        <Input
                          aria-label={`Fecha de vencimiento del ítem ${idx + 1}`}
                          type="date"
                          value={it.expiration_date}
                          onChange={(e) => {
                            const updated = [...items];
                            updated[idx].expiration_date = e.target.value;
                            setItems(updated);
                          }}
                          title="Fecha vencimiento"
                          className="min-h-11 sm:min-h-0 sm:h-8 sm:text-[11px] font-mono"
                        />
                        <Input
                          aria-label={`Ubicación del ítem ${idx + 1}`}
                          value={it.location_bin}
                          onChange={(e) => {
                            const updated = [...items];
                            updated[idx].location_bin = e.target.value;
                            setItems(updated);
                          }}
                          placeholder="Ubicación en almacén"
                          className="min-h-11 sm:min-h-0 sm:h-8 sm:text-[11px]"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="p-3 bg-indigo-50 dark:bg-indigo-950/40 rounded-xl flex flex-wrap items-center justify-between gap-1 text-xs font-bold text-indigo-900 dark:text-indigo-200">
              <span>Total Deuda & Compra a Generar:</span>
              <span className="font-mono text-base">{currencySymbol}{totalCalculated.toFixed(2)} {primaryCurrency}</span>
            </div>
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} className="h-11 px-4 text-xs font-semibold">
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || totalCalculated <= 0}
              className="h-11 px-5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs"
            >
              {isSubmitting ? 'Procesando entrada...' : `Confirmar Recepción (${currencySymbol}${totalCalculated.toFixed(2)})`}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
