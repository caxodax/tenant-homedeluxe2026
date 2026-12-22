'use client';

import { useState } from 'react';
import { Check, Eye, EyeOff, ShieldCheck, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ModalPortal } from '@/components/ui/modal-portal';
import {
  ROLE_LABELS_ES,
  ROLE_PERMISSIONS,
  type StaffRole,
  type TenantPermission,
} from '@/lib/auth/rbac';
import {
  RegionalStoresChips,
  toggleStoreId,
  type StoreOption,
} from './staff-shared';

export interface StaffCreateModalProps {
  slug: string;
  isOpen: boolean;
  stores: StoreOption[];
  assignableRoles: StaffRole[];
  availablePermissions: Array<{ id: TenantPermission; label: string; description: string }>;
  onClose: () => void;
  onCreated: () => Promise<void>;
}

export function StaffCreateModal({
  slug,
  isOpen,
  stores,
  assignableRoles,
  availablePermissions,
  onClose,
  onCreated,
}: StaffCreateModalProps) {
  const [saving, setSaving] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<StaffRole>('CASHIER');
  const [assignedStoreId, setAssignedStoreId] = useState<string>(() => stores[0]?.id ?? '');
  const [accessibleStoreIds, setAccessibleStoreIds] = useState<string[]>([]);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>(
    ROLE_PERMISSIONS.CASHIER || []
  );

<<<<<<< ours
  const effectiveStoreId = assignedStoreId || stores[0]?.id || '';
=======
  const isGlobalCapable = role === 'OWNER' || role === 'MANAGER' || role === 'ACCOUNTANT';
  const effectiveStoreId = isGlobalCapable ? assignedStoreId : assignedStoreId || stores[0]?.id || '';
>>>>>>> theirs
  const isDirty = Boolean(fullName.trim() || email.trim() || phone.trim() || password);

  const handleRoleSelection = (nextRole: StaffRole) => {
    setRole(nextRole);
    setSelectedPermissions(ROLE_PERMISSIONS[nextRole] || []);
<<<<<<< ours
=======
    if (nextRole === 'ACCOUNTANT') {
      setAssignedStoreId('');
    }
>>>>>>> theirs
  };

  const handleTogglePermission = (permId: string) => {
    setSelectedPermissions((prev) =>
      prev.includes(permId) ? prev.filter((p) => p !== permId) : [...prev, permId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 6) {
      toast.error('La contraseña debe tener mínimo 6 caracteres');
      return;
    }
    setSaving(true);
    try {
      const normalizedAccessible =
        role === 'OWNER'
          ? []
          : accessibleStoreIds.filter((id) => id !== effectiveStoreId);
      const res = await fetch(`/api/admin/${slug}/staff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fullName.trim(),
          email: email.trim(),
          phone: phone.trim() || null,
          role,
          password,
          assigned_store_id: effectiveStoreId || null,
          accessible_store_ids:
            normalizedAccessible.length > 0 ? normalizedAccessible : null,
          custom_permissions:
            selectedPermissions.length > 0 ? selectedPermissions : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo crear el usuario');

      toast.success(`Usuario ${data.member.full_name} registrado exitosamente`);
      onClose();
      await onCreated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al crear');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalPortal isOpen={isOpen} onClose={onClose} isDirty={isDirty}>
      <div className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 rounded-3xl w-full max-w-xl max-h-[90dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between border-b border-stone-100 dark:border-zinc-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 flex items-center justify-center">
              <UserPlus className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-stone-950 dark:text-white">
                Registrar Nuevo Miembro
              </h3>
              <p className="text-xs text-stone-500">
                Crea credenciales y configura los módulos visibles.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Cerrar modal de registro"
            onClick={onClose}
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full bg-stone-100 dark:bg-zinc-800 text-stone-500 hover:text-stone-900 dark:hover:text-white flex items-center justify-center text-sm font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-stone-800 dark:text-zinc-200 block mb-1">
                Nombre Completo *
              </label>
              <Input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Ej: Carlos Silva"
                className="sm:text-xs min-h-11 sm:min-h-0 sm:h-9 bg-stone-50 dark:bg-zinc-900"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-stone-800 dark:text-zinc-200 block mb-1">
                Correo Electrónico *
              </label>
              <Input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="carlos@comercio.com"
                className="sm:text-xs min-h-11 sm:min-h-0 sm:h-9 bg-stone-50 dark:bg-zinc-900"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-stone-800 dark:text-zinc-200 block mb-1">
                Teléfono / WhatsApp (opcional)
              </label>
              <Input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+1 555 000 0000"
                className="sm:text-xs min-h-11 sm:min-h-0 sm:h-9 bg-stone-50 dark:bg-zinc-900"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-stone-800 dark:text-zinc-200 block mb-1">
                Rol Operativo Base *
              </label>
              <select
                aria-label="Rol operativo base"
                value={role}
                onChange={(e) => handleRoleSelection(e.target.value as StaffRole)}
                className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-3 text-base sm:text-xs font-semibold text-stone-950 dark:text-white focus:outline-none"
              >
                {assignableRoles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS_ES[r]}
                  </option>
                ))}
              </select>
            </div>

            {stores.length > 1 && (
              <div>
                <label className="text-xs font-bold text-stone-800 dark:text-zinc-200 block mb-1">
                  Sucursal Asignada
                </label>
                <select
                  aria-label="Sucursal asignada"
                  value={effectiveStoreId}
                  onChange={(e) => setAssignedStoreId(e.target.value)}
                  className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-3 text-base sm:text-xs font-semibold text-stone-950 dark:text-white focus:outline-none"
                >
<<<<<<< ours
                  {(role === 'OWNER' || role === 'MANAGER') && (
=======
                  {isGlobalCapable && (
>>>>>>> theirs
                    <option value="">Todas las sedes (Global)</option>
                  )}
                  {stores.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {stores.length > 1 && role !== 'OWNER' && (
              <RegionalStoresChips
                stores={stores.filter((st) => st.id !== effectiveStoreId)}
                selectedIds={accessibleStoreIds}
                onToggle={(id) =>
                  setAccessibleStoreIds((prev) => toggleStoreId(prev, id))
                }
                label="Sedes Adicionales / Supervisión Regional (Opcional)"
              />
            )}

            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-stone-800 dark:text-zinc-200 block mb-1">
                Contraseña Inicial *
              </label>
              <div className="relative">
                <Input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                  className="sm:text-xs min-h-11 sm:min-h-0 sm:h-9 pr-11 bg-stone-50 dark:bg-zinc-900"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-9 min-h-9 flex items-center justify-center text-stone-400 hover:text-stone-700 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-stone-100 dark:border-zinc-800">
            <div className="flex items-center justify-between">
              <label className="text-xs font-extrabold uppercase tracking-wider text-stone-800 dark:text-zinc-200 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>Módulos y Accesos Permitidos</span>
              </label>
              <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                {selectedPermissions.length} activos
              </span>
            </div>
            <p className="text-[11px] text-stone-500">
              Selecciona qué secciones del sistema podrá abrir este colaborador:
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto p-1">
              {availablePermissions.map((perm) => {
                const isChecked = selectedPermissions.includes(perm.id);
                return (
                  <button
                    key={perm.id}
                    type="button"
                    onClick={() => handleTogglePermission(perm.id)}
                    className={`p-2.5 rounded-xl border text-left transition flex items-start gap-2.5 cursor-pointer ${
                      isChecked
                        ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-100'
                        : 'border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-stone-700 dark:text-zinc-300 hover:bg-stone-50'
                    }`}
                  >
                    <div
                      className={`w-4 h-4 mt-0.5 rounded-md flex items-center justify-center shrink-0 border transition ${
                        isChecked
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'border-stone-300 dark:border-zinc-600'
                      }`}
                    >
                      {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold leading-tight truncate">{perm.label}</p>
                      <p className="text-[10px] opacity-75 truncate">{perm.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-stone-100 dark:border-zinc-800">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              className="min-h-11 sm:min-h-0 text-xs text-stone-500"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="min-h-11 sm:min-h-0 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4"
            >
              {saving ? 'Guardando...' : 'Crear Usuario'}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
