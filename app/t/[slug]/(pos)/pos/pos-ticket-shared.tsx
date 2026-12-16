'use client';

import { memo, useState } from 'react';
import {
  Plus,
  Minus,
  Trash2,
  Bike,
  Store,
  UtensilsCrossed,
} from 'lucide-react';
import type {
  ActiveQuoteDetails,
  ActiveShift,
  AppliedDiscount,
  DeliveryZoneItem,
  FoodServiceTableItem,
  PosSettings,
  TaxCalculations,
  TicketItem,
} from './pos-types';

export const PosQuantityInput = memo(function PosQuantityInput({
  value,
  onChange,
  productName,
  maxStock,
}: {
  value: number;
  onChange: (newQty: number) => void;
  productName: string;
  maxStock?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const effectiveMax = typeof maxStock === 'number' && maxStock > 0 ? maxStock : 9999;

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const digitsOnly = e.target.value.replace(/\D/g, '');
    setDraft(digitsOnly);
    if (digitsOnly.length > 0) {
      const parsed = parseInt(digitsOnly, 10);
      if (!Number.isNaN(parsed) && parsed >= 1) {
        onChange(Math.min(parsed, effectiveMax));
      }
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const allowedControl = [
      'Backspace',
      'Delete',
      'ArrowLeft',
      'ArrowRight',
      'Tab',
      'Home',
      'End',
      'Enter',
    ];
    if (allowedControl.includes(e.key) || e.ctrlKey || e.metaKey) {
      if (e.key === 'Enter') {
        e.currentTarget.blur();
      }
      return;
    }
    if (!/^[0-9]$/.test(e.key)) {
      e.preventDefault();
    }
  }

  function handleBlur() {
    if (draft === null) return;
    const parsed = parseInt(draft, 10);
    setDraft(null);
    if (!Number.isNaN(parsed) && parsed >= 1) {
      const clamped = Math.min(parsed, effectiveMax);
      if (clamped !== value) {
        onChange(clamped);
      }
    }
  }

  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      aria-label={`Cantidad para ${productName}`}
      value={draft ?? String(value)}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
      onFocus={(e) => {
        setDraft(String(value));
        e.currentTarget.select();
      }}
      className="w-11 h-11 lg:w-10 lg:h-7 text-center text-base lg:text-xs font-extrabold font-mono bg-white dark:bg-zinc-900 text-slate-950 dark:text-white border border-slate-300 dark:border-zinc-700 rounded-md focus:outline-none focus:ring-2 focus:ring-lime-500/30 focus:border-lime-500 select-text"
    />
  );
});

