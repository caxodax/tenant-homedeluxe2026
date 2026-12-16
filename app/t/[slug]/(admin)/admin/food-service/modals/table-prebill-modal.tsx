'use client';

import React from 'react';
import { Smartphone } from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getCurrencySymbol, getRateLabel } from '@/lib/utils';
import type { FsTable } from '@/lib/plugins/food-service-shared';

interface TablePreBillModalProps {
  table: FsTable;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  exchangeRate: number;
  pagoMovilConfig: Record<string, unknown> | null;
  onClose: () => void;
  onGoToPay: (table: FsTable) => void;
}

export function TablePreBillModal({
  table,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  exchangeRate,
  pagoMovilConfig,
  onClose,
  onGoToPay,
}: TablePreBillModalProps) {
  if (!table.current_ticket) return null;

  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const showSecondaryCurrency = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const secondarySymbol = showSecondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const remaining =
    table.current_ticket.remaining_primary ?? table.current_ticket.total_primary ?? 0;

  return (
    <ModalPortal isOpen onClose={onClose}>
      <div className="bg-white dark:bg-zinc-900 w-full max-w-md rounded-3xl p-6 border border-stone-200 dark:border-zinc-800 shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-stone-100 dark:border-zinc-800 pb-3">
          <div>
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-blue-600">
              Pre-Cuenta de Mesa
            </span>
            <h3 className="text-lg font-black text-stone-950 dark:text-white">
              Mesa {table.label}
            </h3>
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar pre-cuenta"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 inline-flex items-center justify-center p-1.5 rounded-xl text-stone-400 hover:text-stone-900 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="space-y-1.5 max-h-48 overflow-y-auto">
          {(table.current_ticket.items || []).map((it) => (
            <div
              key={it.id}
              className="flex justify-between text-xs py-1 border-b border-stone-100 dark:border-zinc-800/50"
            >
              <span
                className={
                  it.is_paid || it.is_pending
                    ? 'line-through text-stone-400'
                    : 'text-stone-800 dark:text-zinc-200 font-medium'
                }
              >
                {it.quantity}x {it.product_name}
              </span>
              <span className="font-mono font-bold text-stone-900 dark:text-white">
                {primarySymbol}{it.subtotal.toFixed(2)}
              </span>
            </div>
          ))}
        </div>

        <div className="bg-stone-50 dark:bg-zinc-800/60 p-4 rounded-2xl space-y-1.5">
          <div className="flex justify-between text-xs text-stone-500">
            <span>Saldo Pendiente:</span>
            <span className="font-mono font-black text-base text-stone-950 dark:text-white">
              {primarySymbol}{remaining.toFixed(2)}
            </span>
          </div>
          {showSecondaryCurrency && exchangeRate > 0 && (
            <div className="flex justify-between text-xs font-bold text-orange-600 dark:text-orange-400">
              <span>
                Total en {secondaryCurrency} ({getRateLabel(secondaryCurrency === 'VES')} {exchangeRate.toFixed(2)}):
              </span>
              <span className="font-mono">
                {secondarySymbol}{' '}
                {(remaining * exchangeRate).toLocaleString('es-ES', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            </div>
          )}
        </div>

        {pagoMovilConfig && (
          <div className="p-3.5 rounded-2xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/50 space-y-1 text-xs">
            <div className="flex items-center gap-1.5 font-black text-blue-900 dark:text-blue-200">
              <Smartphone className="w-3.5 h-3.5" />
              Datos Pago Móvil
            </div>
            {Boolean(pagoMovilConfig.bank_name) && (
              <p className="text-blue-800 dark:text-blue-300">
                Banco: <strong>{String(pagoMovilConfig.bank_name)}</strong>
              </p>
            )}
            {Boolean(pagoMovilConfig.phone) && (
              <p className="text-blue-800 dark:text-blue-300">
                Teléfono: <strong className="font-mono">{String(pagoMovilConfig.phone)}</strong>
              </p>
            )}
            {Boolean(pagoMovilConfig.rif || pagoMovilConfig.document_id) && (
              <p className="text-blue-800 dark:text-blue-300">
                Documento:{' '}
                <strong className="font-mono">
                  {String(pagoMovilConfig.rif || pagoMovilConfig.document_id)}
                </strong>
              </p>
            )}
          </div>
        )}

        <div className="flex gap-2">
          <button
            onClick={onClose}
            className="flex-1 min-h-11 sm:min-h-10 py-2.5 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold cursor-pointer"
          >
            Cerrar
          </button>
          <button
            onClick={() => {
              onClose();
              onGoToPay(table);
            }}
            className="flex-1 min-h-11 sm:min-h-10 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer"
          >
            Ir a Cobrar / Reportar Pago
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
