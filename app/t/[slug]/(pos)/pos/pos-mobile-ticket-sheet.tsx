'use client';

import {
  ShoppingCart,
  ShoppingBag,
  CreditCard,
  RotateCcw,
  Lock,
  X,
  Bike,
  Tag,
  UtensilsCrossed,
  FileText,
  ArrowRight,
} from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';
import {
  PosDeliveryModeSelector,
  PosMobileTicketRow,
  type SharedTicketProps,
} from './pos-ticket-shared';
import { getCurrencySymbol } from '@/lib/utils';

export type PosMobileTicketDrawerProps = Omit<
  SharedTicketProps,
  'settings' | 'baseCurrency'
> & {
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
};

export function PosMobileTicketDrawer({
  isOpen,
  onOpen,
  onClose,
  ticket,
  ticketCount,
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
}: PosMobileTicketDrawerProps) {
  return (
    <>
      {ticket.length > 0 && (
        <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-4 right-4 z-40 lg:hidden animate-in slide-in-from-bottom-5 duration-300">
          <div
            onClick={onOpen}
            className="w-full p-3.5 rounded-2xl shadow-2xl flex items-center justify-between gap-2 border active:scale-[0.99] transition-transform cursor-pointer"
            style={{
              backgroundColor: 'var(--tenant-primary, #dc2626)',
              color: 'var(--tenant-contrast, #ffffff)',
              borderColor: 'color-mix(in srgb, var(--tenant-contrast, #ffffff) 20%, transparent)',
            }}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-10 h-10 rounded-xl flex items-center justify-center relative shadow-inner shrink-0"
                style={{ backgroundColor: 'color-mix(in srgb, currentColor 14%, transparent)' }}
              >
                <ShoppingBag className="w-5 h-5" />
                <span className="absolute -top-1 -right-1 bg-white text-stone-950 border border-stone-950/15 font-black text-[10px] w-4.5 h-4.5 rounded-full flex items-center justify-center shadow-md">
                  {ticketCount}
                </span>
              </div>
              <div className="text-left font-mono min-w-0">
                <p className="text-xs font-black leading-tight font-sans truncate">
                  {ticketCount} {ticketCount === 1 ? 'producto en ticket' : 'productos en ticket'}
                </p>
                <p className="text-[11px] font-bold opacity-95 truncate">
                  {currencySymbol}
                  {totalUsd.toFixed(2)}
                  {secondaryCurrency && effectiveRate > 0 && (
                    <span className="opacity-80 font-normal">
                      {' '}
                      · {getCurrencySymbol(secondaryCurrency)}{' '}
                      {(totalUsd * effectiveRate).toLocaleString('es-ES', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {activeShift?.status === 'OPEN' && posDeliveryType !== 'DINE_IN' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenCheckout();
                  }}
                  className="flex items-center gap-1 min-h-11 bg-white text-stone-950 border border-stone-950/15 px-3 py-2 rounded-xl font-black text-xs shadow-md shrink-0 hover:bg-white/90 active:scale-95 transition-all cursor-pointer"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>Cobrar</span>
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen();
                }}
                className="flex items-center gap-1.5 min-h-11 bg-white text-stone-950 border border-stone-950/15 px-3.5 py-2 rounded-xl font-black text-xs shadow-md shrink-0 hover:bg-white/90 active:scale-95 transition-all cursor-pointer"
              >
                <span>Ver Ticket</span>
                <ArrowRight className="w-3.5 h-3.5 stroke-[2.5]" />
              </button>
            </div>
          </div>
        </div>
      )}

      {isOpen && (
        <ModalPortal
          isOpen={isOpen}
          onClose={onClose}
          mobileSheet
          closeOnBackdropClick
          closeOnEscape
          ariaLabel="Ticket actual del POS"
          dialogClassName="lg:hidden print:hidden items-end"
          containerClassName="mt-auto p-0"
        >
          <div className="bg-white dark:bg-[#121214] border-t border-slate-200 dark:border-zinc-800 rounded-t-3xl rounded-b-none w-full p-4 sm:p-5 pb-[calc(1rem+env(safe-area-inset-bottom))] max-sm:!pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl flex flex-col max-h-[85dvh] overflow-hidden animate-in slide-in-from-bottom-8 duration-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200/80 dark:border-zinc-800">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-lime-500 flex items-center justify-center shrink-0 shadow-xs">
                  <ShoppingCart className="w-4 h-4 text-black" />
                </div>
                <div>
                  <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white">
                    Ticket Actual
                  </h2>
                  <p className="text-xs text-slate-500 font-medium">
                    {ticketCount} artículos seleccionados
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {ticket.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearTicket}
                    className="min-h-11 text-xs font-bold px-3 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-200 transition flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Limpiar
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Cerrar ticket"
                  className="min-w-11 min-h-11 w-11 h-11 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white flex items-center justify-center text-sm font-bold cursor-pointer shrink-0"
                >
                  ✕
                </button>
              </div>
            </div>

            {activeQuoteNumber && (
              <div className="p-2.5 my-2 bg-purple-50 dark:bg-purple-950/40 rounded-xl border border-purple-200 dark:border-purple-800 space-y-1 text-xs text-purple-950 dark:text-purple-100">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold flex items-center gap-1.5 truncate text-purple-900 dark:text-purple-200">
                    <FileText className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                    Preorden: <strong className="font-mono">{activeQuoteNumber}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={onUnlinkQuote}
                    className="min-h-11 px-2.5 py-1 rounded-lg bg-purple-200/70 hover:bg-red-100 hover:text-red-700 text-[11px] font-bold text-purple-800 transition cursor-pointer shrink-0 inline-flex items-center"
                    title="Desvincular cotización y limpiar el ticket por completo"
                  >
                    ✕ Desvincular
                  </button>
                </div>
                {activeQuoteDetails?.customer_name && (
                  <p className="text-[10px] truncate text-purple-800 dark:text-purple-300">
                    👤 {activeQuoteDetails.customer_name}{' '}
                    {activeQuoteDetails.sales_rep_name ? `· 💼 ${activeQuoteDetails.sales_rep_name}` : ''}
                  </p>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200/80 dark:divide-zinc-800/60 py-2">
              {ticket.length === 0 ? (
                <div className="py-12 text-center text-slate-500">No hay productos en el ticket</div>
              ) : (
                ticket.map((item) => (
                  <PosMobileTicketRow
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

            <div className="pt-3 border-t border-slate-200 dark:border-zinc-800 space-y-2.5">
              {ticket.length > 0 && (
                <div className="space-y-1 text-xs text-slate-600 dark:text-zinc-400">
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
                          <span className="flex items-center gap-1 text-[11px] truncate max-w-[200px]" title={d.name}>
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
                              className="min-w-11 min-h-11 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
                              title="Quitar descuento"
                              aria-label="Quitar descuento aplicado"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={onOpenDiscountModal}
                    className="w-full min-h-11 flex items-center justify-between py-2 text-xs text-lime-600 dark:text-lime-400 hover:underline font-bold cursor-pointer"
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
                </div>
              )}

              {ticket.length > 0 && taxCalculations.isTaxActive && taxCalculations.vatAmount > 0 && (
                <div className="flex justify-between text-xs text-slate-500 font-mono">
                  <span>
                    IVA ({taxCalculations.taxRatePercent}%)
                    {taxCalculations.pricesIncludeTax ? ' (inc.)' : ''}
                  </span>
                  <span className="font-bold text-slate-800 dark:text-zinc-200">
                    {taxCalculations.pricesIncludeTax ? '' : '+'}
                    {currencySymbol}
                    {taxCalculations.vatAmount.toFixed(2)}
                  </span>
                </div>
              )}

              {posDeliveryRate > 0 && (
                <div className="flex justify-between text-xs text-emerald-700 dark:text-emerald-400 font-bold">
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

              {ticket.length > 0 && (
                <div className="space-y-1 py-1">
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <span>Observaciones / Notas</span>
                    {posNotes && (
                      <button
                        type="button"
                        onClick={() => onNotesChange('')}
                        className="min-h-11 px-2 text-[11px] text-slate-400 hover:text-red-500 lowercase cursor-pointer inline-flex items-center"
                      >
                        limpiar
                      </button>
                    )}
                  </div>
                  <textarea
                    value={posNotes}
                    onChange={(e) => onNotesChange(e.target.value)}
                    placeholder="Notas de entrega o especificaciones..."
                    rows={1}
                    className="w-full text-base sm:text-xs p-2 rounded-xl bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-slate-900 dark:text-white resize-none"
                  />
                </div>
              )}

              <div className="flex justify-between items-baseline">
                <span className="text-xs font-bold text-slate-700 dark:text-zinc-300">Total a Cobrar</span>
                <div className="text-right font-mono">
                  <span className="text-xl font-black text-lime-600 dark:text-lime-400">
                    {currencySymbol}
                    {totalUsd.toFixed(2)}
                  </span>
                  {secondaryCurrency && effectiveRate > 0 && (
                    <span className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
                      {getCurrencySymbol(secondaryCurrency)}{' '}
                      {(totalUsd * effectiveRate).toLocaleString('es-ES', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  )}
                </div>
              </div>

              {posDeliveryType === 'DINE_IN' && selectedTableId ? (
                <button
                  type="button"
                  onClick={onSendToTableKitchen}
                  disabled={ticket.length === 0 || isSendingToTable}
                  className="w-full py-3.5 px-4 rounded-xl font-extrabold text-sm bg-orange-600 hover:bg-orange-700 text-white shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <UtensilsCrossed className="w-4 h-4" />
                  <span>
                    {isSendingToTable
                      ? 'Enviando a Cocina...'
                      : `Enviar Comanda a Mesa (${currencySymbol}${totalUsd.toFixed(2)})`}
                  </span>
                </button>
              ) : !activeShift || activeShift.status !== 'OPEN' ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenShiftModal();
                  }}
                  disabled={ticket.length === 0}
                  className="w-full py-3.5 px-4 rounded-xl font-extrabold text-sm bg-amber-500 hover:bg-amber-600 text-black shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Lock className="w-4 h-4" />
                  <span>
                    Abrir Caja para Cobrar ({currencySymbol}
                    {totalUsd.toFixed(2)})
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCheckout();
                  }}
                  disabled={ticket.length === 0}
                  className="w-full py-3.5 px-4 rounded-xl font-extrabold text-sm bg-lime-500 hover:bg-lime-600 text-black shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--tenant-primary, #84cc16)',
                    color: 'var(--tenant-contrast, #09090b)',
                  }}
                >
                  <CreditCard className="w-4 h-4" />
                  <span>
                    Proceder al Cobro ({currencySymbol}
                    {totalUsd.toFixed(2)})
                  </span>
                </button>
              )}
            </div>
          </div>
        </ModalPortal>
      )}
    </>
  );
}
