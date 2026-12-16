'use client';

import { useState } from 'react';
import { Package, X, Receipt } from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getCurrencySymbol } from '@/lib/utils';

interface OrderItem {
  product_name: string;
  quantity: string;
  unit_price_primary: string;
  total_price_primary: string;
  metadata?: {
    modifiers?: Array<{
      id?: string;
      name?: string;
      option_name?: string;
      group_name?: string;
      price?: number;
    }>;
    variant_name?: string;
  } | null;
}

interface OrderItemsModalProps {
  orderNumber: string;
  items: OrderItem[];
  totalPrimary: number;
  subtotalPrimary?: number | null;
  shippingPrimary?: number | null;
  deliveryType?: string | null;
  totalSecondary?: number | null;
  exchangeRate?: number | null;
  primaryCurrency?: string;
  secondaryCurrency?: string | null;
}

export function OrderItemsModal({
  orderNumber,
  items,
  totalPrimary,
  subtotalPrimary,
  shippingPrimary,
  deliveryType,
  totalSecondary,
  exchangeRate,
  primaryCurrency = 'USD',
  secondaryCurrency = null,
}: OrderItemsModalProps) {
  const [isOpen, setIsOpen] = useState(false);

  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const hasSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const secondaryLabel = hasSecondary && secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';

  const rate = hasSecondary && exchangeRate && exchangeRate > 0 ? exchangeRate : null;
  const secondaryTotal =
    hasSecondary && totalSecondary && totalSecondary > 0
      ? totalSecondary
      : rate
        ? totalPrimary * rate
        : null;

  const subtotal = typeof subtotalPrimary === 'number' && subtotalPrimary > 0
    ? subtotalPrimary
    : items.reduce((acc, it) => acc + (parseFloat(it.total_price_primary) || 0), 0);
  const subtotalSecondary = rate ? subtotal * rate : null;

  const shipping = typeof shippingPrimary === 'number' ? shippingPrimary : 0;
  const shippingSecondary = rate && shipping > 0 ? shipping * rate : null;
  const isDelivery = deliveryType === 'DELIVERY';

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="w-full mt-3 min-h-11 py-2.5 px-4 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-[var(--tenant-primary)] text-slate-800 dark:text-zinc-200 text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-xs cursor-pointer"
      >
        <Receipt className="w-4 h-4 text-[var(--tenant-primary)]" />
        <span>Ver Detalle del Pedido ({items.length} {items.length === 1 ? 'producto' : 'productos'})</span>
      </button>

      <ModalPortal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        backdropClassName="bg-black/75 backdrop-blur-sm"
        containerClassName="p-4 items-center"
      >
        <div
          className="relative max-w-lg w-full bg-white dark:bg-[#121214] text-slate-900 dark:text-white rounded-3xl border border-slate-200 dark:border-zinc-800 shadow-2xl overflow-hidden flex flex-col max-h-[85dvh] animate-in fade-in zoom-in-95 duration-150"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-zinc-800">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[var(--tenant-primary)]/10 text-[var(--tenant-primary)] flex items-center justify-center">
                <Package className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-black tracking-tight">Detalle de tu Pedido</h3>
                <p className="text-[11px] font-mono text-slate-500 dark:text-zinc-400">{orderNumber}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Cerrar detalle de artículos"
              className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-6 overflow-y-auto flex-1 divide-y divide-slate-100 dark:divide-zinc-800/80">
            {items.map((item, idx) => {
              const itemQty = parseFloat(item.quantity) || 1;
              const itemTotalPrimary = parseFloat(item.total_price_primary) || 0;
              const itemUnitPrimary = parseFloat(item.unit_price_primary) || 0;
              const itemTotalSecondary = rate ? itemTotalPrimary * rate : null;
              const itemUnitSecondary = rate ? itemUnitPrimary * rate : null;

              return (
                <div key={idx} className="py-3.5 first:pt-0 last:pb-0 flex justify-between items-start gap-3">
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-slate-900 dark:text-white break-words">
                      {item.product_name}
                    </p>
                    {item.metadata?.modifiers && item.metadata.modifiers.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {item.metadata.modifiers.map((mod, mIdx) => {
                          const modName = mod.name || mod.option_name || (typeof mod === 'string' ? mod : '');
                          const modPrice = typeof mod.price === 'number' ? mod.price : 0;
                          return (
                            <div
                              key={mIdx}
                              className="flex items-center justify-between text-xs font-semibold text-amber-950 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/80 rounded-lg px-2.5 py-1"
                            >
                              <span>+ {modName}</span>
                              {modPrice > 0 && (
                                <span className="font-mono font-bold text-amber-800 dark:text-amber-300 ml-2 shrink-0">
                                  +{primarySymbol}{modPrice.toFixed(2)}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <p className="text-xs font-mono text-slate-500 dark:text-zinc-400 mt-1">
                      {itemQty} × {primarySymbol}{itemUnitPrimary.toFixed(2)} {primaryCurrency}
                      {itemUnitSecondary && secondaryLabel && (
                        <span className="text-slate-600 dark:text-zinc-400 font-semibold ml-1.5">
                          ({secondaryLabel} {itemUnitSecondary.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono font-black text-sm text-slate-950 dark:text-white">
                      {primarySymbol}{itemTotalPrimary.toFixed(2)}
                    </p>
                    {itemTotalSecondary && secondaryLabel && (
                      <p className="text-xs font-mono font-bold text-slate-600 dark:text-zinc-400">
                        {secondaryLabel} {itemTotalSecondary.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="p-5 border-t border-slate-200 dark:border-zinc-800 bg-slate-50/80 dark:bg-zinc-900/60 space-y-2">
            <div className="flex justify-between items-center text-xs text-slate-600 dark:text-zinc-400">
              <span>Subtotal ({items.length} {items.length === 1 ? 'producto' : 'productos'}):</span>
              <div className="text-right font-mono font-medium">
                <span className="text-slate-900 dark:text-white font-bold">{primarySymbol}{subtotal.toFixed(2)} {primaryCurrency}</span>
                {subtotalSecondary && secondaryLabel && (
                  <span className="text-[11px] text-slate-500 ml-1.5">
                    ({secondaryLabel} {subtotalSecondary.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                  </span>
                )}
              </div>
            </div>

            <div className="flex justify-between items-center text-xs text-slate-600 dark:text-zinc-400">
              <span>{isDelivery ? 'Flete de Envío (Delivery):' : 'Retiro en Mostrador:'}</span>
              <div className="text-right font-mono font-medium">
                {isDelivery ? (
                  shipping > 0 ? (
                    <>
                      <span className="text-emerald-700 dark:text-emerald-400 font-bold">+{primarySymbol}{shipping.toFixed(2)} {primaryCurrency}</span>
                      {shippingSecondary && secondaryLabel && (
                        <span className="text-[11px] text-emerald-700/80 dark:text-emerald-400/80 ml-1.5 font-semibold">
                          ({secondaryLabel} {shippingSecondary.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-emerald-700 dark:text-emerald-400 font-bold">Gratis</span>
                  )
                ) : (
                  <span className="text-lime-700 dark:text-lime-400 font-bold">Gratis</span>
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200/80 dark:border-zinc-800 flex justify-between items-baseline text-sm">
              <span className="font-black text-slate-900 dark:text-white">Total Pedido:</span>
              <div className="text-right">
                <span className="text-lg font-black font-mono text-[var(--tenant-primary)]">
                  {primarySymbol}{totalPrimary.toFixed(2)} {primaryCurrency}
                </span>
                {secondaryTotal && secondaryLabel && (
                  <p className="text-xs font-mono font-black text-slate-900 dark:text-white">
                    {secondaryLabel} {secondaryTotal.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                )}
              </div>
            </div>
            {rate && secondaryLabel && (
              <p className="text-right text-[10px] text-slate-500 dark:text-zinc-400 font-mono">
                Tasa Aplicada: {secondaryLabel} {rate.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} / {primaryCurrency}
              </p>
            )}
          </div>
        </div>
      </ModalPortal>
    </>
  );
}
