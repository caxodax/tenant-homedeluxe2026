'use client';

import { useState } from 'react';
import { Calculator, X } from 'lucide-react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';
import type {
  ActiveShift,
  PosPaymentMethod,
  PosSettings,
  ShiftSummary,
} from './pos-types';

export function PosShiftModal({
  slug,
  mode,
  baseCurrency,
  secCurrency,
  settings,
  activeShift,
  shiftSummary,
  posPaymentMethods,
  onClose,
  onShiftOpened,
  onShiftClosed,
}: {
  slug: string;
  mode: 'open' | 'close';
  baseCurrency: string;
  secCurrency: string | null;
  settings: PosSettings;
  activeShift: ActiveShift | null;
  shiftSummary: ShiftSummary | null;
  posPaymentMethods: PosPaymentMethod[];
  onClose: () => void;
  onShiftOpened: (data: {
    active_shift: ActiveShift;
    active_summary: ShiftSummary;
    shift_movements: unknown[];
  }) => void;
  onShiftClosed: () => void;
}) {
  const [openingBalance, setOpeningBalance] = useState('0.00');
  const [openingBalanceSecondary, setOpeningBalanceSecondary] = useState('0.00');
  const [actualCounted, setActualCounted] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    if (shiftSummary?.expectedByMethod) {
      for (const k of Object.keys(shiftSummary.expectedByMethod)) {
        initial[k] = '';
      }
    }
    return initial;
  });
  const [shiftNotes, setShiftNotes] = useState('');
  const [shiftBusy, setShiftBusy] = useState(false);

  async function handleOpenShift(e: React.FormEvent) {
    e.preventDefault();
    if (shiftBusy) return;
    setShiftBusy(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/pos/shift`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          register_code: 'POS-01',
          opening_balance_primary: parseFloat(openingBalance || '0') || 0,
          opening_balance_secondary: parseFloat(openingBalanceSecondary || '0') || 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo abrir turno');
      toast.success('Turno de caja abierto correctamente');
      onShiftOpened(data);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error abriendo turno');
    } finally {
      setShiftBusy(false);
    }
  }

  async function handleCloseShift(e: React.FormEvent) {
    e.preventDefault();
    if (!activeShift || shiftBusy) return;
    setShiftBusy(true);
    try {
      const actualNumeric: Record<string, number> = {};
      const methodsList = shiftSummary?.methods || posPaymentMethods;
      for (const m of methodsList) {
        actualNumeric[m.code] = Number(parseFloat(actualCounted[m.code] || '0').toFixed(2)) || 0;
      }

      const res = await fetch(`/api/tenant/${slug}/pos/shift`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shift_id: activeShift.id,
          actual_by_method: actualNumeric,
          cashier_notes: shiftNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo cerrar el turno');
      toast.success('Cierre y arqueo de caja registrado');
      onShiftClosed();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error cerrando turno');
    } finally {
      setShiftBusy(false);
    }
  }

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !shiftBusy && onClose()}
      closeOnBackdropClick={!shiftBusy}
      closeOnEscape={!shiftBusy}
      backdropClassName="bg-black/75 backdrop-blur-xs"
      dialogClassName="print:hidden"
    >
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-black text-slate-950 dark:text-white flex items-center gap-2">
            <Calculator className="w-5 h-5 text-[var(--tenant-primary)]" />
            {mode === 'open' ? 'Abrir Turno de Caja (POS-01)' : 'Cierre y Arqueo de Caja'}
          </h3>
          <button
            type="button"
            disabled={shiftBusy}
            onClick={onClose}
            aria-label="Cerrar modal de caja"
            className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {mode === 'open' ? (
          <form onSubmit={handleOpenShift} className="space-y-4">
            <p className="text-xs text-slate-700 dark:text-zinc-300">
              Registra el fondo inicial de efectivo en gaveta para iniciar el arqueo del turno.
            </p>
            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300 block mb-1">
                Fondo Inicial en Efectivo ({baseCurrency})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-base font-mono font-bold text-slate-950 dark:text-white"
              />
            </div>
            {secCurrency && (
              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300 block mb-1">
                  Fondo Inicial Efectivo Secundario ({secCurrency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={openingBalanceSecondary}
                  onChange={(e) => setOpeningBalanceSecondary(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-base font-mono font-bold text-slate-950 dark:text-white"
                />
              </div>
            )}
            <button
              type="submit"
              disabled={shiftBusy}
              style={{
                backgroundColor: 'var(--tenant-primary)',
                color: 'var(--tenant-primary-fg)',
              }}
              className="w-full h-11 rounded-xl font-bold text-sm cursor-pointer disabled:opacity-50"
            >
              {shiftBusy ? 'Abriendo turno...' : 'Confirmar Apertura de Caja'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleCloseShift} className="space-y-4">
            {shiftSummary && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-zinc-400">
                    Fondo inicial ({shiftSummary.primaryCurrency || settings.primary_currency || 'USD'}):
                  </span>
                  <span className="font-mono font-bold text-slate-950 dark:text-white">
                    {shiftSummary.openingPrimary.toFixed(2)}
                  </span>
                </div>
                {(shiftSummary.openingSecondary || 0) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-zinc-400">
                      Fondo inicial ({shiftSummary.secondaryCurrency || secCurrency || 'LOCAL'}):
                    </span>
                    <span className="font-mono font-bold text-slate-950 dark:text-white">
                      {(shiftSummary.openingSecondary || 0).toFixed(2)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-zinc-400">
                    Cobrado en turno ({shiftSummary.salesCount} ops ·{' '}
                    {shiftSummary.primaryCurrency || settings.primary_currency || 'USD'}):
                  </span>
                  <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    {shiftSummary.totalCollectedPrimary.toFixed(2)}
                  </span>
                </div>
              </div>
            )}

            <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
              {(shiftSummary?.methods || posPaymentMethods).map((m) => {
                const expectedVal = shiftSummary?.expectedByMethod?.[m.code] ?? 0;
                const methodCurrency =
                  m.currency === 'LOCAL'
                    ? shiftSummary?.secondaryCurrency || secCurrency || 'LOCAL'
                    : m.currency || shiftSummary?.primaryCurrency || baseCurrency;
                return (
                  <div key={m.code} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <label className="font-bold text-slate-800 dark:text-zinc-200">
                        {m.name} ({m.code})
                      </label>
                      <span className="font-mono text-slate-600 dark:text-zinc-400">
                        Esperado: {expectedVal.toFixed(2)} {methodCurrency}
                      </span>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      placeholder={expectedVal.toFixed(2)}
                      value={actualCounted[m.code] ?? ''}
                      onChange={(e) =>
                        setActualCounted((prev) => ({ ...prev, [m.code]: e.target.value }))
                      }
                      className="w-full min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-base sm:text-sm font-mono font-bold text-slate-950 dark:text-white"
                    />
                  </div>
                );
              })}
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-zinc-300 block mb-1">
                Observaciones de cierre (opcional)
              </label>
              <input
                type="text"
                value={shiftNotes}
                onChange={(e) => setShiftNotes(e.target.value)}
                placeholder="Ej: Cuadre exacto sin novedades"
                className="w-full min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-base sm:text-sm text-slate-950 dark:text-white"
              />
            </div>

            <button
              type="submit"
              disabled={shiftBusy}
              style={{
                backgroundColor: 'var(--tenant-primary)',
                color: 'var(--tenant-primary-fg)',
              }}
              className="w-full h-11 rounded-xl font-bold text-sm cursor-pointer disabled:opacity-50"
            >
              {shiftBusy ? 'Sellando arqueo...' : 'Sellar Cierre de Caja'}
            </button>
          </form>
        )}
      </div>
    </ModalPortal>
  );
}
