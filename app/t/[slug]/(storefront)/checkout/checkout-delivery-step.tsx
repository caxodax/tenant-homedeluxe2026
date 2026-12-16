'use client';

import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bike,
  Compass,
  HelpCircle,
  MapPin,
  Navigation,
  RefreshCw,
  Store,
} from 'lucide-react';
import { toast } from 'sonner';
import type { CheckoutStoreOption, DeliveryZoneItem } from './checkout-types';

interface CheckoutDeliveryStepProps {
  slug: string;
  deliveryType: 'PICKUP' | 'DELIVERY';
  setDeliveryType: (v: 'PICKUP' | 'DELIVERY') => void;
  pickupAddress: string;
  activeStore?: CheckoutStoreOption;
  stores: CheckoutStoreOption[];
  selectedStoreId: string;
  setSelectedStoreId: (id: string) => void;
  isDeliveryFleetActive: boolean;
  deliveryZones: DeliveryZoneItem[];
  effectiveZoneId: string;
  setSelectedZoneId: (id: string) => void;
  selectedZone: DeliveryZoneItem | null;
  currencySymbol: string;
  primaryCurrency: string;
  deliveryAddress: string;
  setDeliveryAddress: (v: string) => void;
  deliveryReferencePoint: string;
  setDeliveryReferencePoint: (v: string) => void;
  notes: string;
  setNotes: (v: string) => void;
  detectedCoords: { lat: number; lng: number } | null;
  onLocationResolved: (
    coords: { lat: number; lng: number },
    zone: DeliveryZoneItem | null
  ) => void;
  onOpenZonesGuide: () => void;
  onPrevStep: () => void;
  onNextStep: () => void;
}

