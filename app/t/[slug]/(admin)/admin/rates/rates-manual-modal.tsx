'use client';

import type React from 'react';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface RatesManualModalProps {
  isOpen: boolean;
  savingManual: boolean;
  manualRateInput: string;
  activeEffectiveRate: number;
  onManualRateInputChange: (val: string) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function RatesManualModal({
  isOpen,
  savingManual,
  manualRateInput,
  activeEffectiveRate,
  onManualRateInputChange,
  onClose,
  onSubmit,
}: RatesManualModalProps) {
  const isDirty = manualRateInput.trim().length > 0;

  return (
    <ModalPortal
      isOpen={isOpen}
      isDirty={isDirty && !savingManual}
      onClose={() => !savingManual && onClose()}
      backdropClassName="bg-black/70 backdrop-blur-xs"
      containerClassName="p-4 items-center"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#121214] border border-stone-200 dark:border-zinc-800 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 animate-in zoom-in-95 duration-200"
      >
        <div className="flex items-center justify-between pb-3 border-b border-stone-200/80 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-600 dark:text-rose-400">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-base text-stone-900 dark:text-white leading-tight">
                Carga Manual de Contingencia
              </h3>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Fija una tasa en Bs. en caso de caída de internet o emergencia.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={savingManual}
            aria-label="Cerrar modal de tasa manual"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full bg-stone-100 dark:bg-zinc-800 text-stone-500 hover:text-stone-900 dark:hover:text-white flex items-center justify-center cursor-pointer transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="manual-rate-input"
              className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1"
            >
              Nueva Tasa de Contingencia (Bs. por USD / Moneda Base) *
            </label>
            <div className="relative">
              <span className="text-xs font-bold text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 font-mono">
                Bs.
              </span>
              <Input
                id="manual-rate-input"
                required
                type="number"
                step="0.01"
                min="1"
                value={manualRateInput}
                onChange={(e) => onManualRateInputChange(e.target.value)}
                placeholder={`Ej: ${activeEffectiveRate.toFixed(2)}`}
                className="pl-9 min-h-11 sm:min-h-0 sm:h-10 text-base sm:text-sm rounded-xl font-mono font-bold"
                disabled={savingManual}
              />
            </div>
            <p className="text-[11px] text-stone-400 mt-1">
              Esta tasa se aplicará de inmediato al catálogo, vitrina y terminal de Punto de Venta (POS).
            </p>
          </div>

          <div className="pt-3 border-t border-stone-200/80 dark:border-zinc-800 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={savingManual}
              className="min-h-11 sm:min-h-9 sm:h-9 text-xs px-4 rounded-xl cursor-pointer"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={savingManual || !manualRateInput}
              className="min-h-11 sm:min-h-9 sm:h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-xs shadow-xs cursor-pointer flex items-center gap-1.5"
            >
              {savingManual ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                  Fijando...
                </>
              ) : (
                <span>Fijar Tasa Manual</span>
              )}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
