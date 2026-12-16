'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { toast } from 'sonner';
import { Store, Plus, CheckCircle2, MapPin, Phone, Star, Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ModalPortal } from '@/components/ui/modal-portal';

type StoreType = 'STORE' | 'WAREHOUSE_HUB' | 'DARK_STORE';

const STORE_TYPE_META: Record<StoreType, { label: string; badgeClass: string }> = {
  STORE: {
    label: 'Tienda Pública',
    badgeClass: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
  },
  WAREHOUSE_HUB: {
    label: 'Galpón / CEDIS',
    badgeClass: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  DARK_STORE: {
    label: 'Dark Store',
    badgeClass: 'bg-purple-500/10 text-purple-600 dark:text-purple-400',
  },
};

interface StoreRow {
  id: string;
  name: string;
  code: string;
  address: string;
  phone: string | null;
  whatsapp_number: string | null;
  tax_id: string | null;
  store_type: StoreType;
  is_public_pickup: boolean;
  parent_store_id: string | null;
  resupply_from_store_id: string | null;
  timezone: string;
  is_default: boolean;
  is_active: boolean;
}

export default function StoresAdminPage() {
  const params = useParams();
  const slug = (params?.slug as string) || '';

  const [stores, setStores] = useState<StoreRow[]>([]);
  const [maxStores, setMaxStores] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const defaultTz =
    typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
      : 'UTC';
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<StoreRow | null>(null);
  const [form, setForm] = useState({
    name: '',
    code: '',
    address: '',
    phone: '',
    whatsapp_number: '',
    tax_id: '',
    store_type: 'STORE' as StoreType,
    is_public_pickup: true,
    parent_store_id: '',
    resupply_from_store_id: '',
    timezone: defaultTz,
  });

  const loadStores = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/stores`);
      const data = await res.json();
      if (data.success) {
        setStores(data.stores || []);
        setMaxStores(data.max_stores ?? 1);
      }
    } catch {
      toast.error('Error al cargar sucursales');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadStores();
    });
    return () => {
      active = false;
    };
  }, [loadStores]);

  const activeCount = stores.filter((s) => s.is_active).length;
  const quotaReached = activeCount >= maxStores;
  const storeNameById = Object.fromEntries(stores.map((s) => [s.id, s.name]));

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: '',
      code: '',
      address: '',
      phone: '',
      whatsapp_number: '',
      tax_id: '',
      store_type: 'STORE',
      is_public_pickup: true,
      parent_store_id: '',
      resupply_from_store_id: '',
      timezone: defaultTz,
    });
    setModalOpen(true);
  };

  const openEdit = (s: StoreRow) => {
    setEditing(s);
    setForm({
      name: s.name,
      code: s.code,
      address: s.address,
      phone: s.phone || '',
      whatsapp_number: s.whatsapp_number || '',
      tax_id: s.tax_id || '',
      store_type: s.store_type || 'STORE',
      is_public_pickup: s.store_type === 'WAREHOUSE_HUB' ? false : s.is_public_pickup !== false,
      parent_store_id: s.parent_store_id || '',
      resupply_from_store_id: s.resupply_from_store_id || '',
      timezone: s.timezone || defaultTz,
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        is_public_pickup: form.store_type === 'WAREHOUSE_HUB' ? false : form.is_public_pickup,
        parent_store_id: form.parent_store_id || null,
        resupply_from_store_id: form.resupply_from_store_id || null,
      };
      const res = await fetch(`/api/tenant/${slug}/stores`, {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editing ? { id: editing.id, ...payload } : payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Error al guardar sucursal');
        return;
      }
      toast.success(editing ? 'Sucursal actualizada' : 'Sucursal creada con su caja POS');
      setModalOpen(false);
      loadStores();
    } catch {
      toast.error('Error de conexión');
    } finally {
      setSaving(false);
    }
  };

  const handleSetDefault = async (store: StoreRow) => {
    try {
      const res = await fetch(`/api/tenant/${slug}/stores`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: store.id, is_default: true }),
      });
      if (!res.ok) {
        toast.error('No se pudo cambiar sede principal');
        return;
      }
      toast.success(`${store.name} marcada como sede principal`);
      loadStores();
    } catch {
      toast.error('Error de conexión');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Store className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
            Red de Tiendas y Sucursales
          </h1>
          <p className="text-sm text-stone-500 dark:text-zinc-400 mt-1">
            Sedes activas: <span className="font-semibold text-stone-950 dark:text-white">{activeCount}</span> de{' '}
            <span className="font-semibold text-stone-950 dark:text-white">{maxStores}</span> permitidas por tu plan.
          </p>
        </div>

        <Button onClick={openCreate} disabled={quotaReached} className="min-h-11 sm:min-h-0 gap-2">
          <Plus className="h-4 w-4" />
          {quotaReached ? 'Límite de plan alcanzado' : 'Nueva Sucursal'}
        </Button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2].map((i) => (
            <div key={i} className="h-44 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {stores.map((s) => (
            <div
              key={s.id}
              className="rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] p-5 flex flex-col justify-between gap-4 shadow-sm"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-xs font-mono text-stone-500 dark:text-zinc-400">{s.code}</span>
                    <h3 className="font-semibold text-lg leading-tight">{s.name}</h3>
                  </div>
                  {s.is_default ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-600">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Principal
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full bg-stone-100 dark:bg-zinc-800 px-2.5 py-0.5 text-xs font-medium text-stone-500 dark:text-zinc-400">
                      {s.is_active ? 'Activa' : 'Inactiva'}
                    </span>
                  )}
                </div>

                <div className="text-sm text-stone-500 dark:text-zinc-400 space-y-1 pt-1">
                  <p className="flex items-start gap-2">
                    <MapPin className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{s.address}</span>
                  </p>
                  {s.phone && (
                    <p className="flex items-center gap-2">
                      <Phone className="h-4 w-4 shrink-0" />
                      <span>{s.phone}</span>
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {(() => {
                      const meta = STORE_TYPE_META[s.store_type || 'STORE'];
                      return (
                        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}>
                          {meta.label}
                        </span>
                      );
                    })()}
                    {s.store_type !== 'WAREHOUSE_HUB' && (
                      <span className="inline-flex items-center rounded-full bg-stone-100 dark:bg-zinc-800 px-2 py-0.5 text-[11px]">
                        {s.is_public_pickup !== false ? 'Pickup público' : 'Sin pickup'}
                      </span>
                    )}
                    {s.resupply_from_store_id && storeNameById[s.resupply_from_store_id] && (
                      <span className="inline-flex items-center rounded-full bg-stone-100 dark:bg-zinc-800 px-2 py-0.5 text-[11px]">
                        Pull: {storeNameById[s.resupply_from_store_id]}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t gap-2">
                <Button variant="outline" size="sm" onClick={() => openEdit(s)} className="min-h-11 sm:min-h-0 gap-1.5">
                  <Pencil className="h-3.5 w-3.5" /> Editar
                </Button>
                {!s.is_default && s.is_active && s.store_type !== 'WAREHOUSE_HUB' && (
                  <Button variant="ghost" size="sm" onClick={() => handleSetDefault(s)} className="min-h-11 sm:min-h-0 gap-1.5 text-xs">
                    <Star className="h-3.5 w-3.5" /> Hacer Principal
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <ModalPortal
          isOpen={modalOpen}
          onClose={() => !saving && setModalOpen(false)}
          closeOnBackdropClick={!saving}
          closeOnEscape={!saving}
        >
          <div className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 text-stone-950 dark:text-zinc-100 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">
                {editing ? 'Editar Sucursal' : 'Registrar Nueva Sucursal'}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Cerrar modal de sucursal" className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-stone-500 dark:text-zinc-400 hover:text-stone-950 dark:hover:text-white cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label className="text-xs font-medium">Nombre de la Sede *</label>
                <Input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Ej. Sede Chacao"
                />
              </div>

              {!editing && (
                <div>
                  <label className="text-xs font-medium">Código Único *</label>
                  <Input
                    required
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                    placeholder="Ej. SUC-02"
                  />
                </div>
              )}

              <div>
                <label className="text-xs font-medium">Dirección Física *</label>
                <Input
                  required
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  placeholder="Av. Principal..."
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium">Teléfono</label>
                  <Input
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+1 555 000 0000"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium">WhatsApp Pedidos</label>
                  <Input
                    value={form.whatsapp_number}
                    onChange={(e) => setForm({ ...form, whatsapp_number: e.target.value })}
                    placeholder="+1 555 000 0000"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium">Tipo de Sede</label>
                  <select
                    value={form.store_type}
                    onChange={(e) => {
                      const nextType = e.target.value as StoreType;
                      setForm({
                        ...form,
                        store_type: nextType,
                        is_public_pickup: nextType === 'STORE',
                      });
                    }}
                    className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-base sm:text-xs"
                  >
                    <option value="STORE">Tienda Pública (STORE)</option>
                    <option value="WAREHOUSE_HUB">Galpón / CEDIS (WAREHOUSE_HUB)</option>
                    <option value="DARK_STORE">Dark Store (Solo Delivery)</option>
                  </select>
                </div>
                <div className="flex items-end pb-1.5">
                  <label className="min-h-11 sm:min-h-0 flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.store_type === 'WAREHOUSE_HUB' ? false : form.is_public_pickup}
                      disabled={form.store_type === 'WAREHOUSE_HUB'}
                      onChange={(e) => setForm({ ...form, is_public_pickup: e.target.checked })}
                      className="w-5 h-5 sm:w-4 sm:h-4 rounded border-stone-300 dark:border-zinc-700"
                    />
                    Permite Retiro Público (PICKUP)
                  </label>
                </div>
              </div>

              {stores.length > 1 && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium">Sede Matriz (Opcional)</label>
                    <select
                      value={form.parent_store_id}
                      onChange={(e) => setForm({ ...form, parent_store_id: e.target.value })}
                      className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-base sm:text-xs"
                    >
                      <option value="">Ninguna (Independiente)</option>
                      {stores
                        .filter((st) => st.id !== editing?.id)
                        .map((st) => (
                          <option key={st.id} value={st.id}>{st.name}</option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-medium">Reabastecer desde (CEDIS)</label>
                    <select
                      value={form.resupply_from_store_id}
                      onChange={(e) => setForm({ ...form, resupply_from_store_id: e.target.value })}
                      className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-base sm:text-xs"
                    >
                      <option value="">Sin Pull automático</option>
                      {stores
                        .filter((st) => st.id !== editing?.id)
                        .map((st) => (
                          <option key={st.id} value={st.id}>{st.name} ({st.code})</option>
                        ))}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="text-xs font-medium">ID Fiscal / Tax ID (Opcional)</label>
                <Input
                  value={form.tax_id}
                  onChange={(e) => setForm({ ...form, tax_id: e.target.value })}
                  placeholder="Ej. TAX-123456"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setModalOpen(false)} className="min-h-11 sm:min-h-0">
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving} className="min-h-11 sm:min-h-0">
                  {saving ? 'Guardando...' : editing ? 'Actualizar' : 'Crear Sucursal'}
                </Button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}