export function CheckoutDeliveryStep({
  slug,
  deliveryType,
  setDeliveryType,
  pickupAddress,
  activeStore,
  stores,
  selectedStoreId,
  setSelectedStoreId,
  isDeliveryFleetActive,
  deliveryZones,
  effectiveZoneId,
  setSelectedZoneId,
  selectedZone,
  currencySymbol,
  primaryCurrency,
  deliveryAddress,
  setDeliveryAddress,
  deliveryReferencePoint,
  setDeliveryReferencePoint,
  notes,
  setNotes,
  detectedCoords,
  onLocationResolved,
  onOpenZonesGuide,
  onPrevStep,
  onNextStep,
}: CheckoutDeliveryStepProps) {
  const [isDetectingGps, setIsDetectingGps] = useState(false);

  const handleDetectLocation = () => {
    if (!navigator.geolocation) {
      toast.error('Tu navegador no soporta geolocalización');
      return;
    }
    setIsDetectingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        try {
          const res = await fetch(
            `/api/tenant/${slug}/delivery/resolve-zone?lat=${coords.lat}&lng=${coords.lng}`
          );
          const data = await res.json();
          if (data.success && data.found && data.zone) {
            onLocationResolved(coords, data.zone);
            toast.success(`Zona detectada: ${data.zone.name}`, {
              description: `Distancia: ${data.zone.distance_km || 0} km · Tarifa: ${currencySymbol}${Number(data.zone.rate_primary).toFixed(2)}`,
            });
          } else {
            onLocationResolved(coords, null);
            toast.warning('Ubicación fuera de las zonas registradas', {
              description: 'Puedes seleccionar manualmente tu zona de entrega abajo.',
            });
          }
        } catch {
          onLocationResolved(coords, null);
          toast.error('No se pudo resolver la zona por GPS automáticamente');
        } finally {
          setIsDetectingGps(false);
        }
      },
      (err) => {
        setIsDetectingGps(false);
        console.warn('Geolocation error:', err.message);
        toast.info('No pudimos acceder a tu GPS. Por favor selecciona tu zona manualmente.');
      },
      { timeout: 10000, enableHighAccuracy: true }
    );
  };

  return (
    <div className="p-6 rounded-3xl bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 space-y-4 shadow-sm animate-in fade-in slide-in-from-right-2 duration-150">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-zinc-800/80">
        <span className="w-6 h-6 rounded-full bg-lime-500 text-black font-extrabold text-xs flex items-center justify-center">
          2
        </span>
        <h2 className="text-base font-extrabold text-slate-950 dark:text-white">
          Método de Entrega
        </h2>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setDeliveryType('PICKUP')}
          className={`p-4 rounded-2xl border text-left flex flex-col justify-between gap-2.5 transition-all cursor-pointer ${
            deliveryType === 'PICKUP'
              ? 'border-lime-500 bg-lime-500/10 ring-1 ring-lime-500/30 shadow-xs'
              : 'border-slate-300 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-900'
          }`}
        >
          <div className="flex items-center justify-between w-full">
            <Store className="w-6 h-6 text-lime-600 dark:text-lime-400" />
            <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
              Gratis
            </span>
          </div>
          <div>
            <p className="text-sm font-extrabold text-slate-950 dark:text-white">
              Retiro en Mostrador (Pick-up)
            </p>
            <p className="text-xs text-slate-700 dark:text-zinc-400 mt-0.5">
              {activeStore?.address || pickupAddress}
            </p>
          </div>
        </button>

        {isDeliveryFleetActive && (
          <button
            type="button"
            onClick={() => setDeliveryType('DELIVERY')}
            className={`p-4 rounded-2xl border text-left flex flex-col justify-between gap-2.5 transition-all cursor-pointer ${
              deliveryType === 'DELIVERY'
                ? 'border-lime-500 bg-lime-500/10 ring-1 ring-lime-500/30 shadow-xs'
                : 'border-slate-300 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-900'
            }`}
          >
            <div className="flex items-center justify-between w-full">
              <Bike className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-lime-500/15 text-lime-700 dark:text-lime-400 border border-lime-500/30">
                Flota Propia
              </span>
            </div>
            <div>
              <p className="text-sm font-extrabold text-slate-950 dark:text-white">
                Delivery a Domicilio
              </p>
              <p className="text-xs text-slate-700 dark:text-zinc-400 mt-0.5">
                {selectedZone
                  ? `${selectedZone.name} · ${currencySymbol}${Number(selectedZone.rate_primary).toFixed(2)}`
                  : 'Tarifa calculada según zona'}
              </p>
            </div>
          </button>
        )}
      </div>

      {deliveryType === 'PICKUP' && stores.length > 1 && (
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 space-y-2 animate-in fade-in duration-200">
          <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 block">
            Selecciona la sucursal para retirar tu pedido:
          </label>
          <select
            value={selectedStoreId}
            onChange={(e) => setSelectedStoreId(e.target.value)}
            className="w-full min-h-11 sm:min-h-0 sm:h-10 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 text-base sm:text-sm font-semibold text-slate-900 dark:text-zinc-100 focus:outline-none"
          >
            {stores.map((st) => (
              <option key={st.id} value={st.id}>
                {st.name} — {st.address}
              </option>
            ))}
          </select>
        </div>
      )}

      {deliveryType === 'DELIVERY' && (
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 space-y-4 animate-in fade-in duration-200">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700">
            <div className="flex items-center gap-2">
              <Navigation className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                {detectedCoords
                  ? 'Ubicación GPS fijada satelitalmente'
                  : 'Detectar zona exacta automáticamente'}
              </span>
            </div>
            <button
              type="button"
              onClick={handleDetectLocation}
              disabled={isDetectingGps}
              className="inline-flex items-center justify-center gap-1.5 min-h-11 sm:min-h-0 px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/25 font-bold text-xs transition cursor-pointer shrink-0 disabled:opacity-50"
            >
              {isDetectingGps ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Detectando...</span>
                </>
              ) : (
                <>
                  <Compass className="w-3.5 h-3.5" />
                  <span>Usar mi GPS</span>
                </>
              )}
            </button>
          </div>

          {deliveryZones.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                  <span>Zona de Entrega / Municipio *</span>
                  {selectedZone && (
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                      Tarifa: {currencySymbol}
                      {Number(selectedZone.rate_primary).toFixed(2)}
                    </span>
                  )}
                </label>
                <button
                  type="button"
                  onClick={onOpenZonesGuide}
                  className="min-h-11 sm:min-h-0 py-2 sm:py-0 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 hover:underline inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>¿Qué zona cubre mi dirección?</span>
                </button>
              </div>

              <div className="relative">
                <select
                  value={effectiveZoneId}
                  onChange={(e) => setSelectedZoneId(e.target.value)}
                  className="w-full min-h-11 sm:min-h-0 px-3.5 py-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-base sm:text-xs font-semibold text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500 shadow-xs"
                >
                  {deliveryZones.map((zone) => (
                    <option key={zone.id} value={zone.id}>
                      {zone.name} — {currencySymbol}
                      {Number(zone.rate_primary).toFixed(2)} {primaryCurrency}{' '}
                      {zone.estimated_time ? `(${zone.estimated_time})` : ''}{' '}
                      {zone.description ? `· Cubre: ${zone.description}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {selectedZone && (
                <div className="p-3 sm:p-3.5 rounded-xl bg-gradient-to-br from-emerald-50/80 via-white to-slate-50 dark:from-emerald-950/25 dark:via-zinc-900/60 dark:to-zinc-900/40 border border-emerald-200/90 dark:border-emerald-800/50 shadow-xs transition-all animate-in fade-in duration-200">
                  <div className="flex items-start gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
                      <MapPin className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-1 mb-1.5">
                        <span className="text-xs font-extrabold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5">
                          <span>Cobertura: {selectedZone.name}</span>
                        </span>
                        <div className="flex items-center gap-2 text-[10px] font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
                          {selectedZone.estimated_time && <span>⏱️ {selectedZone.estimated_time}</span>}
                          {selectedZone.radius_km > 0 && (
                            <span>📍 Radio: {Number(selectedZone.radius_km).toFixed(1)} km</span>
                          )}
                        </div>
                      </div>

                      {selectedZone.description ? (
                        <div className="text-xs text-slate-700 dark:text-zinc-300 font-medium leading-relaxed bg-white/80 dark:bg-zinc-800/60 p-2.5 rounded-lg border border-emerald-100 dark:border-emerald-900/40">
                          <span className="font-bold text-slate-900 dark:text-white block mb-0.5 text-[11px] uppercase tracking-wide">
                            Sectores y avenidas incluidas:
                          </span>
                          {selectedZone.description}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500 dark:text-zinc-400 italic">
                          Cobertura perimetral estándar dentro del radio de despacho de la tienda (
                          {Number(selectedZone.radius_km || 5).toFixed(1)} km).
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2 pt-2">
            <label className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
              Dirección de Entrega Exacta *
            </label>
            <input
              type="text"
              required={deliveryType === 'DELIVERY'}
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
              placeholder="Calle, avenida, edificio / casa, piso o apartamento"
              className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-base sm:text-sm font-medium text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
            />
          </div>

          <div className="space-y-2 pt-2">
            <label className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
              Punto de Referencia (Opcional)
            </label>
            <input
              type="text"
              value={deliveryReferencePoint}
              onChange={(e) => setDeliveryReferencePoint(e.target.value)}
              placeholder="Ej. Frente a la panadería, portón blanco..."
              className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-base sm:text-sm font-medium text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
            />
          </div>
        </div>
      )}

      <div className="space-y-2 pt-3">
        <label className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
          Instrucciones o Notas adicionales (Opcional)
        </label>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Observaciones de empaque o entrega..."
          rows={2}
          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-base sm:text-sm text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
        />
      </div>

      <div className="flex items-center justify-between gap-3 mt-8 pt-6 border-t border-slate-100 dark:border-zinc-800/80">
        <button
          type="button"
          onClick={onPrevStep}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 font-bold text-sm transition cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Anterior</span>
        </button>
        <button
          type="button"
          onClick={onNextStep}
          className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-lime-500 hover:bg-lime-600 text-black font-extrabold text-sm shadow-xs transition cursor-pointer active:scale-[0.99]"
        >
          <span>Siguiente: Pago</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
