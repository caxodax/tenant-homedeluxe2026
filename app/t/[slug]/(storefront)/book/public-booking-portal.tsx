'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { generateIdempotencyKey } from '@/lib/idempotency';
import { CalendarClock, Clock, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  normalizeDigits,
  type ApptBookingDTO,
  type ApptPublicCatalogDTO,
  type ApptSlotDTO,
} from '@/lib/plugins/appointments-booking';
import { formatIsoDateInTimeZone, resolveSafeTimeZone } from '@/lib/reports/date-range';

const BookingConfirmationCard = dynamic(
  () => import('./booking-confirmation-card').then((m) => m.BookingConfirmationCard),
  { ssr: false }
);
const BookingLookupTab = dynamic(
  () => import('./booking-lookup-tab').then((m) => m.BookingLookupTab),
  { ssr: false }
);

interface PublicBookingPortalProps {
  slug: string;
  initialTab?: 'book' | 'lookup';
  initialSpecialtySlug?: string;
  initialServiceSlug?: string;
  initialStoreId?: string;
  proofUploadToken?: string;
}

export function PublicBookingPortal({
  slug,
  initialTab = 'book',
  initialSpecialtySlug,
  initialServiceSlug,
  initialStoreId,
  proofUploadToken,
}: PublicBookingPortalProps) {
  const [tab, setTab] = useState<'book' | 'lookup'>(initialTab);
  const [catalog, setCatalog] = useState<ApptPublicCatalogDTO | null>(null);
  const [loading, setLoading] = useState(true);

  // Booking wizard state
  const [storeId, setStoreId] = useState(initialStoreId || '');
  const [specialtyId, setSpecialtyId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [resourceId, setResourceId] = useState('');
  const [dateStr, setDateStr] = useState(() =>
    formatIsoDateInTimeZone(new Date(Date.now() + 86400_000))
  );
  // Result + Pay-to-book state
  const [bookedResult, setBookedResult] = useState<{
    booking: ApptBookingDTO;
    timezone: string;
    ics_url: string;
  } | null>(null);
  const activeStoreTz = useMemo(() => {
    const selectedStore =
      (catalog?.stores || []).find((st) => st.id === storeId) || catalog?.stores?.[0];
    return resolveSafeTimeZone(
      (selectedStore as { timezone?: string } | undefined)?.timezone || bookedResult?.timezone
    );
  }, [catalog?.stores, storeId, bookedResult?.timezone]);
  const [slots, setSlots] = useState<ApptSlotDTO[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<ApptSlotDTO | null>(null);
  const [selectedSlotResId, setSelectedSlotResId] = useState('');

  // Customer info + triage
  const [customerName, setCustomerName] = useState('');
  const [customerIdNumber, setCustomerIdNumber] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const bookIdempotencyKeyRef = useRef<string | null>(null);

  const [payMethod, setPayMethod] = useState('');
  const [payCurrency, setPayCurrency] = useState('USD');
  const [payRef, setPayRef] = useState('');
  const [payProofUrl, setPayProofUrl] = useState<string | null>(null);
  const [payProofHash, setPayProofHash] = useState<string | null>(null);
  const [payProofReceipt, setPayProofReceipt] = useState<string | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [submittingPay, setSubmittingPay] = useState(false);

  // Lookup state
  const [lookupCedula, setLookupCedula] = useState('');
  const [lookupPhone4, setLookupPhone4] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResults, setLookupResults] = useState<ApptBookingDTO[] | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/appointments/catalog`, { cache: 'no-store' });
      const json = (await res.json()) as ApptPublicCatalogDTO & { error?: string };
      if (!res.ok) throw new Error(json.error || 'No se pudo cargar la agenda');
      setCatalog(json);
      setStoreId((prev) => prev || json.stores?.[0]?.id || '');

      let initSpec = '';
      if (initialSpecialtySlug) {
        initSpec = json.specialties?.find((s) => s.slug === initialSpecialtySlug)?.id || '';
      }
      if (!initSpec && initialServiceSlug) {
        const svc = json.services?.find((sv) => sv.slug === initialServiceSlug);
        if (svc) initSpec = svc.specialty_id;
      }
      const chosenSpec = initSpec || json.specialties?.[0]?.id || '';
      setSpecialtyId(chosenSpec);

      if (initialServiceSlug) {
        const svc = json.services?.find((sv) => sv.slug === initialServiceSlug);
        if (svc) setServiceId(svc.id);
      } else {
        const firstSvc = json.services?.find((sv) => sv.specialty_id === chosenSpec);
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
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadCatalog();
    });
    return () => {
      active = false;
    };
  }, [loadCatalog]);

  const filteredServices = useMemo(() => {
    if (!catalog?.services) return [];
    if (!specialtyId) return catalog.services;
    return catalog.services.filter((sv) => sv.specialty_id === specialtyId);
  }, [catalog, specialtyId]);

  const selectedService = useMemo(
    () => (catalog?.services || []).find((sv) => sv.id === serviceId) || null,
    [catalog, serviceId]
  );

  const eligibleResources = useMemo(() => {
    if (!catalog?.resources || !serviceId) return [];
    return catalog.resources.filter((r) =>
      (catalog.resource_services || []).some((rs) => rs.resource_id === r.id && rs.service_id === serviceId)
    );
  }, [catalog, serviceId]);

  const serviceQuestions = useMemo(() => {
    if (!catalog?.questions) return [];
    return catalog.questions.filter(
      (q) =>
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

      const res = await fetch(`/api/tenant/${slug}/appointments/slots?${qs}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error consultando horarios');
      setSlots(json.slots || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error consultando disponibilidad');
    } finally {
      setLoadingSlots(false);
    }
  }, [slug, storeId, serviceId, dateStr, resourceId]);

  useEffect(() => {
    bookIdempotencyKeyRef.current = null;
  }, [storeId, serviceId, selectedSlot?.starts_at]);

  useEffect(() => {
    if (tab !== 'book' || !storeId || !serviceId || !dateStr || bookedResult) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void fetchSlots();
    });
    return () => {
      active = false;
    };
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
      const idempotencyKey =
        bookIdempotencyKeyRef.current ??
        (bookIdempotencyKeyRef.current = generateIdempotencyKey());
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
          idempotency_key: idempotencyKey,
        }),
      });
      if (res.ok || res.status < 500) {
        bookIdempotencyKeyRef.current = null;
      }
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
      const activeProofToken = proofUploadToken || catalog?.proof_upload_token || '';
      if (activeProofToken) {
        fd.append('proofToken', activeProofToken);
      }
      const res = await fetch('/api/media/upload', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error subiendo comprobante');
      setPayProofUrl(json.url);
      setPayProofHash(json.file_hash || null);
      setPayProofReceipt(json.proof_receipt || null);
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
          phone_last4: normalizeDigits(customerPhone).slice(-4),
          payment_kind: 'DEPOSIT',
          method: payMethod,
          currency: payCurrency,
          amount_original: amtOriginal,
          exchange_rate_applied: rate,
          reference_number: payRef,
          proof_file_hash: payProofHash,
          proof_r2_key: payProofUrl,
          proof_receipt: payProofReceipt,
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
  const bizWaDigits = normalizeDigits(catalog.settings?.whatsapp_number);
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
        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('book')}
            className={`min-h-11 sm:min-h-9 px-4 py-2 rounded-xl text-xs font-bold border transition ${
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
            className={`min-h-11 sm:min-h-9 px-4 py-2 rounded-xl text-xs font-bold border transition ${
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
            <BookingConfirmationCard
              bookedResult={bookedResult}
              catalog={catalog}
              selectedServiceName={selectedService?.name}
              activeStoreTz={activeStoreTz}
              priCur={priCur}
              secCur={secCur}
              rate={rate}
              bizWaDigits={bizWaDigits}
              payMethod={payMethod}
              onPayMethodChange={setPayMethod}
              payCurrency={payCurrency}
              onPayCurrencyChange={setPayCurrency}
              payRef={payRef}
              onPayRefChange={setPayRef}
              payProofUrl={payProofUrl}
              uploadingProof={uploadingProof}
              onUploadProof={(f) => void handleUploadProof(f)}
              submittingPay={submittingPay}
              onSubmitDeposit={handleSubmitDeposit}
              onBookAnother={() => {
                setBookedResult(null);
                setSelectedSlot(null);
                setPayRef('');
                setPayProofUrl(null);
                setPayProofHash(null);
                setPayProofReceipt(null);
              }}
            />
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
                        className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm mt-1"
                      >
                        {catalog.stores.map((st) => (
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
                        const firstSvc = (catalog.services || []).find((sv) => sv.specialty_id === spId);
                        setServiceId(firstSvc?.id || '');
                        setResourceId('');
                      }}
                      className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm mt-1"
                    >
                      {(catalog.specialties || []).map((sp) => (
                        <option key={sp.id} value={sp.id}>{sp.name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {filteredServices.map((sv) => {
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
                      className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm mt-1"
                    >
                      <option value="">Primero disponible</option>
                      {eligibleResources.map((r) => (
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
                      min={formatIsoDateInTimeZone(new Date(), activeStoreTz)}
                      value={dateStr}
                      onChange={(e) => setDateStr(e.target.value)}
                      className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm mt-1"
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
                    <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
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
                            className={`min-h-11 py-2 px-2 rounded-xl text-xs font-mono font-bold border transition ${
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

                    {selectedSlot && (selectedSlot.resources?.length ?? 0) > 1 && !resourceId && (
                      <select
                        value={selectedSlotResId}
                        onChange={(e) => setSelectedSlotResId(e.target.value)}
                        className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-xs"
                      >
                        {(selectedSlot.resources ?? []).map((r) => (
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
                    className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
                  />
                  <input
                    type="text"
                    placeholder="Documento de Identidad *"
                    value={customerIdNumber}
                    onChange={(e) => setCustomerIdNumber(e.target.value)}
                    className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
                  />
                  <input
                    type="tel"
                    inputMode="tel"
                    placeholder="Teléfono / WhatsApp *"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
                  />
                  <input
                    type="email"
                    placeholder="Correo electrónico (opcional)"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
                  />
                </div>

                {serviceQuestions.length > 0 && (
                  <div className="space-y-2 border-t border-stone-100 dark:border-zinc-800 pt-3">
                    {serviceQuestions.map((q) => (
                      <div key={q.id}>
                        <label className="text-xs font-semibold">
                          {q.question_text} {q.is_required ? '*' : ''}
                        </label>
                        <input
                          type="text"
                          value={answers[q.id] || ''}
                          onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
                          className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-xs mt-1"
                        />
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  disabled={submitting || !selectedSlot || !customerName.trim() || !customerIdNumber.trim() || !customerPhone.trim()}
                  onClick={handleBookSubmit}
                  className="w-full min-h-11 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-black inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {selectedService?.deposit_mode === 'NONE' ? 'Confirmar mi Cita' : 'Apartar Horario y Reportar Abono'}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {tab === 'lookup' && (
        <BookingLookupTab
          lookupCedula={lookupCedula}
          onLookupCedulaChange={setLookupCedula}
          lookupPhone4={lookupPhone4}
          onLookupPhone4Change={setLookupPhone4}
          lookupLoading={lookupLoading}
          lookupResults={lookupResults}
          onLookupSubmit={handleLookup}
          onPublicCancel={(id) => void handlePublicCancel(id)}
        />
      )}
    </div>
  );
}
