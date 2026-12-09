'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  MapPin,
  MessageCircle,
  Search,
  Upload,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { APPOINTMENT_STATUS_META, normalizePhoneDigits } from '@/lib/plugins/appointments-booking';

interface PublicBookingPortalProps {
  slug: string;
  initialTab?: 'book' | 'lookup';
  initialSpecialtySlug?: string;
  initialServiceSlug?: string;
  initialStoreId?: string;
}

export function PublicBookingPortal({
  slug,
  initialTab = 'book',
  initialSpecialtySlug,
  initialServiceSlug,
  initialStoreId,
}: PublicBookingPortalProps) {
  const [tab, setTab] = useState<'book' | 'lookup'>(initialTab);
  const [catalog, setCatalog] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Booking wizard state
  const [storeId, setStoreId] = useState(initialStoreId || '');
  const [specialtyId, setSpecialtyId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [resourceId, setResourceId] = useState('');
  const [dateStr, setDateStr] = useState(() => {
    const d = new Date(Date.now() + 86400_000);
    return d.toISOString().slice(0, 10);
  });
  const [slots, setSlots] = useState<any[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<any>(null);
  const [selectedSlotResId, setSelectedSlotResId] = useState('');

  // Customer info + triage
  const [customerName, setCustomerName] = useState('');
  const [customerIdNumber, setCustomerIdNumber] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  // Result + Pay-to-book state
  const [bookedResult, setBookedResult] = useState<{
    booking: any;
    timezone: string;
    ics_url: string;
  } | null>(null);
  const [payMethod, setPayMethod] = useState('');
  const [payCurrency, setPayCurrency] = useState('USD');
  const [payRef, setPayRef] = useState('');
  const [payProofUrl, setPayProofUrl] = useState<string | null>(null);
  const [payProofHash, setPayProofHash] = useState<string | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [submittingPay, setSubmittingPay] = useState(false);

  // Lookup state
  const [lookupCedula, setLookupCedula] = useState('');
  const [lookupPhone4, setLookupPhone4] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResults, setLookupResults] = useState<any[] | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/appointments/catalog`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'No se pudo cargar la agenda');
      setCatalog(json);
      setStoreId((prev) => prev || json.stores?.[0]?.id || '');

      let initSpec = '';
      if (initialSpecialtySlug) {
        initSpec = json.specialties?.find((s: any) => s.slug === initialSpecialtySlug)?.id || '';
      }
      if (!initSpec && initialServiceSlug) {
        const svc = json.services?.find((sv: any) => sv.slug === initialServiceSlug);
        if (svc) initSpec = svc.specialty_id;
      }
      const chosenSpec = initSpec || json.specialties?.[0]?.id || '';
      setSpecialtyId(chosenSpec);

      if (initialServiceSlug) {
        const svc = json.services?.find((sv: any) => sv.slug === initialServiceSlug);
        if (svc) setServiceId(svc.id);
      } else {
        const firstSvc = json.services?.find((sv: any) => sv.specialty_id === chosenSpec);
        setServiceId(firstSvc?.id || json.services?.[0]?.id || '');
      }

      setPayMethod(json.payment_methods?.[0]?.code || 'PAGO_MOVIL');
      setPayCurrency(json.settings?.primary_currency || 'USD');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error cargando servicios');
    } finally {
      setLoading(false);
    }
  }, [slug, initialSpecialtySlug, initialServiceSlug]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const filteredServices = useMemo(() => {
    if (!catalog?.services) return [];
    if (!specialtyId) return catalog.services;
    return catalog.services.filter((sv: any) => sv.specialty_id === specialtyId);
  }, [catalog, specialtyId]);

  const selectedService = useMemo(
    () => (catalog?.services || []).find((sv: any) => sv.id === serviceId) || null,
    [catalog, serviceId]
  );

  const eligibleResources = useMemo(() => {
    if (!catalog?.resources || !serviceId) return [];
    return catalog.resources.filter((r: any) =>
      (catalog.resource_services || []).some((rs: any) => rs.resource_id === r.id && rs.service_id === serviceId)
    );
  }, [catalog, serviceId]);

  const serviceQuestions = useMemo(() => {
    if (!catalog?.questions) return [];
    return catalog.questions.filter(
      (q: any) =>
        (!q.service_id && !q.specialty_id) ||
        q.service_id === serviceId ||
        (q.specialty_id && q.specialty_id === specialtyId && !q.service_id)
    );
  }, [catalog, serviceId, specialtyId]);

  const fetchSlots = useCallback(async () => {
    if (!storeId || !serviceId || !dateStr) {
      setSlots([]);
      return;
    }
    setLoadingSlots(true);
    setSelectedSlot(null);
    setSelectedSlotResId('');
    try {
      const qs = new URLSearchParams({
        store_id: storeId,
        service_id: serviceId,
        date_from: dateStr,
        date_to: dateStr,
      });
      if (resourceId) qs.set('resource_id', resourceId);
      if (customerIdNumber.trim().length >= 5) qs.set('customer_id_number', customerIdNumber.trim());

      const res = await fetch(`/api/tenant/${slug}/appointments/slots?${qs}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error consultando horarios');
      setSlots(json.slots || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error consultando disponibilidad');
    } finally {
      setLoadingSlots(false);
    }
  }, [slug, storeId, serviceId, dateStr, resourceId, customerIdNumber]);

  useEffect(() => {
    if (tab === 'book' && storeId && serviceId && dateStr && !bookedResult) {
      void fetchSlots();
    }
  }, [tab, storeId, serviceId, dateStr, resourceId, bookedResult, fetchSlots]);

  async function handleBookSubmit() {
    if (!selectedSlot) {
      toast.error('Selecciona una hora disponible');
      return;
    }
    for (const q of serviceQuestions) {
      if (q.is_required && !String(answers[q.id] || '').trim()) {
        toast.error(`Responde la pregunta obligatoria: ${q.question_text}`);
        return;
      }
    }

    setSubmitting(true);
    try {
      const chosenResId =
        selectedSlotResId || resourceId || selectedSlot.resources?.[0]?.resource_id || null;
      const res = await fetch(`/api/tenant/${slug}/appointments/bookings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          store_id: storeId,
          service_id: serviceId,
          primary_resource_id: chosenResId,
          starts_at: selectedSlot.starts_at,
          customer_name: customerName,
          customer_phone: customerPhone,
          customer_id_number: customerIdNumber,
          customer_email: customerEmail || null,
          answers_json: answers,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'No se pudo reservar la cita');
      setBookedResult(json);
      toast.success(
        json.booking?.status === 'HOLD'
          ? 'Horario apartado temporalmente. Reporta tu abono para confirmar.'
          : `Cita confirmada (${json.booking?.booking_code})`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error reservando cita');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUploadProof(file: File) {
    setUploadingProof(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('folder', 'proofs');
      fd.append('tenantSlug', slug);
      const res = await fetch('/api/media/upload', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error subiendo comprobante');
      setPayProofUrl(json.url);
      setPayProofHash(json.file_hash || null);
      toast.success('Comprobante adjuntado');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error subiendo archivo');
    } finally {
      setUploadingProof(false);
    }
  }

  async function handleSubmitDeposit() {
    if (!bookedResult?.booking) return;
    setSubmittingPay(true);
    try {
      const bk = bookedResult.booking;
      const amtBase = Number(bk.deposit_required_primary || bk.service_price_primary || 0);
      const rate = Number(catalog?.settings?.exchange_rate || 1);
      const amtOriginal =
        payCurrency === (catalog?.settings?.primary_currency || 'USD')
          ? amtBase
          : Number((amtBase * rate).toFixed(2));

      const res = await fetch(`/api/tenant/${slug}/appointments/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          booking_id: bk.id,
          customer_id_number: customerIdNumber,
          phone_last4: normalizePhoneDigits(customerPhone).slice(-4),
          payment_kind: 'DEPOSIT',
          method: payMethod,
          currency: payCurrency,
          amount_original: amtOriginal,
          exchange_rate_applied: rate,
          reference_number: payRef,
          proof_file_hash: payProofHash,
          proof_r2_key: payProofUrl,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error enviando comprobante');
      setBookedResult((prev) => prev && { ...prev, booking: json.booking });
      toast.success('Abono enviado. El comercio verificará tu pago y confirmará la cita.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error reportando abono');
    } finally {
      setSubmittingPay(false);
    }
  }

  async function handleLookup(e?: React.FormEvent) {
    e?.preventDefault();
    setLookupLoading(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/appointments/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'LOOKUP',
          id_number: lookupCedula,
          phone_last4: lookupPhone4,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error consultando citas');
      setLookupResults(json.bookings || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error en consulta');
    } finally {
      setLookupLoading(false);
    }
  }

  async function handlePublicCancel(bookingId: string) {
    setLookupLoading(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/appointments/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CANCEL',
          booking_id: bookingId,
          id_number: lookupCedula,
          phone_last4: lookupPhone4,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'No se pudo cancelar la cita');
      toast.success('Cita cancelada');
      await handleLookup();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error cancelando');
      setLookupLoading(false);
    }
  }

  if (loading || !catalog) {
    return (
      <div className="flex items-center justify-center py-20 text-stone-500">
        <Loader2 className="w-6 h-6 animate-spin mr-2" /> Cargando disponibilidad...
      </div>
    );
  }

  const cfg = catalog.config;
  const bizWaDigits = normalizePhoneDigits(catalog.settings?.whatsapp_number);
  const priCur = catalog.settings?.primary_currency || 'USD';
  const secCur = catalog.settings?.secondary_currency || priCur;
  const rate = Number(catalog.settings?.exchange_rate || 0);

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
      {/* Banner / Header */}
      <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
        <div>
          <h1 className="text-2xl font-black tracking-tight flex items-center gap-2">
            <CalendarClock className="w-6 h-6 text-emerald-600" />
            {cfg.public_intro_title}
          </h1>
          <p className="text-sm text-stone-500 dark:text-zinc-400 mt-1">{cfg.public_intro_subtitle}</p>
        </div>
        <div className="flex gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('book')}
            className={`px-4 py-2 rounded-xl text-xs font-bold border transition ${
              tab === 'book'
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-stone-50 dark:bg-zinc-800 border-stone-200 dark:border-zinc-700'
            }`}
          >
            Agendar Cita
          </button>
          <button
            type="button"
            onClick={() => setTab('lookup')}
            className={`px-4 py-2 rounded-xl text-xs font-bold border transition ${
              tab === 'lookup'
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-stone-50 dark:bg-zinc-800 border-stone-200 dark:border-zinc-700'
            }`}
          >
            Consultar mi Cita
          </button>
        </div>
      </div>

      {/* TAB 1: BOOK */}
      {tab === 'book' && (
        <>
          {bookedResult ? (
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-5">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-7 h-7 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-mono font-bold text-emerald-600">{bookedResult.booking.booking_code}</p>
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
                        <> ({(Number(bookedResult.booking.deposit_required_primary) * rate).toFixed(2)} {secCur})</>
                      )}
                    </span>
                    {bookedResult.booking.hold_expires_at && (
                      <span className="text-xs font-mono text-amber-700 dark:text-amber-300">
                        Vence: {new Date(bookedResult.booking.hold_expires_at).toLocaleTimeString()}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={payMethod}
                      onChange={(e) => setPayMethod(e.target.value)}
                      className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-xs"
                    >
                      {(catalog.payment_methods || []).map((pm: any) => (
                        <option key={pm.code} value={pm.code}>{pm.name}</option>
                      ))}
                    </select>
                    <select
                      value={payCurrency}
                      onChange={(e) => setPayCurrency(e.target.value)}
                      className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-xs"
                    >
                      <option value={priCur}>{priCur}</option>
                      {secCur !== priCur && <option value={secCur}>{secCur}</option>}
                    </select>
                    <input
                      type="text"
                      placeholder="N° de referencia bancaria"
                      value={payRef}
                      onChange={(e) => setPayRef(e.target.value)}
                      className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-stone-300 dark:border-zinc-700 text-xs font-bold cursor-pointer hover:bg-stone-50 dark:hover:bg-zinc-800">
                      {uploadingProof ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                      {payProofUrl ? 'Comprobante cargado ✓' : 'Subir captura de pago (opcional)'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadProof(f);
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={submittingPay || payRef.trim().length < 4}
                      onClick={handleSubmitDeposit}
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
                      `Hola, acabo de agendar mi cita ${bookedResult.booking.booking_code} (${selectedService?.name || ''}).`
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
                  onClick={() => {
                    setBookedResult(null);
                    setSelectedSlot(null);
                    setPayRef('');
                    setPayProofUrl(null);
                    setPayProofHash(null);
                  }}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-stone-600 dark:text-zinc-300"
                >
                  Agendar otra cita
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Step 1: Store, Specialty & Service */}
              <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
                <h2 className="font-bold text-sm">1. Elige el Servicio</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {catalog.stores?.length > 1 && (
                    <div>
                      <label className="text-[11px] font-bold text-stone-500">Sucursal / Sede</label>
                      <select
                        value={storeId}
                        onChange={(e) => setStoreId(e.target.value)}
                        className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm mt-1"
                      >
                        {catalog.stores.map((st: any) => (
                          <option key={st.id} value={st.id}>{st.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div>
                    <label className="text-[11px] font-bold text-stone-500">{cfg.specialty_label}</label>
                    <select
                      value={specialtyId}
                      onChange={(e) => {
                        const spId = e.target.value;
                        setSpecialtyId(spId);
                        const firstSvc = (catalog.services || []).find((sv: any) => sv.specialty_id === spId);
                        setServiceId(firstSvc?.id || '');
                        setResourceId('');
                      }}
                      className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm mt-1"
                    >
                      {(catalog.specialties || []).map((sp: any) => (
                        <option key={sp.id} value={sp.id}>{sp.name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {filteredServices.map((sv: any) => {
                    const active = sv.id === serviceId;
                    const pricePri = Number(sv.price_primary);
                    return (
                      <button
                        key={sv.id}
                        type="button"
                        onClick={() => { setServiceId(sv.id); setResourceId(''); }}
                        className={`text-left p-4 rounded-2xl border transition ${
                          active
                            ? 'border-emerald-600 bg-emerald-500/5 ring-1 ring-emerald-600'
                            : 'border-stone-200 dark:border-zinc-800 hover:border-stone-300'
                        }`}
                      >
                        <div className="flex justify-between items-start gap-2">
                          <span className="font-bold text-sm">{sv.name}</span>
                          <span className="font-mono font-black text-sm text-emerald-600">
                            {pricePri > 0 ? `${pricePri.toFixed(2)} ${priCur}` : 'Gratis'}
                          </span>
                        </div>
                        <p className="text-xs text-stone-500 mt-1 flex items-center gap-2">
                          <Clock className="w-3.5 h-3.5" /> {sv.duration_minutes} min
                          {sv.deposit_mode !== 'NONE' && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                              Requiere abono ({sv.deposit_mode === 'PERCENT' ? `${sv.deposit_value}%` : `${sv.deposit_value} ${priCur}`})
                            </span>
                          )}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2: Specialist & Slot */}
              <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
                <h2 className="font-bold text-sm">2. {cfg.specialist_label} y Horario Disponible</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-stone-500">{cfg.specialist_label}</label>
                    <select
                      value={resourceId}
                      onChange={(e) => setResourceId(e.target.value)}
                      className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm mt-1"
                    >
                      <option value="">Primero disponible</option>
                      {eligibleResources.map((r: any) => (
                        <option key={r.id} value={r.id}>
                          {r.display_name}{r.title_or_role ? ` — ${r.title_or_role}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-stone-500">Fecha</label>
                    <input
                      type="date"
                      min={new Date().toISOString().slice(0, 10)}
                      value={dateStr}
                      onChange={(e) => setDateStr(e.target.value)}
                      className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm mt-1"
                    />
                  </div>
                </div>

                {loadingSlots ? (
                  <div className="py-6 text-center text-xs text-stone-500">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-1.5" /> Buscando horarios libres...
                  </div>
                ) : slots.length === 0 ? (
                  <div className="py-6 text-center text-xs text-stone-500 border border-dashed border-stone-200 dark:border-zinc-800 rounded-xl">
                    No hay horarios disponibles para esta fecha. Prueba otro día.
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                      {slots.map((sl) => {
                        const isSel = selectedSlot?.starts_at === sl.starts_at;
                        return (
                          <button
                            key={sl.starts_at}
                            type="button"
                            onClick={() => {
                              setSelectedSlot(sl);
                              setSelectedSlotResId(sl.resources?.[0]?.resource_id || '');
                            }}
                            className={`py-2 px-2 rounded-xl text-xs font-mono font-bold border transition ${
                              isSel
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-stone-50 dark:bg-zinc-800/70 border-stone-200 dark:border-zinc-700 hover:border-emerald-500'
                            }`}
                          >
                            {sl.local_time}
                          </button>
                        );
                      })}
                    </div>

                    {selectedSlot && selectedSlot.resources?.length > 1 && !resourceId && (
                      <select
                        value={selectedSlotResId}
                        onChange={(e) => setSelectedSlotResId(e.target.value)}
                        className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-xs"
                      >
                        {selectedSlot.resources.map((r: any) => (
                          <option key={r.resource_id} value={r.resource_id}>{r.display_name}</option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
              </div>

              {/* Step 3: Customer Info */}
              <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
                <h2 className="font-bold text-sm">3. Tus Datos para Confirmar</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    placeholder="Nombre y Apellido *"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    placeholder="Cédula o Documento de Identidad *"
                    value={customerIdNumber}
                    onChange={(e) => setCustomerIdNumber(e.target.value)}
                    className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
                  />
                  <input
                    type="tel"
                    placeholder="Celular WhatsApp (ej. 04141234567) *"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
                  />
                  <input
                    type="email"
                    placeholder="Correo electrónico (opcional)"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
                  />
                </div>

                {serviceQuestions.length > 0 && (
                  <div className="space-y-2 border-t border-stone-100 dark:border-zinc-800 pt-3">
                    {serviceQuestions.map((q: any) => (
                      <div key={q.id}>
                        <label className="text-xs font-semibold">
                          {q.question_text} {q.is_required ? '*' : ''}
                        </label>
                        <input
                          type="text"
                          value={answers[q.id] || ''}
                          onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
                          className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-xs mt-1"
                        />
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  disabled={submitting || !selectedSlot || !customerName.trim() || !customerIdNumber.trim() || !customerPhone.trim()}
                  onClick={handleBookSubmit}
                  className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-black inline-flex items-center justify-center gap-2"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {selectedService?.deposit_mode === 'NONE' ? 'Confirmar mi Cita' : 'Apartar Horario y Reportar Abono'}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* TAB 2: LOOKUP BY CEDULA + LAST 4 PHONE DIGITS */}
      {tab === 'lookup' && (
        <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-5">
          <form onSubmit={handleLookup} className="space-y-3">
            <h2 className="font-bold text-base">Consulta o Gestiona tu Cita</h2>
            <p className="text-xs text-stone-500">
              Por privacidad, ingresa tu cédula completa y los últimos 4 dígitos de tu celular registrado.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                placeholder="Cédula (ej. V-12345678)"
                value={lookupCedula}
                onChange={(e) => setLookupCedula(e.target.value)}
                className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2.5 text-sm"
              />
              <input
                type="text"
                maxLength={4}
                placeholder="Últimos 4 dígitos celular (ej. 4567)"
                value={lookupPhone4}
                onChange={(e) => setLookupPhone4(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2.5 text-sm"
              />
              <button
                type="submit"
                disabled={lookupLoading || lookupCedula.trim().length < 5 || lookupPhone4.length !== 4}
                className="rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 py-2.5"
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
                  No encontramos citas recientes con esa cédula y últimos 4 dígitos.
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
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold"
                          >
                            <Download className="w-3.5 h-3.5" /> .ics
                          </a>
                        )}
                        {b.can_cancel && (
                          <button
                            type="button"
                            disabled={lookupLoading}
                            onClick={() => handlePublicCancel(b.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-rose-600 border border-rose-500/30 text-xs font-bold"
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
      )}
    </div>
  );
}