export const PosMobileTicketRow = memo(function PosMobileTicketRow({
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
    <div className="py-3 flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h4 className="text-xs sm:text-sm font-bold text-slate-950 dark:text-white truncate">
            {item.product.name}
          </h4>
          {isInventoryBatchesActive && item.product.batch_settings?.is_batch_tracked && (
            <p className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
              {item.batch_number
                ? `Lote: ${item.batch_number}`
                : `Lote ${item.product.batch_settings.dispatch_strategy} auto`}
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
          <p className="text-[11px] font-mono text-slate-600 dark:text-zinc-400">
            {currencySymbol}
            {unitPrice.toFixed(2)} c/u
          </p>
        </div>

        <p className="text-sm font-black font-mono text-slate-950 dark:text-white shrink-0">
          {currencySymbol}
          {subtotal.toFixed(2)}
        </p>
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-800/80 rounded-xl p-1 shrink-0">
          <button
            type="button"
            onClick={() => updateQuantity(itemKey, -1)}
            aria-label={`Restar 1 a ${item.product.name}`}
            className="min-w-11 min-h-11 w-11 h-11 flex items-center justify-center rounded-lg hover:bg-white dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 cursor-pointer"
          >
            <Minus className="w-4 h-4" />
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
            aria-label={`Sumar 1 a ${item.product.name}`}
            className="min-w-11 min-h-11 w-11 h-11 flex items-center justify-center rounded-lg hover:bg-white dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
            title={
              itemStock > 0 && item.quantity >= itemStock
                ? `Tope de stock alcanzado (${itemStock} uds)`
                : 'Sumar 1'
            }
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => removeFromTicket(itemKey)}
          className="min-w-11 min-h-11 w-11 h-11 rounded-xl bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/50 text-red-600 dark:text-red-400 cursor-pointer inline-flex items-center justify-center shrink-0"
          aria-label={`Eliminar ${item.product.name} del ticket`}
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
});

export function PosDeliveryModeSelector({
  isDeliveryActive,
  isFoodServiceActive,
  tablesEnabled,
  posDeliveryType,
  selectedTableId,
  foodServiceTables,
  selectedPosZoneId,
  selectedPosZone,
  deliveryZones,
  posDeliveryAddress,
  currencySymbol,
  onDeliveryTypeChange,
  onTableChange,
  onZoneChange,
  onAddressChange,
}: {
  isDeliveryActive: boolean;
  isFoodServiceActive: boolean;
  tablesEnabled: boolean;
  posDeliveryType: 'PICKUP' | 'DELIVERY' | 'DINE_IN';
  selectedTableId: string;
  foodServiceTables: FoodServiceTableItem[];
  selectedPosZoneId: string;
  selectedPosZone: DeliveryZoneItem | null;
  deliveryZones: DeliveryZoneItem[];
  posDeliveryAddress: string;
  currencySymbol: string;
  onDeliveryTypeChange: (type: 'PICKUP' | 'DELIVERY' | 'DINE_IN') => void;
  onTableChange: (id: string) => void;
  onZoneChange: (id: string) => void;
  onAddressChange: (addr: string) => void;
}) {
  if (!isDeliveryActive && !(isFoodServiceActive && tablesEnabled)) return null;

  return (
    <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-zinc-800/80 space-y-2 border border-slate-200 dark:border-zinc-700">
      <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200 dark:bg-zinc-700 text-xs font-bold">
        <button
          type="button"
          onClick={() => onDeliveryTypeChange('PICKUP')}
          className={`flex-1 min-h-11 sm:min-h-0 py-1 px-2 rounded-md text-center transition cursor-pointer flex items-center justify-center gap-1.5 ${
            posDeliveryType === 'PICKUP'
              ? 'bg-white dark:bg-zinc-800 text-slate-950 dark:text-white shadow-xs font-black'
              : 'text-slate-500'
          }`}
        >
          <Store className="w-3.5 h-3.5" />
          <span>Mostrador</span>
        </button>
        {isFoodServiceActive && tablesEnabled && (
          <button
            type="button"
            onClick={() => onDeliveryTypeChange('DINE_IN')}
            className={`flex-1 min-h-11 sm:min-h-0 py-1 px-2 rounded-md text-center transition cursor-pointer flex items-center justify-center gap-1.5 ${
              posDeliveryType === 'DINE_IN'
                ? 'bg-orange-600 text-white shadow-xs font-black'
                : 'text-slate-500'
            }`}
          >
            <UtensilsCrossed className="w-3.5 h-3.5" />
            <span>Mesa</span>
          </button>
        )}
        {isDeliveryActive && (
          <button
            type="button"
            onClick={() => onDeliveryTypeChange('DELIVERY')}
            className={`flex-1 min-h-11 sm:min-h-0 py-1 px-2 rounded-md text-center transition cursor-pointer flex items-center justify-center gap-1.5 ${
              posDeliveryType === 'DELIVERY'
                ? 'bg-emerald-500 text-white shadow-xs font-black'
                : 'text-slate-500'
            }`}
          >
            <Bike className="w-3.5 h-3.5" />
            <span>Delivery</span>
          </button>
        )}
      </div>

      {posDeliveryType === 'DINE_IN' && (
        <div className="space-y-1.5 pt-1 animate-in fade-in duration-150">
          <label className="block text-[10px] font-bold text-slate-600 dark:text-zinc-400 uppercase">
            Mesa de Sala:
          </label>
          <select
            aria-label="Seleccionar mesa de sala"
            value={selectedTableId}
            onChange={(e) => onTableChange(e.target.value)}
            className="w-full min-h-11 sm:min-h-0 px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700 text-base sm:text-xs font-semibold text-slate-950 dark:text-white focus:outline-none"
          >
            {foodServiceTables.length === 0 ? (
              <option value="">Sin mesas configuradas</option>
            ) : (
              foodServiceTables.map((t) => (
                <option key={t.id} value={t.id}>
                  Mesa {t.label} ({t.status === 'OCCUPIED' ? 'Ocupada' : 'Libre'} · {t.seats} puestos)
                </option>
              ))
            )}
          </select>
        </div>
      )}

      {posDeliveryType === 'DELIVERY' && (
        <div className="space-y-1.5 pt-1 animate-in fade-in duration-150">
          <select
            aria-label="Zona de entrega delivery"
            value={selectedPosZoneId}
            onChange={(e) => onZoneChange(e.target.value)}
            className="w-full min-h-11 sm:min-h-0 px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700 text-base sm:text-xs font-semibold text-slate-950 dark:text-white focus:outline-none"
          >
            {deliveryZones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name} (+{currencySymbol}
                {Number(z.rate_primary).toFixed(2)}) {z.description ? `· ${z.description}` : ''}
              </option>
            ))}
          </select>
          {selectedPosZone?.description && (
            <p className="text-[10px] text-emerald-700 dark:text-emerald-400 font-medium px-1 leading-tight">
              📍 Cobertura: {selectedPosZone.description}
            </p>
          )}
          <input
            aria-label="Dirección exacta de entrega"
            type="text"
            value={posDeliveryAddress}
            onChange={(e) => onAddressChange(e.target.value)}
            placeholder="Dirección exacta de entrega..."
            className="w-full min-h-11 sm:min-h-0 px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700 text-base sm:text-xs text-slate-950 dark:text-white focus:outline-none"
          />
        </div>
      )}
    </div>
  );
}

