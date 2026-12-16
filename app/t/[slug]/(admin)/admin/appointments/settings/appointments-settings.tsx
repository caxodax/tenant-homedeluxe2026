'use client';

import dynamic from 'next/dynamic';
import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  CalendarClock,
  Clock,
  Copy,
  HelpCircle,
  Layers,
  Loader2,
  Settings,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { parseEnumParam, useUrlQuerySync } from '@/lib/ui/use-url-query-state';
import type {
  ApptBlackoutDTO,
  ApptQuestionDTO,
  ApptResourceDTO,
  ApptResourceServiceDTO,
  ApptScheduleDTO,
  ApptServiceDTO,
  ApptSpecialtyDTO,
  ApptStaffDTO,
  ApptStoreDTO,
  ApptTaxRateDTO,
  PublicLandingMode,
} from '@/lib/plugins/appointments-booking';
import type { AppointmentsCatalogTabsProps } from './appointments-catalog-tabs';
import type { AppointmentsPortalTabProps } from './appointments-portal-tab';

const AppointmentsCatalogTabs = dynamic<AppointmentsCatalogTabsProps>(
  () => import('./appointments-catalog-tabs').then((m) => m.AppointmentsCatalogTabs),
  { ssr: false }
);
const AppointmentsPortalTab = dynamic<AppointmentsPortalTabProps>(
  () => import('./appointments-portal-tab').then((m) => m.AppointmentsPortalTab),
  { ssr: false }
);

type TabKey = 'specialties' | 'services' | 'resources' | 'schedules' | 'portal';

const TAB_VALUES: readonly TabKey[] = ['specialties', 'services', 'resources', 'schedules', 'portal'];
const DAYS_ES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

interface CatalogState {
  specialties: ApptSpecialtyDTO[];
  services: ApptServiceDTO[];
  resources: ApptResourceDTO[];
  resource_services: ApptResourceServiceDTO[];
  schedules: ApptScheduleDTO[];
  blackouts: ApptBlackoutDTO[];
  questions: ApptQuestionDTO[];
  stores: ApptStoreDTO[];
  staff_list: ApptStaffDTO[];
  tax_rates: ApptTaxRateDTO[];
  settings: { primary_currency: string; secondary_currency: string; exchange_rate: number };
  config: {
    public_landing_mode: PublicLandingMode;
    specialty_label: string;
    specialist_label: string;
    default_hold_minutes: number;
    default_cancel_window_hours: number;
    allow_public_cancellation: boolean;
    public_intro_title: string;
    public_intro_subtitle: string;
    whatsapp_confirmation_template: string;
    whatsapp_reminder_template: string;
  };
}

