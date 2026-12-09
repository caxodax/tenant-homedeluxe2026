'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Download,
  FileCheck2,
  Loader2,
  MessageCircle,
  Play,
  Plus,
  Search,
  Settings,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  APPOINTMENT_STATUS_META,
  buildAppointmentWhatsAppUrl,
  normalizeAppointmentsConfig,
} from '@/lib/plugins/appointments-booking';
import { subscribeToTenantAppointments } from '@/lib/realtime/tenant-appointments-channel';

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
}: {
  slug: string;
  role: string;
  isSuperAdmin: boolean;
  canManageCatalog: boolean;
}) {
  const [bookings, setBookings] = useState<any[]>([]);
  const [catalog, setCatalog] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [realtimeStatus, setRealtimeStatus] = useState('CONNECTING');
  const [storeFilter, setStoreFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState(() => new Date().toISOString().slice(0, 10));
  const [searchQ, setSearchQ] = useState('');
  const [showNewModal, setShowNewModal] = useState(false);
  const [paymentBooking, setPaymentBooking] = useState<any>(null);
  const [reschedBooking, setReschedBooking] = useState<any>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const canOverride = role !== 'SPECIALIST' || isSuperAdmin;
  const canCollectPayments = role !== 'SPECIALIST' || isSuperAdmin;

  const loadAll = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (storeFilter !== 'ALL') qs.set('store_id', storeFilter);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (dateFilter) {
        qs.set('date_from', dateFilter);
        qs.set('date_to', dateFilter);
      }
      if (searchQ.trim()) qs.set('q', searchQ.trim());

      const [bkRes, catRes] = await Promise.all([
        fetch(`/api/admin/${slug}/appointments/bookings?${qs}`, { cache: 'no-store' }),
        catalog ? Promise.resolve(null) : fetch(`/api/admin/${slug}/appointments/catalog`, { cache: 'no-store' }),
      ]);
      const bkJson = await bkRes.json();
      if (!bkRes.ok) throw new Error(bkJson.error || 'Error cargando citas');
      setBookings(bkJson.bookings || []);

      if (catRes) {
        const catJson = await catRes.json();
        if (catRes.ok) setCatalog(catJson);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setLoading(false);
    }
  }, [slug, storeFilter, statusFilter, dateFilter, searchQ, catalog]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    return subscribeToTenantAppointments(slug, {
      onStatusChange: (s) => setRealtimeStatus(s),
      onEvent: (ev) => {
        if (ev.type === 'CHECKED_IN') {
          toast.info(`Paciente / Cliente ${ev.bookingCode || ''} en sala de espera`);
        } else if (ev.type === 'BOOKING_CREATED') {
          toast.success(`Nueva cita ${ev.bookingCode || ''} agendada`);
        } else if (ev.type === 'PAYMENT_REPORTED') {
          toast.info(`Nuevo comprobante de abono en ${ev.bookingCode || ''}`);
        }
        void loadAll();
      },
    });
  }, [slug, loadAll]);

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
      await loadAll();
      return json;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
      return null;
    } finally {
      setBusyId(null);
    }
  }

  function openWhatsAppForBooking(bk: any) {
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
    <div className="max-w-7xl mx-auto space-y-6 pb-12">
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
            className="px-3.5 py-2 rounded-xl border border-stone-200 dark:border-zinc-800 text-xs font-bold hover:bg-stone-50 dark:hover:bg-zinc-800"
          >
            Ver Portal Público
          </Link>
          {canManageCatalog && (
            <Link
              href={`/t/${slug}/admin/appointments/settings`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-stone-200 dark:border-zinc-800 text-xs font-bold hover:bg-stone-50 dark:hover:bg-zinc-800"
            >
              <Settings className="w-3.5 h-3.5" /> Configurar
            </Link>
          )}
          <button
            type="button"
            disabled={!catalog}
            onClick={() => setShowNewModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
          >
            <Plus className="w-4 h-4" /> Nueva Cita / Walk-In
          </button>
        </div>
      </div>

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
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Buscar código, nombre o cédula..."
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent text-xs"
          />
        </div>
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-xs"
        />
        <button
          type="button"
          onClick={() => setDateFilter('')}
          className="px-3 py-2 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-semibold"
        >
          Todas las fechas
        </button>
        {catalog?.stores?.length > 1 && (
          <select
            value={storeFilter}
            onChange={(e) => setStoreFilter(e.target.value)}
            className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-xs"
          >
            <option value="ALL">Todas las sucursales</option>
            {catalog.stores.map((st: any) => <option key={st.id} value={st.id}>{st.name}</option>)}
          </select>
        )}
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-xs"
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
                      · CI: {bk.customer_id_number_raw} · Tel: {bk.customer_phone}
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
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-sky-600 text-white text-xs font-bold"
                    >
                      <UserCheck className="w-3.5 h-3.5" /> Check-In
                    </button>
                  )}
                  {['CONFIRMED', 'CHECKED_IN'].includes(bk.status) && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => transitionBooking(bk.id, { action: 'START' }, 'Atención iniciada')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold"
                    >
                      <Play className="w-3.5 h-3.5" /> Atender
                    </button>
                  )}
                  {['CHECKED_IN', 'IN_PROGRESS', 'CONFIRMED'].includes(bk.status) && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => transitionBooking(bk.id, { action: 'COMPLETE' }, 'Cita completada')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Completar
                    </button>
                  )}
                  {canCollectPayments && bk.status !== 'CANCELLED' && (
                    <button
                      type="button"
                      onClick={() => setPaymentBooking(bk)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold"
                    >
                      <CreditCard className="w-3.5 h-3.5" /> Pagos
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openWhatsAppForBooking(bk)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 text-xs font-bold"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    {bk.whatsapp_confirmation_sent_at ? 'Recordar' : 'WhatsApp'}
                  </button>
                  {canCollectPayments && !bk.commercial_document_id && bk.status !== 'CANCELLED' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        transitionBooking(bk.id, { action: 'ISSUE_INVOICE', document_type: 'INVOICE' }, 'Factura emitida')
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" /> Facturar
                    </button>
                  )}
                  {phone4.length === 4 && (
                    <a
                      href={`/api/tenant/${slug}/appointments/ics/${encodeURIComponent(bk.booking_code)}?phone4=${phone4}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold"
                      title="Descargar calendario (.ics)"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                  )}
                  {['HOLD', 'PENDING_DEPOSIT', 'CONFIRMED', 'CHECKED_IN'].includes(bk.status) && (
                    <>
                      <button
                        type="button"
                        onClick={() => setReschedBooking(bk)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold"
                      >
                        Reprogramar
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => transitionBooking(bk.id, { action: 'CANCEL' }, 'Cita cancelada')}
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold"
                        title="Cancelar cita"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                      </button>
                    </>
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
            void loadAll();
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
            void loadAll();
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
            void loadAll();
          }}
        />
      )}
    </div>
  );
}
