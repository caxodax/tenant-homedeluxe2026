'use client';

import { memo } from 'react';
import dynamic from 'next/dynamic';
import {
  Plus,
  Minus,
  Trash2,
  ShoppingCart,
  CreditCard,
  RotateCcw,
  Lock,
  X,
  Bike,
  Tag,
  UtensilsCrossed,
  FileText,
} from 'lucide-react';
import {
  PosDeliveryModeSelector,
  PosQuantityInput,
  type SharedTicketProps,
} from './pos-ticket-shared';
import { getCurrencySymbol } from '@/lib/utils';
import type { PosMobileTicketDrawerProps } from './pos-mobile-ticket-sheet';
import type { TicketItem } from './pos-types';

export { PosQuantityInput };

const LazyPosMobileTicketDrawer = dynamic<PosMobileTicketDrawerProps>(
  () => import('./pos-mobile-ticket-sheet').then((m) => m.PosMobileTicketDrawer),
  { ssr: false }
);

const PosDesktopTicketRow = memo(function PosDesktopTicketRow({
  item,
  currencySymbol,
  isInventoryBatchesActive,
  updateQuantity,
  setExactQuantity,
  removeFromTicket,
}: {
  item: TicketItem;
  currencySymbol: string;
  isInventoryBatchesActive: boolean;
  updateQuantity: (itemKey: string, delta: number) => void;
  setExactQuantity: (itemKey: string, qty: number) => void;
  removeFromTicket: (itemKey: string) => void;
}) {
  const itemKey = item.ticket_item_id || item.product.id;
  const unitPrice = item.unit_price ?? parseFloat(item.product.price_usd);
  const subtotal = unitPrice * item.quantity;
  const itemStock = Math.max(0, parseFloat(item.product.current_stock || '0'));

  return (
    <div className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-2.5">
      <div className="min-w-0 flex-1">
        <h4 className="text-sm font-bold text-slate-950 dark:text-white truncate">
          {item.product.name}
        </h4>
        {item.variant_name && (
          <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
            {item.variant_name}
          </p>
        )}
        {isInventoryBatchesActive && item.product.batch_settings?.is_batch_tracked && (
          <p className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
            {item.batch_number
              ? `Lote: ${item.batch_number}`
              : `Lote ${item.product.batch_settings.dispatch_strategy} auto`}
          </p>
        )}
        {item.selected_modifiers && item.selected_modifiers.length > 0 && (
          <p className="text-[10px] text-slate-500 dark:text-zinc-400 truncate">
            + {item.selected_modifiers.map((m) => m.name).join(', ')}
          </p>
        )}
        {item.prep_notes && (
          <p
            className="text-[10px] text-purple-700 dark:text-purple-300 font-medium italic truncate max-w-[200px]"
            title={item.prep_notes}
          >
            📝 {item.prep_notes}
          </p>
        )}
        <p className="text-xs font-mono font-semibold text-slate-700 dark:text-zinc-300">
          {currencySymbol}
          {unitPrice.toFixed(2)} c/u
        </p>
      </div>

      <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-800/80 rounded-lg p-0.5 shrink-0">
        <button
          type="button"
          onClick={() => updateQuantity(itemKey, -1)}
          className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-white dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 cursor-pointer"
          title="Restar 1"
          aria-label="Restar una unidad"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <PosQuantityInput
          value={item.quantity}
          productName={item.product.name}
          maxStock={itemStock}
          onChange={(newQty) => setExactQuantity(itemKey, newQty)}
        />
        <button
          type="button"
          onClick={() => updateQuantity(itemKey, 1)}
          disabled={itemStock > 0 && item.quantity >= itemStock}
          className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-white dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
          aria-label="Sumar una unidad"
          title={
            itemStock > 0 && item.quantity >= itemStock
              ? `Tope de stock alcanzado (${itemStock} uds)`
              : 'Sumar 1'
          }
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="text-right min-w-[4.5rem] shrink-0">
        <p className="text-sm font-black font-mono text-slate-950 dark:text-white">
          {currencySymbol}
          {subtotal.toFixed(2)}
        </p>
        <button
          type="button"
          onClick={() => removeFromTicket(itemKey)}
          className="text-xs text-red-600 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300 cursor-pointer mt-0.5 inline-flex items-center gap-0.5"
          title="Quitar del ticket"
          aria-label="Quitar producto del ticket"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
});

export function PosDesktopTicketPanel({
  ticket,
  ticketCount,
  settings,
  baseCurrency,
  currencySymbol,
  secondaryCurrency = null,
  effectiveRate,
  totalUsd,
  taxCalculations,
  appliedDiscounts,
  activeShift,
  activeQuoteNumber,
  activeQuoteDetails,
  isInventoryBatchesActive,
  isDeliveryActive,
  isFoodServiceActive,
  tablesEnabled,
  posDeliveryType,
  selectedTableId,
  foodServiceTables,
  selectedPosZoneId,
  selectedPosZone,
  deliveryZones,
  posDeliveryRate,
  posDeliveryAddress,
  posNotes,
  isSendingToTable,
  updateQuantity,
  setExactQuantity,
  removeFromTicket,
  onClearTicket,
  onUnlinkQuote,
  onOpenDiscountModal,
  onRemoveDiscount,
  onDeliveryTypeChange,
  onTableChange,
  onZoneChange,
  onAddressChange,
  onNotesChange,
  onSendToTableKitchen,
  onOpenShiftModal,
  onOpenCheckout,
}: SharedTicketProps) {
  return (
    <section className="hidden lg:flex lg:col-span-5 xl:col-span-4 bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col justify-between shadow-sm overflow-hidden h-[calc(100dvh-7.5rem)] sticky top-[5.25rem]">
      <div
        className="p-4 flex items-center justify-between tenant-secondary-surface border-b-2"
        style={settings.primary_color ? { borderBottomColor: settings.primary_color } : undefined}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-lime-500 flex items-center justify-center shrink-0 shadow-xs">
            <ShoppingCart className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold uppercase tracking-wider truncate">
              Ticket Actual
            </h2>
            <p className="text-xs tenant-secondary-muted font-medium mt-0.5 truncate">
              {ticketCount} artículos · {settings.business_name}
            </p>
          </div>
        </div>
        {ticket.length > 0 && (
          <button
            type="button"
            onClick={onClearTicket}
            className="text-xs font-bold px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 transition flex items-center gap-1 cursor-pointer shrink-0"
            title="Vaciar ticket"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Limpiar
          </button>
        )}
      </div>

      {activeQuoteNumber && (
        <div className="px-4 py-2.5 bg-purple-50 dark:bg-purple-950/40 border-b border-purple-200 dark:border-purple-800 space-y-1.5 text-xs text-purple-950 dark:text-purple-100 animate-in fade-in">
          <div className="flex items-center justify-between gap-2">
            <span className="font-extrabold flex items-center gap-1.5 truncate text-purple-900 dark:text-purple-200">
              <FileText className="w-4 h-4 text-purple-600 shrink-0" />
              Preorden: <strong className="font-mono text-xs">{activeQuoteNumber}</strong>
            </span>
            <button
              type="button"
              onClick={onUnlinkQuote}
              className="px-2 py-0.5 rounded bg-purple-200/70 hover:bg-red-100 hover:text-red-700 dark:bg-purple-900/60 dark:hover:bg-red-900/40 text-[10px] font-bold text-purple-800 dark:text-purple-200 transition cursor-pointer shrink-0"
              title="Desvincular cotización y limpiar el ticket por completo"
            >
              ✕ Desvincular
            </button>
          </div>

          {activeQuoteDetails && (
            <div className="text-[11px] space-y-0.5 text-purple-800/90 dark:text-purple-300/90 border-t border-purple-200/60 dark:border-purple-800/60 pt-1.5">
              {activeQuoteDetails.customer_name && (
                <p className="truncate">
                  👤 <span className="font-bold">{activeQuoteDetails.customer_name}</span>
                  {activeQuoteDetails.customer_whatsapp && (
                    <span className="ml-1 opacity-80">({activeQuoteDetails.customer_whatsapp})</span>
                  )}
                </p>
              )}
              {activeQuoteDetails.sales_rep_name && (
                <p className="truncate">
                  💼 Asesor: <span className="font-semibold">{activeQuoteDetails.sales_rep_name}</span>
                </p>
              )}
              {activeQuoteDetails.additional_services_primary &&
              activeQuoteDetails.additional_services_primary > 0 ? (
                <p className="text-[10px] text-purple-700 dark:text-purple-300">
                  ✨ Serv. Adicional: {activeQuoteDetails.additional_services_note || 'Servicios'} (+$
                  {Number(activeQuoteDetails.additional_services_primary).toFixed(2)})
                </p>
              ) : null}
            </div>
          )}
        </div>
      )}

      <div className="flex-1 p-4 overflow-y-auto divide-y divide-slate-200/80 dark:divide-zinc-800/60">
        {ticket.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-600 dark:text-zinc-400">
            {settings.logo_url ? (
              <div className="w-20 h-20 rounded-2xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 flex items-center justify-center overflow-hidden p-2 mb-3 shadow-sm">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={settings.logo_url}
                  alt={settings.business_name}
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div className="w-16 h-16 rounded-2xl bg-lime-500/10 border border-lime-500/20 flex items-center justify-center mb-3 text-lime-600 dark:text-lime-400">
                <ShoppingCart className="w-7 h-7" />
              </div>
            )}
            <p className="text-sm font-extrabold text-slate-900 dark:text-white">
              Mostrador · {settings.business_name}
            </p>
            <p className="text-xs font-medium text-slate-600 dark:text-zinc-400 mt-1 max-w-xs">
              Haz clic en cualquier producto del catálogo para añadirlo a la venta.
            </p>
          </div>
        ) : (
          ticket.map((item) => (
            <PosDesktopTicketRow
              key={item.ticket_item_id || item.product.id}
              item={item}
              currencySymbol={currencySymbol}
              isInventoryBatchesActive={isInventoryBatchesActive}
              updateQuantity={updateQuantity}
              setExactQuantity={setExactQuantity}
              removeFromTicket={removeFromTicket}
            />
          ))
        )}
      </div>

      <div className="p-4 border-t border-slate-200 dark:border-zinc-800 bg-slate-50/80 dark:bg-zinc-900/40 space-y-3">
        {ticket.length > 0 && (
          <PosDeliveryModeSelector
            isDeliveryActive={isDeliveryActive}
            isFoodServiceActive={isFoodServiceActive}
            tablesEnabled={tablesEnabled}
            posDeliveryType={posDeliveryType}
            selectedTableId={selectedTableId}
            foodServiceTables={foodServiceTables}
            selectedPosZoneId={selectedPosZoneId}
            selectedPosZone={selectedPosZone}
            deliveryZones={deliveryZones}
            posDeliveryAddress={posDeliveryAddress}
            currencySymbol={currencySymbol}
            onDeliveryTypeChange={onDeliveryTypeChange}
            onTableChange={onTableChange}
            onZoneChange={onZoneChange}
            onAddressChange={onAddressChange}
          />
        )}

        {ticket.length > 0 && (
          <div className="space-y-1 text-xs border-b border-slate-200 dark:border-zinc-800 pb-2 text-slate-600 dark:text-zinc-400">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {currencySymbol}
                {taxCalculations.subtotal.toFixed(2)}
              </span>
            </div>

            {appliedDiscounts.length > 0 && (
              <div className="space-y-1 py-1 border-y border-dashed border-emerald-500/30 my-1">
                {appliedDiscounts.map((d) => (
                  <div
                    key={d.id}
                    className="flex justify-between items-center text-emerald-700 dark:text-emerald-400 font-semibold"
                  >
                    <span className="flex items-center gap-1 text-[11px] truncate max-w-[170px]" title={d.name}>
                      <Tag className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        {d.name} {d.type === 'PERCENTAGE' ? `(${d.value}%)` : ''}
                      </span>
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="font-mono">
                        -{currencySymbol}
                        {d.amount_primary.toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveDiscount(d.id)}
                        className="text-slate-400 hover:text-red-500 transition-colors p-0.5"
                        title="Quitar descuento"
                        aria-label="Quitar descuento"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={onOpenDiscountModal}
              className="w-full flex items-center justify-between py-1 text-xs text-lime-600 dark:text-lime-400 hover:underline font-bold cursor-pointer"
            >
              <span className="flex items-center gap-1">
                <Tag className="w-3.5 h-3.5" />
                <span>{appliedDiscounts.length > 0 ? '+ Gestionar Descuentos' : '+ Aplicar Descuento'}</span>
              </span>
              {taxCalculations.discountAmount > 0 && (
                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                  Total desc: -{currencySymbol}
                  {taxCalculations.discountAmount.toFixed(2)}
                </span>
              )}
            </button>
            {taxCalculations.isTaxActive &&
              taxCalculations.subtotalExempt > 0 &&
              taxCalculations.subtotalTaxable > 0 && (
                <>
                  <div className="flex justify-between text-[11px] pl-2 text-slate-500">
                    <span>• Base Gravada</span>
                    <span className="font-mono">
                      {currencySymbol}
                      {taxCalculations.subtotalTaxable.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] pl-2 text-slate-500">
                    <span>• Base Exenta</span>
                    <span className="font-mono">
                      {currencySymbol}
                      {taxCalculations.subtotalExempt.toFixed(2)}
                    </span>
                  </div>
                </>
              )}
            {taxCalculations.isTaxActive && taxCalculations.vatAmount > 0 && (
              <div className="flex justify-between">
                <span>
                  IVA ({taxCalculations.taxRatePercent}%)
                  {taxCalculations.pricesIncludeTax ? ' (inc.)' : ''}
                </span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">
                  {taxCalculations.pricesIncludeTax ? '' : '+'}
                  {currencySymbol}
                  {taxCalculations.vatAmount.toFixed(2)}
                </span>
              </div>
            )}
            {taxCalculations.igtfAmount > 0 && (
              <div className="flex justify-between text-amber-600 dark:text-amber-400 font-bold">
                <span>{settings.is_local_venezuela ? 'IGTF (3% Divisas)' : 'Impuesto Divisas'}</span>
                <span className="font-mono">
                  +{currencySymbol}
                  {taxCalculations.igtfAmount.toFixed(2)}
                </span>
              </div>
            )}
            {posDeliveryRate > 0 && (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-bold">
                <span className="flex items-center gap-1">
                  <Bike className="w-3.5 h-3.5" />
                  <span>Flete Delivery ({selectedPosZone?.name})</span>
                </span>
                <span className="font-mono">
                  +{currencySymbol}
                  {posDeliveryRate.toFixed(2)}
                </span>
              </div>
            )}
          </div>
        )}

        {ticket.length > 0 && (
          <div className="space-y-1 pt-1 border-t border-slate-200/80 dark:border-zinc-800/80">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              <span>Observaciones / Notas</span>
              {posNotes && (
                <button
                  type="button"
                  onClick={() => onNotesChange('')}
                  className="text-[9px] text-slate-400 hover:text-red-500 lowercase cursor-pointer"
                >
                  limpiar
                </button>
              )}
            </div>
            <textarea
              value={posNotes}
              onChange={(e) => onNotesChange(e.target.value)}
              placeholder="Escribe notas de despacho, especificaciones, términos..."
              rows={2}
              className="w-full text-base sm:text-xs p-2 rounded-xl bg-white dark:bg-zinc-800 border border-slate-300 dark:border-zinc-700 focus:outline-none focus:ring-1 focus:ring-lime-500 text-slate-900 dark:text-white resize-none"
            />
          </div>
        )}

        <div className="space-y-1">
          <div className="flex justify-between items-baseline pt-1">
            <span className="text-base font-extrabold text-slate-950 dark:text-white">
              Total a Cobrar ({baseCurrency})
            </span>
            <span className="text-2xl font-black font-mono text-lime-600 dark:text-lime-400">
              {currencySymbol}
              {totalUsd.toFixed(2)}
            </span>
          </div>
          {secondaryCurrency && effectiveRate > 0 && (
            <div className="flex justify-between items-baseline pt-0.5">
              <span className="text-xs font-bold text-slate-700 dark:text-zinc-300">
                {settings.is_local_venezuela ? 'Total Bolívares (BCV)' : `Equivalente (${secondaryCurrency})`}
              </span>
              <span className="text-base font-extrabold font-mono text-slate-900 dark:text-white">
                {getCurrencySymbol(secondaryCurrency)}{' '}
                {(totalUsd * effectiveRate).toLocaleString('es-ES', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            </div>
          )}
        </div>

        {posDeliveryType === 'DINE_IN' && selectedTableId ? (
          <button
            type="button"
            onClick={onSendToTableKitchen}
            disabled={ticket.length === 0 || isSendingToTable}
            className="w-full py-3.5 px-4 rounded-xl font-extrabold text-sm sm:text-base bg-orange-600 hover:bg-orange-700 disabled:bg-slate-200 dark:disabled:bg-zinc-800 disabled:text-slate-500 dark:disabled:text-zinc-600 text-white shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
          >
            <UtensilsCrossed className="w-5 h-5" />
            <span>
              {isSendingToTable
                ? 'Enviando a Cocina...'
                : `Enviar Comanda a Mesa (${currencySymbol}${totalUsd.toFixed(2)})`}
            </span>
          </button>
        ) : !activeShift || activeShift.status !== 'OPEN' ? (
          <button
            type="button"
            onClick={onOpenShiftModal}
            disabled={ticket.length === 0}
            className="w-full py-3.5 px-4 rounded-xl font-extrabold text-sm sm:text-base bg-amber-500 hover:bg-amber-600 disabled:bg-slate-200 dark:disabled:bg-zinc-800 disabled:text-slate-500 dark:disabled:text-zinc-600 text-black shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
          >
            <Lock className="w-5 h-5" />
            <span>
              Abrir Caja para Cobrar ({currencySymbol}
              {totalUsd.toFixed(2)})
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenCheckout}
            disabled={ticket.length === 0}
            className="w-full py-3.5 px-4 rounded-xl font-extrabold text-base bg-lime-500 hover:bg-lime-600 disabled:bg-slate-200 dark:disabled:bg-zinc-800 disabled:text-slate-500 dark:disabled:text-zinc-600 text-black shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
          >
            <CreditCard className="w-5 h-5" />
            <span>
              Cobrar Ticket ({currencySymbol}
              {totalUsd.toFixed(2)})
            </span>
          </button>
        )}

        <div className="pt-2 text-center border-t border-slate-200/80 dark:border-zinc-800/60">
          <p className="text-xs font-medium text-slate-600 dark:text-zinc-400 truncate">
            Terminal autorizada ·{' '}
            <span className="font-bold text-slate-900 dark:text-zinc-200">{settings.business_name}</span>
          </p>
        </div>
      </div>
    </section>
  );
}

export function PosMobileTicketDrawer(props: PosMobileTicketDrawerProps) {
  return <LazyPosMobileTicketDrawer {...props} />;
}
