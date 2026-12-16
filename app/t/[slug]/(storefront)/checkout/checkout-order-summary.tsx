'use client';

import { ArrowLeft, ArrowRight, Bike, CheckCircle2, ShieldCheck } from 'lucide-react';
import type { CartItem } from '@/lib/cart/cart-store';
import type { TenantPaymentMethod } from '@/lib/payment-methods';
import type { CheckoutStoreOption, DeliveryZoneItem } from './checkout-types';
import { getCurrencySymbol } from '@/lib/utils';

interface CheckoutOrderSummaryProps {
  currentStep: 1 | 2 | 3 | 4;
  goToStep: (step: 1 | 2 | 3 | 4) => void;
  onNextStep: () => void;
  onPrevStep: () => void;
  customerName: string;
  customerPhone: string;
  deliveryType: 'PICKUP' | 'DELIVERY';
  deliveryAddress: string;
  activeStore?: CheckoutStoreOption;
  selectedMethodObj?: TenantPaymentMethod;
  paymentMethod: string;
  paymentReference: string;
  items: CartItem[];
  currencySymbol: string;
  primaryCurrency: string;
  secondaryCurrency?: string | null;
  isLocalVenezuela?: boolean;
  totalPrice: number;
  isTaxActive: boolean;
  taxableSubtotal: number;
  exemptSubtotal: number;
  activeTaxRate: number;
  vatAmountPrimary: number;
  taxRate: number;
  isTaxIncluded: boolean;
  isIgtfApplicable: boolean;
  igtfAmountPrimary: number;
  selectedZone: DeliveryZoneItem | null;
  deliveryRate: number;
  finalTotalPrimary: number;
  finalTotalSecondary: number | null;
  isPending: boolean;
  isUploadingProof: boolean;
}

