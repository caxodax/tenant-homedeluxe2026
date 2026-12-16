'use client';

import React, { useMemo, useState } from 'react';
import { Split } from 'lucide-react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getCurrencySymbol } from '@/lib/utils';
import type { FsTable, FsTicketOrderItem } from '@/lib/plugins/food-service-shared';
import { calculateSplitBillEqual, calculateTipOrServiceCharge } from '@/lib/plugins/food-service-shared';
import { DIGITAL_METHODS, type SplitEntryState } from './food-service-types';

interface FoodServicePayModalProps {
  slug: string;
  table: FsTable;
  staffRole: string;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  exchangeRate: number;
  availablePayOptions: Array<{ code: string; label: string }>;
  onClose: () => void;
  onSuccess: () => void;
}

export function FoodServicePayModal({
  slug,
  table,
  staffRole,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  exchangeRate,
  availablePayOptions,
  onClose,
  onSuccess,
}: FoodServicePayModalProps) {
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const showSecondaryCurrency = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const secondarySymbol = showSecondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const [payMode, setPayMode] = useState<'FULL' | 'EQUAL' | 'ITEMS'>('FULL');
  const [paymentMethod, setPaymentMethod] = useState<string>('CASH');
  const [paymentRef, setPaymentRef] = useState<string>('');
  const [splitCount, setSplitCount] = useState<number>(2);
  const [equalSplitsState, setEqualSplitsState] = useState<{
    key: string;
    rows: SplitEntryState[];
  } | null>(null);
  const [selectedItemIds, setSelectedItemIds] = useState<Record<string, boolean>>({});
  const [itemSplitLabel, setItemSplitLabel] = useState<string>('Subcuenta 1');
  const [includeTip, setIncludeTip] = useState<boolean>(false);
  const [tipPct, setTipPct] = useState<number>(10);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const remainingOfPayingTable = useMemo(() => {
    if (!table.current_ticket) return 0;
    return table.current_ticket.remaining_primary ?? table.current_ticket.total_primary ?? 0;
  }, [table]);

  const splitBaseKey =
    payMode === 'EQUAL'
      ? `${table.id}:${splitCount}:${remainingOfPayingTable}:${includeTip}:${tipPct}:${exchangeRate}`
      : '';

  const defaultEqualSplits = useMemo<SplitEntryState[]>(() => {
    if (payMode !== 'EQUAL') return [];
    const tip = includeTip
      ? calculateTipOrServiceCharge(remainingOfPayingTable, 'TIP_VOLUNTARY', tipPct)
      : 0;
    const totalWithTip = Math.round((remainingOfPayingTable + tip) * 100) / 100;
    return calculateSplitBillEqual(totalWithTip, splitCount, Math.max(exchangeRate || 1, 0.0001)).map(
      (c) => ({
        split_no: c.split_no,
        label: `Persona ${c.split_no}`,
        amount_primary: c.amount_primary,
        method: 'CASH',
        reference: '',
        selected: true,
      })
    );
  }, [payMode, splitCount, remainingOfPayingTable, includeTip, tipPct, exchangeRate]);

  const equalSplits =
    equalSplitsState && equalSplitsState.key === splitBaseKey
      ? equalSplitsState.rows
      : defaultEqualSplits;
  const setEqualSplits = (rows: SplitEntryState[]) =>
    setEqualSplitsState({ key: splitBaseKey, rows });

  const selectedItemsTotal = useMemo(() => {
    if (!table.current_ticket?.items) return 0;
    return table.current_ticket.items
      .filter((it) => selectedItemIds[it.id])
      .reduce((acc, it) => acc + it.subtotal, 0);
  }, [table, selectedItemIds]);

  if (!table.current_ticket) return null;

  const handleConfirmPayTable = async () => {
    const ticket = table.current_ticket;
    if (!ticket) return;
    const rate = Math.max(exchangeRate || 1, 0.0001);

    let payload: Record<string, unknown> = {
      action: 'PAY',
      ticket_id: ticket.id,
      exchange_rate: rate,
    };

    if (payMode === 'FULL') {
      const amount = remainingOfPayingTable;
      const tip = includeTip ? calculateTipOrServiceCharge(amount, 'TIP_VOLUNTARY', tipPct) : 0;
      if (DIGITAL_METHODS.has(paymentMethod.toUpperCase()) && !paymentRef.trim()) {
        toast.error('Ingresa el número de referencia del Pago Móvil / Transferencia.');
        return;
      }
      payload = {
        ...payload,
        pay_mode: 'FULL',
        payment_method: paymentMethod,
        reference_number: paymentRef.trim() || null,
        tip_amount_primary: tip,
        splits: [],
      };
    } else if (payMode === 'EQUAL') {
      const selectedSplits = equalSplits.filter((s) => s.selected);
      if (selectedSplits.length === 0) {
        toast.error('Selecciona al menos una parte para cobrar.');
        return;
      }
      for (const s of selectedSplits) {
        if (DIGITAL_METHODS.has(s.method.toUpperCase()) && !s.reference.trim()) {
          toast.error(`Ingresa el número de referencia para ${s.label}.`);
          return;
        }
      }
      payload = {
        ...payload,
        pay_mode: 'EQUAL',
        payment_method: selectedSplits[0].method,
        tip_amount_primary: includeTip
          ? calculateTipOrServiceCharge(remainingOfPayingTable, 'TIP_VOLUNTARY', tipPct)
          : 0,
        splits: selectedSplits.map((s) => ({
          split_no: s.split_no,
          label: s.label,
          amount_primary: s.amount_primary,
          amount_secondary: Math.round(s.amount_primary * rate * 100) / 100,
          method: s.method,
          reference: s.reference.trim() || `MESA-${table.label}-P${s.split_no}`,
          item_refs: [],
        })),
      };
    } else if (payMode === 'ITEMS') {
      const itemIds = Object.keys(selectedItemIds).filter((id) => selectedItemIds[id]);
      if (itemIds.length === 0) {
        toast.error('Selecciona al menos un plato o bebida para cobrar esta subcuenta.');
        return;
      }
      if (DIGITAL_METHODS.has(paymentMethod.toUpperCase()) && !paymentRef.trim()) {
        toast.error('Ingresa el número de referencia para Pago Móvil / Transferencia.');
        return;
      }
      const tip = includeTip
        ? calculateTipOrServiceCharge(selectedItemsTotal, 'TIP_VOLUNTARY', tipPct)
        : 0;
      const totalSub = Math.round((selectedItemsTotal + tip) * 100) / 100;
      payload = {
        ...payload,
        pay_mode: 'ITEMS',
        payment_method: paymentMethod,
        tip_amount_primary: tip,
        splits: [
          {
            split_no: 1,
            label: itemSplitLabel.trim() || 'Cuenta por Ítems',
            amount_primary: selectedItemsTotal,
            amount_secondary: Math.round(totalSub * rate * 100) / 100,
            method: paymentMethod,
            reference: paymentRef.trim() || `ITEMS-${table.label}`,
            item_refs: itemIds,
          },
        ],
      };
    }

    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/food-service/tables/${table.id}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo procesar el pago de la mesa');

      const result = data.result;
      if (result?.table_status === 'PENDING_VALIDATION') {
        toast.info(`Pago reportado en Mesa ${table.label}. Queda POR VALIDAR por Caja.`);
      } else if (result?.table_status === 'OCCUPIED') {
        toast.success(
          `Abono parcial registrado. Saldo restante en Mesa ${table.label}: ${primarySymbol}${Number(result.remaining_primary || 0).toFixed(2)}`
        );
      } else {
        toast.success(`Mesa ${table.label} cobrada y liberada`);
      }
      onSuccess();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al cobrar comanda');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isDirty = Boolean(
    paymentRef.trim() ||
      payMode !== 'FULL' ||
      paymentMethod !== 'CASH' ||
      includeTip ||
      Object.values(selectedItemIds).some(Boolean)
  );

  return (
    <ModalPortal
      isOpen
      onClose={() => !isSubmitting && onClose()}
      closeOnBackdropClick={!isSubmitting}
      closeOnEscape={!isSubmitting}
      isDirty={isDirty && !isSubmitting}
    >
      <div className="bg-white dark:bg-zinc-900 w-full max-w-xl rounded-3xl p-4 sm:p-6 border border-stone-200 dark:border-zinc-800 shadow-2xl space-y-5 max-h-[92dvh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Split className="w-5 h-5 text-orange-600" />
            <div>
              <h3 className="text-lg font-black text-stone-950 dark:text-white">
                Cobrar Mesa {table.label}
              </h3>
              <p className="text-[11px] text-stone-500">
                Saldo pendiente: <strong>{primarySymbol}{remainingOfPayingTable.toFixed(2)}</strong>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar modal de cobro"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 inline-flex items-center justify-center p-1.5 rounded-xl text-stone-400 hover:text-stone-900 dark:hover:text-white cursor-pointer"
          >
            ✕
          </button>
        </div>

        {staffRole === 'WAITER' && (
          <div className="p-3 rounded-xl bg-violet-50 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-800/60 text-[11px] font-semibold text-violet-800 dark:text-violet-200">
            Nota para Mesero: Si registras un <strong>Pago Móvil o Transferencia</strong>, la mesa
            quedará en estado <strong>POR VALIDAR</strong> hasta que Caja confirme el abono.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-1 rounded-2xl bg-stone-100 dark:bg-zinc-800">
          <button
            type="button"
            onClick={() => setPayMode('FULL')}
            className={`min-h-11 sm:min-h-9 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
              payMode === 'FULL'
                ? 'bg-white dark:bg-zinc-900 text-stone-950 dark:text-white shadow-xs'
                : 'text-stone-500'
            }`}
          >
            Cuenta Completa
          </button>
          <button
            type="button"
            onClick={() => setPayMode('EQUAL')}
            className={`min-h-11 sm:min-h-9 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
              payMode === 'EQUAL'
                ? 'bg-white dark:bg-zinc-900 text-stone-950 dark:text-white shadow-xs'
                : 'text-stone-500'
            }`}
          >
            Partes Iguales
          </button>
          <button
            type="button"
            onClick={() => setPayMode('ITEMS')}
            className={`min-h-11 sm:min-h-9 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
              payMode === 'ITEMS'
                ? 'bg-white dark:bg-zinc-900 text-stone-950 dark:text-white shadow-xs'
                : 'text-stone-500'
            }`}
          >
            Por Ítems
          </button>
        </div>

        {payMode === 'FULL' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-stone-700 dark:text-zinc-300 mb-1">
                  Método de Cobro
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full p-2.5 rounded-xl text-base sm:text-xs bg-stone-50 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 font-bold"
                >
                  {availablePayOptions.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              {DIGITAL_METHODS.has(paymentMethod.toUpperCase()) && (
                <div>
                  <label className="block text-xs font-bold text-stone-700 dark:text-zinc-300 mb-1">
                    Nro. de Referencia *
                  </label>
                  <input
                    type="text"
                    placeholder="Ej. 00482910"
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    className="w-full p-2.5 rounded-xl text-base sm:text-xs bg-stone-50 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 font-mono font-bold"
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {payMode === 'EQUAL' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {[2, 3, 4, 5, 6].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSplitCount(s)}
                  className={`flex-1 min-w-[72px] min-h-11 sm:min-h-9 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                    splitCount === s
                      ? 'bg-orange-600 border-orange-600 text-white'
                      : 'bg-stone-50 dark:bg-zinc-800 border-stone-200 dark:border-zinc-700 text-stone-700 dark:text-zinc-300'
                  }`}
                >
                  {s} partes
                </button>
              ))}
            </div>
            <p className="text-[11px] text-stone-500">
              Marca solo las partes que están pagando en este momento (las demás quedarán como saldo
              abierto en la mesa):
            </p>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {equalSplits.map((sp, idx) => (
                <div
                  key={sp.split_no}
                  className="p-3 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50/70 dark:bg-zinc-800/40 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sp.selected}
                        onChange={(e) => {
                          const copy = [...equalSplits];
                          copy[idx].selected = e.target.checked;
                          setEqualSplits(copy);
                        }}
                      />
                      {sp.label}
                    </label>
                    <span className="font-mono font-black text-xs text-stone-950 dark:text-white">
                      {primarySymbol}{sp.amount_primary.toFixed(2)}
                      {showSecondaryCurrency && exchangeRate > 0 && ` · ${secondarySymbol} ${(sp.amount_primary * exchangeRate).toFixed(2)}`}
                    </span>
                  </div>
                  {sp.selected && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <select
                        value={sp.method}
                        onChange={(e) => {
                          const copy = [...equalSplits];
                          copy[idx].method = e.target.value;
                          setEqualSplits(copy);
                        }}
                        className="p-2 rounded-lg text-base sm:text-[11px] bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-700 font-bold"
                      >
                        {availablePayOptions.map((opt) => (
                          <option key={opt.code} value={opt.code}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      {DIGITAL_METHODS.has(sp.method.toUpperCase()) && (
                        <input
                          type="text"
                          placeholder="Referencia *"
                          value={sp.reference}
                          onChange={(e) => {
                            const copy = [...equalSplits];
                            copy[idx].reference = e.target.value;
                            setEqualSplits(copy);
                          }}
                          className="p-2 rounded-lg text-base sm:text-[11px] bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-700 font-mono font-bold"
                        />
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {payMode === 'ITEMS' && (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-stone-700 dark:text-zinc-300 mb-1">
                Etiqueta de Subcuenta (Opcional)
              </label>
              <input
                type="text"
                value={itemSplitLabel}
                onChange={(e) => setItemSplitLabel(e.target.value)}
                placeholder="Ej. Carlos (Burger + Nestea)"
                className="w-full p-2 rounded-xl text-base sm:text-xs bg-stone-50 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 font-bold"
              />
            </div>
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {(table.current_ticket.items || []).map((it: FsTicketOrderItem) => {
                const disabled = Boolean(it.is_paid || it.is_pending);
                const checked = Boolean(selectedItemIds[it.id]);
                return (
                  <label
                    key={it.id}
                    className={`p-2.5 rounded-xl border flex items-center justify-between text-xs ${
                      disabled
                        ? 'opacity-45 bg-stone-100 dark:bg-zinc-800/30 border-stone-200 cursor-not-allowed'
                        : checked
                          ? 'bg-orange-50 dark:bg-orange-950/20 border-orange-500 cursor-pointer'
                          : 'bg-white dark:bg-zinc-900 border-stone-200 dark:border-zinc-800 cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        disabled={disabled}
                        checked={checked}
                        onChange={(e) =>
                          setSelectedItemIds((prev) => ({ ...prev, [it.id]: e.target.checked }))
                        }
                      />
                      <span className="font-bold">
                        {it.quantity}x {it.product_name}
                      </span>
                      {it.is_paid && (
                        <span className="text-[10px] text-emerald-600 font-bold">(Pagado)</span>
                      )}
                      {it.is_pending && (
                        <span className="text-[10px] text-violet-600 font-bold">
                          (Por validar)
                        </span>
                      )}
                    </div>
                    <span className="font-mono font-bold">{primarySymbol}{it.subtotal.toFixed(2)}</span>
                  </label>
                );
              })}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-stone-700 dark:text-zinc-300 mb-1">
                  Método de Cobro
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full p-2.5 rounded-xl text-base sm:text-xs bg-stone-50 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 font-bold"
                >
                  {availablePayOptions.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              {DIGITAL_METHODS.has(paymentMethod.toUpperCase()) && (
                <div>
                  <label className="block text-xs font-bold text-stone-700 dark:text-zinc-300 mb-1">
                    Nro. de Referencia *
                  </label>
                  <input
                    type="text"
                    placeholder="Ej. 00482910"
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    className="w-full p-2.5 rounded-xl text-base sm:text-xs bg-stone-50 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 font-mono font-bold"
                  />
                </div>
              )}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-stone-100 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-stone-700 dark:text-zinc-300">
              Propina Opcional ({tipPct}%)
            </span>
            {includeTip && (
              <input
                type="number"
                min={1}
                max={50}
                value={tipPct}
                onChange={(e) => setTipPct(Number(e.target.value))}
                className="w-14 px-2 py-0.5 rounded-lg border border-stone-200 dark:border-zinc-700 text-base sm:text-xs font-mono font-bold"
              />
            )}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={includeTip}
            aria-label="Incluir propina voluntaria"
            onClick={() => setIncludeTip(!includeTip)}
            className="min-w-11 min-h-11 sm:min-h-0 inline-flex items-center justify-center cursor-pointer"
          >
            <span
              className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors ${
                includeTip ? 'bg-emerald-500' : 'bg-stone-300 dark:bg-zinc-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-lg transition ${
                  includeTip ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </span>
          </button>
        </div>

        <div className="bg-stone-50 dark:bg-zinc-800/60 p-4 rounded-2xl flex items-center justify-between">
          <span className="text-xs font-black text-stone-700 dark:text-zinc-200">
            Total de esta Operación:
          </span>
          <div className="text-right font-mono">
            {(() => {
              const base =
                payMode === 'FULL'
                  ? remainingOfPayingTable
                  : payMode === 'EQUAL'
                    ? equalSplits.filter((s) => s.selected).reduce((a, b) => a + b.amount_primary, 0)
                    : selectedItemsTotal;
              const tip =
                payMode === 'EQUAL'
                  ? 0
                  : includeTip
                    ? calculateTipOrServiceCharge(base, 'TIP_VOLUNTARY', tipPct)
                    : 0;
              const total = Math.round((base + tip) * 100) / 100;
              return (
                <>
                  <span className="text-lg font-black text-emerald-600 dark:text-emerald-400 block">
                    {primarySymbol}{total.toFixed(2)}
                  </span>
                  {showSecondaryCurrency && exchangeRate > 0 && (
                    <span className="text-[11px] font-bold text-stone-500">
                      {secondarySymbol}{' '}
                      {(total * exchangeRate).toLocaleString('es-ES', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  )}
                </>
              );
            })()}
          </div>
        </div>

        <div className="flex gap-2">
          <button
            onClick={onClose}
            className="flex-1 min-h-11 py-3 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold text-stone-600 dark:text-zinc-300 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            disabled={isSubmitting}
            onClick={handleConfirmPayTable}
            className="flex-2 min-h-11 py-3 px-6 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-lg shadow-emerald-600/20 disabled:opacity-50 cursor-pointer"
          >
            {isSubmitting ? 'Procesando...' : 'Confirmar Registro de Pago'}
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
