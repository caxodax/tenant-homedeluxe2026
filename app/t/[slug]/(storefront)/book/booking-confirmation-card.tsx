'use client';

import { CheckCircle2, Download, Loader2, MessageCircle, Upload } from 'lucide-react';
import type { ApptBookingDTO, ApptPublicCatalogDTO } from '@/lib/plugins/appointments-booking';
import { resolveSafeTimeZone } from '@/lib/reports/date-range';

export interface BookingConfirmationCardProps {
  bookedResult: {
    booking: ApptBookingDTO;
    timezone: string;
    ics_url: string;
  };
  catalog: ApptPublicCatalogDTO;
  selectedServiceName?: string;
  activeStoreTz: string;
  priCur: string;
  secCur: string;
  rate: number;
  bizWaDigits: string;
  payMethod: string;
  onPayMethodChange: (v: string) => void;
  payCurrency: string;
  onPayCurrencyChange: (v: string) => void;
  payRef: string;
  onPayRefChange: (v: string) => void;
  payProofUrl: string | null;
  uploadingProof: boolean;
  onUploadProof: (file: File) => void;
  submittingPay: boolean;
  onSubmitDeposit: () => void;
  onBookAnother: () => void;
}

export function BookingConfirmationCard({
  bookedResult,
  catalog,
  selectedServiceName,
  activeStoreTz,
  priCur,
  secCur,
  rate,
  bizWaDigits,
  payMethod,
  onPayMethodChange,
  payCurrency,
  onPayCurrencyChange,
  payRef,
  onPayRefChange,
  payProofUrl,
  uploadingProof,
  onUploadProof,
  submittingPay,
  onSubmitDeposit,
  onBookAnother,
}: BookingConfirmationCardProps) {
  return (
    <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-5">
      <div className="flex items-start gap-3">
        <CheckCircle2 className="w-7 h-7 text-emerald-600 shrink-0 mt-0.5" />
        <div>
          <p className="text-xs font-mono font-bold text-emerald-600">
            {bookedResult.booking.booking_code}
          </p>
          <h2 className="text-xl font-black">
            {bookedResult.booking.status === 'HOLD'
              ? 'Cupo apartado — Completa tu abono para confirmar'
              : bookedResult.booking.status === 'PENDING_DEPOSIT'
              ? 'Comprobante enviado — Pendiente por verificación'
              : '¡Tu cita está confirmada!'}
          </h2>
          <p className="text-sm text-stone-500 mt-1">
            Recuerda que puedes consultar o gestionar tu cita en cualquier momento con tu{' '}
            <strong>cédula y últimos 4 dígitos de celular</strong>.
          </p>
        </div>
      </div>

      {bookedResult.booking.status === 'HOLD' && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-amber-800 dark:text-amber-200">
              Abono requerido: {Number(bookedResult.booking.deposit_required_primary).toFixed(2)} {priCur}
              {rate > 0 && secCur !== priCur && (
                <>
                  {' '}
                  ({(Number(bookedResult.booking.deposit_required_primary) * rate).toFixed(2)} {secCur})
                </>
              )}
            </span>
            {bookedResult.booking.hold_expires_at && (
              <span className="text-xs font-mono text-amber-700 dark:text-amber-300">
                Vence:{' '}
                {new Date(bookedResult.booking.hold_expires_at).toLocaleTimeString('es-ES', {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: resolveSafeTimeZone(bookedResult.timezone || activeStoreTz),
                })}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              aria-label="Método de pago"
              value={payMethod}
              onChange={(e) => onPayMethodChange(e.target.value)}
              className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-base sm:text-xs"
            >
              {(catalog.payment_methods || []).map((pm) => (
                <option key={pm.code} value={pm.code}>
                  {pm.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Moneda del abono"
              value={payCurrency}
              onChange={(e) => onPayCurrencyChange(e.target.value)}
              className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-base sm:text-xs"
            >
              <option value={priCur}>{priCur}</option>
              {secCur !== priCur && <option value={secCur}>{secCur}</option>}
            </select>
            <input
              type="text"
              placeholder="N° de referencia bancaria"
              value={payRef}
              onChange={(e) => onPayRefChange(e.target.value)}
              className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-base sm:text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-stone-300 dark:border-zinc-700 text-xs font-bold cursor-pointer hover:bg-stone-50 dark:hover:bg-zinc-800">
              {uploadingProof ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              {payProofUrl ? 'Comprobante cargado ✓' : 'Subir captura de pago (opcional)'}
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadProof(f);
                }}
              />
            </label>
            <button
              type="button"
              disabled={submittingPay || payRef.trim().length < 4}
              onClick={onSubmitDeposit}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              {submittingPay && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Enviar Comprobante
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 pt-2">
        <a
          href={bookedResult.ics_url}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold"
        >
          <Download className="w-4 h-4" /> Guardar en mi Calendario (.ics)
        </a>
        {bizWaDigits.length >= 7 && (
          <a
            href={`https://wa.me/${bizWaDigits}?text=${encodeURIComponent(
              `Hola, acabo de agendar mi cita ${bookedResult.booking.booking_code} (${selectedServiceName || ''}).`
            )}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold"
          >
            <MessageCircle className="w-4 h-4" /> Escribir por WhatsApp
          </a>
        )}
        <button
          type="button"
          onClick={onBookAnother}
          className="px-4 py-2.5 rounded-xl text-xs font-bold text-stone-600 dark:text-zinc-300"
        >
          Agendar otra cita
        </button>
      </div>
    </div>
  );
}