export interface SharedTicketProps {
  ticket: TicketItem[];
  ticketCount: number;
  settings: PosSettings;
  baseCurrency: string;
  currencySymbol: string;
  secondaryCurrency?: string | null;
  effectiveRate: number;
  totalUsd: number;
  taxCalculations: TaxCalculations;
  appliedDiscounts: AppliedDiscount[];
  activeShift: ActiveShift | null;
  activeQuoteNumber: string | null;
  activeQuoteDetails: ActiveQuoteDetails | null;
  isInventoryBatchesActive: boolean;
  isDeliveryActive: boolean;
  isFoodServiceActive: boolean;
  tablesEnabled: boolean;
  posDeliveryType: 'PICKUP' | 'DELIVERY' | 'DINE_IN';
  selectedTableId: string;
  foodServiceTables: FoodServiceTableItem[];
  selectedPosZoneId: string;
  selectedPosZone: DeliveryZoneItem | null;
  deliveryZones: DeliveryZoneItem[];
  posDeliveryRate: number;
  posDeliveryAddress: string;
  posNotes: string;
  isSendingToTable: boolean;
  updateQuantity: (itemKey: string, delta: number) => void;
  setExactQuantity: (itemKey: string, qty: number) => void;
  removeFromTicket: (itemKey: string) => void;
  onClearTicket: () => void;
  onUnlinkQuote: () => void;
  onOpenDiscountModal: () => void;
  onRemoveDiscount: (id: string) => void;
  onDeliveryTypeChange: (type: 'PICKUP' | 'DELIVERY' | 'DINE_IN') => void;
  onTableChange: (id: string) => void;
  onZoneChange: (id: string) => void;
  onAddressChange: (addr: string) => void;
  onNotesChange: (notes: string) => void;
  onSendToTableKitchen: () => void;
  onOpenShiftModal: () => void;
  onOpenCheckout: () => void;
}