export function CheckoutOrderSummary({
  currentStep,
  goToStep,
  onNextStep,
  onPrevStep,
  customerName,
  customerPhone,
  deliveryType,
  deliveryAddress,
  activeStore,
  selectedMethodObj,
  paymentMethod,
  paymentReference,
  items,
  currencySymbol,
  primaryCurrency,
  secondaryCurrency = null,
  isLocalVenezuela = false,
  totalPrice,
  isTaxActive,
  taxableSubtotal,
  exemptSubtotal,
  activeTaxRate,
  vatAmountPrimary,
  taxRate,
  isTaxIncluded,
  isIgtfApplicable,
  igtfAmountPrimary,
  selectedZone,
  deliveryRate,
  finalTotalPrimary,
  finalTotalSecondary,
  isPending,
  isUploadingProof,
}: CheckoutOrderSummaryProps) {
  return (
    <div className={`${currentStep === 4 ? 'block' : 'hidden lg:block'} lg:col-span-5 xl:col-span-4`}>
      <div className="p-6 rounded-3xl bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 sticky top-24 space-y-6 shadow-sm">
        <h2 className="text-base font-extrabold text-slate-950 dark:text-white border-b border-slate-200 dark:border-zinc-800 pb-3">
          Detalle del Pedido
        </h2>

        {currentStep === 4 && (
          <div className="lg:hidden space-y-2 p-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-900/70 border border-slate-200/80 dark:border-zinc-800 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-zinc-400 truncate">
                <strong className="text-slate-900 dark:text-white">Contacto:</strong> {customerName}{' '}
                · {customerPhone}
              </span>
              <button
                type="button"
                onClick={() => goToStep(1)}
                className="min-h-11 min-w-11 px-2.5 inline-flex items-center justify-center sm:min-h-0 sm:min-w-0 sm:px-0 text-lime-700 dark:text-lime-400 font-bold hover:underline shrink-0 cursor-pointer"
              >
                Editar
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-zinc-400 truncate">
                <strong className="text-slate-900 dark:text-white">Entrega:</strong>{' '}
                {deliveryType === 'DELIVERY'
                  ? deliveryAddress
                  : activeStore?.name || 'Retiro en tienda'}
              </span>
              <button
                type="button"
                onClick={() => goToStep(2)}
                className="min-h-11 min-w-11 px-2.5 inline-flex items-center justify-center sm:min-h-0 sm:min-w-0 sm:px-0 text-lime-700 dark:text-lime-400 font-bold hover:underline shrink-0 cursor-pointer"
              >
                Editar
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-zinc-400 truncate">
                <strong className="text-slate-900 dark:text-white">Pago:</strong>{' '}
                {selectedMethodObj?.name || paymentMethod}
                {paymentReference ? ` · Ref ${paymentReference}` : ''}
              </span>
              <button
                type="button"
                onClick={() => goToStep(3)}
                className="min-h-11 min-w-11 px-2.5 inline-flex items-center justify-center sm:min-h-0 sm:min-w-0 sm:px-0 text-lime-700 dark:text-lime-400 font-bold hover:underline shrink-0 cursor-pointer"
              >
                Editar
              </button>
            </div>
          </div>
        )}

        <div className="divide-y divide-slate-200/80 dark:divide-zinc-800/80 max-h-56 overflow-y-auto pr-1">
          {items.map((item) => (
            <div
              key={item.item_key || item.product_id}
              className="py-2.5 first:pt-0 last:pb-0 flex justify-between gap-3 text-sm"
            >
              <div className="min-w-0">
                <p className="font-bold text-slate-950 dark:text-white truncate">
                  {item.product_name}
                </p>
                <p className="text-xs text-slate-700 dark:text-zinc-400 font-mono">
                  {item.quantity} x {currencySymbol}
                  {item.price_usd.toFixed(2)} {primaryCurrency}
                </p>
              </div>
              <span className="font-mono font-bold text-slate-950 dark:text-white shrink-0">
                {currencySymbol}
                {(item.price_usd * item.quantity).toFixed(2)}
              </span>
            </div>
          ))}
        </div>

        <div className="space-y-2 pt-3 border-t border-stone-200 dark:border-zinc-800 text-sm">
          <div className="flex justify-between text-stone-800 dark:text-zinc-200 font-bold">
            <span>Subtotal Artículos</span>
            <span className="font-mono font-bold text-stone-950 dark:text-white">
              {currencySymbol}
              {totalPrice.toFixed(2)} {primaryCurrency}
            </span>
          </div>

          {isTaxActive && (
            <div className="space-y-1 text-xs text-stone-700 dark:text-zinc-300 font-semibold">
              <div className="flex justify-between">
                <span>Base Imponible (Gravable)</span>
                <span className="font-mono text-stone-900 dark:text-white">
                  {currencySymbol}
                  {taxableSubtotal.toFixed(2)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Base Exenta</span>
                <span className="font-mono text-stone-900 dark:text-white">
                  {currencySymbol}
                  {exemptSubtotal.toFixed(2)}
                </span>
              </div>
            </div>
          )}

          {isTaxActive && activeTaxRate > 0 && vatAmountPrimary > 0 && (
            <div className="flex justify-between text-stone-800 dark:text-zinc-200 font-bold text-xs">
              <span>
                IVA ({taxRate}%){isTaxIncluded ? ' (incluido en precio)' : ''}
              </span>
              <span className="font-mono font-bold text-stone-950 dark:text-white">
                {isTaxIncluded ? '' : '+'}
                {currencySymbol}
                {vatAmountPrimary.toFixed(2)} {primaryCurrency}
              </span>
            </div>
          )}

          {isIgtfApplicable && (
            <div className="flex justify-between text-amber-800 dark:text-amber-400 font-bold text-xs">
              <span>{isLocalVenezuela ? 'Recargo IGTF 3% (Divisas Efectivo)' : 'Recargo por Pago en Divisas (3%)'}</span>
              <span className="font-mono font-bold">
                +{currencySymbol}
                {igtfAmountPrimary.toFixed(2)} {primaryCurrency}
              </span>
            </div>
          )}

          {deliveryType === 'DELIVERY' ? (
            <div className="flex justify-between text-stone-800 dark:text-zinc-200 font-bold text-xs">
              <span className="flex items-center gap-1.5">
                <Bike className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Servicio Delivery ({selectedZone?.name || 'Tarifa Plana'})</span>
              </span>
              <span className="font-mono font-black text-emerald-700 dark:text-emerald-400">
                +{currencySymbol}
                {deliveryRate.toFixed(2)} {primaryCurrency}
              </span>
            </div>
          ) : (
            <div className="flex justify-between text-stone-800 dark:text-zinc-200 font-bold text-xs">
              <span>Retiro en Tienda (Pick-up)</span>
              <span className="text-emerald-700 dark:text-emerald-400 font-black">Gratis</span>
            </div>
          )}

          <div className="flex justify-between items-baseline pt-2 border-t border-stone-200 dark:border-zinc-800">
            <span className="text-base font-black text-stone-950 dark:text-white">
              Total {primaryCurrency}
            </span>
            <span className="text-2xl font-black font-mono text-lime-700 dark:text-lime-400">
              {currencySymbol}
              {finalTotalPrimary.toFixed(2)}
            </span>
          </div>
          {finalTotalSecondary && secondaryCurrency && (
            <div className="flex justify-between items-baseline pt-1">
              <span className="text-xs font-black text-stone-800 dark:text-zinc-200">
                {isLocalVenezuela ? 'Total Bolívares (BCV)' : `Equivalente (${secondaryCurrency})`}
              </span>
              <span className="text-base font-black font-mono text-stone-950 dark:text-white">
                {getCurrencySymbol(secondaryCurrency)}{' '}
                {finalTotalSecondary.toLocaleString('es-ES', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            </div>
          )}
        </div>

        {currentStep < 3 ? (
          <button
            type="button"
            onClick={onNextStep}
            className="w-full py-4 px-6 rounded-2xl bg-lime-500 hover:bg-lime-600 text-black font-black text-base shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
          >
            <span>{currentStep === 1 ? 'Continuar: Entrega' : 'Continuar: Pago'}</span>
            <ArrowRight className="w-5 h-5" />
          </button>
        ) : (
          <div className="space-y-2.5">
            <button
              type="submit"
              disabled={isPending || isUploadingProof}
              className="w-full py-4 px-6 rounded-2xl bg-lime-500 hover:bg-lime-600 disabled:opacity-50 text-black font-black text-base shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
            >
              {deliveryType === 'DELIVERY' ? (
                <Bike className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
              <span>
                {isPending
                  ? 'Confirmando pedido...'
                  : deliveryType === 'DELIVERY'
                    ? `Confirmar Pedido a Domicilio (${currencySymbol}${finalTotalPrimary.toFixed(2)})`
                    : 'Confirmar Pedido (Pick-up)'}
              </span>
            </button>
            {currentStep === 4 && (
              <button
                type="button"
                onClick={onPrevStep}
                disabled={isPending}
                className="lg:hidden w-full min-h-11 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Volver al Método de Pago</span>
              </button>
            )}
          </div>
        )}

        <div className="flex items-center justify-center gap-2 text-xs font-semibold text-stone-600 dark:text-zinc-400">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <span>Pedido directo a la caja del comercio</span>
        </div>
      </div>
    </div>
  );
}
