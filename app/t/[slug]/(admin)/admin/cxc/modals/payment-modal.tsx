'use client';

<<<<<<< ours
import { useId, useState, useEffect, useRef } from 'react';
=======
import { useId, useState, useEffect, useRef, useMemo } from 'react';
>>>>>>> theirs
import { generateIdempotencyKey } from '@/lib/idempotency';
import {
  AlertCircle,
  CheckCircle2,
  MessageCircle,
  X,
  RefreshCw,
  Coins,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getBnplLabel, getCurrencySymbol, getRateLabel } from '@/lib/utils';
import { sanitizeDecimalInput, parseDecimalForDb } from '@/lib/utils/input-sanitizers';
import type { CxcAccountRow } from '../cxc-types';

export function PaymentModal({
  slug,
  businessName,
  account,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  exchangeRate,
  isLocalVenezuela = false,
  onClose,
  onSuccess,
}: {
  slug: string;
  businessName: string;
  account: CxcAccountRow;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  exchangeRate: number;
  isLocalVenezuela?: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const uid = useId();
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const hasSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency && exchangeRate > 0);
  const secondarySymbol = secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const bnplLabel = getBnplLabel(isLocalVenezuela);
  const maxBalance = Number(account.balance_usd);
  const [amountUsd, setAmountUsd] = useState<string>(String(maxBalance));
  const [paymentMethod, setPaymentMethod] = useState('DIVISAS');
  const [currency, setCurrency] = useState<string>(primaryCurrency);
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
<<<<<<< ours
  const [selectedTrancheId] = useState<string>('');
  const [feeAmountUsd] = useState('0');
=======
  const [selectedTrancheId, setSelectedTrancheId] = useState<string>('');
  const [feeAmountUsd, setFeeAmountUsd] = useState('0');
>>>>>>> theirs
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receiptSuccess, setReceiptSuccess] = useState<{
    receiptNumber: string;
    balanceAfter: number;
    amountPaid: number;
  } | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    idempotencyKeyRef.current = null;
  }, [account.id]);

<<<<<<< ours
  const numAmount = parseDecimalForDb(amountUsd);
  const balanceAfter = Math.max(0, Number((maxBalance - numAmount).toFixed(2)));
  const amountBs = Number((numAmount * exchangeRate).toFixed(2));

=======
  const pendingTranches = useMemo(
    () =>
      (account.tranches || []).filter(
        (t) => t.status !== 'SETTLED' && t.status !== 'CANCELLED'
      ),
    [account.tranches]
  );

  const selectedTranche = useMemo(
    () => pendingTranches.find((t) => t.id === selectedTrancheId) || null,
    [pendingTranches, selectedTrancheId]
  );

  const selectedTrancheRemaining = useMemo(() => {
    if (!selectedTranche) return null;
    const expected = Number(
      selectedTranche.expected_amount_primary ?? selectedTranche.expected_amount_usd ?? 0
    );
    const settled = Number(
      selectedTranche.settled_amount_primary ?? selectedTranche.settled_amount_usd ?? 0
    );
    return Math.max(0, Number((expected - settled).toFixed(2)));
  }, [selectedTranche]);

  const numAmount = parseDecimalForDb(amountUsd);
  const feeNum = parseDecimalForDb(feeAmountUsd);
  const balanceAfter = Math.max(0, Number((maxBalance - numAmount).toFixed(2)));
  const amountBs = Number((numAmount * exchangeRate).toFixed(2));

  const handleSelectTranche = (trancheId: string) => {
    setSelectedTrancheId(trancheId);
    setError(null);
    if (!trancheId) {
      setFeeAmountUsd('0');
      setAmountUsd(String(maxBalance));
      return;
    }
    const target = pendingTranches.find((t) => t.id === trancheId);
    if (target) {
      const expected = Number(target.expected_amount_primary ?? target.expected_amount_usd ?? 0);
      const settled = Number(target.settled_amount_primary ?? target.settled_amount_usd ?? 0);
      const remaining = Math.max(0, Number((expected - settled).toFixed(2)));
      setAmountUsd(remaining.toFixed(2));
      if (account.account_type === 'BNPL_FINANCING') {
        setPaymentMethod('CASHEA_SETTLEMENT');
        setCurrency(primaryCurrency);
      }
    }
  };

