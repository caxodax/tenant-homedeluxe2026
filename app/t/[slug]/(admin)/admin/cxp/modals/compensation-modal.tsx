'use client';

import { useId, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import { sanitizeDecimalInput, parseDecimalForDb } from '@/lib/utils/input-sanitizers';
import type { BillRow, SupplierItem } from '../cxp-types';

export function CompensationModal({
  slug,
  suppliers,
  primaryCurrency,
  currencySymbol,
  onClose,
  onSuccess,
}: {
  slug: string;
  suppliers: SupplierItem[];
  bills: BillRow[];
  primaryCurrency: string;
  currencySymbol: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const uid = useId();
  const [fromSupplierId, setFromSupplierId] = useState(suppliers[0]?.id || '');
  const [toSupplierId, setToSupplierId] = useState(suppliers[1]?.id || suppliers[0]?.id || '');
  const [amountInput, setAmountInput] = useState('');
  const [reason, setReason] = useState('Mercancía o materia prima retirada por cruce');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const numAmount = parseDecimalForDb(amountInput);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fromSupplierId === toSupplierId) {
      setError('El proveedor origen y destino no pueden ser el mismo');
      return;
    }
    if (numAmount <= 0) {
      setError('El monto a compensar debe ser mayor a 0');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const res = await fetch(`/api/admin/${slug}/cxp/compensations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from_supplier_id: fromSupplierId,
          to_supplier_id: toSupplierId,
          amount_primary: numAmount,
          amount_usd: numAmount,
          reason: reason.trim(),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Error al registrar compensación');

      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isFormDirty = Boolean(amountInput.trim() || reason !== 'Mercancía o materia prima retirada por cruce');

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !isSubmitting && onClose()}
      closeOnBackdropClick={!isSubmitting}
      closeOnEscape={!isSubmitting}
      isDirty={isFormDirty && !isSubmitting}
    >
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl w-full max-w-md overflow-y-auto max-h-[90dvh] shadow-2xl my-0 sm:my-6">
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              Cruce Contable entre Proveedores
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Registra compensaciones sin transferencias bancarias fantasmas.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de compensación"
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

          <div>
            <Label htmlFor={`${uid}-fromSupplier`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Proveedor que Entrega Mercancía (ej. Proveedor A)
            </Label>
            <select
              id={`${uid}-fromSupplier`}
              value={fromSupplierId}
              onChange={(e) => setFromSupplierId(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-slate-900 dark:text-white text-base sm:text-xs font-semibold"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <Label htmlFor={`${uid}-toSupplier`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Proveedor que Retira Mercancía (ej. Proveedor B)
            </Label>
            <select
              id={`${uid}-toSupplier`}
              value={toSupplierId}
              onChange={(e) => setToSupplierId(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-slate-900 dark:text-white text-base sm:text-xs font-semibold"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <Label htmlFor={`${uid}-amount`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Monto a Compensar ({primaryCurrency})
            </Label>
            <Input
              id={`${uid}-amount`}
              type="text"
              inputMode="decimal"
              value={amountInput}
              onChange={(e) => setAmountInput(sanitizeDecimalInput(e.target.value, 2))}
              placeholder="0.00"
              className="h-11 text-base font-black font-mono"
              required
            />
          </div>

          <div>
            <Label htmlFor={`${uid}-reason`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Motivo o Detalle del Cruce *
            </Label>
            <Input
              id={`${uid}-reason`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ej. Mercancía retirada por Proveedor B"
              className="h-11 sm:text-xs"
              required
            />
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} className="h-11 px-4 text-xs font-semibold">
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || numAmount <= 0}
              className="h-11 px-5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs"
            >
              {isSubmitting ? 'Registrando...' : `Confirmar Cruce (${currencySymbol}${numAmount.toFixed(2)})`}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
