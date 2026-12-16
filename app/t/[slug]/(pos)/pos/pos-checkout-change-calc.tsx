'use client';

import { getCurrencySymbol } from '@/lib/utils';

export interface PosCheckoutChangeCalcProps {
  tenderCurrency: 'BASE' | 'VES';
  setTenderCurrency: (next: 'BASE' | 'VES') => void;
  tenderAmount: string;
  setTenderAmount: (next: string) => void;
  totalUsd: number;
  effectiveRate: number;
  baseCurrency: string;
  currencySymbol: string;
  secondaryCurrency?: string | null;
}

export function PosCheckoutChangeCalc({
  tenderCurrency,
  setTenderCurrency,
  tenderAmount,
  setTenderAmount,
  totalUsd,
  effectiveRate,
  baseCurrency,
  currencySymbol,
  secondaryCurrency = null,
}: PosCheckoutChangeCalcProps) {
  const amountNum = parseFloat(tenderAmount) || 0;
  const hasSecondary = Boolean(secondaryCurrency && secondaryCurrency !== baseCurrency && effectiveRate > 0);
  const secSym = secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const activeMode = hasSecondary ? tenderCurrency : 'BASE';

  return (
    <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
          Calculadora de Vuelto
        </label>
        <div className="flex items-center rounded-lg p-0.5 bg-slate-200 dark:bg-zinc-800 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => {
              setTenderCurrency('BASE');
              setTenderAmount('');
            }}
            className={`min-h-11 sm:min-h-0 px-2.5 py-1 rounded-md transition cursor-pointer ${
              activeMode === 'BASE'
                ? 'bg-white dark:bg-zinc-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {baseCurrency} ({currencySymbol})
          </button>
          {hasSecondary && secondaryCurrency && (
            <button
              type="button"
              onClick={() => {
                setTenderCurrency('VES');
                setTenderAmount('');
              }}
              className={`min-h-11 sm:min-h-0 px-2.5 py-1 rounded-md transition cursor-pointer ${
                activeMode === 'VES'
                  ? 'bg-white dark:bg-zinc-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {secondaryCurrency} ({secSym})
            </button>
          )}
        </div>
      </div>

      <div className="relative">
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold font-mono text-slate-400">
          {activeMode === 'BASE' ? currencySymbol : secSym}
        </span>
        <input
          aria-label="Monto recibido del cliente"
          type="number"
          step="any"
          min="0"
          value={tenderAmount}
          onChange={(e) => setTenderAmount(e.target.value.replace(/-/g, ''))}
          placeholder={
            activeMode === 'BASE'
              ? `Ej: ${Math.ceil(totalUsd)} o ${totalUsd.toFixed(2)}`
              : `Ej: ${(totalUsd * (effectiveRate || 1)).toFixed(2)}`
          }
          className="w-full pl-8 pr-3.5 py-2 bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl text-base sm:text-sm font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
        <button
          type="button"
          onClick={() =>
            setTenderAmount(
              activeMode === 'BASE'
                ? totalUsd.toFixed(2)
                : (totalUsd * (effectiveRate || 1)).toFixed(2)
            )
          }
          className="min-h-11 sm:min-h-0 px-3 sm:px-2 py-1 sm:py-0.5 text-xs sm:text-[10px] font-bold rounded-md bg-slate-200/80 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-300 dark:hover:bg-zinc-700 cursor-pointer"
        >
          Exacto
        </button>
        {activeMode === 'BASE'
          ? [5, 10, 20, 50, 100]
              .filter((val) => val >= totalUsd)
              .slice(0, 3)
              .map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setTenderAmount(val.toString())}
                  className="min-h-11 sm:min-h-0 px-3 sm:px-2 py-1 sm:py-0.5 text-xs sm:text-[10px] font-bold rounded-md bg-slate-200/80 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-300 dark:hover:bg-zinc-700 cursor-pointer"
                >
                  {currencySymbol}
                  {val}
                </button>
              ))
          : null}
      </div>

      {amountNum > 0 && (() => {
        if (activeMode === 'BASE') {
          const diff = amountNum - totalUsd;
          if (diff >= 0) {
            const diffSec = hasSecondary ? diff * effectiveRate : 0;
            return (
              <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 flex items-center justify-between text-xs">
                <span className="font-bold text-emerald-800 dark:text-emerald-300">
                  Vuelto al cliente:
                </span>
                <div className="text-right font-mono">
                  <p className="font-extrabold text-emerald-700 dark:text-emerald-400">
                    {currencySymbol}
                    {diff.toFixed(2)} {baseCurrency}
                  </p>
                  {diffSec > 0 && (
                    <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-500">
                      {secSym}{' '}
                      {diffSec.toLocaleString('es-ES', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </p>
                  )}
                </div>
              </div>
            );
          }
          const missingUsd = Math.abs(diff);
          const missingSec = hasSecondary ? missingUsd * effectiveRate : 0;
          return (
            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 flex items-center justify-between text-xs">
              <span className="font-bold text-amber-800 dark:text-amber-300">
                Faltante por cobrar:
              </span>
              <div className="text-right font-mono">
                <p className="font-extrabold text-amber-700 dark:text-amber-400">
                  {currencySymbol}
                  {missingUsd.toFixed(2)} {baseCurrency}
                </p>
                {missingSec > 0 && (
                  <p className="text-[11px] font-bold text-amber-600 dark:text-amber-500">
                    {secSym}{' '}
                    {missingSec.toLocaleString('es-ES', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </p>
                )}
              </div>
            </div>
          );
        }

        const totalSec = totalUsd * (effectiveRate || 1);
        const diffSec = amountNum - totalSec;
        if (diffSec >= 0) {
          const diffUsd = effectiveRate > 0 ? diffSec / effectiveRate : 0;
          return (
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 flex items-center justify-between text-xs">
              <span className="font-bold text-emerald-800 dark:text-emerald-300">
                Vuelto al cliente:
              </span>
              <div className="text-right font-mono">
                <p className="font-extrabold text-emerald-700 dark:text-emerald-400">
                  {secSym}{' '}
                  {diffSec.toLocaleString('es-ES', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </p>
                {diffUsd > 0 && (
                  <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-500">
                    {currencySymbol}
                    {diffUsd.toFixed(2)} {baseCurrency}
                  </p>
                )}
              </div>
            </div>
          );
        }
        const missingSec = Math.abs(diffSec);
        const missingUsd = effectiveRate > 0 ? missingSec / effectiveRate : 0;
        return (
          <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 flex items-center justify-between text-xs">
            <span className="font-bold text-amber-800 dark:text-amber-300">
              Faltante por cobrar:
            </span>
            <div className="text-right font-mono">
              <p className="font-extrabold text-amber-700 dark:text-amber-400">
                {secSym}{' '}
                {missingSec.toLocaleString('es-ES', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </p>
              {missingUsd > 0 && (
                <p className="text-[11px] font-bold text-amber-600 dark:text-amber-500">
                  {currencySymbol}
                  {missingUsd.toFixed(2)} {baseCurrency}
                </p>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
