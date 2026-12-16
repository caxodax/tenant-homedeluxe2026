'use client';

import type React from 'react';
import { Calendar, Download, Loader2, MapPin, Search, XCircle } from 'lucide-react';
import {
  APPOINTMENT_STATUS_META,
  type ApptBookingDTO,
} from '@/lib/plugins/appointments-booking';

export interface BookingLookupTabProps {
  lookupCedula: string;
  onLookupCedulaChange: (v: string) => void;
  lookupPhone4: string;
  onLookupPhone4Change: (v: string) => void;
  lookupLoading: boolean;
  lookupResults: ApptBookingDTO[] | null;
  onLookupSubmit: (e?: React.FormEvent) => void;
  onPublicCancel: (bookingId: string) => void;
}

export function BookingLookupTab({
  lookupCedula,
  onLookupCedulaChange,
  lookupPhone4,
  onLookupPhone4Change,
  lookupLoading,
  lookupResults,
  onLookupSubmit,
  onPublicCancel,
}: BookingLookupTabProps) {
  return (
    <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-5">
      <form onSubmit={onLookupSubmit} className="space-y-3">
        <h2 className="font-bold text-base">Consulta o Gestiona tu Cita</h2>
        <p className="text-xs text-stone-500">
          Por privacidad, ingresa tu documento de identidad y los últimos 4 dígitos de tu celular registrado.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            placeholder="Documento / ID (ej. 12345678)"
            value={lookupCedula}
            onChange={(e) => onLookupCedulaChange(e.target.value)}
            className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2.5 text-base sm:text-sm"
          />
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            placeholder="Últimos 4 dígitos celular (ej. 4567)"
            value={lookupPhone4}
            onChange={(e) => onLookupPhone4Change(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
            className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2.5 text-base sm:text-sm"
          />
          <button
            type="submit"
            disabled={lookupLoading || lookupCedula.trim().length < 5 || lookupPhone4.length !== 4}
            className="min-h-11 sm:min-h-0 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 py-2.5 cursor-pointer"
          >
            {lookupLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Buscar Citas
          </button>
        </div>
      </form>

      {lookupResults !== null && (
        <div className="space-y-3 pt-2">
          {lookupResults.length === 0 ? (
            <p className="text-sm text-stone-500 text-center py-6">
              No encontramos citas recientes con ese documento y últimos 4 dígitos.
            </p>
          ) : (
            lookupResults.map((b) => {
              const meta = APPOINTMENT_STATUS_META[b.status] || { label: b.status, colorClass: '' };
              return (
                <div
                  key={b.id}
                  className="rounded-2xl border border-stone-200 dark:border-zinc-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-black">{b.booking_code}</span>
                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${meta.colorClass}`}>
                        {meta.label}
                      </span>
                    </div>
                    <p className="font-bold text-sm">
                      <Calendar className="w-3.5 h-3.5 inline mr-1 text-emerald-600" />
                      {b.local_date} a las {b.local_time} · {b.service_name}
                    </p>
                    <p className="text-xs text-stone-500">
                      <MapPin className="w-3.5 h-3.5 inline mr-1" />
                      {b.store_name} · {b.resource_name} ({b.specialty_name}) · {b.customer_name_masked}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {b.ics_url && (
                      <a
                        href={b.ics_url}
                        aria-label={`Descargar calendario de reserva ${b.booking_code}`}
                        className="min-h-11 sm:min-h-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold"
                      >
                        <Download className="w-3.5 h-3.5" /> .ics
                      </a>
                    )}
                    {b.can_cancel && (
                      <button
                        type="button"
                        disabled={lookupLoading}
                        onClick={() => onPublicCancel(b.id)}
                        className="min-h-11 sm:min-h-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-rose-600 border border-rose-500/30 text-xs font-bold cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Cancelar
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
