'use client';

import { useRef, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { generateIdempotencyKey } from '@/lib/idempotency';
import { ModalPortal } from '@/components/ui/modal-portal';
import type {
  ApptBookingDTO,
  ApptPaymentAccountDTO,
  ApptPaymentMethodDTO,
  ApptResourceDTO,
  ApptResourceServiceDTO,
  ApptServiceDTO,
  ApptSettingsSummaryDTO,
  ApptStoreDTO,
} from '@/lib/plugins/appointments-booking';

interface ModalCatalog {
  stores?: ApptStoreDTO[];
  services?: ApptServiceDTO[];
  resources?: ApptResourceDTO[];
  resource_services?: ApptResourceServiceDTO[];
  payment_accounts?: ApptPaymentAccountDTO[];
  payment_methods?: ApptPaymentMethodDTO[];
  settings?: ApptSettingsSummaryDTO;
}

export function NewBookingModal({
  slug,
  catalog,
  canOverride,
  onClose,
  onSuccess,
}: {
  slug: string;
  catalog: ModalCatalog;
  canOverride: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [storeId, setStoreId] = useState(catalog.stores?.[0]?.id || '');
  const [serviceId, setServiceId] = useState(catalog.services?.[0]?.id || '');
  const [resourceId, setResourceId] = useState('');
  const [source, setSource] = useState<'ADMIN_DESK' | 'WALK_IN'>('ADMIN_DESK');
  const [startsAtLocal, setStartsAtLocal] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerIdNumber, setCustomerIdNumber] = useState('');
  const [ignoreSchedule, setIgnoreSchedule] = useState(false);
  const [allowSpecOverride, setAllowSpecOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKeyRef = useRef<string | null>(null);

  const eligibleResources = (catalog.resources || []).filter((r) =>
    (catalog.resource_services || []).some((rs) => rs.resource_id === r.id && rs.service_id === serviceId)
  );

  async function handleSubmit() {
    setSubmitting(true);
    try {
      const idempotencyKey =
        idempotencyKeyRef.current ?? (idempotencyKeyRef.current = generateIdempotencyKey());
      const payload = {
        store_id: storeId,
        service_id: serviceId,
        primary_resource_id: resourceId || null,
        starts_at: source === 'WALK_IN' ? new Date().toISOString() : new Date(startsAtLocal).toISOString(),
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_id_number: customerIdNumber,
        source,
        ignore_schedule: source === 'WALK_IN' ? true : ignoreSchedule,
        allow_specialty_override: canOverride && allowSpecOverride,
        override_reason: canOverride && allowSpecOverride ? overrideReason : null,
        idempotency_key: idempotencyKey,
      };
      const res = await fetch(`/api/admin/${slug}/appointments/bookings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok || res.status < 500) {
        idempotencyKeyRef.current = null;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Error creando cita');
      toast.success(`Cita ${json.booking?.booking_code || ''} registrada`);
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setSubmitting(false);
    }
  }

  const isDirty = Boolean(
    customerName.trim() ||
      customerPhone.trim() ||
      customerIdNumber.trim() ||
      overrideReason.trim() ||
      resourceId ||
      ignoreSchedule ||
      allowSpecOverride
  );

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !submitting && onClose()}
      closeOnBackdropClick={!submitting}
      closeOnEscape={!submitting}
      isDirty={isDirty && !submitting}
    >
      <div className="bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-2xl w-full max-w-lg p-4 sm:p-5 space-y-4 shadow-xl max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold text-base">Nueva Cita / Walk-In</h3>
          <button type="button" onClick={onClose} aria-label="Cerrar nueva cita" className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-zinc-800 shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <select
            aria-label="Modalidad de cita"
            value={source}
            onChange={(e) => setSource(e.target.value as 'ADMIN_DESK' | 'WALK_IN')}
            className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
          >
            <option value="ADMIN_DESK">Cita Programada (Recepción)</option>
            <option value="WALK_IN">Walk-In (Llegó sin cita)</option>
          </select>
          <select
            aria-label="Sucursal de la cita"
            value={storeId}
            onChange={(e) => setStoreId(e.target.value)}
            className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
          >
            {(catalog.stores || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <select
            aria-label="Servicio de la cita"
            value={serviceId}
            onChange={(e) => { setServiceId(e.target.value); setResourceId(''); }}
            className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
          >
            {(catalog.services || []).map((sv) => (
              <option key={sv.id} value={sv.id}>{sv.name} ({sv.duration_minutes}m)</option>
            ))}
          </select>
          <select
            aria-label="Especialista o recurso"
            value={resourceId}
            onChange={(e) => setResourceId(e.target.value)}
            className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
          >
            <option value="">Asignación automática</option>
            {eligibleResources.map((r) => <option key={r.id} value={r.id}>{r.display_name}</option>)}
          </select>
        </div>

        {source === 'ADMIN_DESK' && (
          <input
            aria-label="Fecha y hora de inicio"
            type="datetime-local"
            value={startsAtLocal}
            onChange={(e) => setStartsAtLocal(e.target.value)}
            className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input
            aria-label="Nombre completo del cliente"
            type="text"
            placeholder="Nombre completo"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            className="w-full sm:col-span-3 min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
          />
          <input
            aria-label="Documento o identificación"
            type="text"
            placeholder="Documento / ID"
            value={customerIdNumber}
            onChange={(e) => setCustomerIdNumber(e.target.value)}
            className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
          />
          <input
            aria-label="Celular WhatsApp del cliente"
            type="tel"
            inputMode="tel"
            placeholder="Celular WhatsApp"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            className="w-full sm:col-span-2 min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
          />
        </div>

        <label className="min-h-11 sm:min-h-0 flex items-center gap-2 text-xs cursor-pointer">
          <input type="checkbox" checked={ignoreSchedule} onChange={(e) => setIgnoreSchedule(e.target.checked)} className="w-5 h-5 sm:w-4 sm:h-4 accent-emerald-600 shrink-0" />
          Permitir fuera de horario regular (sobre-cupo / urgencia)
        </label>

        {canOverride && (
          <div className="space-y-2 border-t border-stone-100 dark:border-zinc-800 pt-2">
            <label className="min-h-11 sm:min-h-0 flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={allowSpecOverride} onChange={(e) => setAllowSpecOverride(e.target.checked)} className="w-5 h-5 sm:w-4 sm:h-4 accent-emerald-600 shrink-0" />
              Excepción: permitir 2ª cita activa en misma especialidad (ej. hijo/representado)
            </label>
            {allowSpecOverride && (
              <input
                aria-label="Motivo de excepción"
                type="text"
                placeholder="Motivo obligatorio de excepción..."
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-xs"
              />
            )}
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="min-h-11 sm:min-h-0 px-4 py-2 rounded-xl text-xs font-bold border border-stone-200 dark:border-zinc-700">
            Cancelar
          </button>
          <button
            type="button"
            disabled={submitting || !customerName.trim() || !customerPhone.trim() || !customerIdNumber.trim()}
            onClick={handleSubmit}
            className="min-h-11 sm:min-h-0 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Registrar Cita
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}

export function BookingPaymentModal({
  slug,
  booking,
  catalog,
  onClose,
  onSuccess,
}: {
  slug: string;
  booking: ApptBookingDTO;
  catalog: ModalCatalog;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const balanceDue = Math.max(0, Number(booking.service_price_primary) - Number(booking.total_paid_primary));
  const initialAmount = balanceDue > 0 ? balanceDue : Number(booking.deposit_required_primary || 0);
  const [accountId, setAccountId] = useState(catalog.payment_accounts?.[0]?.id || '');
  const [method, setMethod] = useState(catalog.payment_methods?.[0]?.code || 'CASH');
  const [currency, setCurrency] = useState(catalog.settings?.primary_currency || 'USD');
  const [amount, setAmount] = useState(initialAmount);
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);

  const pendingPayments = (booking.payments || []).filter((p) => p.status === 'PENDING');
  const isDirty = Boolean(reference.trim() || amount !== initialAmount);

  async function verifyPayment(paymentId: string, decision: 'VERIFY' | 'REJECT') {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/${slug}/appointments/payments`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payment_id: paymentId,
          decision,
          payment_account_id: accountId || null,
          reason: decision === 'REJECT' ? 'Comprobante no conciliado' : null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Error verificando abono');
      toast.success(decision === 'VERIFY' ? 'Abono aprobado' : 'Abono rechazado');
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  async function recordDirectPayment() {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/${slug}/appointments/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          booking_id: booking.id,
          payment_kind: amount >= balanceDue ? 'FULL' : 'DEPOSIT',
          method,
          currency,
          amount_original: amount,
          reference_number: reference || null,
          payment_account_id: accountId || null,
          verify_immediately: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Error registrando pago');
      toast.success('Cobro registrado');
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !busy && onClose()}
      closeOnBackdropClick={!busy}
      closeOnEscape={!busy}
      isDirty={isDirty && !busy}
    >
      <div className="bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-2xl w-full max-w-lg p-4 sm:p-5 space-y-4 shadow-xl max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold text-base">Cobros & Abonos — {booking.booking_code}</h3>
          <button type="button" onClick={onClose} aria-label="Cerrar cobros y abonos" className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-zinc-800 shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs bg-stone-50 dark:bg-zinc-800/60 rounded-xl p-3 flex flex-wrap justify-between gap-2">
          <span>Precio: <strong>{Number(booking.service_price_primary).toFixed(2)}</strong></span>
          <span>Pagado: <strong>{Number(booking.total_paid_primary).toFixed(2)}</strong></span>
          <span>Saldo: <strong className="text-emerald-600">{balanceDue.toFixed(2)}</strong></span>
        </div>

        {pendingPayments.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase text-amber-600">Comprobantes por Verificar</p>
            {pendingPayments.map((py) => (
              <div key={py.id} className="border border-amber-500/30 rounded-xl p-3 space-y-2 text-xs">
                <div className="flex flex-wrap justify-between gap-1">
                  <span>{py.method} · Ref: <strong>{py.reference_number || 'N/A'}</strong></span>
                  <strong>{Number(py.amount_original).toFixed(2)} {py.currency}</strong>
                </div>
                {py.proof_r2_key && (
                  <a
                    href={py.proof_r2_key.startsWith('/') ? py.proof_r2_key : `/api/media/${py.proof_r2_key}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-emerald-600 underline inline-block py-1"
                  >
                    Ver capture adjunto
                  </a>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => verifyPayment(py.id, 'VERIFY')}
                    className="flex-1 min-h-11 sm:min-h-0 py-1.5 rounded-lg bg-emerald-600 text-white font-bold inline-flex items-center justify-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" /> Aprobar
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => verifyPayment(py.id, 'REJECT')}
                    className="min-h-11 sm:min-h-0 px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold"
                  >
                    Rechazar
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2 border-t border-stone-100 dark:border-zinc-800 pt-3">
          <p className="text-xs font-bold">Registrar Cobro en Mostrador</p>
          <select
            aria-label="Cuenta de tesorería"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-xs"
          >
            <option value="">Sin cuenta de tesorería vinculada</option>
            {(catalog.payment_accounts || []).map((a) => (
              <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
            ))}
          </select>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              aria-label="Método de pago"
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-2 py-2 text-base sm:text-xs"
            >
              {(catalog.payment_methods || []).map((m) => (
                <option key={m.code} value={m.code}>{m.name}</option>
              ))}
            </select>
            <select
              aria-label="Moneda de cobro"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-2 py-2 text-base sm:text-xs"
            >
              <option value={catalog.settings?.primary_currency || 'USD'}>{catalog.settings?.primary_currency || 'USD'}</option>
              {catalog.settings?.secondary_currency && catalog.settings.secondary_currency !== catalog.settings.primary_currency && (
                <option value={catalog.settings.secondary_currency}>{catalog.settings.secondary_currency}</option>
              )}
            </select>
            <input
              aria-label="Monto del cobro"
              type="number"
              inputMode="decimal"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
              className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-2 py-2 text-base sm:text-xs"
            />
          </div>
          <input
            aria-label="Referencia del cobro"
            type="text"
            placeholder="Referencia (opcional)"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-xs"
          />
          <button
            type="button"
            disabled={busy || amount <= 0}
            onClick={recordDirectPayment}
            className="w-full min-h-11 sm:min-h-0 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
          >
            Confirmar Cobro
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}

export function RescheduleBookingModal({
  slug,
  booking,
  onClose,
  onSuccess,
}: {
  slug: string;
  booking: ApptBookingDTO;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [initialStarts] = useState(() => {
    const d = new Date(booking.starts_at || Date.now());
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [startsAtLocal, setStartsAtLocal] = useState(initialStarts);
  const [ignoreSchedule, setIgnoreSchedule] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/${slug}/appointments/bookings/${booking.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'RESCHEDULE',
          starts_at: new Date(startsAtLocal).toISOString(),
          ignore_schedule: ignoreSchedule,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Error reprogramando cita');
      toast.success('Cita reprogramada');
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  const isDirty = startsAtLocal !== initialStarts || ignoreSchedule;

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !busy && onClose()}
      closeOnBackdropClick={!busy}
      closeOnEscape={!busy}
      isDirty={isDirty && !busy}
    >
      <div className="bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-2xl w-full max-w-md p-4 sm:p-5 space-y-4 shadow-xl max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold text-base">Reprogramar — {booking.booking_code}</h3>
          <button type="button" onClick={onClose} aria-label="Cerrar reprogramación" className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-zinc-800 shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
        <input
          aria-label="Nueva fecha y hora de la cita"
          type="datetime-local"
          value={startsAtLocal}
          onChange={(e) => setStartsAtLocal(e.target.value)}
          className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
        />
        <label className="min-h-11 sm:min-h-0 flex items-center gap-2 text-xs cursor-pointer">
          <input type="checkbox" checked={ignoreSchedule} onChange={(e) => setIgnoreSchedule(e.target.checked)} className="w-5 h-5 sm:w-4 sm:h-4 accent-emerald-600 shrink-0" />
          Permitir fuera de horario regular
        </label>
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button type="button" onClick={onClose} className="min-h-11 sm:min-h-0 px-4 py-2 rounded-xl text-xs font-bold border border-stone-200 dark:border-zinc-700">
            Cerrar
          </button>
          <button type="button" disabled={busy} onClick={save} className="min-h-11 sm:min-h-0 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white">
            Guardar Horario
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