>>>>>>> theirs
  const handleMethodChange = (m: string) => {
    setPaymentMethod(m);
    if (
      (m === 'PAGO_MOVIL' || m === 'TRANSFERENCIA_VES' || m === 'PUNTO_VENTA') &&
      secondaryCurrency
    ) {
      setCurrency(secondaryCurrency);
    } else {
      setCurrency(primaryCurrency);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (numAmount <= 0) {
      setError('El monto a abonar debe ser mayor a 0');
      return;
    }
    if (numAmount > maxBalance + 0.009) {
      setError(`El monto no puede exceder el saldo de ${primarySymbol}${maxBalance}`);
      return;
    }
<<<<<<< ours
=======
    if (selectedTrancheRemaining !== null && numAmount > selectedTrancheRemaining + 0.009) {
      setError(
        `El monto excede el saldo pendiente de la cuota (${primarySymbol}${selectedTrancheRemaining.toFixed(2)})`
      );
      return;
    }
    if (feeNum < 0) {
      setError('La comisión no puede ser negativa');
      return;
    }
>>>>>>> theirs

    setIsSubmitting(true);
    setError(null);

    try {
<<<<<<< ours
=======
      const isTrancheDirectSettlement =
        Boolean(selectedTrancheId) && paymentMethod === 'CASHEA_SETTLEMENT';
      if (isTrancheDirectSettlement && reference.trim().length < 2) {
        throw new Error('Ingresa la referencia de liquidación (mínimo 2 caracteres)');
      }
>>>>>>> theirs
      if (paymentMethod === 'WITHHOLDING_CERT' && !reference.trim()) {
        throw new Error('Ingresa el número de comprobante de retención en Referencia');
      }
      const idempotencyKey =
        idempotencyKeyRef.current ?? (idempotencyKeyRef.current = generateIdempotencyKey());
<<<<<<< ours
      const res = await fetch(`/api/admin/${slug}/cxc/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          account_id: account.id,
          amount_usd: numAmount,
          currency,
          exchange_rate_applied: exchangeRate,
          payment_method: paymentMethod,
          reference: reference.trim() || undefined,
          tranche_id: selectedTrancheId || undefined,
          fee_amount_usd: parseDecimalForDb(feeAmountUsd),
          notes: notes.trim() || undefined,
          idempotency_key: idempotencyKey,
          withholding:
            paymentMethod === 'WITHHOLDING_CERT'
              ? { certificate_number: reference.trim() }
              : undefined,
        }),
      });
=======
      const res = isTrancheDirectSettlement
        ? await fetch(`/api/admin/${slug}/cxc/tranches/${selectedTrancheId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              settled_amount_primary: numAmount,
              fee_amount_primary: feeNum,
              settlement_reference: reference.trim(),
              notes: notes.trim() || undefined,
              idempotency_key: idempotencyKey,
            }),
          })
        : await fetch(`/api/admin/${slug}/cxc/payments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              account_id: account.id,
              amount_usd: numAmount,
              currency,
              exchange_rate_applied: exchangeRate,
              payment_method: paymentMethod,
              reference: reference.trim() || undefined,
              tranche_id: selectedTrancheId || undefined,
              fee_amount_usd: feeNum,
              notes: notes.trim() || undefined,
              idempotency_key: idempotencyKey,
              withholding:
                paymentMethod === 'WITHHOLDING_CERT'
                  ? { certificate_number: reference.trim() }
                  : undefined,
            }),
          });
>>>>>>> theirs

      if (res.ok || res.status < 500) {
        idempotencyKeyRef.current = null;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Error al registrar abono');
      }

      setReceiptSuccess({
<<<<<<< ours
        receiptNumber: data.receipt_number,
        balanceAfter: data.balance_after_usd,
=======
        receiptNumber: data.receipt_number || 'LIQ-CUOTA',
        balanceAfter:
          data.balance_after_usd !== undefined ? Number(data.balance_after_usd) : balanceAfter,
>>>>>>> theirs
        amountPaid: numAmount,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRequestClose = () => {
    if (isSubmitting) return;
    if (receiptSuccess) onSuccess();
    else onClose();
  };

  const isFormDirty = Boolean(
    !receiptSuccess &&
      (reference.trim() ||
        notes.trim() ||
<<<<<<< ours
=======
        selectedTrancheId ||
        feeAmountUsd !== '0' ||
>>>>>>> theirs
        paymentMethod !== 'DIVISAS' ||
        amountUsd !== String(maxBalance))
  );

  return (
    <ModalPortal
      isOpen={true}
      onClose={handleRequestClose}
      closeOnBackdropClick={!isSubmitting}
      closeOnEscape={!isSubmitting}
      isDirty={isFormDirty && !isSubmitting}
    >
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl w-full max-w-md overflow-y-auto max-h-[90dvh] shadow-2xl animate-in fade-in zoom-in-95 duration-150 my-0 sm:my-6">
        {/* Cabecera */}
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Coins className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Registrar Abono
              </h3>
              <p className="text-[11px] font-mono text-slate-500">
                {account.account_number} • {account.customer_name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleRequestClose}
            aria-label="Cerrar modal de abono"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-zinc-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {receiptSuccess ? (
          <div className="p-6 text-center space-y-4">
            <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-600 mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div>
              <h4 className="text-lg font-black text-slate-900 dark:text-white">
                ¡Abono Registrado con Éxito!
              </h4>
              <p className="text-xs text-slate-500 mt-1">
                Recibo correlativo generado: <strong className="font-mono text-blue-600">{receiptSuccess.receiptNumber}</strong>
              </p>
            </div>

            <div className="bg-slate-50 dark:bg-zinc-950 p-4 rounded-2xl border border-slate-200/80 dark:border-zinc-800 text-xs space-y-2 font-mono">
              <div className="flex justify-between">
                <span className="text-slate-500">Monto Abonado:</span>
                <span className="font-bold text-emerald-600">{primarySymbol}{receiptSuccess.amountPaid.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Saldo Restante:</span>
                <span className="font-bold text-slate-900 dark:text-white">{primarySymbol}{receiptSuccess.balanceAfter.toFixed(2)}</span>
              </div>
              {receiptSuccess.balanceAfter <= 0 && (
                <div className="pt-2 text-center text-emerald-600 font-bold">
                  🎉 ¡CUENTA 100% LIQUIDADA!
                </div>
              )}
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <a
                href={`https://wa.me/${account.customer_phone.replace(/\D/g, '')}?text=${encodeURIComponent(
                  `*${businessName} — Comprobante de Abono*\n` +
                  `Recibo: ${receiptSuccess.receiptNumber}\n` +
                  `Cliente: ${account.customer_name}\n` +
                  `Cuenta: ${account.account_number}\n` +
                  `Monto Abonado: ${primarySymbol}${receiptSuccess.amountPaid.toFixed(2)} ${primaryCurrency} (${paymentMethod})\n` +
                  `Saldo Restante: ${primarySymbol}${receiptSuccess.balanceAfter.toFixed(2)} ${primaryCurrency}\n\n` +
                  `¡Gracias por su preferencia!`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full h-11 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-2 shadow-xs"
              >
                <MessageCircle className="w-4 h-4" />
                Enviar Recibo por WhatsApp
              </a>

              <Button
                variant="outline"
                onClick={onSuccess}
                className="w-full h-10 text-xs font-semibold"
              >
                Finalizar
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
            {error && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="bg-slate-50 dark:bg-zinc-950 p-3.5 rounded-2xl border border-slate-200/80 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  Saldo Actual
                </span>
                <span className="text-xl font-black font-mono text-slate-900 dark:text-white">
                  {primarySymbol}{maxBalance.toFixed(2)}
                </span>
              </div>

              <div className="text-right">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  Saldo Resultante
                </span>
                <span className={`text-xl font-black font-mono ${balanceAfter === 0 ? 'text-emerald-600' : 'text-blue-600'}`}>
                  {primarySymbol}{balanceAfter.toFixed(2)}
                </span>
              </div>
            </div>

<<<<<<< ours
=======
            {pendingTranches.length > 0 && (
              <div>
                <Label htmlFor={`${uid}-tranche`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                  Cuota / Tramo {bnplLabel} (Opcional)
                </Label>
                <select
                  id={`${uid}-tranche`}
                  value={selectedTrancheId}
                  onChange={(e) => handleSelectTranche(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-base sm:text-xs font-semibold text-slate-800 dark:text-zinc-200"
                >
                  <option value="">Abono general a la cuenta (sin cuota específica)</option>
                  {pendingTranches.map((t) => {
                    const exp = Number(t.expected_amount_primary ?? t.expected_amount_usd ?? 0);
                    const setAmt = Number(t.settled_amount_primary ?? t.settled_amount_usd ?? 0);
                    const rem = Math.max(0, Number((exp - setAmt).toFixed(2)));
                    return (
                      <option key={t.id} value={t.id}>
                        {t.tranche_name} — Pendiente {primarySymbol}{rem.toFixed(2)} (vence{' '}
                        {new Date(t.expected_date).toLocaleDateString('es-ES')})
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

>>>>>>> theirs
            <div>
              <div className="flex items-center justify-between mb-1">
                <Label htmlFor={`${uid}-amount`} className="text-xs font-bold text-slate-700 dark:text-zinc-300">
                  Monto a Abonar ({primarySymbol} {primaryCurrency})
                </Label>
                <button
                  type="button"
                  onClick={() => setAmountUsd(String(maxBalance))}
                  className="min-h-11 sm:min-h-0 px-2 text-[11px] font-bold text-blue-600 hover:underline"
                >
                  Liquidar Total
                </button>
              </div>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono font-bold text-slate-400">
                  {primarySymbol}
                </span>
                <Input
                  id={`${uid}-amount`}
                  type="text"
                  inputMode="decimal"
                  value={amountUsd}
                  onChange={(e) => setAmountUsd(sanitizeDecimalInput(e.target.value, 2))}
                  placeholder="0.00"
                  className="pl-8 h-11 text-base font-black font-mono bg-white dark:bg-zinc-950"
                  required
                />
              </div>

              {hasSecondary && currency === secondaryCurrency && (
                <div className="mt-1 text-[11px] font-mono text-slate-500">
                  ≈ {secondarySymbol} {amountBs.toLocaleString('es-ES', { minimumFractionDigits: 2 })} ({getRateLabel(isLocalVenezuela)}: {exchangeRate.toFixed(2)})
                </div>
              )}
            </div>

            <div>
              <Label htmlFor={`${uid}-method`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Método de Cobro
              </Label>
              <select
                id={`${uid}-method`}
                value={paymentMethod}
                onChange={(e) => handleMethodChange(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-base sm:text-xs font-semibold text-slate-800 dark:text-zinc-200"
              >
                <option value="DIVISAS">Efectivo Divisas ({primarySymbol} {primaryCurrency})</option>
                <option value="ZELLE">Zelle ({primaryCurrency})</option>
                <option value="BINANCE">Binance USDT</option>
                {isLocalVenezuela && <option value="PAGO_MOVIL">Pago Móvil ({secondaryCurrency || 'VES'} BCV)</option>}
                {secondaryCurrency && secondaryCurrency !== primaryCurrency && (
                  <option value="TRANSFERENCIA_VES">Transferencia Bancaria ({secondarySymbol})</option>
                )}
                <option value="PUNTO_VENTA">Punto de Venta / Tarjeta Débito</option>
                <option value="WITHHOLDING_CERT">Comprobante de Retención Fiscal</option>
                {account.account_type === 'BNPL_FINANCING' && (
                  <option value="CASHEA_SETTLEMENT">Liquidación {bnplLabel}</option>
                )}
              </select>
            </div>

<<<<<<< ours
            <div>
              <Label htmlFor={`${uid}-reference`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Referencia Bancaria / Comprobante (Opcional)
=======
            {(selectedTrancheId || paymentMethod === 'CASHEA_SETTLEMENT') && (
              <div>
                <Label htmlFor={`${uid}-fee`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                  Comisión / Fee Retenido ({primarySymbol} {primaryCurrency})
                </Label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono font-bold text-slate-400">
                    {primarySymbol}
                  </span>
                  <Input
                    id={`${uid}-fee`}
                    type="text"
                    inputMode="decimal"
                    value={feeAmountUsd}
                    onChange={(e) => setFeeAmountUsd(sanitizeDecimalInput(e.target.value, 2))}
                    placeholder="0.00"
                    className="pl-8 min-h-11 sm:min-h-0 sm:h-10 font-mono font-bold sm:text-xs bg-white dark:bg-zinc-950"
                  />
                </div>
              </div>
            )}

            <div>
              <Label htmlFor={`${uid}-reference`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                {selectedTrancheId && paymentMethod === 'CASHEA_SETTLEMENT'
                  ? 'Referencia de Liquidación (Requerida)'
                  : 'Referencia Bancaria / Comprobante (Opcional)'}
>>>>>>> theirs
              </Label>
              <Input
                id={`${uid}-reference`}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
<<<<<<< ours
                placeholder="Ej. Zelle #482910 o Pago Móvil #1982"
                className="min-h-11 sm:min-h-0 sm:h-10 sm:text-xs"
=======
                placeholder="Ej. Zelle #482910 o Liquidación #1982"
                className="min-h-11 sm:min-h-0 sm:h-10 sm:text-xs"
                required={Boolean(selectedTrancheId && paymentMethod === 'CASHEA_SETTLEMENT')}
>>>>>>> theirs
              />
            </div>

            <div>
              <Label htmlFor={`${uid}-notes`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Observaciones del Abono
              </Label>
              <Input
                id={`${uid}-notes`}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ej. Abono cuota semana 2"
                className="min-h-11 sm:min-h-0 sm:h-10 sm:text-xs"
              />
            </div>

            <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="h-11 px-4 text-xs font-semibold"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting || numAmount <= 0}
                className="h-11 px-5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm"
              >
                {isSubmitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    Procesando...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    Confirmar Abono de {primarySymbol}{numAmount.toFixed(2)}
                  </>
                )}
              </Button>
            </div>
          </form>
        )}
      </div>
    </ModalPortal>
  );
}
