'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Bike,
  CheckCircle2,
  FileText,
  Lock,
  Printer,
  UtensilsCrossed,
} from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getBnplLabel, getCurrencySymbol } from '@/lib/utils';
import type { CompletedSale, PosPaymentMethod, PosSettings } from './pos-types';

const PosFiscalModal = dynamic(
  () => import('./pos-fiscal-modal').then((m) => m.PosFiscalModal),
  { ssr: false }
);

export function PosCompletedSaleModal({
  slug,
  completedSale,
  settings,
  posPaymentMethods,
  activeShiftId,
  onClose,
}: {
  slug: string;
  completedSale: CompletedSale;
  settings: PosSettings;
  posPaymentMethods: PosPaymentMethod[];
  activeShiftId?: string;
  onClose: () => void;
}) {
  const [showFiscalModal, setShowFiscalModal] = useState(false);
  const baseCurrency = settings.primary_currency || 'USD';
  const sym = getCurrencySymbol(baseCurrency);
  const isLocalVe = Boolean(settings.is_local_venezuela);
  const secCur =
    settings.secondary_currency && settings.secondary_currency !== baseCurrency
      ? settings.secondary_currency
      : null;
  const secSym = secCur ? getCurrencySymbol(secCur) : '';

  return (
    <ModalPortal isOpen={true} onClose={onClose} dialogClassName="print:hidden">
      <div className="bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-3xl max-w-sm w-full p-6 text-center space-y-4 shadow-2xl animate-in fade-in zoom-in-95 duration-150">
        <div className="flex flex-col items-center justify-center gap-2">
          {settings.logo_url ? (
            <div className="w-14 h-14 rounded-2xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 flex items-center justify-center overflow-hidden shadow-xs p-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={settings.logo_url}
                alt={settings.business_name}
                className="w-full h-full object-contain"
              />
            </div>
          ) : (
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 flex items-center justify-center mx-auto text-2xl">
              <CheckCircle2 className="w-8 h-8" />
            </div>
          )}
          <div>
            <h3 className="text-lg font-black text-slate-900 dark:text-white">
              ¡Venta Despachada!
            </h3>
            <p className="text-xs font-bold text-lime-700 dark:text-lime-400 uppercase tracking-wider">
              {settings.business_name}
            </p>
            <p className="text-[10px] text-slate-400 dark:text-zinc-500 mt-0.5 font-mono">
              {completedSale.timestamp}
            </p>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 space-y-2 text-xs text-left">
          <div className="flex justify-between border-b border-slate-200 dark:border-zinc-800 pb-1.5">
            <span className="text-slate-500">Ticket Ref:</span>
            <span className="font-mono font-bold text-slate-900 dark:text-white">
              {completedSale.ticketRef}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Cliente:</span>
            <span className="font-semibold text-slate-900 dark:text-white">
              {completedSale.customerName}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Método:</span>
            <span className="font-mono font-medium text-slate-800 dark:text-zinc-200">
              {posPaymentMethods.find((m) => m.code === completedSale.paymentMethod)?.name ||
                completedSale.paymentMethod}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Artículos:</span>
            <span className="font-bold text-slate-900 dark:text-white">
              {completedSale.itemsCount} uds
            </span>
          </div>
          {completedSale.deliveryType === 'DELIVERY' && (
            <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-bold">
              <span className="flex items-center gap-1">
                <Bike className="w-3.5 h-3.5" />
                <span>Flete ({completedSale.deliveryZoneName || 'Delivery'}):</span>
              </span>
              <span className="font-mono">
                +{sym}
                {Number(completedSale.deliveryRate || 0).toFixed(2)}
              </span>
            </div>
          )}
          {completedSale.deliveryType === 'DINE_IN' && (
            <div className="flex justify-between text-orange-600 dark:text-orange-400 font-bold">
              <span className="flex items-center gap-1">
                <UtensilsCrossed className="w-3.5 h-3.5" />
                <span>Consumo en Sala:</span>
              </span>
              <span className="font-mono">Mesa {completedSale.tableLabel || 'General'}</span>
            </div>
          )}
          <div className="flex justify-between border-t border-slate-200 dark:border-zinc-800 pt-1.5">
            <span className="font-bold text-slate-900 dark:text-white">Total ({baseCurrency}):</span>
            <span className="font-mono font-black text-lime-600 dark:text-lime-400 text-sm">
              {sym}
              {completedSale.totalUsd.toFixed(2)}
            </span>
          </div>
          {secCur && completedSale.totalSecondary != null && completedSale.totalSecondary > 0 && (
            <div className="flex justify-between text-slate-600 dark:text-zinc-400 text-xs font-mono">
              <span>Equivalente {secCur}:</span>
              <span className="font-bold text-slate-900 dark:text-white">
                {secSym}{' '}
                {completedSale.totalSecondary.toLocaleString('es-ES', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            </div>
          )}
          {completedSale.cxcInfo && (
            <div className="p-2.5 rounded-xl bg-purple-500/10 border border-purple-500/20 text-xs text-left space-y-1">
              <div className="flex items-center justify-between font-bold text-purple-800 dark:text-purple-300">
                <span className="flex items-center gap-1">
                  <Lock className="w-3.5 h-3.5" />
                  {completedSale.cxcInfo.accountType === 'LAYAWAY'
                    ? 'Apartado en Custodia'
                    : completedSale.cxcInfo.accountType === 'BNPL_FINANCING'
                      ? getBnplLabel(isLocalVe)
                      : 'Crédito Directo Tienda'}
                </span>
                <span>Plazo: {completedSale.cxcInfo.termDays}d</span>
              </div>
              <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-300">
                <span>Inicial Cobrada:</span>
                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                  {sym}
                  {completedSale.cxcInfo.downPaymentUsd.toFixed(2)}
                </span>
              </div>
              <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-300">
                <span>Saldo en Cartera / CxC:</span>
                <span className="font-mono font-bold text-purple-600 dark:text-purple-400">
                  {sym}
                  {completedSale.cxcInfo.balanceUsd.toFixed(2)}
                </span>
              </div>
              {completedSale.cxcInfo.externalRef && (
                <div className="flex justify-between text-[10px] text-slate-500 dark:text-zinc-400">
                  <span>Ref. {getBnplLabel(isLocalVe)}:</span>
                  <span className="font-mono">{completedSale.cxcInfo.externalRef}</span>
                </div>
              )}
            </div>
          )}
          <div className="pt-1 flex flex-wrap justify-end gap-1.5">
            {completedSale.fiscalDocument && (
              <span className="text-[11px] font-bold text-blue-700 dark:text-blue-300 bg-blue-500/10 border border-blue-500/20 px-2 py-0.5 rounded-md font-mono">
                ✓ {completedSale.fiscalDocument.document_type === 'INVOICE' ? 'Factura' : 'Nota de Entrega'}:{' '}
                {completedSale.fiscalDocument.document_number}
              </span>
            )}
            {completedSale.syncStatus === 'synced' ? (
              <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md">
                ✓ Inventario descontado y sincronizado
              </span>
            ) : completedSale.syncStatus === 'error' ? (
              <span className="text-[11px] font-bold text-rose-700 dark:text-rose-400 bg-rose-500/10 border border-rose-500/20 px-2 py-0.5 rounded-md">
                ⚠ Reintento pendiente en sincronización
              </span>
            ) : (
              <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-md">
                ⏳ Guardado en cola offline
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {completedSale.syncStatus === 'synced' && (
            <button
              type="button"
              onClick={() => setShowFiscalModal(true)}
              className="min-h-11 sm:min-h-0 py-3 px-3 rounded-xl border border-blue-200 dark:border-blue-800 text-xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition cursor-pointer flex items-center justify-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{completedSale.fiscalDocument ? 'Retención / Facturar' : 'Factura / Nota'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="flex-1 min-h-11 sm:min-h-0 py-3 px-3 rounded-xl border border-slate-200 dark:border-zinc-800 text-xs font-bold text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer flex items-center justify-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Imprimir</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 min-h-11 sm:min-h-0 py-3 px-4 rounded-xl font-bold text-xs bg-lime-500 hover:bg-lime-600 text-black shadow-sm transition cursor-pointer"
          >
            Nuevo Ticket
          </button>
        </div>
      </div>
      {showFiscalModal && (
        <PosFiscalModal
          slug={slug}
          offlineTicketRef={completedSale.ticketRef}
          storeId={settings.store_id ?? undefined}
          shiftId={activeShiftId}
          customerName={completedSale.customerName}
          onClose={() => setShowFiscalModal(false)}
        />
      )}
    </ModalPortal>
  );
}
