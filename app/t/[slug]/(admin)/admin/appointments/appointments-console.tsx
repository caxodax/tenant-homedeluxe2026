'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { parseEnumParam, useUrlQuerySync } from '@/lib/ui/use-url-query-state';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Download,
  FileCheck2,
  Loader2,
  MessageCircle,
  MoreVertical,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  APPOINTMENT_STATUS_META,
  buildAppointmentWhatsAppUrl,
  normalizeAppointmentsConfig,
  type ApptBookingDTO,
  type ApptPaymentAccountDTO,
  type ApptPaymentMethodDTO,
  type ApptResourceDTO,
  type ApptResourceServiceDTO,
  type ApptServiceDTO,
  type ApptSettingsSummaryDTO,
  type ApptStoreDTO,
} from '@/lib/plugins/appointments-booking';
import { subscribeToTenantAppointments } from '@/lib/realtime/tenant-appointments-channel';
import { formatIsoDateInTimeZone } from '@/lib/reports/date-range';
import {
  ADMIN_STORE_EVENT,
  readClientAdminStoreCookie,
  writeClientAdminStoreCookie,
} from '@/lib/admin/admin-shell-logic';

interface AppointmentBooking extends ApptBookingDTO {
  local_date: string;
  local_time: string;
  store_name: string;
  customer_name: string;
  customer_id_number_raw: string;
  customer_phone: string;
  customer_phone_digits?: string;
  specialty_name: string;
  specialty_color?: string;
  service_name: string;
  primary_resource_name: string;
  service_price_primary: number | string;
  total_paid_primary: number | string;
  invoice_number?: string | null;
  commercial_document_id?: string | null;
  whatsapp_confirmation_sent_at?: string | null;
  [key: string]: unknown;
}

interface AppointmentCatalog {
  config?: Record<string, unknown>;
  stores?: ApptStoreDTO[];
  services?: ApptServiceDTO[];
  resources?: ApptResourceDTO[];
  resource_services?: ApptResourceServiceDTO[];
  payment_accounts?: ApptPaymentAccountDTO[];
  payment_methods?: ApptPaymentMethodDTO[];
  settings?: ApptSettingsSummaryDTO;
  [key: string]: unknown;
}

const NewBookingModal = dynamic(() =>
  import('./appointments-modals').then((m) => m.NewBookingModal)
);
const BookingPaymentModal = dynamic(() =>
  import('./appointments-modals').then((m) => m.BookingPaymentModal)
);
const RescheduleBookingModal = dynamic(() =>
  import('./appointments-modals').then((m) => m.RescheduleBookingModal)
);