function AppointmentsSettingsInner({ slug }: { slug: string }) {
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<TabKey>(() =>
    parseEnumParam(searchParams.get('tab'), TAB_VALUES, 'specialties')
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<CatalogState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{
    entity: string;
    id: string;
    label: string;
  } | null>(null);

  const [schedForm, setSchedForm] = useState({
    resource_id: '',
    store_id: '',
    day_of_week: 1,
    start_time: '08:00',
    end_time: '17:00',
    slot_step_minutes: 30,
  });
  const [blackoutForm, setBlackoutForm] = useState({
    store_id: '',
    resource_id: '',
    starts_at: '',
    ends_at: '',
    reason: '',
  });

  useUrlQuerySync({ tab }, { tab: 'specialties' });

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/${slug}/appointments/catalog`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error cargando configuración');
      setData(json);
      setSchedForm((prev) => ({
        ...prev,
        resource_id: prev.resource_id || json.resources?.[0]?.id || '',
        store_id: prev.store_id || json.stores?.[0]?.id || '',
      }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadCatalog();
    });
    return () => {
      active = false;
    };
  }, [loadCatalog]);

  async function postEntity(payload: Record<string, unknown>, okMsg: string) {
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/${slug}/appointments/catalog`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error guardando cambios');
      toast.success(okMsg);
      await loadCatalog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error guardando');
    } finally {
      setSaving(false);
    }
  }

  async function deleteEntity(entity: string, id: string) {
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/${slug}/appointments/catalog?entity=${entity}&id=${id}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error eliminando');
      toast.success('Elemento eliminado');
      await loadCatalog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error eliminando');
    } finally {
      setSaving(false);
    }
  }

  if (loading || !data) {
    return (
      <div className="flex items-center justify-center py-24 text-stone-500">
        <Loader2 className="w-6 h-6 animate-spin mr-2" /> Cargando configuración de citas...
      </div>
    );
  }

  const publicUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/t/${slug}/book` : `/t/${slug}/book`;

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            href={`/t/${slug}/admin/appointments`}
            aria-label="Volver a Agenda"
            className="hidden md:inline-flex min-w-9 min-h-9 items-center justify-center p-2 rounded-xl border border-stone-200 dark:border-zinc-800 hover:bg-stone-100 dark:hover:bg-zinc-800 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-2xl font-black tracking-tight flex items-center gap-2">
              <Settings className="w-6 h-6 text-emerald-600" /> Configuración de Agenda & Servicios
            </h1>
            <p className="text-sm text-stone-500 dark:text-zinc-400">
              Define especialidades, servicios, abonos, especialistas, horarios por sede y modo de vitrina pública.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(publicUrl);
            toast.success('Enlace público copiado');
          }}
          className="inline-flex items-center gap-2 min-h-11 sm:min-h-9 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700"
        >
          <Copy className="w-3.5 h-3.5" /> Copiar Portal Público
        </button>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-stone-200 dark:border-zinc-800 pb-3">
        {[
          { key: 'specialties', label: 'Especialidades', icon: Layers },
          { key: 'services', label: 'Servicios & Señas', icon: CalendarClock },
          { key: 'resources', label: 'Especialistas & Salas', icon: UserCheck },
          { key: 'schedules', label: 'Horarios & Bloqueos', icon: Clock },
          { key: 'portal', label: 'Triaje, Vitrina & WhatsApp', icon: HelpCircle },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key as TabKey)}
              className={`inline-flex items-center gap-2 min-h-11 sm:min-h-9 px-3.5 py-2 rounded-xl text-xs font-bold border transition ${
                active
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white dark:bg-zinc-900 border-stone-200 dark:border-zinc-800 hover:bg-stone-50 dark:hover:bg-zinc-800'
              }`}
            >
              <Icon className="w-4 h-4" /> {t.label}
            </button>
          );
        })}
      </div>

      {(tab === 'specialties' || tab === 'services' || tab === 'resources') && (
        <AppointmentsCatalogTabs
          tab={tab}
          saving={saving}
          specialties={data.specialties}
          services={data.services}
          resources={data.resources}
          resource_services={data.resource_services}
          stores={data.stores}
          staff_list={data.staff_list}
          tax_rates={data.tax_rates}
          primaryCurrency={data.settings.primary_currency}
          specialtyLabel={data.config?.specialty_label || 'Especialidad'}
          specialistLabel={data.config?.specialist_label || 'Especialista'}
          onPostEntity={postEntity}
          onRequestDelete={setPendingDelete}
        />
      )}

      {tab === 'schedules' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
            <h2 className="font-bold text-sm">Agregar Franja Horaria Semanal</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={schedForm.resource_id}
                onChange={(e) => setSchedForm((f) => ({ ...f, resource_id: e.target.value }))}
                aria-label="Especialista o recurso"
                className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
              >
                <option value="">Especialista / Recurso...</option>
                {data.resources.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.display_name}
                  </option>
                ))}
              </select>
              <select
                value={schedForm.store_id}
                onChange={(e) => setSchedForm((f) => ({ ...f, store_id: e.target.value }))}
                aria-label="Sucursal de horario"
                className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
              >
                <option value="">Sucursal...</option>
                {data.stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <select
                value={schedForm.day_of_week}
                onChange={(e) => setSchedForm((f) => ({ ...f, day_of_week: Number(e.target.value) }))}
                aria-label="Día de la semana"
                className="sm:col-span-2 min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
              >
                {DAYS_ES.map((d, idx) => (
                  <option key={idx} value={idx}>
                    {d}
                  </option>
                ))}
              </select>
              <input
                type="time"
                aria-label="Hora inicio"
                value={schedForm.start_time}
                onChange={(e) => setSchedForm((f) => ({ ...f, start_time: e.target.value }))}
                className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-2 py-2 text-base sm:text-sm"
              />
              <input
                type="time"
                aria-label="Hora fin"
                value={schedForm.end_time}
                onChange={(e) => setSchedForm((f) => ({ ...f, end_time: e.target.value }))}
                className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-2 py-2 text-base sm:text-sm"
              />
            </div>
            <button
              type="button"
              disabled={saving || !schedForm.resource_id || !schedForm.store_id}
              onClick={() => postEntity({ entity: 'schedule', ...schedForm }, 'Horario guardado')}
              className="w-full min-h-11 sm:min-h-9 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
            >
              Añadir Horario
            </button>
            <div className="divide-y divide-stone-100 dark:divide-zinc-800 max-h-64 overflow-y-auto">
              {data.schedules.map((sc) => {
                const res = data.resources.find((x) => x.id === sc.resource_id);
                const st = data.stores.find((x) => x.id === sc.store_id);
                return (
                  <div key={sc.id} className="py-2 flex items-center justify-between text-xs">
                    <span>
                      <strong>{res?.display_name}</strong> · {st?.name} · {DAYS_ES[sc.day_of_week]}{' '}
                      {String(sc.start_time).slice(0, 5)}-{String(sc.end_time).slice(0, 5)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingDelete({
                          entity: 'schedule',
                          id: sc.id,
                          label: `franja horaria de ${res?.display_name || 'recurso'}`,
                        })
                      }
                      aria-label={`Eliminar horario de ${res?.display_name || 'recurso'}`}
                      className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 inline-flex items-center justify-center text-rose-600 p-1 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
            <h2 className="font-bold text-sm">Bloqueos Puntuales / Feriados / Vacaciones</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={blackoutForm.store_id}
                onChange={(e) => setBlackoutForm((f) => ({ ...f, store_id: e.target.value }))}
                aria-label="Sede de bloqueo"
                className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
              >
                <option value="">Todas las sedes</option>
                {data.stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <select
                value={blackoutForm.resource_id}
                onChange={(e) => setBlackoutForm((f) => ({ ...f, resource_id: e.target.value }))}
                aria-label="Recurso de bloqueo"
                className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
              >
                <option value="">Todos los recursos</option>
                {data.resources.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.display_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="datetime-local"
                aria-label="Inicio de bloqueo"
                value={blackoutForm.starts_at}
                onChange={(e) => setBlackoutForm((f) => ({ ...f, starts_at: e.target.value }))}
                className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-2 py-2 text-base sm:text-xs"
              />
              <input
                type="datetime-local"
                aria-label="Fin de bloqueo"
                value={blackoutForm.ends_at}
                onChange={(e) => setBlackoutForm((f) => ({ ...f, ends_at: e.target.value }))}
                className="min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-2 py-2 text-base sm:text-xs"
              />
            </div>
            <input
              type="text"
              placeholder="Motivo (ej. Feriado Nacional / Congreso Médico)"
              value={blackoutForm.reason}
              onChange={(e) => setBlackoutForm((f) => ({ ...f, reason: e.target.value }))}
              className="w-full min-h-11 sm:min-h-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
            />
            <button
              type="button"
              disabled={
                saving || !blackoutForm.starts_at || !blackoutForm.ends_at || !blackoutForm.reason.trim()
              }
              onClick={async () => {
                await postEntity(
                  {
                    entity: 'blackout',
                    store_id: blackoutForm.store_id || null,
                    resource_id: blackoutForm.resource_id || null,
                    starts_at: new Date(blackoutForm.starts_at).toISOString(),
                    ends_at: new Date(blackoutForm.ends_at).toISOString(),
                    reason: blackoutForm.reason,
                  },
                  'Bloqueo registrado'
                );
                setBlackoutForm((f) => ({ ...f, reason: '' }));
              }}
              className="w-full min-h-11 sm:min-h-0 py-2 rounded-xl bg-stone-900 dark:bg-white dark:text-zinc-900 text-white text-xs font-bold"
            >
              Crear Bloqueo
            </button>
            <div className="divide-y divide-stone-100 dark:divide-zinc-800 max-h-48 overflow-y-auto">
              {data.blackouts.map((b) => (
                <div key={b.id} className="py-2 flex items-center justify-between text-xs">
                  <span>
                    {b.reason} ({new Date(b.starts_at).toLocaleDateString()})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingDelete({ entity: 'blackout', id: b.id, label: `bloqueo "${b.reason}"` })
                    }
                    aria-label={`Eliminar bloqueo ${b.reason}`}
                    className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 inline-flex items-center justify-center text-rose-600 p-1 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'portal' && data.config && (
        <AppointmentsPortalTab
          slug={slug}
          saving={saving}
          config={data.config}
          services={data.services}
          questions={data.questions}
          onPostEntity={postEntity}
          onRequestDelete={setPendingDelete}
        />
      )}

      <ConfirmDialog
        isOpen={Boolean(pendingDelete)}
        variant="danger"
        busy={saving}
        title="Confirmar eliminación"
        description={
          pendingDelete
            ? `¿Eliminar ${pendingDelete.label}? Esta acción no se puede deshacer.`
            : ''
        }
        confirmLabel="Eliminar"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDelete(null);
          void deleteEntity(target.entity, target.id);
        }}
      />
    </div>
  );
}

export function AppointmentsSettingsClient({ slug }: { slug: string }) {
  return (
    <Suspense fallback={null}>
      <AppointmentsSettingsInner slug={slug} />
    </Suspense>
  );
}
