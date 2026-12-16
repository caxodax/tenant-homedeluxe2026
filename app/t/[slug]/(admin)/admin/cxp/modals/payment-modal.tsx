'use client';

import { useId, useState, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { generateIdempotencyKey } from '@/lib/idempotency';
import { AlertCircle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import { sanitizeDecimalInput, parseDecimalForDb } from '@/lib/utils/input-sanitizers';
import { getCurrencySymbol, getRateLabel } from '@/lib/utils';
import type { BillRow, PaymentAccountItem } from '../cxp-types';

export function PaymentModal({
  slug,
  bill,
  paymentAccounts,
  withholdingConcepts,
  exchangeRate,
  primaryCurrency,
  secondaryCurrency,
  currencySymbol,
  onClose,
  onSuccess,
}: {
  slug: string;
  bill: BillRow;
  paymentAccounts: PaymentAccountItem[];
  withholdingConcepts?: Array<{ id: string; name: string; rate_percent: string | number }>;
  exchangeRate: number;
  primaryCurrency: string;
  secondaryCurrency: string;
  currencySymbol: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const uid = useId();
  const initialAccountId = paymentAccounts[0]?.id || '';
  const [accountId, setAccountId] = useState(initialAccountId);
  const [currency, setCurrency] = useState<string>(primaryCurrency);
  const showSecondaryCurrency = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const secondarySymbol = showSecondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const currentBalance = bill.balance_primary ?? bill.balance_usd;
  const [amountInput, setAmountInput] = useState(String(currentBalance));
  const [notes, setNotes] = useState('');
  const [concepts, setConcepts] = useState<Array<{ id: string; name: string; rate_percent: string | number }>>(
    withholdingConcepts ?? []
  );
  const [selectedConceptId, setSelectedConceptId] = useState('');
  const [controlCodeInput, setControlCodeInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    idempotencyKeyRef.current = null;
  }, [bill.id]);

  useEffect(() => {
    if (withholdingConcepts !== undefined) return;
    let active = true;
    fetch(`/api/tenant/${slug}/fiscal/taxes`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.success) {
          throw new Error(d.error || 'No se pudieron cargar los conceptos de retención');
        }
        if (active) setConcepts(d.withholding_concepts || []);
      })
      .catch((err) => {
        if (active) {
          toast.error(err instanceof Error ? err.message : 'Error al cargar conceptos de retención');
        }
      });
    return () => {
      active = false;
    };
  }, [slug, withholdingConcepts]);

  const numAmount = parseDecimalForDb(amountInput);
  const isSecondary = showSecondaryCurrency && currency === secondaryCurrency;
  const equivalentPrimary = isSecondary ? Number((numAmount / Math.max(exchangeRate, 1)).toFixed(2)) : numAmount;
  const balanceAfter = Math.max(0, Number((currentBalance - equivalentPrimary).toFixed(2)));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (numAmount <= 0 && !selectedConceptId) {
      setError('El monto a abonar debe ser mayor a 0');
      return;
    }
    if (equivalentPrimary > currentBalance + 0.01) {
      setError(`El monto abonado (${currencySymbol}${equivalentPrimary}) excede el saldo pendiente (${currencySymbol}${currentBalance})`);
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const idempotencyKey =
        idempotencyKeyRef.current ?? (idempotencyKeyRef.current = generateIdempotencyKey());
      const res = await fetch(`/api/admin/${slug}/cxp/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bill_id: bill.id,
          account_id: accountId,
          currency,
          original_amount: numAmount,
          amount_primary: equivalentPrimary,
          amount_usd: equivalentPrimary,
          exchange_rate: exchangeRate,
          notes: notes.trim() || undefined,
          idempotency_key: idempotencyKey,
          withholding: selectedConceptId
            ? {
                concept_id: selectedConceptId,
                control_code: controlCodeInput.trim() || undefined,
              }
            : undefined,
        }),
      });

      if (res.ok || res.status < 500) {
        idempotencyKeyRef.current = null;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Error al procesar el abono');

      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isFormDirty = Boolean(
    notes.trim() ||
      selectedConceptId ||
      controlCodeInput.trim() ||
      currency !== primaryCurrency ||
      accountId !== initialAccountId ||
      amountInput !== String(currentBalance)
  );

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !isSubmitting && onClose()}
      closeOnBackdropClick={!isSubmitting}
      closeOnEscape={!isSubmitting}
      isDirty={isFormDirty && !isSubmitting}
    >
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl w-full max-w-md overflow-y-auto max-h-[90dvh] shadow-2xl animate-in fade-in zoom-in-95 duration-150 my-0 sm:my-6">
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              Abonar a Factura {bill.internal_number}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Proveedor: <strong>{bill.supplier_name}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de abono"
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

          <div className="p-3 bg-slate-50 dark:bg-zinc-950 rounded-2xl border border-slate-100 dark:border-zinc-800 flex items-center justify-between">
            <div>
              <span className="text-[10px] text-slate-400 dark:text-zinc-500 block uppercase font-bold">Saldo Actual</span>
              <span className="text-base font-black font-mono text-slate-900 dark:text-white">
                {currencySymbol}{currentBalance.toFixed(2)}
              </span>
            </div>
            <div className="text-right">
              <span className="text-[10px] text-slate-400 dark:text-zinc-500 block uppercase font-bold">Saldo Después</span>
              <span className="text-base font-black font-mono text-emerald-600 dark:text-emerald-400">
                {currencySymbol}{balanceAfter.toFixed(2)}
              </span>
            </div>
          </div>

          <div>
            <Label htmlFor={`${uid}-account`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Cuenta de Salida (Tesorería)
            </Label>
            <select
              id={`${uid}-account`}
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-slate-900 dark:text-white text-base sm:text-xs font-semibold"
            >
              {paymentAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.type})
                </option>
              ))}
            </select>
          </div>

          {showSecondaryCurrency && (
            <div>
              <span className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Moneda del Pago
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCurrency(primaryCurrency);
                    setAmountInput(String(currentBalance));
                  }}
                  className={`min-h-11 sm:min-h-0 sm:h-10 rounded-xl border text-xs font-bold transition cursor-pointer ${
                    !isSecondary
                      ? 'border-indigo-600 dark:border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/60 text-slate-600 dark:text-zinc-300'
                  }`}
                >
                  {primaryCurrency} ({currencySymbol})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCurrency(secondaryCurrency);
                    setAmountInput(String((currentBalance * exchangeRate).toFixed(2)));
                  }}
                  className={`min-h-11 sm:min-h-0 sm:h-10 rounded-xl border text-xs font-bold transition cursor-pointer ${
                    isSecondary
                      ? 'border-indigo-600 dark:border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/60 text-slate-600 dark:text-zinc-300'
                  }`}
                >
                  {secondaryCurrency} ({secondarySymbol} · {getRateLabel(secondaryCurrency === 'VES')})
                </button>
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <Label htmlFor={`${uid}-amount`} className="text-xs font-bold text-slate-700 dark:text-zinc-300">
                Monto a Pagar ({currency})
              </Label>
              <button
                type="button"
                onClick={() => {
                  if (!isSecondary) setAmountInput(String(currentBalance));
                  else setAmountInput(String((currentBalance * exchangeRate).toFixed(2)));
                }}
                className="min-h-11 sm:min-h-0 px-2 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                Liquidar Total
              </button>
            </div>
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
            {isSecondary && (
              <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-zinc-400">
                Equivalente: {currencySymbol}{equivalentPrimary.toFixed(2)} {primaryCurrency} (Tasa: {exchangeRate.toFixed(2)})
              </div>
            )}
          </div>

          <div>
            <Label htmlFor={`${uid}-notes`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Observaciones / Referencia
            </Label>
            <Input
              id={`${uid}-notes`}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej. Transferencia bancaria o pago directo al proveedor"
              className="min-h-11 sm:min-h-0 sm:h-10 sm:text-xs"
            />
          </div>

          {concepts.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 p-3 space-y-2 bg-slate-50/70 dark:bg-zinc-950/50">
              <Label htmlFor={`${uid}-concept`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 block">
                Aplicar Comprobante de Retención (Opcional)
              </Label>
              <select
                id={`${uid}-concept`}
                value={selectedConceptId}
                onChange={(e) => setSelectedConceptId(e.target.value)}
                className="w-full min-h-11 sm:min-h-0 sm:h-9 px-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-slate-900 dark:text-white text-base sm:text-xs"
              >
                <option value="">Sin retención en este pago</option>
                {concepts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({Number(c.rate_percent)}%)
                  </option>
                ))}
              </select>
              {selectedConceptId && (
                <Input
                  aria-label="Número de control de factura del proveedor"
                  value={controlCodeInput}
                  onChange={(e) => setControlCodeInput(e.target.value)}
                  placeholder="N° Control de factura proveedor (ej. 00-001234)"
                  className="min-h-11 sm:min-h-0 sm:h-9 sm:text-xs"
                />
              )}
            </div>
          )}

          <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} className="h-11 px-4 text-xs font-semibold">
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || (numAmount <= 0 && !selectedConceptId)}
              className="h-11 px-5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs"
            >
              {isSubmitting ? 'Procesando...' : `Confirmar Pago de ${isSecondary ? `${secondarySymbol} ` : currencySymbol}${numAmount.toFixed(2)}`}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
