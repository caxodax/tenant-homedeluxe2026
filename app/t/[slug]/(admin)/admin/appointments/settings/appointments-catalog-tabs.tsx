'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type {
  ApptResourceDTO,
  ApptResourceServiceDTO,
  ApptServiceDTO,
  ApptSpecialtyDTO,
  ApptStaffDTO,
  ApptStoreDTO,
  ApptTaxRateDTO,
} from '@/lib/plugins/appointments-booking';

export interface AppointmentsCatalogTabsProps {
  tab: 'specialties' | 'services' | 'resources';
  saving: boolean;
  specialties: ApptSpecialtyDTO[];
  services: ApptServiceDTO[];
  resources: ApptResourceDTO[];
  resource_services: ApptResourceServiceDTO[];
  stores: ApptStoreDTO[];
  staff_list: ApptStaffDTO[];
  tax_rates: ApptTaxRateDTO[];
  primaryCurrency: string;
  specialtyLabel: string;
  specialistLabel: string;
  onPostEntity: (payload: Record<string, unknown>, okMsg: string) => Promise<void>;
  onRequestDelete: (target: { entity: string; id: string; label: string }) => void;
}

export function AppointmentsCatalogTabs({
  tab,
  saving,
  specialties,
  services,
  resources,
  resource_services,
  stores,
  staff_list,
  tax_rates,
  primaryCurrency,
  specialtyLabel,
  specialistLabel,
  onPostEntity,
  onRequestDelete,
}: AppointmentsCatalogTabsProps) {
  const [specForm, setSpecForm] = useState({
    name: '',
    color_hex: '#059669',
    enforce_one_active_per_customer: true,
  });
  const [svcForm, setSvcForm] = useState({
    specialty_id: specialties[0]?.id || '',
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
    primary_store_id: stores[0]?.id || '',
    display_name: '',
    title_or_role: '',
    service_ids: [] as string[],
  });

  const effectiveSpecialtyId = svcForm.specialty_id || specialties[0]?.id || '';
  const effectivePrimaryStoreId = resForm.primary_store_id || stores[0]?.id || '';

  if (tab === 'specialties') {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
          <h2 className="font-bold text-sm">Nueva {specialtyLabel}</h2>
          <input
            type="text"
            aria-label={`Nombre de ${specialtyLabel}`}
            placeholder="Ej. Medicina General, Barbería, Odontología..."
            value={specForm.name}
            onChange={(e) => setSpecForm((f) => ({ ...f, name: e.target.value }))}
            className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
          />
          <div className="flex items-center gap-3">
            <label className="text-xs font-semibold text-stone-600 dark:text-zinc-300">Color</label>
            <input
              type="color"
              aria-label="Color de especialidad"
              value={specForm.color_hex}
              onChange={(e) => setSpecForm((f) => ({ ...f, color_hex: e.target.value }))}
              className="w-10 h-8 rounded cursor-pointer"
            />
          </div>
          <label className="flex items-start gap-2 text-xs text-stone-600 dark:text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={specForm.enforce_one_active_per_customer}
              onChange={(e) =>
                setSpecForm((f) => ({ ...f, enforce_one_active_per_customer: e.target.checked }))
              }
              className="mt-0.5 accent-emerald-600"
            />
            <span>Bloquear duplicados (máx. 1 cita activa pendiente por cédula en esta especialidad)</span>
          </label>
          <button
            type="button"
            disabled={saving || !specForm.name.trim()}
            onClick={async () => {
              await onPostEntity({ entity: 'specialty', ...specForm }, 'Especialidad creada');
              setSpecForm({ name: '', color_hex: '#059669', enforce_one_active_per_customer: true });
            }}
            className="w-full min-h-11 sm:min-h-0 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> Guardar Especialidad
          </button>
        </div>
        <div className="lg:col-span-2 rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
          <h2 className="font-bold text-sm">Especialidades registradas ({specialties.length})</h2>
          <div className="divide-y divide-stone-100 dark:divide-zinc-800">
            {specialties.map((s) => (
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
                  onClick={() => onRequestDelete({ entity: 'specialty', id: s.id, label: `especialidad "${s.name}"` })}
                  className="min-w-11 min-h-11 sm:min-w-9 sm:min-h-9 inline-flex items-center justify-center p-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg"
                  title="Eliminar especialidad"
                  aria-label={`Eliminar especialidad ${s.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            {specialties.length === 0 && (
              <p className="text-sm text-stone-400 py-6 text-center">Sin especialidades creadas aún.</p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (tab === 'services') {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
          <h2 className="font-bold text-sm">Nuevo Servicio Reservable</h2>
          <select
            aria-label="Especialidad del servicio"
            value={effectiveSpecialtyId}
            onChange={(e) => setSvcForm((f) => ({ ...f, specialty_id: e.target.value }))}
            className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
          >
            <option value="">Selecciona especialidad...</option>
            {specialties.map((sp) => (
              <option key={sp.id} value={sp.id}>
                {sp.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            aria-label="Nombre del servicio"
            placeholder="Nombre del servicio (ej. Consulta Médica)"
            value={svcForm.name}
            onChange={(e) => setSvcForm((f) => ({ ...f, name: e.target.value }))}
            className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] font-semibold text-stone-500">Duración (min)</label>
              <input
                type="number"
                min={5}
                value={svcForm.duration_minutes}
                onChange={(e) => setSvcForm((f) => ({ ...f, duration_minutes: Number(e.target.value) }))}
                className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-stone-500">Buffer post (min)</label>
              <input
                type="number"
                min={0}
                value={svcForm.buffer_after_min}
                onChange={(e) => setSvcForm((f) => ({ ...f, buffer_after_min: Number(e.target.value) }))}
                className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] font-semibold text-stone-500">Precio ({primaryCurrency})</label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={svcForm.price_primary}
                onChange={(e) => setSvcForm((f) => ({ ...f, price_primary: Number(e.target.value) }))}
                className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-stone-500">Modalidad</label>
              <select
                aria-label="Modalidad del servicio"
                value={svcForm.modality}
                onChange={(e) =>
                  setSvcForm((f) => ({
                    ...f,
                    modality: e.target.value as 'IN_PERSON' | 'VIDEO' | 'HOME',
                  }))
                }
                className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
              >
                <option value="IN_PERSON">Presencial</option>
                <option value="VIDEO">Videollamada</option>
                <option value="HOME">A domicilio</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] font-semibold text-stone-500">Abono / Seña</label>
              <select
                aria-label="Modo de abono"
                value={svcForm.deposit_mode}
                onChange={(e) =>
                  setSvcForm((f) => ({
                    ...f,
                    deposit_mode: e.target.value as 'NONE' | 'FIXED' | 'PERCENT',
                  }))
                }
                className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
              >
                <option value="NONE">Sin abono previo</option>
                <option value="FIXED">Monto fijo ({primaryCurrency})</option>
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
                className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm disabled:opacity-50"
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
          {!svcForm.is_tax_exempt && tax_rates.length > 0 && (
            <select
              aria-label="Tasa de impuesto"
              value={svcForm.tax_rate_id}
              onChange={(e) => setSvcForm((f) => ({ ...f, tax_rate_id: e.target.value }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
            >
              <option value="">Impuesto por defecto</option>
              {tax_rates.map((tr) => (
                <option key={tr.id} value={tr.id}>
                  {tr.name} ({tr.rate_percent}%)
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={saving || !effectiveSpecialtyId || !svcForm.name.trim()}
            onClick={async () => {
              await onPostEntity(
                {
                  entity: 'service',
                  ...svcForm,
                  specialty_id: effectiveSpecialtyId,
                  tax_rate_id: svcForm.is_tax_exempt ? null : svcForm.tax_rate_id || null,
                  deposit_value: svcForm.deposit_mode === 'NONE' ? 0 : svcForm.deposit_value,
                },
                'Servicio guardado'
              );
              setSvcForm((f) => ({ ...f, name: '' }));
            }}
            className="w-full min-h-11 sm:min-h-0 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> Guardar Servicio
          </button>
        </div>
        <div className="lg:col-span-2 rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
          <h2 className="font-bold text-sm">Servicios activos ({services.length})</h2>
          <div className="divide-y divide-stone-100 dark:divide-zinc-800">
            {services.map((sv) => {
              const sp = specialties.find((x) => x.id === sv.specialty_id);
              return (
                <div key={sv.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-sm">{sv.name}</p>
                    <p className="text-xs text-stone-500">
                      {sp?.name || '—'} · {sv.duration_minutes} min (+{sv.buffer_after_min}m buffer) ·{' '}
                      <strong>
                        {Number(sv.price_primary).toFixed(2)} {primaryCurrency}
                      </strong>{' '}
                      ·{' '}
                      {sv.deposit_mode === 'NONE'
                        ? 'Sin abono'
                        : sv.deposit_mode === 'PERCENT'
                          ? `Abono ${sv.deposit_value}%`
                          : `Abono ${sv.deposit_value} ${primaryCurrency}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRequestDelete({ entity: 'service', id: sv.id, label: `servicio "${sv.name}"` })}
                    className="min-w-11 min-h-11 sm:min-w-9 sm:min-h-9 inline-flex items-center justify-center p-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg"
                    aria-label={`Eliminar servicio ${sv.name}`}
                    title="Eliminar servicio"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
        <h2 className="font-bold text-sm">Nuevo {specialistLabel} / Sala</h2>
        <select
          aria-label="Tipo de recurso"
          value={resForm.resource_type}
          onChange={(e) =>
            setResForm((f) => ({
              ...f,
              resource_type: e.target.value as 'STAFF' | 'ROOM' | 'EQUIPMENT',
            }))
          }
          className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
        >
          <option value="STAFF">Especialista / Profesional</option>
          <option value="ROOM">Consultorio / Sillón / Cabina</option>
          <option value="EQUIPMENT">Equipo Compartido</option>
        </select>
        {resForm.resource_type === 'STAFF' && (
          <select
            aria-label="Cuenta de staff vinculada"
            value={resForm.staff_id}
            onChange={(e) => {
              const stf = staff_list.find((s) => s.id === e.target.value);
              setResForm((f) => ({
                ...f,
                staff_id: e.target.value,
                display_name: f.display_name || stf?.full_name || '',
              }));
            }}
            className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
          >
            <option value="">Vincular cuenta de Staff (opcional)</option>
            {staff_list.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name} ({s.role})
              </option>
            ))}
          </select>
        )}
        <input
          type="text"
          aria-label="Nombre visible del recurso"
          placeholder="Nombre visible (ej. Dra. María Pérez)"
          value={resForm.display_name}
          onChange={(e) => setResForm((f) => ({ ...f, display_name: e.target.value }))}
          className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
        />
        <input
          type="text"
          aria-label="Título o cargo"
          placeholder="Título o cargo (ej. Médico Cirujano / Barbero)"
          value={resForm.title_or_role}
          onChange={(e) => setResForm((f) => ({ ...f, title_or_role: e.target.value }))}
          className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
        />
        <select
          aria-label="Sede base del recurso"
          value={effectivePrimaryStoreId}
          onChange={(e) => setResForm((f) => ({ ...f, primary_store_id: e.target.value }))}
          className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
        >
          <option value="">Sede base (opcional)</option>
          {stores.map((st) => (
            <option key={st.id} value={st.id}>
              {st.name}
            </option>
          ))}
        </select>
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-stone-500">Servicios que presta:</p>
          <div className="max-h-36 overflow-y-auto space-y-1 border border-stone-200 dark:border-zinc-800 rounded-xl p-2">
            {services.map((sv) => {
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
            await onPostEntity(
              {
                entity: 'resource',
                ...resForm,
                staff_id: resForm.staff_id || null,
                primary_store_id: effectivePrimaryStoreId || null,
              },
              'Recurso registrado'
            );
            setResForm((f) => ({ ...f, display_name: '', title_or_role: '', staff_id: '' }));
          }}
          className="w-full min-h-11 sm:min-h-0 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4" /> Guardar Recurso
        </button>
      </div>
      <div className="lg:col-span-2 rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
        <h2 className="font-bold text-sm">Recursos activos ({resources.length})</h2>
        <div className="divide-y divide-stone-100 dark:divide-zinc-800">
          {resources.map((r) => {
            const svcsCount = resource_services.filter((rs) => rs.resource_id === r.id).length;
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
                  onClick={() => onRequestDelete({ entity: 'resource', id: r.id, label: `recurso "${r.display_name}"` })}
                  className="min-w-11 min-h-11 sm:min-w-9 sm:min-h-9 inline-flex items-center justify-center p-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg"
                  aria-label={`Eliminar recurso ${r.display_name}`}
                  title="Eliminar recurso"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
