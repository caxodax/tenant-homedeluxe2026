'use client';

import { Landmark, RefreshCw, ShieldCheck } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface RatesHeroPanelProps {
  dateStr: string;
  dateReadable: string;
  syncing: boolean;
  onSyncNow: () => void;
  liveUsd: number;
  liveEur: number;
  liveAvg: number;
  liveUsdt: number;
  onOpenManualModal: () => void;
}

export function RatesHeroPanel({
  dateStr,
  dateReadable,
  syncing,
  onSyncNow,
  liveUsd,
  liveEur,
  liveAvg,
  liveUsdt,
  onOpenManualModal,
}: RatesHeroPanelProps) {
  return (
    <Card className="border border-stone-200/90 dark:border-zinc-800/90 shadow-xs bg-white dark:bg-[#121214] overflow-hidden">
      <CardContent className="p-5 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-stone-100 dark:border-zinc-800/80">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <Landmark className="w-5 h-5" />
            </div>
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-black text-base text-stone-900 dark:text-white">
                  Tasas Oficiales y Conversión
                </h2>
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-200/60 dark:border-amber-800/40">
                  FECHA: {dateStr}
                </span>
              </div>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Tasa legal de referencia para la conversión automática a Bolívares (VES) en catálogo, checkout y pagos.
              </p>
            </div>
          </div>

          <Button
            type="button"
            onClick={onSyncNow}
            disabled={syncing}
            className="min-h-11 sm:min-h-0 sm:h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-xs cursor-pointer flex items-center gap-2 shrink-0 transition"
          >
            <RefreshCw className={cn('w-4 h-4', syncing && 'animate-spin')} />
            <span>{syncing ? 'Sincronizando...' : 'Sincronizar BCV Ahora'}</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl border border-stone-200/80 dark:border-zinc-800 bg-stone-50/50 dark:bg-zinc-900/40 space-y-2.5 shadow-2xs">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-extrabold text-stone-700 dark:text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                <span className="text-base leading-none">🇺🇸</span>
                <span>Dólar Oficial (BCV)</span>
              </span>
              <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-stone-200 dark:bg-zinc-800 text-stone-700 dark:text-zinc-300 shrink-0">
                ALCAMBIO (BCV)
              </span>
            </div>
            <div className="space-y-0.5">
              <p className="text-2xl sm:text-3xl font-black font-mono text-stone-950 dark:text-white tracking-tight">
                {liveUsd.toFixed(2)}{' '}
                <span className="text-xs font-semibold text-stone-500 dark:text-zinc-400">Bs. / USD</span>
              </p>
              <p className="text-[11px] text-stone-400 dark:text-zinc-500 flex items-center gap-1 font-mono">
                <span>🕒 Fecha Valor: {dateReadable}</span>
              </p>
            </div>
          </div>

          <div className="p-4 rounded-2xl border border-stone-200/80 dark:border-zinc-800 bg-stone-50/50 dark:bg-zinc-900/40 space-y-2.5 shadow-2xs">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-extrabold text-stone-700 dark:text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                <span className="text-base leading-none">🇪🇺</span>
                <span>Euro Oficial (BCV)</span>
              </span>
              <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 shrink-0">
                BCV OFICIAL
              </span>
            </div>
            <div className="space-y-0.5">
              <p className="text-2xl sm:text-3xl font-black font-mono text-stone-950 dark:text-white tracking-tight">
                {liveEur.toFixed(2)}{' '}
                <span className="text-xs font-semibold text-stone-500 dark:text-zinc-400">Bs. / EUR</span>
              </p>
              <p className="text-[11px] text-stone-400 dark:text-zinc-500 flex items-center gap-1 font-mono">
                <span>🕒 Fecha Valor: {dateReadable}</span>
              </p>
            </div>
          </div>

          <div className="p-4 rounded-2xl border border-stone-200/80 dark:border-zinc-800 bg-stone-50/50 dark:bg-zinc-900/40 space-y-2.5 shadow-2xs">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-extrabold text-stone-700 dark:text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                <span className="text-emerald-600 font-black">+</span>
                <span>Promedio (USD+EUR)/2</span>
              </span>
              <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 shrink-0">
                PUNTO MEDIO
              </span>
            </div>
            <div className="space-y-0.5">
              <p className="text-2xl sm:text-3xl font-black font-mono text-stone-950 dark:text-white tracking-tight">
                {liveAvg.toFixed(2)}{' '}
                <span className="text-xs font-semibold text-stone-500 dark:text-zinc-400">Bs. / Promedio</span>
              </p>
              <p className="text-[11px] text-stone-400 dark:text-zinc-500 flex items-center gap-1">
                <span>Suma y división en tiempo real</span>
              </p>
            </div>
          </div>

          <div className="p-4 rounded-2xl border border-stone-200/80 dark:border-zinc-800 bg-stone-50/50 dark:bg-zinc-900/40 space-y-2.5 shadow-2xs">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-extrabold text-stone-700 dark:text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" />
                <span>USDT Promedio (P2P)</span>
              </span>
              <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 shrink-0">
                BINANCE P2P
              </span>
            </div>
            <div className="space-y-0.5">
              <p className="text-2xl sm:text-3xl font-black font-mono text-stone-950 dark:text-white tracking-tight">
                {liveUsdt.toFixed(2)}{' '}
                <span className="text-xs font-semibold text-stone-500 dark:text-zinc-400">Bs. / USDT</span>
              </p>
              <p className="text-[11px] text-stone-400 dark:text-zinc-500 flex items-center gap-1">
                <span>Mercado Cripto Referencial</span>
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-stone-100 dark:border-zinc-800/80 text-xs">
          <div className="flex items-center gap-2 text-stone-500 dark:text-zinc-400">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Sincronización automática diaria a las 7:00 AM VET</span>
          </div>

          <button
            type="button"
            onClick={onOpenManualModal}
            className="min-h-11 sm:min-h-0 py-2 sm:py-0 text-xs font-bold text-rose-600 dark:text-rose-400 hover:underline flex items-center gap-1 self-start sm:self-auto cursor-pointer"
          >
            <span>+ Carga Manual de Contingencia</span>
          </button>
        </div>
      </CardContent>
    </Card>
  );
}
