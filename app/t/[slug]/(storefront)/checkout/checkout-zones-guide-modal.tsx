'use client';

import { Compass, X } from 'lucide-react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';
import type { DeliveryZoneItem } from './checkout-types';

interface CheckoutZonesGuideModalProps {
  deliveryZones: DeliveryZoneItem[];
  effectiveZoneId: string;
  currencySymbol: string;
  primaryCurrency: string;
  onSelectZone: (zoneId: string) => void;
  onClose: () => void;
}

export function CheckoutZonesGuideModal({
  deliveryZones,
  effectiveZoneId,
  currencySymbol,
  primaryCurrency,
  onSelectZone,
  onClose,
}: CheckoutZonesGuideModalProps) {
  return (
    <ModalPortal isOpen onClose={onClose}>
      <div className="w-full max-w-lg bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800 shadow-2xl overflow-hidden flex flex-col max-h-[85dvh] animate-in zoom-in-95 duration-200">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between bg-slate-50/70 dark:bg-zinc-900/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Compass className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Zonas y Sectores de Cobertura
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Toca una zona para seleccionarla directamente
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar guía de zonas"
            className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-3">
          {deliveryZones.map((zone) => {
            const isCurrent = zone.id === effectiveZoneId;
            return (
              <div
                key={zone.id}
                onClick={() => {
                  onSelectZone(zone.id);
                  onClose();
                  toast.success(`Zona seleccionada: ${zone.name}`);
                }}
                className={`p-3.5 rounded-xl border transition cursor-pointer flex flex-col gap-2 ${
                  isCurrent
                    ? 'bg-emerald-500/10 border-emerald-500 ring-1 ring-emerald-500/30 shadow-xs'
                    : 'bg-white dark:bg-zinc-900/70 border-slate-200 dark:border-zinc-800 hover:border-emerald-300 dark:hover:border-emerald-700/60 hover:bg-slate-50/60 dark:hover:bg-zinc-800/50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-sm text-slate-900 dark:text-white">
                      {zone.name}
                    </span>
                    {isCurrent && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500 text-white">
                        Seleccionada
                      </span>
                    )}
                  </div>
                  <div className="text-right">
                    <span className="text-xs font-bold font-mono text-emerald-600 dark:text-emerald-400">
                      {currencySymbol}
                      {Number(zone.rate_primary).toFixed(2)} {primaryCurrency}
                    </span>
                    {zone.estimated_time && (
                      <p className="text-[10px] text-slate-500 dark:text-zinc-400">
                        ⏱️ {zone.estimated_time}
                      </p>
                    )}
                  </div>
                </div>

                {zone.description ? (
                  <div className="text-xs text-slate-600 dark:text-zinc-300 bg-slate-50 dark:bg-zinc-800/70 p-2.5 rounded-lg border border-slate-100 dark:border-zinc-800">
                    <span className="font-bold text-slate-800 dark:text-zinc-200 block mb-0.5 text-[11px]">
                      📍 Sectores cubiertos:
                    </span>
                    {zone.description}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400 italic">
                    Radio perimetral de {Number(zone.radius_km || 5).toFixed(1)} km
                  </p>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    className={`text-xs font-bold px-3 py-1.5 rounded-lg transition ${
                      isCurrent
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'bg-slate-100 hover:bg-emerald-500 hover:text-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-300'
                    }`}
                  >
                    {isCurrent ? 'Zona Seleccionada' : 'Elegir esta zona'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="p-3 sm:p-4 bg-slate-50/80 dark:bg-zinc-900/80 border-t border-slate-200 dark:border-zinc-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="py-2 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-900 text-xs font-bold transition cursor-pointer"
          >
            Cerrar Guía
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