export function AppointmentsConsole({
  slug,
  role,
  isSuperAdmin,
  canManageCatalog,
  realtimeChannelName,
}: {
  slug: string;
  role: string;
  isSuperAdmin: boolean;
  canManageCatalog: boolean;
  realtimeChannelName?: string;
}) {
  const searchParams = useSearchParams();
  const [defaultDate, setDefaultDate] = useState(() => formatIsoDateInTimeZone(new Date()));
  const initialQ = searchParams.get('q') ?? '';
  const [bookings, setBookings] = useState<AppointmentBooking[]>([]);
  const [catalog, setCatalog] = useState<AppointmentCatalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [realtimeStatus, setRealtimeStatus] = useState('CONNECTING');
  const [storeFilter, setStoreFilter] = useState(
    () => searchParams.get('store_id') ?? readClientAdminStoreCookie(slug) ?? ''
  );
  const [confirmAction, setConfirmAction] = useState<{
    kind: 'CANCEL' | 'ISSUE_INVOICE';
    booking: AppointmentBooking;
  } | null>(null);
  const [statusFilter, setStatusFilter] = useState(() =>
    parseEnumParam(
      searchParams.get('status'),
      ['ALL', ...Object.keys(APPOINTMENT_STATUS_META)] as [string, ...string[]],
      'ALL'
    )
  );
  const [dateFilter, setDateFilter] = useState(() => {
    const raw = searchParams.get('date');
    if (raw === 'all') return '';
    return raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : defaultDate;
  });
  const [searchQ, setSearchQ] = useState(initialQ);
  const [debouncedSearchQ, setDebouncedSearchQ] = useState(initialQ.trim());
  const [showNewModal, setShowNewModal] = useState(false);
  const [paymentBooking, setPaymentBooking] = useState<AppointmentBooking | null>(null);
  const [reschedBooking, setReschedBooking] = useState<AppointmentBooking | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const canOverride = role !== 'SPECIALIST' || isSuperAdmin;
  const canCollectPayments = role !== 'SPECIALIST' || isSuperAdmin;

  // PERF-03: Debounce de búsqueda para evitar ráfagas por tecla
  useEffect(() => {
    const trimmed = searchQ.trim();
    if (trimmed === debouncedSearchQ) return;
    const t = setTimeout(() => {
      setDebouncedSearchQ(trimmed);
    }, 250);
    return () => clearTimeout(t);
  }, [searchQ, debouncedSearchQ]);

  useUrlQuerySync(
    {
      status: statusFilter,
      date: dateFilter === '' ? 'all' : dateFilter,
      q: debouncedSearchQ,
    },
    { status: 'ALL', date: defaultDate, q: '' }
  );

  // PERF-03: Cargar catálogo una única vez por tenant (desacoplado de filtros y bookings)
  const initialDefaultDateRef = useRef(defaultDate);
  const hasDateParamRef = useRef(Boolean(searchParams.get('date')));

  const loadCatalog = useCallback(async () => {
    if (!slug) return;
    setCatalogError(null);
    try {
      const res = await fetch(`/api/admin/${slug}/appointments/catalog`, { cache: 'no-store' });
      const catJson = (await res.json().catch(() => ({}))) as AppointmentCatalog & { error?: string };
      if (!res.ok) {
        throw new Error(catJson.error || 'No se pudo cargar el catálogo de agenda');
      }
      setCatalog(catJson);
      const firstStoreTz = (catJson.stores?.[0] as { timezone?: string } | undefined)?.timezone;
      if (firstStoreTz) {
        const storeToday = formatIsoDateInTimeZone(new Date(), firstStoreTz);
        setDefaultDate(storeToday);
        if (!hasDateParamRef.current) {
          setDateFilter((prev) => (prev === initialDefaultDateRef.current ? storeToday : prev));
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error cargando catálogo de agenda';
      setCatalogError(msg);
      toast.error(msg);
    }
  }, [slug]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadCatalog();
    }, 0);
    return () => clearTimeout(t);
  }, [loadCatalog]);

  const loadBookings = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (storeFilter && storeFilter !== 'ALL') qs.set('store_id', storeFilter);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (dateFilter) {
        qs.set('date_from', dateFilter);
        qs.set('date_to', dateFilter);
      }
      if (debouncedSearchQ) qs.set('q', debouncedSearchQ);

      const bkRes = await fetch(`/api/admin/${slug}/appointments/bookings?${qs}`, {
        cache: 'no-store',
      });
      const bkJson = await bkRes.json();
      if (!bkRes.ok) throw new Error(bkJson.error || 'Error cargando citas');
      setBookings((bkJson.bookings || []) as AppointmentBooking[]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setLoading(false);
    }
  }, [slug, storeFilter, statusFilter, dateFilter, debouncedSearchQ]);

  const loadBookingsRef = useRef(loadBookings);
  useEffect(() => {
    loadBookingsRef.current = loadBookings;
  }, [loadBookings]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadBookings();
    }, 0);
    return () => clearTimeout(t);
  }, [loadBookings]);

  useEffect(() => {
    if (!slug) return;
    const handleStoreChanged = (ev: Event) => {
      const custom = ev as CustomEvent<{ slug?: string; storeId?: string }>;
      if (custom.detail?.slug === slug.toLowerCase().trim() && custom.detail?.storeId) {
        setStoreFilter(custom.detail.storeId);
      }
    };
    window.addEventListener(ADMIN_STORE_EVENT, handleStoreChanged);
    return () => window.removeEventListener(ADMIN_STORE_EVENT, handleStoreChanged);
  }, [slug]);

  // PERF-03: Suscripción Realtime estable únicamente por [slug, realtimeChannelName]
  useEffect(() => {
    return subscribeToTenantAppointments(slug, realtimeChannelName, {
      onStatusChange: (s) => setRealtimeStatus(s),
      onEvent: (ev) => {
        if (ev.type === 'CHECKED_IN') {
          toast.info(`Paciente / Cliente ${ev.bookingCode || ''} en sala de espera`);
        } else if (ev.type === 'BOOKING_CREATED') {
          toast.success(`Nueva cita ${ev.bookingCode || ''} agendada`);
        } else if (ev.type === 'PAYMENT_REPORTED') {
          toast.info(`Nuevo comprobante de abono en ${ev.bookingCode || ''}`);
        }
        void loadBookingsRef.current();
      },
    });
  }, [slug, realtimeChannelName]);

  async function transitionBooking(id: string, body: Record<string, unknown>, okText: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/admin/${slug}/appointments/bookings/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error actualizando cita');
      if (okText) toast.success(okText);
      await loadBookings();
      return json;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
      return null;
    } finally {
      setBusyId(null);
    }
  }

  function openWhatsAppForBooking(bk: AppointmentBooking) {
    const cfg = normalizeAppointmentsConfig(catalog?.config);
    const meta = APPOINTMENT_STATUS_META[bk.status]?.label || bk.status;
    const isReminder = Boolean(bk.whatsapp_confirmation_sent_at);
    const url = buildAppointmentWhatsAppUrl({
      phone: bk.customer_phone,
      template: isReminder ? cfg.whatsapp_reminder_template : cfg.whatsapp_confirmation_template,
      vars: {
        customer_name: bk.customer_name,
        booking_code: bk.booking_code,
        service_name: bk.service_name,
        resource_name: bk.primary_resource_name,
        store_name: bk.store_name,
        status_label: meta,
        date_local: bk.local_date,
        time_local: bk.local_time,
      },
    });
    if (!url) {
      toast.error('Teléfono inválido para WhatsApp');
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    void transitionBooking(
      bk.id,
      { action: 'MARK_WHATSAPP_SENT', kind: isReminder ? 'reminder' : 'confirmation' },
      ''
    );
  }

  const kpis = useMemo(() => {
    const confirmed = bookings.filter((b) => b.status === 'CONFIRMED').length;
    const waiting = bookings.filter((b) => b.status === 'CHECKED_IN').length;
    const inProgress = bookings.filter((b) => b.status === 'IN_PROGRESS').length;
    const pendingPay = bookings.filter((b) => b.status === 'PENDING_DEPOSIT' || b.status === 'HOLD').length;
    return { confirmed, waiting, inProgress, pendingPay };
  }, [bookings]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight flex items-center gap-2">
            <CalendarClock className="w-6 h-6 text-emerald-600" /> Agenda & Sala de Espera
            <span
              className={`inline-block w-2.5 h-2.5 rounded-full ${
                realtimeStatus === 'SUBSCRIBED' ? 'bg-emerald-500' : 'bg-amber-400'
              }`}
              title={`Realtime: ${realtimeStatus}`}
            />
          </h1>
          <p className="text-sm text-stone-500 dark:text-zinc-400">
            Control de citas en vivo, llegada a sala de espera, verificación de abonos y WhatsApp 1 clic.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/t/${slug}/book`}
            target="_blank"
            className="inline-flex items-center justify-center min-h-11 sm:min-h-0 px-3.5 py-2 rounded-xl border border-stone-200 dark:border-zinc-800 text-xs font-bold hover:bg-stone-50 dark:hover:bg-zinc-800"
          >
            Ver Portal Público
          </Link>
          {canManageCatalog && (
            <Link
              href={`/t/${slug}/admin/appointments/settings`}
              className="inline-flex items-center justify-center gap-1.5 min-h-11 sm:min-h-0 px-3.5 py-2 rounded-xl border border-stone-200 dark:border-zinc-800 text-xs font-bold hover:bg-stone-50 dark:hover:bg-zinc-800"
            >
              <Settings className="w-3.5 h-3.5" /> Configurar
            </Link>
          )}
          <button
            type="button"
            disabled={!catalog}
            onClick={() => setShowNewModal(true)}
            className="inline-flex items-center justify-center gap-1.5 min-h-11 sm:min-h-0 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Nueva Cita / Walk-In
          </button>
        </div>
      </div>

      {catalogError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/30 p-3.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300 font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{catalogError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadCatalog()}
            className="inline-flex items-center gap-1.5 min-h-11 sm:min-h-9 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Reintentar
          </button>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Confirmadas', val: kpis.confirmed, tone: 'text-emerald-600' },
          { label: 'En Sala de Espera', val: kpis.waiting, tone: 'text-sky-600' },
          { label: 'En Atención', val: kpis.inProgress, tone: 'text-indigo-600' },
          { label: 'Pendientes Abono', val: kpis.pendingPay, tone: 'text-amber-600' },
        ].map((k) => (
          <div key={k.label} className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4">
            <p className="text-xs text-stone-500 font-semibold">{k.label}</p>
            <p className={`text-2xl font-black mt-1 ${k.tone}`}>{k.val}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 flex flex-wrap gap-3 items-center">
        <div className="relative w-full sm:flex-1 min-w-0 sm:min-w-[200px]">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            aria-label="Buscar citas"
            placeholder="Buscar código, nombre o documento..."
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            className="w-full min-h-11 sm:min-h-0 pl-9 pr-3 py-2 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent text-base sm:text-xs"
          />
        </div>
        <input
          type="date"
          aria-label="Filtrar por fecha"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-xs"
        />
        <button
          type="button"
          onClick={() => setDateFilter('')}
          className="min-h-11 sm:min-h-0 px-3 py-2 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-semibold cursor-pointer"
        >
          Todas las fechas
        </button>
        {(catalog?.stores?.length || 0) > 1 && (
          <select
            aria-label="Filtrar por sucursal"
            value={storeFilter || 'ALL'}
            onChange={(e) => {
              const next = e.target.value;
              setStoreFilter(next);
              writeClientAdminStoreCookie(slug, next);
            }}
            className="hidden sm:block min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-xs"
          >
            <option value="ALL">Todas las sucursales</option>
            {catalog?.stores?.map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}
          </select>
        )}
        <select
          aria-label="Filtrar por estado de cita"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-xs"
        >
          <option value="ALL">Todos los estados</option>
          {Object.entries(APPOINTMENT_STATUS_META).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>
      </div>

      {/* Bookings List */}
      {loading ? (
        <div className="flex justify-center py-16 text-stone-500">
          <Loader2 className="w-6 h-6 animate-spin mr-2" /> Cargando agenda...
        </div>
      ) : bookings.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-300 dark:border-zinc-700 p-12 text-center text-sm text-stone-500">
          No hay citas para los filtros seleccionados.
        </div>
      ) : (
        <div className="space-y-3">
          {bookings.map((bk) => {
            const stMeta = APPOINTMENT_STATUS_META[bk.status] || { label: bk.status, colorClass: '' };
            const phone4 = String(bk.customer_phone_digits || '').slice(-4);
            const balanceDue = Math.max(0, Number(bk.service_price_primary) - Number(bk.total_paid_primary));
            const isBusy = busyId === bk.id;
            const canIssueInvoice =
              canCollectPayments && !bk.commercial_document_id && bk.status !== 'CANCELLED';
            const canDownloadIcs = phone4.length === 4;
            const canCancelOrReschedule = [
              'HOLD',
              'PENDING_DEPOSIT',
              'CONFIRMED',
              'CHECKED_IN',
            ].includes(bk.status);
            const hasSecondaryActions =
              canIssueInvoice || canDownloadIcs || canCancelOrReschedule;

            return (
              <div
                key={bk.id}
                className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-black">{bk.booking_code}</span>
                    <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${stMeta.colorClass}`}>
                      {stMeta.label}
                    </span>
                    <span className="text-xs font-bold text-stone-700 dark:text-zinc-200">
                      {bk.local_date} · {bk.local_time}
                    </span>
                    <span className="text-xs text-stone-500">({bk.store_name})</span>
                  </div>
                  <p className="text-sm font-bold">
                    {bk.customer_name}{' '}
                    <span className="text-xs font-normal text-stone-500">
                      · Doc: {bk.customer_id_number_raw} · Tel: {bk.customer_phone}
                    </span>
                  </p>
                  <p className="text-xs text-stone-600 dark:text-zinc-400">
                    <span className="font-semibold" style={{ color: bk.specialty_color }}>{bk.specialty_name}</span>
                    {' · '}
                    {bk.service_name} con <strong>{bk.primary_resource_name}</strong>
                    {' · '}Precio: {Number(bk.service_price_primary).toFixed(2)} | Pagado:{' '}
                    <span className={balanceDue > 0 ? 'text-amber-600 font-bold' : 'text-emerald-600 font-bold'}>
                      {Number(bk.total_paid_primary).toFixed(2)}
                    </span>
                    {bk.invoice_number && (
                      <span className="ml-2 text-emerald-600 font-mono font-bold">Factura: {bk.invoice_number}</span>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {['CONFIRMED', 'PENDING_DEPOSIT', 'HOLD'].includes(bk.status) && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => transitionBooking(bk.id, { action: 'CHECK_IN' }, 'Check-In en sala de espera')}
                      className="inline-flex items-center gap-1 min-h-11 sm:min-h-9 px-3 py-1.5 rounded-xl bg-sky-600 text-white text-xs font-bold cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5" /> Check-In
                    </button>
                  )}
                  {['CONFIRMED', 'CHECKED_IN'].includes(bk.status) && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => transitionBooking(bk.id, { action: 'START' }, 'Atención iniciada')}
                      className="inline-flex items-center gap-1 min-h-11 sm:min-h-9 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" /> Atender
                    </button>
                  )}
                  {['CHECKED_IN', 'IN_PROGRESS', 'CONFIRMED'].includes(bk.status) && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => transitionBooking(bk.id, { action: 'COMPLETE' }, 'Cita completada')}
                      className="inline-flex items-center gap-1 min-h-11 sm:min-h-9 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Completar
                    </button>
                  )}
                  {canCollectPayments && bk.status !== 'CANCELLED' && (
                    <button
                      type="button"
                      onClick={() => setPaymentBooking(bk)}
                      className="inline-flex items-center gap-1 min-h-11 sm:min-h-9 px-3 py-1.5 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold cursor-pointer"
                    >
                      <CreditCard className="w-3.5 h-3.5" /> Pagos
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openWhatsAppForBooking(bk)}
                    className="inline-flex items-center gap-1 min-h-11 sm:min-h-9 px-3 py-1.5 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 text-xs font-bold cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    {bk.whatsapp_confirmation_sent_at ? 'Recordar' : 'WhatsApp'}
                  </button>
                  {hasSecondaryActions && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          disabled={isBusy}
                          aria-label={`Más acciones para ${bk.booking_code}`}
                          className="inline-flex items-center justify-center min-w-11 min-h-11 sm:min-w-9 sm:min-h-9 rounded-xl border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {canIssueInvoice && (
                          <DropdownMenuItem
                            onSelect={() =>
                              setConfirmAction({ kind: 'ISSUE_INVOICE', booking: bk })
                            }
                            className="gap-2 cursor-pointer"
                          >
                            <FileCheck2 className="w-4 h-4" />
                            <span>Emitir factura</span>
                          </DropdownMenuItem>
                        )}
                        {canDownloadIcs && (
                          <DropdownMenuItem asChild className="gap-2 cursor-pointer">
                            <a
                              href={`/api/tenant/${slug}/appointments/ics/${encodeURIComponent(bk.booking_code)}?phone4=${phone4}`}
                              aria-label={`Descargar calendario (.ics) de ${bk.booking_code}`}
                              download
                            >
                              <Download className="w-4 h-4" />
                              <span>Calendario (.ics)</span>
                            </a>
                          </DropdownMenuItem>
                        )}
                        {canCancelOrReschedule && (canIssueInvoice || canDownloadIcs) && (
                          <DropdownMenuSeparator />
                        )}
                        {canCancelOrReschedule && (
                          <DropdownMenuItem
                            onSelect={() => setReschedBooking(bk)}
                            className="gap-2 cursor-pointer"
                          >
                            <CalendarClock className="w-4 h-4" />
                            <span>Reprogramar</span>
                          </DropdownMenuItem>
                        )}
                        {canCancelOrReschedule && (
                          <DropdownMenuItem
                            onSelect={() => setConfirmAction({ kind: 'CANCEL', booking: bk })}
                            className="gap-2 text-rose-600 dark:text-rose-400 focus:text-rose-600 cursor-pointer"
                          >
                            <XCircle className="w-4 h-4" />
                            <span>Cancelar cita</span>
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showNewModal && catalog && (
        <NewBookingModal
          slug={slug}
          catalog={catalog}
          canOverride={canOverride}
          onClose={() => setShowNewModal(false)}
          onSuccess={() => {
            setShowNewModal(false);
            void loadBookings();
          }}
        />
      )}

      {paymentBooking && catalog && (
        <BookingPaymentModal
          slug={slug}
          booking={paymentBooking}
          catalog={catalog}
          onClose={() => setPaymentBooking(null)}
          onSuccess={() => {
            setPaymentBooking(null);
            void loadBookings();
          }}
        />
      )}

      {reschedBooking && (
        <RescheduleBookingModal
          slug={slug}
          booking={reschedBooking}
          onClose={() => setReschedBooking(null)}
          onSuccess={() => {
            setReschedBooking(null);
            void loadBookings();
          }}
        />
      )}

      <ConfirmDialog
        isOpen={Boolean(confirmAction)}
        title={
          confirmAction?.kind === 'CANCEL'
            ? `¿Cancelar cita ${confirmAction.booking.booking_code}?`
            : `¿Emitir factura para ${confirmAction?.booking.booking_code || ''}?`
        }
        description={
          confirmAction?.kind === 'CANCEL'
            ? `Se liberará el espacio de agenda de ${confirmAction.booking.customer_name}. Esta acción no se puede deshacer.`
            : `Se generará el documento comercial para ${confirmAction?.booking.customer_name || 'este cliente'}.`
        }
        confirmLabel={confirmAction?.kind === 'CANCEL' ? 'Cancelar cita' : 'Emitir factura'}
        cancelLabel="Volver"
        variant={confirmAction?.kind === 'CANCEL' ? 'danger' : 'primary'}
        busy={Boolean(confirmAction && busyId === confirmAction.booking.id)}
        onConfirm={async () => {
          if (!confirmAction) return;
          const { kind, booking } = confirmAction;
          if (kind === 'CANCEL') {
            await transitionBooking(booking.id, { action: 'CANCEL' }, 'Cita cancelada');
          } else {
            await transitionBooking(
              booking.id,
              { action: 'ISSUE_INVOICE', document_type: 'INVOICE' },
              'Factura emitida'
            );
          }
          setConfirmAction(null);
        }}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
