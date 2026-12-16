'use client';

import { useState } from 'react';
import {
  Plus,
  Minus,
  Package,
  X,
  Tag,
} from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';
import { FormattedDescription } from '@/components/ui/formatted-description';
import { getCurrencySymbol } from '@/lib/utils';
import type {
  AppliedDiscount,
  PosSettings,
  Product,
} from './pos-types';

export function PosProductDetailModal({
  product,
  initialQuantity,
  inTicket,
  settings,
  currencySymbol,
  secondaryCurrency = null,
  effectiveRate,
  onClose,
  onConfirm,
}: {
  product: Product;
  initialQuantity: number;
  inTicket: boolean;
  settings: PosSettings;
  currencySymbol: string;
  secondaryCurrency?: string | null;
  effectiveRate: number;
  onClose: () => void;
  onConfirm: (productId: string, finalQty: number, productName: string) => void;
}) {
  const [detailQuantity, setDetailQuantity] = useState<number>(initialQuantity);

  const p = product;
  const price = Math.max(0, parseFloat(p.price_usd || '0'));
  const stock = Math.max(0, parseFloat(p.current_stock || '0'));
  const isOutOfStock = stock <= 0;
  const isLow = !isOutOfStock && stock <= parseFloat(p.min_stock_alert || '5');
  const taxRate = (settings.tax_rate ?? 16) / 100;
  const isTaxActive = Boolean(settings.tax_enabled);
  const isExempt = Boolean(p.is_tax_exempt);

  let unitTaxUsd = 0;
  let unitFinalUsd = price;
  if (isTaxActive && !isExempt && taxRate > 0) {
    if (settings.prices_include_tax) {
      unitTaxUsd = price - price / (1 + taxRate);
      unitFinalUsd = price;
    } else {
      unitTaxUsd = price * taxRate;
      unitFinalUsd = price + unitTaxUsd;
    }
  }

  const safeDetailQuantity = Math.min(Math.max(1, detailQuantity), stock > 0 ? stock : 1);
  const lineTotalUsd = unitFinalUsd * safeDetailQuantity;
  const resolvedSecCur =
    secondaryCurrency !== undefined
      ? secondaryCurrency
      : settings.secondary_currency && settings.secondary_currency !== settings.primary_currency
        ? settings.secondary_currency
        : null;
  const hasSecondary = Boolean(resolvedSecCur && effectiveRate > 0);
  const secSym = resolvedSecCur ? getCurrencySymbol(resolvedSecCur) : '';
  const lineTotalSec = hasSecondary ? lineTotalUsd * effectiveRate : 0;

  return (
    <ModalPortal isOpen={true} onClose={onClose} dialogClassName="print:hidden">
      <div className="bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain animate-in slide-in-from-bottom-6 sm:zoom-in-95 duration-200">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-zinc-800/80 overflow-hidden flex items-center justify-center relative shrink-0 border border-slate-200 dark:border-zinc-800">
              {p.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.image_url} alt={p.name} loading="lazy" decoding="async" className="w-full h-full object-cover" />
              ) : (
                <Package className="w-7 h-7 text-slate-400 dark:text-zinc-600" />
              )}
            </div>
            <div>
              <span className="text-[11px] font-mono font-bold uppercase text-slate-500 dark:text-zinc-400">
                {p.sku || 'SKU'}
              </span>
              <h3 className="text-base font-extrabold text-slate-950 dark:text-white leading-tight">
                {p.name}
              </h3>
              <p
                className={`text-xs font-mono font-bold mt-1 ${
                  isOutOfStock
                    ? 'text-rose-600'
                    : isLow
                      ? 'text-amber-600'
                      : 'text-slate-500 dark:text-zinc-400'
                }`}
              >
                {isOutOfStock ? 'Sin existencias (Agotado)' : `Disponible: ${stock} unidades`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar detalle del producto"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center text-sm font-bold cursor-pointer shrink-0"
          >
            ✕
          </button>
        </div>

        {p.description && (
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800/80 max-h-48 overflow-y-auto overscroll-contain space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 block mb-1">
              Descripción y Detalles
            </span>
            <FormattedDescription description={p.description} />
          </div>
        )}

        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800/80 space-y-2">
          <div className="flex justify-between items-baseline">
            <span className="text-xs font-medium text-slate-600 dark:text-zinc-400">
              Precio Unitario Base
            </span>
            <div className="text-right font-mono">
              <span className="text-sm font-bold text-slate-900 dark:text-white">
                {currencySymbol}
                {price.toFixed(2)}
              </span>
              {hasSecondary && (
                <span className="text-xs text-slate-500 dark:text-zinc-400 ml-1.5">
                  ({secSym} {(price * effectiveRate).toFixed(2)})
                </span>
              )}
            </div>
          </div>

          {isTaxActive && (
            <div className="pt-2 border-t border-slate-200/80 dark:border-zinc-800/80 space-y-1.5 text-xs">
              <div className="flex justify-between items-center">
                <span className="text-slate-600 dark:text-zinc-400">Régimen Fiscal</span>
                {isExempt ? (
                  <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md text-[11px]">
                    Exento de IVA
                  </span>
                ) : (
                  <span className="font-mono font-bold text-slate-700 dark:text-zinc-300">
                    IVA ({settings.tax_rate ?? 16}%){' '}
                    {settings.prices_include_tax ? '(Incluido)' : '(No incluido)'}
                  </span>
                )}
              </div>

              {!isExempt && (
                <div className="flex justify-between items-baseline font-mono text-[11px]">
                  <span className="text-slate-500">Monto Impuesto unitario:</span>
                  <span className="font-bold text-slate-800 dark:text-zinc-200">
                    {currencySymbol}
                    {unitTaxUsd.toFixed(2)}{' '}
                    {hasSecondary ? `· ${secSym} ${(unitTaxUsd * effectiveRate).toFixed(2)}` : ''}
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 dark:border-zinc-800 flex justify-between items-baseline">
            <span className="text-xs font-extrabold text-slate-900 dark:text-white">
              Precio Final Unitario
            </span>
            <div className="text-right font-mono">
              <span className="text-base font-black text-lime-600 dark:text-lime-400">
                {currencySymbol}
                {unitFinalUsd.toFixed(2)}
              </span>
              {hasSecondary && (
                <span className="text-xs font-bold text-slate-700 dark:text-zinc-300 ml-1.5">
                  {secSym} {(unitFinalUsd * effectiveRate).toFixed(2)}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 py-2">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300">
            Cantidad a Despachar
          </span>
          <div className="flex items-center gap-2 bg-slate-100 dark:bg-zinc-800 rounded-2xl p-1 shrink-0">
            <button
              type="button"
              onClick={() => setDetailQuantity((q) => Math.max(1, q - 1))}
              disabled={detailQuantity <= 1 || isOutOfStock}
              aria-label="Disminuir cantidad"
              className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 sm:w-10 sm:h-10 flex items-center justify-center rounded-xl bg-white dark:bg-zinc-700 text-slate-900 dark:text-white font-bold text-base hover:opacity-80 active:scale-95 transition-all shadow-xs cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <Minus className="w-4 h-4" />
            </button>
            <input
              aria-label="Cantidad a despachar"
              type="text"
              inputMode="numeric"
              disabled={isOutOfStock}
              value={detailQuantity}
              onChange={(e) => {
                const digitsOnly = e.target.value.replace(/\D/g, '');
                if (!digitsOnly) {
                  setDetailQuantity(1);
                } else {
                  const val = parseInt(digitsOnly, 10);
                  if (val >= 1) setDetailQuantity(Math.min(val, stock > 0 ? stock : 1));
                }
              }}
              className="w-14 min-h-11 sm:min-h-0 text-center font-mono font-black text-base bg-transparent text-slate-950 dark:text-white focus:outline-none disabled:opacity-40"
            />
            <button
              type="button"
              onClick={() => setDetailQuantity((q) => Math.min(stock, q + 1))}
              disabled={detailQuantity >= stock || isOutOfStock}
              aria-label="Aumentar cantidad"
              className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 sm:w-10 sm:h-10 flex items-center justify-center rounded-xl bg-white dark:bg-zinc-700 text-slate-900 dark:text-white font-bold text-base hover:opacity-80 active:scale-95 transition-all shadow-xs cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {isOutOfStock ? (
          <button
            type="button"
            disabled
            className="w-full py-3.5 px-4 rounded-2xl font-black text-xs text-stone-400 dark:text-zinc-500 bg-stone-100 dark:bg-zinc-800 cursor-not-allowed flex items-center justify-center"
          >
            Sin existencias en almacén para despacho
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              const finalQty = Math.min(safeDetailQuantity, stock);
              onConfirm(p.id, finalQty, p.name);
            }}
            className="w-full py-3.5 px-4 rounded-2xl font-black text-sm text-black bg-lime-500 hover:bg-lime-600 transition-all flex items-center justify-between shadow-sm active:scale-[0.99] cursor-pointer"
            style={{
              backgroundColor: 'var(--tenant-primary, #84cc16)',
              color: 'var(--tenant-contrast, #09090b)',
            }}
          >
            <span>{inTicket ? 'Actualizar en Ticket' : 'Añadir al Ticket'}</span>
            <span className="font-mono text-sm">
              {currencySymbol}
              {lineTotalUsd.toFixed(2)}{' '}
              {hasSecondary
                ? `· ${secSym} ${lineTotalSec.toLocaleString('es-ES', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}`
                : ''}
            </span>
          </button>
        )}
      </div>
    </ModalPortal>
  );
}

export function PosDiscountModal({
  isOpen,
  onClose,
  rawSubtotal,
  currencySymbol,
  appliedDiscounts,
  presets,
  onClearAll,
  onRemoveDiscount,
  onApplyPreset,
  onApplyCustom,
}: {
  isOpen: boolean;
  onClose: () => void;
  rawSubtotal: number;
  currencySymbol: string;
  appliedDiscounts: AppliedDiscount[];
  presets: Array<{
    id: string;
    name: string;
    type: 'PERCENTAGE' | 'FIXED_AMOUNT';
    value: number;
    is_active: boolean;
  }>;
  onClearAll: () => void;
  onRemoveDiscount: (id: string) => void;
  onApplyPreset: (preset: {
    id: string;
    name: string;
    type: 'PERCENTAGE' | 'FIXED_AMOUNT';
    value: number;
  }) => void;
  onApplyCustom: (
    name: string,
    type: 'PERCENTAGE' | 'FIXED_AMOUNT',
    value: number
  ) => boolean;
}) {
  const [manualDiscountName, setManualDiscountName] = useState('');
  const [manualDiscountType, setManualDiscountType] = useState<'PERCENTAGE' | 'FIXED_AMOUNT'>(
    'PERCENTAGE'
  );
  const [manualDiscountValue, setManualDiscountValue] = useState('');

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const val = parseFloat(manualDiscountValue);
    if (onApplyCustom(manualDiscountName, manualDiscountType, val)) {
      setManualDiscountName('');
      setManualDiscountValue('');
    }
  }

  return (
    <ModalPortal isOpen={isOpen} onClose={onClose} dialogClassName="print:hidden">
      <div className="relative w-full max-w-md max-h-[90dvh] flex flex-col bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="p-4 sm:p-5 flex items-center justify-between border-b border-slate-100 dark:border-zinc-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-lime-500/10 text-lime-600 dark:text-lime-400 flex items-center justify-center">
              <Tag className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Descuentos en Mostrador
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Subtotal actual:{' '}
                <span className="font-mono font-bold">
                  {currencySymbol}
                  {rawSubtotal.toFixed(2)}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de descuentos"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-5">
          {appliedDiscounts.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Aplicados ({appliedDiscounts.length})
                </span>
                <button
                  type="button"
                  onClick={onClearAll}
                  className="text-[11px] font-semibold text-red-600 hover:underline"
                >
                  Quitar todos
                </button>
              </div>
              <div className="space-y-1.5">
                {appliedDiscounts.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between p-2.5 rounded-xl border border-emerald-500/30 bg-emerald-50/50 dark:bg-emerald-950/20 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <Tag className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {d.name} {d.type === 'PERCENTAGE' ? `(${d.value}%)` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        -{currencySymbol}
                        {d.amount_primary.toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveDiscount(d.id)}
                        aria-label="Quitar descuento"
                        className="text-slate-400 hover:text-red-500 p-0.5"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {presets.filter((p) => p.is_active).length > 0 && (
            <div className="space-y-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Promociones Rápidas
              </span>
              <div className="grid grid-cols-2 gap-2">
                {presets
                  .filter((p) => p.is_active)
                  .map((p) => {
                    const isApplied = appliedDiscounts.some((ad) => ad.id === p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onApplyPreset(p)}
                        className={`p-3 rounded-xl border text-left transition-all active:scale-95 flex flex-col justify-between min-h-[58px] ${
                          isApplied
                            ? 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/30'
                            : 'border-slate-200 dark:border-zinc-800 hover:border-lime-500 bg-white dark:bg-zinc-900'
                        }`}
                      >
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {p.name}
                        </span>
                        <span className="text-xs font-black font-mono text-lime-600 dark:text-lime-400 mt-1">
                          {p.type === 'PERCENTAGE'
                            ? `${p.value}% OFF`
                            : `-${currencySymbol}${p.value.toFixed(2)}`}
                        </span>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 dark:border-zinc-800 space-y-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Descuento Manual / Personalizado
            </span>
            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                  Motivo (Opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ej. Cortesía, Detalle de Empaque, Amigo"
                  value={manualDiscountName}
                  onChange={(e) => setManualDiscountName(e.target.value)}
                  className="w-full min-h-11 sm:min-h-0 px-3 py-2 text-base sm:text-xs rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white focus:outline-none focus:border-lime-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Tipo
                  </label>
                  <div className="flex rounded-xl bg-slate-100 dark:bg-zinc-800 p-0.5 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setManualDiscountType('PERCENTAGE')}
                      className={`flex-1 min-h-11 sm:min-h-0 py-1.5 rounded-lg transition-all ${
                        manualDiscountType === 'PERCENTAGE'
                          ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500'
                      }`}
                    >
                      % Porc.
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualDiscountType('FIXED_AMOUNT')}
                      className={`flex-1 min-h-11 sm:min-h-0 py-1.5 rounded-lg transition-all ${
                        manualDiscountType === 'FIXED_AMOUNT'
                          ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500'
                      }`}
                    >
                      {currencySymbol} Fijo
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Valor {manualDiscountType === 'PERCENTAGE' ? '(%)' : `(${currencySymbol})`}
                  </label>
                  <input
                    type="number"
                    step={manualDiscountType === 'PERCENTAGE' ? '1' : '0.01'}
                    min="0.01"
                    max={manualDiscountType === 'PERCENTAGE' ? '100' : '9999'}
                    placeholder={manualDiscountType === 'PERCENTAGE' ? '10' : '5.00'}
                    value={manualDiscountValue}
                    onChange={(e) => setManualDiscountValue(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-base sm:text-xs font-mono font-bold rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white focus:outline-none focus:border-lime-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-2.5 px-4 rounded-xl font-bold text-xs bg-lime-600 hover:bg-lime-700 text-white shadow-xs transition-all cursor-pointer active:scale-98"
              >
                Aplicar Descuento
              </button>
            </form>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
