'use client';

import { useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';

export function NewBookingModal({
  slug,
  catalog,
  canOverride,
  onClose,
  onSuccess,
}: {
  slug: string;
  catalog: any;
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

  const eligibleResources = (catalog.resources || []).filter((r: any) =>
    (catalog.resource_services || []).some((rs: any) => rs.resource_id === r.id && rs.service_id === serviceId)
  );

  async function handleSubmit() {
    setSubmitting(true);
    try {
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
      };
      const res = await fetch(`/api/admin/${slug}/appointments/bookings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error creando cita');
      toast.success(`Cita ${json.booking?.booking_code || ''} registrada`);
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-2xl w-full max-w-lg p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-base">Nueva Cita / Walk-In</h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-zinc-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <select
            value={source}
            onChange={(e) => setSource(e.target.value as 'ADMIN_DESK' | 'WALK_IN')}
            className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
          >
            <option value="ADMIN_DESK">Cita Programada (Recepción)</option>
            <option value="WALK_IN">Walk-In (Llegó sin cita)</option>
          </select>
          <select
            value={storeId}
            onChange={(e) => setStoreId(e.target.value)}
            className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
          >
            {(catalog.stores || []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <select
            value={serviceId}
            onChange={(e) => { setServiceId(e.target.value); setResourceId(''); }}
            className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
          >
            {(catalog.services || []).map((sv: any) => (
              <option key={sv.id} value={sv.id}>{sv.name} ({sv.duration_minutes}m)</option>
            ))}
          </select>
          <select
            value={resourceId}
            onChange={(e) => setResourceId(e.target.value)}
            className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
          >
            <option value="">Asignación automática</option>
            {eligibleResources.map((r: any) => <option key={r.id} value={r.id}>{r.display_name}</option>)}
          </select>
        </div>

        {source === 'ADMIN_DESK' && (
          <input
            type="datetime-local"
            value={startsAtLocal}
            onChange={(e) => setStartsAtLocal(e.target.value)}
            className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
          />
        )}

        <div className="grid grid-cols-3 gap-2">
          <input
            type="text"
            placeholder="Nombre completo"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            className="col-span-3 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
          />
          <input
            type="text"
            placeholder="Cédula / ID"
            value={customerIdNumber}
            onChange={(e) => setCustomerIdNumber(e.target.value)}
            className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
          />
          <input
            type="text"
            placeholder="Celular WhatsApp"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            className="col-span-2 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
          />
        </div>

        <label className="flex items-center gap-2 text-xs cursor-pointer">
          <input type="checkbox" checked={ignoreSchedule} onChange={(e) => setIgnoreSchedule(e.target.checked)} className="accent-emerald-600" />
          Permitir fuera de horario regular (sobre-cupo / urgencia)
        </label>

        {canOverride && (
          <div className="space-y-2 border-t border-stone-100 dark:border-zinc-800 pt-2">
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={allowSpecOverride} onChange={(e) => setAllowSpecOverride(e.target.checked)} className="accent-emerald-600" />
              Excepción: permitir 2ª cita activa en misma especialidad (ej. hijo/representado)
            </label>
            {allowSpecOverride && (
              <input
                type="text"
                placeholder="Motivo obligatorio de excepción..."
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-xs"
              />
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-bold border border-stone-200 dark:border-zinc-700">
            Cancelar
          </button>
          <button
            type="button"
            disabled={submitting || !customerName.trim() || !customerPhone.trim() || !customerIdNumber.trim()}
            onClick={handleSubmit}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Registrar Cita
          </button>
        </div>
      </div>
    </div>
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
  booking: any;
  catalog: any;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const balanceDue = Math.max(0, Number(booking.service_price_primary) - Number(booking.total_paid_primary));
  const [accountId, setAccountId] = useState(catalog.payment_accounts?.[0]?.id || '');
  const [method, setMethod] = useState(catalog.payment_methods?.[0]?.code || 'CASH');
  const [currency, setCurrency] = useState(catalog.settings?.primary_currency || 'USD');
  const [amount, setAmount] = useState(balanceDue > 0 ? balanceDue : Number(booking.deposit_required_primary || 0));
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);

  const pendingPayments = (booking.payments || []).filter((p: any) => p.status === 'PENDING');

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
      const json = await res.json();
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
      const json = await res.json();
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
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-2xl w-full max-w-lg p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-base">Cobros & Abonos — {booking.booking_code}</h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-zinc-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs bg-stone-50 dark:bg-zinc-800/60 rounded-xl p-3 flex justify-between">
          <span>Precio: <strong>{Number(booking.service_price_primary).toFixed(2)}</strong></span>
          <span>Pagado: <strong>{Number(booking.total_paid_primary).toFixed(2)}</strong></span>
          <span>Saldo: <strong className="text-emerald-600">{balanceDue.toFixed(2)}</strong></span>
        </div>

        {pendingPayments.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase text-amber-600">Comprobantes por Verificar</p>
            {pendingPayments.map((py: any) => (
              <div key={py.id} className="border border-amber-500/30 rounded-xl p-3 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span>{py.method} · Ref: <strong>{py.reference_number || 'N/A'}</strong></span>
                  <strong>{Number(py.amount_original).toFixed(2)} {py.currency}</strong>
                </div>
                {py.proof_r2_key && (
                  <a
                    href={py.proof_r2_key.startsWith('/') ? py.proof_r2_key : `/api/media/${py.proof_r2_key}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-emerald-600 underline inline-block"
                  >
                    Ver capture adjunto
                  </a>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => verifyPayment(py.id, 'VERIFY')}
                    className="flex-1 py-1.5 rounded-lg bg-emerald-600 text-white font-bold inline-flex items-center justify-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" /> Aprobar
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => verifyPayment(py.id, 'REJECT')}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold"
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
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-xs"
          >
            <option value="">Sin cuenta de tesorería vinculada</option>
            {(catalog.payment_accounts || []).map((a: any) => (
              <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
            ))}
          </select>
          <div className="grid grid-cols-3 gap-2">
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-2 py-2 text-xs"
            >
              {(catalog.payment_methods || []).map((m: any) => (
                <option key={m.code} value={m.code}>{m.name}</option>
              ))}
            </select>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-2 py-2 text-xs"
            >
              <option value={catalog.settings?.primary_currency || 'USD'}>{catalog.settings?.primary_currency || 'USD'}</option>
              {catalog.settings?.secondary_currency && catalog.settings.secondary_currency !== catalog.settings.primary_currency && (
                <option value={catalog.settings.secondary_currency}>{catalog.settings.secondary_currency}</option>
              )}
            </select>
            <input
              type="number"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
              className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-2 py-2 text-xs"
            />
          </div>
          <input
            type="text"
            placeholder="Referencia (opcional)"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-xs"
          />
          <button
            type="button"
            disabled={busy || amount <= 0}
            onClick={recordDirectPayment}
            className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
          >
            Confirmar Cobro
          </button>
        </div>
      </div>
    </div>
  );
}

export function RescheduleBookingModal({
  slug,
  booking,
  onClose,
  onSuccess,
}: {
  slug: string;
  booking: any;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [startsAtLocal, setStartsAtLocal] = useState(() => {
    const d = new Date(booking.starts_at || Date.now());
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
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
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error reprogramando cita');
      toast.success('Cita reprogramada');
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-base">Reprogramar — {booking.booking_code}</h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-zinc-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <input
          type="datetime-local"
          value={startsAtLocal}
          onChange={(e) => setStartsAtLocal(e.target.value)}
          className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
        />
        <label className="flex items-center gap-2 text-xs cursor-pointer">
          <input type="checkbox" checked={ignoreSchedule} onChange={(e) => setIgnoreSchedule(e.target.checked)} className="accent-emerald-600" />
          Permitir fuera de horario regular
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-bold border border-stone-200 dark:border-zinc-700">
            Cerrar
          </button>
          <button type="button" disabled={busy} onClick={save} className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white">
            Guardar Horario
          </button>
        </div>
      </div>
    </div>
  );
}
