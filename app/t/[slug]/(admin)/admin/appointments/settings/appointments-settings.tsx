'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Clock,
  Copy,
  HelpCircle,
  Layers,
  Loader2,
  Plus,
  Settings,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import type { PublicLandingMode } from '@/lib/plugins/appointments-booking';

type TabKey = 'specialties' | 'services' | 'resources' | 'schedules' | 'portal';

const DAYS_ES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

interface CatalogState {
  specialties: any[];
  services: any[];
  resources: any[];
  resource_services: any[];
  schedules: any[];
  blackouts: any[];
  questions: any[];
  stores: any[];
  staff_list: any[];
  tax_rates: any[];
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

export function AppointmentsSettingsClient({ slug }: { slug: string }) {
  const [tab, setTab] = useState<TabKey>('specialties');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<CatalogState | null>(null);

  // Forms
  const [specForm, setSpecForm] = useState({ name: '', color_hex: '#059669', enforce_one_active_per_customer: true });
  const [svcForm, setSvcForm] = useState({
    specialty_id: '',
    name: '',
    duration_minutes: 30,
    buffer_after_min: 10,
    price_primary: 25,
    is_tax_exempt: true,
    tax_rate_id: '',
    deposit_mode: 'NONE' as 'NONE' | 'FIXED' | 'PERCENT',
    deposit_value: 0,
    cancel_window_hours: 12,
    modality: 'IN_PERSON' as 'IN_PERSON' | 'VIDEO' | 'HOME',
    requires_secondary_resource: false,
  });
  const [resForm, setResForm] = useState({
    resource_type: 'STAFF' as 'STAFF' | 'ROOM' | 'EQUIPMENT',
    staff_id: '',
    primary_store_id: '',
    display_name: '',
    title_or_role: '',
    service_ids: [] as string[],
  });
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
  const [qForm, setQForm] = useState({
    service_id: '',
    question_text: '',
    field_type: 'TEXT' as 'TEXT' | 'TEXTAREA' | 'BOOLEAN',
    is_required: false,
  });
  const [cfgDraft, setCfgDraft] = useState<CatalogState['config'] | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/${slug}/appointments/catalog`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error cargando configuración');
      setData(json);
      setCfgDraft(json.config);
      setSvcForm((prev) => ({
        ...prev,
        specialty_id: prev.specialty_id || json.specialties?.[0]?.id || '',
      }));
      setResForm((prev) => ({
        ...prev,
        primary_store_id: prev.primary_store_id || json.stores?.[0]?.id || '',
      }));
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
    void loadCatalog();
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
            className="p-2 rounded-xl border border-stone-200 dark:border-zinc-800 hover:bg-stone-100 dark:hover:bg-zinc-800"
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
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700"
        >
          <Copy className="w-3.5 h-3.5" /> Copiar Portal Público
        </button>
      </div>

      {/* Tabs */}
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
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition ${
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

      {/* TAB 1: SPECIALTIES */}
      {tab === 'specialties' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
            <h2 className="font-bold text-sm">Nueva {cfgDraft?.specialty_label || 'Especialidad'}</h2>
            <input
              type="text"
              placeholder="Ej. Medicina General, Barbería, Odontología..."
              value={specForm.name}
              onChange={(e) => setSpecForm((f) => ({ ...f, name: e.target.value }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
            />
            <div className="flex items-center gap-3">
              <label className="text-xs font-semibold text-stone-600 dark:text-zinc-300">Color</label>
              <input
                type="color"
                value={specForm.color_hex}
                onChange={(e) => setSpecForm((f) => ({ ...f, color_hex: e.target.value }))}
                className="w-10 h-8 rounded cursor-pointer"
              />
            </div>
            <label className="flex items-start gap-2 text-xs text-stone-600 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={specForm.enforce_one_active_per_customer}
                onChange={(e) => setSpecForm((f) => ({ ...f, enforce_one_active_per_customer: e.target.checked }))}
                className="mt-0.5 accent-emerald-600"
              />
              <span>Bloquear duplicados (máx. 1 cita activa pendiente por cédula en esta especialidad)</span>
            </label>
            <button
              type="button"
              disabled={saving || !specForm.name.trim()}
              onClick={async () => {
                await postEntity({ entity: 'specialty', ...specForm }, 'Especialidad creada');
                setSpecForm({ name: '', color_hex: '#059669', enforce_one_active_per_customer: true });
              }}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Guardar Especialidad
            </button>
          </div>
          <div className="lg:col-span-2 rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
            <h2 className="font-bold text-sm">Especialidades registradas ({data.specialties.length})</h2>
            <div className="divide-y divide-stone-100 dark:divide-zinc-800">
              {data.specialties.map((s) => (
                <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="w-3.5 h-3.5 rounded-full shrink-0" style={{ backgroundColor: s.color_hex }} />
                    <div>
                      <p className="font-bold text-sm">{s.name}</p>
                      <p className="text-xs text-stone-500">
                        {s.enforce_one_active_per_customer ? '1 cita activa por cédula' : 'Múltiples citas permitidas'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteEntity('specialty', s.id)}
                    className="p-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg"
                    title="Eliminar"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
              {data.specialties.length === 0 && <p className="text-sm text-stone-400 py-6 text-center">Sin especialidades creadas aún.</p>}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SERVICES */}
      {tab === 'services' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
            <h2 className="font-bold text-sm">Nuevo Servicio Reservable</h2>
            <select
              value={svcForm.specialty_id}
              onChange={(e) => setSvcForm((f) => ({ ...f, specialty_id: e.target.value }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
            >
              <option value="">Selecciona especialidad...</option>
              {data.specialties.map((sp) => (
                <option key={sp.id} value={sp.id}>{sp.name}</option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Nombre del servicio (ej. Consulta Médica)"
              value={svcForm.name}
              onChange={(e) => setSvcForm((f) => ({ ...f, name: e.target.value }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-semibold text-stone-500">Duración (min)</label>
                <input
                  type="number"
                  min={5}
                  value={svcForm.duration_minutes}
                  onChange={(e) => setSvcForm((f) => ({ ...f, duration_minutes: Number(e.target.value) }))}
                  className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-stone-500">Buffer post (min)</label>
                <input
                  type="number"
                  min={0}
                  value={svcForm.buffer_after_min}
                  onChange={(e) => setSvcForm((f) => ({ ...f, buffer_after_min: Number(e.target.value) }))}
                  className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-semibold text-stone-500">Precio ({data.settings.primary_currency})</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={svcForm.price_primary}
                  onChange={(e) => setSvcForm((f) => ({ ...f, price_primary: Number(e.target.value) }))}
                  className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-stone-500">Modalidad</label>
                <select
                  value={svcForm.modality}
                  onChange={(e) => setSvcForm((f) => ({ ...f, modality: e.target.value as any }))}
                  className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
                >
                  <option value="IN_PERSON">Presencial</option>
                  <option value="VIDEO">Videollamada</option>
                  <option value="HOME">A domicilio</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-semibold text-stone-500">Abono / Seña</label>
                <select
                  value={svcForm.deposit_mode}
                  onChange={(e) => setSvcForm((f) => ({ ...f, deposit_mode: e.target.value as any }))}
                  className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
                >
                  <option value="NONE">Sin abono previo</option>
                  <option value="FIXED">Monto fijo ({data.settings.primary_currency})</option>
                  <option value="PERCENT">Porcentaje (%)</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-stone-500">Valor abono</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  disabled={svcForm.deposit_mode === 'NONE'}
                  value={svcForm.deposit_value}
                  onChange={(e) => setSvcForm((f) => ({ ...f, deposit_value: Number(e.target.value) }))}
                  className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm disabled:opacity-50"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-stone-600 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={svcForm.is_tax_exempt}
                onChange={(e) => setSvcForm((f) => ({ ...f, is_tax_exempt: e.target.checked }))}
                className="accent-emerald-600"
              />
              Servicio exento de impuesto (ej. consulta médica)
            </label>
            {!svcForm.is_tax_exempt && data.tax_rates.length > 0 && (
              <select
                value={svcForm.tax_rate_id}
                onChange={(e) => setSvcForm((f) => ({ ...f, tax_rate_id: e.target.value }))}
                className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
              >
                <option value="">Impuesto por defecto</option>
                {data.tax_rates.map((tr) => (
                  <option key={tr.id} value={tr.id}>{tr.name} ({tr.rate_percent}%)</option>
                ))}
              </select>
            )}
            <button
              type="button"
              disabled={saving || !svcForm.specialty_id || !svcForm.name.trim()}
              onClick={async () => {
                await postEntity(
                  {
                    entity: 'service',
                    ...svcForm,
                    tax_rate_id: svcForm.is_tax_exempt ? null : svcForm.tax_rate_id || null,
                    deposit_value: svcForm.deposit_mode === 'NONE' ? 0 : svcForm.deposit_value,
                  },
                  'Servicio guardado'
                );
                setSvcForm((f) => ({ ...f, name: '' }));
              }}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Guardar Servicio
            </button>
          </div>
          <div className="lg:col-span-2 rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
            <h2 className="font-bold text-sm">Servicios activos ({data.services.length})</h2>
            <div className="divide-y divide-stone-100 dark:divide-zinc-800">
              {data.services.map((sv) => {
                const sp = data.specialties.find((x) => x.id === sv.specialty_id);
                return (
                  <div key={sv.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-bold text-sm">{sv.name}</p>
                      <p className="text-xs text-stone-500">
                        {sp?.name || '—'} · {sv.duration_minutes} min (+{sv.buffer_after_min}m buffer) ·{' '}
                        <strong>{Number(sv.price_primary).toFixed(2)} {data.settings.primary_currency}</strong> ·{' '}
                        {sv.deposit_mode === 'NONE'
                          ? 'Sin abono'
                          : sv.deposit_mode === 'PERCENT'
                          ? `Abono ${sv.deposit_value}%`
                          : `Abono ${sv.deposit_value} ${data.settings.primary_currency}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteEntity('service', sv.id)}
                      className="p-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: RESOURCES */}
      {tab === 'resources' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
            <h2 className="font-bold text-sm">Nuevo {cfgDraft?.specialist_label || 'Especialista'} / Sala</h2>
            <select
              value={resForm.resource_type}
              onChange={(e) => setResForm((f) => ({ ...f, resource_type: e.target.value as any }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
            >
              <option value="STAFF">Especialista / Profesional</option>
              <option value="ROOM">Consultorio / Sillón / Cabina</option>
              <option value="EQUIPMENT">Equipo Compartido</option>
            </select>
            {resForm.resource_type === 'STAFF' && (
              <select
                value={resForm.staff_id}
                onChange={(e) => {
                  const stf = data.staff_list.find((s) => s.id === e.target.value);
                  setResForm((f) => ({
                    ...f,
                    staff_id: e.target.value,
                    display_name: f.display_name || stf?.full_name || '',
                  }));
                }}
                className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
              >
                <option value="">Vincular cuenta de Staff (opcional)</option>
                {data.staff_list.map((s) => (
                  <option key={s.id} value={s.id}>{s.full_name} ({s.role})</option>
                ))}
              </select>
            )}
            <input
              type="text"
              placeholder="Nombre visible (ej. Dra. María Pérez)"
              value={resForm.display_name}
              onChange={(e) => setResForm((f) => ({ ...f, display_name: e.target.value }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
            />
            <input
              type="text"
              placeholder="Título o cargo (ej. Médico Cirujano / Barbero)"
              value={resForm.title_or_role}
              onChange={(e) => setResForm((f) => ({ ...f, title_or_role: e.target.value }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
            />
            <select
              value={resForm.primary_store_id}
              onChange={(e) => setResForm((f) => ({ ...f, primary_store_id: e.target.value }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
            >
              <option value="">Sede base (opcional)</option>
              {data.stores.map((st) => (
                <option key={st.id} value={st.id}>{st.name}</option>
              ))}
            </select>
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-stone-500">Servicios que presta:</p>
              <div className="max-h-36 overflow-y-auto space-y-1 border border-stone-200 dark:border-zinc-800 rounded-xl p-2">
                {data.services.map((sv) => {
                  const checked = resForm.service_ids.includes(sv.id);
                  return (
                    <label key={sv.id} className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setResForm((f) => ({
                            ...f,
                            service_ids: e.target.checked
                              ? [...f.service_ids, sv.id]
                              : f.service_ids.filter((x) => x !== sv.id),
                          }))
                        }
                        className="accent-emerald-600"
                      />
                      <span>{sv.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <button
              type="button"
              disabled={saving || !resForm.display_name.trim()}
              onClick={async () => {
                await postEntity(
                  {
                    entity: 'resource',
                    ...resForm,
                    staff_id: resForm.staff_id || null,
                    primary_store_id: resForm.primary_store_id || null,
                  },
                  'Recurso registrado'
                );
                setResForm((f) => ({ ...f, display_name: '', title_or_role: '', staff_id: '' }));
              }}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Guardar Recurso
            </button>
          </div>
          <div className="lg:col-span-2 rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
            <h2 className="font-bold text-sm">Recursos activos ({data.resources.length})</h2>
            <div className="divide-y divide-stone-100 dark:divide-zinc-800">
              {data.resources.map((r) => {
                const svcsCount = data.resource_services.filter((rs) => rs.resource_id === r.id).length;
                return (
                  <div key={r.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-bold text-sm">
                        {r.display_name}{' '}
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-stone-100 dark:bg-zinc-800">
                          {r.resource_type}
                        </span>
                      </p>
                      <p className="text-xs text-stone-500">
                        {r.title_or_role || 'Sin cargo'} · {svcsCount} servicio(s) asignado(s)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteEntity('resource', r.id)}
                      className="p-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SCHEDULES & BLACKOUTS */}
      {tab === 'schedules' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
            <h2 className="font-bold text-sm">Agregar Franja Horaria Semanal</h2>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={schedForm.resource_id}
                onChange={(e) => setSchedForm((f) => ({ ...f, resource_id: e.target.value }))}
                className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
              >
                <option value="">Especialista / Recurso...</option>
                {data.resources.map((r) => <option key={r.id} value={r.id}>{r.display_name}</option>)}
              </select>
              <select
                value={schedForm.store_id}
                onChange={(e) => setSchedForm((f) => ({ ...f, store_id: e.target.value }))}
                className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
              >
                <option value="">Sucursal...</option>
                {data.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-4 gap-2">
              <select
                value={schedForm.day_of_week}
                onChange={(e) => setSchedForm((f) => ({ ...f, day_of_week: Number(e.target.value) }))}
                className="col-span-2 rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
              >
                {DAYS_ES.map((d, idx) => <option key={idx} value={idx}>{d}</option>)}
              </select>
              <input
                type="time"
                value={schedForm.start_time}
                onChange={(e) => setSchedForm((f) => ({ ...f, start_time: e.target.value }))}
                className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-2 py-2 text-sm"
              />
              <input
                type="time"
                value={schedForm.end_time}
                onChange={(e) => setSchedForm((f) => ({ ...f, end_time: e.target.value }))}
                className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-2 py-2 text-sm"
              />
            </div>
            <button
              type="button"
              disabled={saving || !schedForm.resource_id || !schedForm.store_id}
              onClick={() => postEntity({ entity: 'schedule', ...schedForm }, 'Horario guardado')}
              className="w-full py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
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
                    <button type="button" onClick={() => deleteEntity('schedule', sc.id)} className="text-rose-600 p-1">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
            <h2 className="font-bold text-sm">Bloqueos Puntuales / Feriados / Vacaciones</h2>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={blackoutForm.store_id}
                onChange={(e) => setBlackoutForm((f) => ({ ...f, store_id: e.target.value }))}
                className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
              >
                <option value="">Todas las sedes</option>
                {data.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <select
                value={blackoutForm.resource_id}
                onChange={(e) => setBlackoutForm((f) => ({ ...f, resource_id: e.target.value }))}
                className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
              >
                <option value="">Todos los recursos</option>
                {data.resources.map((r) => <option key={r.id} value={r.id}>{r.display_name}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="datetime-local"
                value={blackoutForm.starts_at}
                onChange={(e) => setBlackoutForm((f) => ({ ...f, starts_at: e.target.value }))}
                className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-2 py-2 text-xs"
              />
              <input
                type="datetime-local"
                value={blackoutForm.ends_at}
                onChange={(e) => setBlackoutForm((f) => ({ ...f, ends_at: e.target.value }))}
                className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-2 py-2 text-xs"
              />
            </div>
            <input
              type="text"
              placeholder="Motivo (ej. Feriado Nacional / Congreso Médico)"
              value={blackoutForm.reason}
              onChange={(e) => setBlackoutForm((f) => ({ ...f, reason: e.target.value }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={saving || !blackoutForm.starts_at || !blackoutForm.ends_at || !blackoutForm.reason.trim()}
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
              className="w-full py-2 rounded-xl bg-stone-900 dark:bg-white dark:text-zinc-900 text-white text-xs font-bold"
            >
              Crear Bloqueo
            </button>
            <div className="divide-y divide-stone-100 dark:divide-zinc-800 max-h-48 overflow-y-auto">
              {data.blackouts.map((b) => (
                <div key={b.id} className="py-2 flex items-center justify-between text-xs">
                  <span>{b.reason} ({new Date(b.starts_at).toLocaleDateString()})</span>
                  <button type="button" onClick={() => deleteEntity('blackout', b.id)} className="text-rose-600 p-1">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: QUESTIONS & PORTAL / WHATSAPP CONFIG */}
      {tab === 'portal' && cfgDraft && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
            <h2 className="font-bold text-sm">Modo de Vitrina Pública & Plantillas WhatsApp</h2>
            <div className="space-y-2">
              <label className="text-xs font-bold text-stone-600 dark:text-zinc-300">Comportamiento de `/t/{slug}`</label>
              <select
                value={cfgDraft.public_landing_mode}
                onChange={(e) => setCfgDraft((c) => c && { ...c, public_landing_mode: e.target.value as PublicLandingMode })}
                className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
              >
                <option value="HYBRID">Híbrido (Tienda de productos + Botón Agendar Cita)</option>
                <option value="BOOKING">Solo Servicios (Abre directo el portal de Citas y Consulta)</option>
                <option value="CATALOG">Solo Tienda (Portal de citas accesible por enlace /book)</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-semibold text-stone-500">Etiqueta Categoría</label>
                <input
                  type="text"
                  value={cfgDraft.specialty_label}
                  onChange={(e) => setCfgDraft((c) => c && { ...c, specialty_label: e.target.value })}
                  className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-stone-500">Etiqueta Profesional</label>
                <input
                  type="text"
                  value={cfgDraft.specialist_label}
                  onChange={(e) => setCfgDraft((c) => c && { ...c, specialist_label: e.target.value })}
                  className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-stone-500">Plantilla WhatsApp Confirmación</label>
              <textarea
                rows={3}
                value={cfgDraft.whatsapp_confirmation_template}
                onChange={(e) => setCfgDraft((c) => c && { ...c, whatsapp_confirmation_template: e.target.value })}
                className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-stone-500">Plantilla WhatsApp Recordatorio</label>
              <textarea
                rows={3}
                value={cfgDraft.whatsapp_reminder_template}
                onChange={(e) => setCfgDraft((c) => c && { ...c, whatsapp_reminder_template: e.target.value })}
                className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-xs"
              />
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={cfgDraft.allow_public_cancellation}
                onChange={(e) => setCfgDraft((c) => c && { ...c, allow_public_cancellation: e.target.checked })}
                className="accent-emerald-600"
              />
              Permitir al cliente cancelar desde &quot;Consultar mi Cita&quot; (respetando ventana horaria)
            </label>
            <button
              type="button"
              disabled={saving}
              onClick={() => postEntity({ entity: 'config', config: cfgDraft }, 'Configuración guardada')}
              className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              <Check className="w-4 h-4" /> Guardar Configuración General
            </button>
          </div>

          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
            <h2 className="font-bold text-sm">Preguntas Previas / Triaje</h2>
            <select
              value={qForm.service_id}
              onChange={(e) => setQForm((f) => ({ ...f, service_id: e.target.value }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
            >
              <option value="">Aplica a todos los servicios</option>
              {data.services.map((sv) => <option key={sv.id} value={sv.id}>{sv.name}</option>)}
            </select>
            <input
              type="text"
              placeholder="Ej. Motivo de consulta o alergias conocidas"
              value={qForm.question_text}
              onChange={(e) => setQForm((f) => ({ ...f, question_text: e.target.value }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
            />
            <div className="flex items-center justify-between gap-3">
              <select
                value={qForm.field_type}
                onChange={(e) => setQForm((f) => ({ ...f, field_type: e.target.value as any }))}
                className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm"
              >
                <option value="TEXT">Texto corto</option>
                <option value="TEXTAREA">Texto largo</option>
                <option value="BOOLEAN">Sí / No</option>
              </select>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={qForm.is_required}
                  onChange={(e) => setQForm((f) => ({ ...f, is_required: e.target.checked }))}
                  className="accent-emerald-600"
                />
                Obligatoria
              </label>
            </div>
            <button
              type="button"
              disabled={saving || !qForm.question_text.trim()}
              onClick={async () => {
                await postEntity(
                  { entity: 'question', ...qForm, service_id: qForm.service_id || null },
                  'Pregunta guardada'
                );
                setQForm((f) => ({ ...f, question_text: '' }));
              }}
              className="w-full py-2 rounded-xl bg-stone-900 dark:bg-white dark:text-zinc-900 text-white text-xs font-bold"
            >
              Agregar Pregunta
            </button>
            <div className="divide-y divide-stone-100 dark:divide-zinc-800 max-h-56 overflow-y-auto">
              {data.questions.map((q) => (
                <div key={q.id} className="py-2 flex items-center justify-between text-xs">
                  <span>{q.question_text} {q.is_required ? '(Obligatoria)' : ''}</span>
                  <button type="button" onClick={() => deleteEntity('question', q.id)} className="text-rose-600 p-1">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
