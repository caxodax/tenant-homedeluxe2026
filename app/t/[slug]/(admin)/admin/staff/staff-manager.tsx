'use client';

import dynamic from 'next/dynamic';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  RefreshCw,
  Search,
  SlidersHorizontal,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  ROLE_LABELS_ES,
  ROLE_PERMISSIONS,
  getAvailablePermissions,
  getAvailableRoles,
  type StaffRole,
} from '@/lib/auth/rbac';
import {
  parsePositiveIntParam,
  useUrlQuerySync,
} from '@/lib/ui/use-url-query-state';
import type { StaffCreateModalProps } from './staff-create-modal';
import type { StaffPermissionsModalProps } from './staff-permissions-modal';
import type { StaffRow, StoreOption } from './staff-shared';

const StaffCreateModal = dynamic<StaffCreateModalProps>(
  () => import('./staff-create-modal').then((m) => m.StaffCreateModal),
  { ssr: false }
);
const StaffPermissionsModal = dynamic<StaffPermissionsModalProps>(
  () => import('./staff-permissions-modal').then((m) => m.StaffPermissionsModal),
  { ssr: false }
);

function StaffManagerInner({
  slug,
  currentStaffId,
  initialActivePlugins = [],
}: {
  slug: string;
  currentStaffId: string;
  initialActivePlugins?: string[];
}) {
  const searchParams = useSearchParams();
  const [staffList, setStaffList] = useState<StaffRow[]>([]);
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [activePlugins, setActivePlugins] = useState<string[]>(initialActivePlugins);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [permissionsModalMember, setPermissionsModalMember] = useState<StaffRow | null>(null);

  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [roleFilter, setRoleFilter] = useState<string>(() => {
    const raw = (searchParams.get('role') ?? 'ALL').toUpperCase();
    return raw === 'ALL' || raw in ROLE_LABELS_ES ? raw : 'ALL';
  });
  const [page, setPage] = useState(() => parsePositiveIntParam(searchParams.get('page'), 1));
  const PAGE_SIZE = 8;

  const [resetId, setResetId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  useUrlQuerySync(
    { search: search.trim(), role: roleFilter, page },
    { search: '', role: 'ALL', page: 1 }
  );

  const assignableRoles = useMemo(() => getAvailableRoles(activePlugins), [activePlugins]);
  const availablePermissions = useMemo(() => getAvailablePermissions(activePlugins), [activePlugins]);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/admin/${slug}/staff`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error cargando equipo');
      setStaffList(data.staff || []);
      if (Array.isArray(data.stores)) {
        setStores(data.stores);
      }
      if (Array.isArray(data.active_plugins)) {
        setActivePlugins(data.active_plugins);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error cargando personal';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadStaff();
    });
    return () => {
      active = false;
    };
  }, [loadStaff]);

  const handleRoleChange = async (member: StaffRow, nextRole: StaffRole) => {
    if (nextRole === member.role) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/${slug}/staff`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: member.id, role: nextRole }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo cambiar el rol');
      toast.success(`Rol de ${member.full_name} actualizado a ${ROLE_LABELS_ES[nextRole]}`);
      await loadStaff();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error actualizando rol');
    } finally {
      setSaving(false);
    }
  };

  const handleStoreChange = async (member: StaffRow, nextStoreId: string) => {
    const normalized = nextStoreId || null;
    if (normalized === (member.assigned_store_id || null)) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/${slug}/staff`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: member.id, assigned_store_id: normalized }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo asignar la sucursal');
      toast.success(`Sucursal de ${member.full_name} actualizada`);
      await loadStaff();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al asignar sucursal');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (member: StaffRow) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/${slug}/staff`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: member.id, is_active: !member.is_active }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo actualizar estado');
      toast.success(`${member.full_name} ${!member.is_active ? 'activado' : 'desactivado'}`);
      await loadStaff();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al actualizar estado');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async (id: string) => {
    if (resetPassword.length < 6) {
      toast.error('Mínimo 6 caracteres para la nueva contraseña');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/${slug}/staff`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, password: resetPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error asignando contraseña');
      toast.success('Contraseña actualizada correctamente');
      setResetId(null);
      setResetPassword('');
      await loadStaff();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error guardando contraseña');
    } finally {
      setSaving(false);
    }
  };

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staffList.filter((m) => {
      if (roleFilter !== 'ALL' && m.role !== roleFilter) return false;
      if (!q) return true;
      return (
        m.full_name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        (m.phone && m.phone.includes(q)) ||
        ROLE_LABELS_ES[m.role]?.toLowerCase().includes(q)
      );
    });
  }, [staffList, search, roleFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredStaff.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginatedStaff = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredStaff.slice(start, start + PAGE_SIZE);
  }, [filteredStaff, currentPage]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-stone-950 dark:text-white tracking-tight">
            Equipo y Control de Accesos
          </h1>
          <p className="text-sm text-stone-600 dark:text-zinc-400 mt-1">
            Administra los usuarios del comercio, asigna roles operativos y personaliza los módulos visibles por miembro.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={loadStaff}
            disabled={loading}
            className="min-h-11 sm:min-h-0 sm:h-9 px-3 bg-white dark:bg-zinc-900 border-stone-200 dark:border-zinc-800 font-semibold"
            title="Recargar listado"
          >
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </Button>

          <Button
            size="sm"
            onClick={() => setIsCreateModalOpen(true)}
            className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs gap-1.5 cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            <span>Nuevo Usuario</span>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {assignableRoles.map((r) => {
          const selected = roleFilter === r;
          return (
            <button
              key={r}
              type="button"
              aria-pressed={selected}
              onClick={() => {
                setRoleFilter((prev) => (prev === r ? 'ALL' : r));
                setPage(1);
              }}
              className={`min-h-11 text-left p-3 rounded-2xl border space-y-1 shadow-2xs transition cursor-pointer ${
                selected
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 ring-1 ring-emerald-500/30'
                  : 'bg-white dark:bg-[#141416] border-stone-200/80 dark:border-zinc-800/80 hover:border-stone-300 dark:hover:border-zinc-700'
              }`}
            >
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-stone-900 dark:text-zinc-100 truncate">
                {ROLE_LABELS_ES[r]}
              </p>
              <p className="text-[10px] text-stone-500 dark:text-zinc-400 truncate">
                {ROLE_PERMISSIONS[r]?.length || 0} módulos base
              </p>
            </button>
          );
        })}
      </div>

      <div className="p-3.5 rounded-2xl border border-stone-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#141416] flex flex-col sm:flex-row items-center justify-between gap-3 shadow-2xs">
        <div className="relative w-full sm:max-w-xs">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            type="text"
            placeholder="Buscar por nombre, correo..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="pl-9 min-h-11 sm:min-h-0 sm:h-9 sm:text-xs bg-stone-50 dark:bg-zinc-900"
          />
        </div>

        <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
          <select
            aria-label="Filtrar personal por rol"
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value);
              setPage(1);
            }}
            className="min-h-11 sm:min-h-0 sm:h-9 w-full sm:w-auto px-3 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-base sm:text-xs font-semibold text-stone-900 dark:text-zinc-100 focus:outline-none"
          >
            <option value="ALL">Todos los Roles ({staffList.length})</option>
            {assignableRoles.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS_ES[r]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="bg-white dark:bg-[#141416] border border-stone-200/80 dark:border-zinc-800/80 rounded-2xl p-4 sm:p-5 space-y-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-extrabold text-stone-950 dark:text-white uppercase tracking-wider flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-600" />
            <span>Personal Registrado ({filteredStaff.length})</span>
          </h2>
          {totalPages > 1 && (
            <span className="text-xs text-stone-500 font-medium">
              Página {currentPage} de {totalPages}
            </span>
          )}
        </div>

        {loading ? (
          <div className="space-y-3 py-4 animate-pulse" aria-busy="true" aria-label="Cargando equipo">
            {[1, 2, 3].map((idx) => (
              <div key={idx} className="h-16 rounded-2xl bg-stone-100 dark:bg-zinc-900" />
            ))}
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="p-6 rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/50 dark:bg-rose-950/20 text-center space-y-3"
          >
            <AlertCircle className="w-8 h-8 mx-auto text-rose-500" />
            <div className="space-y-1">
              <p className="text-sm font-bold text-stone-950 dark:text-white">
                No se pudo cargar el equipo
              </p>
              <p className="text-xs text-stone-500 dark:text-zinc-400">{loadError}</p>
            </div>
            <Button
              type="button"
              onClick={() => void loadStaff()}
              className="min-h-11 sm:min-h-9 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Reintentar
            </Button>
          </div>
        ) : paginatedStaff.length === 0 ? (
          <div className="py-12 text-center text-stone-500 space-y-1">
            <p className="text-sm font-bold">No se encontraron usuarios</p>
            <p className="text-xs">Prueba ajustando la búsqueda o los filtros.</p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {paginatedStaff.map((member) => {
              const isCustom = Array.isArray(member.custom_permissions) && member.custom_permissions.length > 0;
              const permsCount = member.role === 'OWNER'
                ? 'Acceso Total'
                : isCustom
                  ? `${member.custom_permissions?.length} módulos (Personalizado)`
                  : `${ROLE_PERMISSIONS[member.role]?.length || 0} módulos (Por rol)`;

              return (
                <div
                  key={member.id}
                  className="p-3.5 rounded-xl border border-stone-200/80 dark:border-zinc-800/80 bg-stone-50/50 dark:bg-zinc-900/40 space-y-3 transition hover:border-stone-300 dark:hover:border-zinc-700"
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-stone-950 dark:text-white truncate">
                          {member.full_name}
                        </span>
                        {member.id === currentStaffId && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                            Tú
                          </span>
                        )}
                        {member.is_active ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                            <CheckCircle2 className="w-3 h-3" />
                            Activo
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                            <XCircle className="w-3 h-3" />
                            Inactivo
                          </span>
                        )}
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          member.role === 'OWNER'
                            ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300'
                            : isCustom
                              ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300'
                              : 'bg-stone-100 text-stone-700 border-stone-200 dark:bg-zinc-800 dark:text-zinc-300'
                        }`}>
                          {permsCount}
                        </span>
                        {!member.has_password && !member.has_supabase_link && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                            Sin clave
                          </span>
                        )}
                        {(() => {
                          const regCount = new Set(
                            [member.assigned_store_id, ...(member.accessible_store_ids || [])].filter(Boolean)
                          ).size;
                          return regCount > 1 ? (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                              Regional ({regCount} sedes)
                            </span>
                          ) : null;
                        })()}
                      </div>
                      <p className="text-xs font-mono text-stone-600 dark:text-zinc-400">
                        {member.email}
                        {member.phone ? ` · ${member.phone}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {stores.length > 1 && (
                        <select
                          aria-label={`Sede asignada para ${member.full_name}`}
                          value={member.assigned_store_id || ''}
                          disabled={saving || member.role === 'OWNER'}
                          onChange={(e) => handleStoreChange(member, e.target.value)}
                          title="Sede asignada"
                          className="min-h-11 sm:min-h-0 sm:h-8 rounded-lg border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2 text-base sm:text-xs font-medium text-stone-800 dark:text-zinc-200 focus:outline-none disabled:opacity-60"
                        >
                          <option value="">{member.role === 'OWNER' || member.role === 'MANAGER' || member.role === 'ACCOUNTANT' ? 'Todas las sedes' : 'Sin sede'}</option>
                          {stores.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.name}
                            </option>
                          ))}
                        </select>
                      )}

                      <div className="flex items-center gap-1">
                        <select
                          aria-label={`Rol operativo de ${member.full_name}`}
                          value={member.role}
                          disabled={saving || member.role === 'OWNER'}
                          onChange={(e) => handleRoleChange(member, e.target.value as StaffRole)}
                          className="min-h-11 sm:min-h-0 sm:h-8 rounded-lg border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2 text-base sm:text-xs font-bold text-stone-900 dark:text-zinc-100 focus:outline-none disabled:opacity-60"
                        >
                          {assignableRoles.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS_ES[r]}
                            </option>
                          ))}
                        </select>
                      </div>

                      {member.role !== 'OWNER' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setPermissionsModalMember(member)}
                          className="min-h-11 sm:min-h-0 sm:h-8 px-2.5 text-xs font-bold text-stone-700 dark:text-zinc-300 hover:text-stone-950 dark:hover:text-white gap-1"
                          title="Personalizar qué módulos puede ver"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Módulos</span>
                        </Button>
                      )}

                      <Button
                        size="sm"
                        variant="outline"
                        disabled={saving}
                        onClick={() => {
                          setResetId((prev) => (prev === member.id ? null : member.id));
                          setResetPassword('');
                        }}
                        className="min-h-11 sm:min-h-0 sm:h-8 px-2.5 text-xs font-semibold"
                        title={member.has_password ? 'Cambiar contraseña' : 'Crear contraseña'}
                      >
                        <KeyRound className="w-3.5 h-3.5 mr-1 text-stone-500" />
                        <span>{member.has_password ? 'Clave' : 'Asignar'}</span>
                      </Button>

                      {member.role !== 'OWNER' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={saving}
                          onClick={() => handleToggleActive(member)}
                          className={`min-h-11 sm:min-h-0 sm:h-8 px-2.5 text-xs font-semibold ${
                            member.is_active
                              ? 'text-rose-600 border-rose-200 dark:border-rose-900/50 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                              : 'text-emerald-600 border-emerald-200 dark:border-emerald-900/50 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                          }`}
                        >
                          {member.is_active ? 'Desactivar' : 'Activar'}
                        </Button>
                      )}
                    </div>
                  </div>

                  {resetId === member.id && (
                    <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-stone-200/80 dark:border-zinc-800 animate-in fade-in">
                      <Input
                        type="password"
                        minLength={6}
                        value={resetPassword}
                        onChange={(e) => setResetPassword(e.target.value)}
                        placeholder="Nueva contraseña (mín. 6 caracteres)"
                        className="max-w-xs min-h-11 sm:min-h-0 sm:h-8 sm:text-xs bg-white dark:bg-zinc-950"
                      />
                      <Button
                        size="sm"
                        disabled={saving}
                        onClick={() => handleResetPassword(member.id)}
                        className="min-h-11 sm:min-h-0 sm:h-8 px-3 bg-stone-900 hover:bg-stone-800 dark:bg-white dark:text-stone-900 text-white font-bold text-xs"
                      >
                        Guardar Clave
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setResetId(null)}
                        className="min-h-11 sm:min-h-0 sm:h-8 px-2 text-xs text-stone-500"
                      >
                        Cancelar
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-3 border-t border-stone-200/80 dark:border-zinc-800">
            <span className="text-xs text-stone-500">
              Mostrando {paginatedStaff.length} de {filteredStaff.length} miembros
            </span>

            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1}
                className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 p-0"
                title="Página anterior"
                aria-label="Página anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>

              <span className="px-2.5 text-xs font-mono font-bold text-stone-800 dark:text-zinc-200">
                {currentPage} / {totalPages}
              </span>

              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 p-0"
                title="Página siguiente"
                aria-label="Página siguiente"
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {isCreateModalOpen && (
        <StaffCreateModal
          slug={slug}
          isOpen={isCreateModalOpen}
          stores={stores}
          assignableRoles={assignableRoles}
          availablePermissions={availablePermissions}
          onClose={() => setIsCreateModalOpen(false)}
          onCreated={loadStaff}
        />
      )}

      {permissionsModalMember && (
        <StaffPermissionsModal
          key={permissionsModalMember.id}
          slug={slug}
          member={permissionsModalMember}
          stores={stores}
          availablePermissions={availablePermissions}
          onClose={() => setPermissionsModalMember(null)}
          onSaved={loadStaff}
        />
      )}
    </div>
  );
}

export function StaffManager(props: {
  slug: string;
  currentStaffId: string;
  initialActivePlugins?: string[];
}) {
  return (
    <Suspense fallback={null}>
      <StaffManagerInner {...props} />
    </Suspense>
  );
}
