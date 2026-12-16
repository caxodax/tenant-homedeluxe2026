'use client';

import { useState } from 'react';
import { Check, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ModalPortal } from '@/components/ui/modal-portal';
import {
  ROLE_LABELS_ES,
  ROLE_PERMISSIONS,
  type TenantPermission,
} from '@/lib/auth/rbac';
import {
  RegionalStoresChips,
  toggleStoreId,
  type StaffRow,
  type StoreOption,
} from './staff-shared';

export interface StaffPermissionsModalProps {
  slug: string;
  member: StaffRow;
  stores: StoreOption[];
  availablePermissions: Array<{ id: TenantPermission; label: string; description: string }>;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function StaffPermissionsModal({
  slug,
  member,
  stores,
  availablePermissions,
  onClose,
  onSaved,
}: StaffPermissionsModalProps) {
  const [saving, setSaving] = useState(false);
  const [editingPermissions, setEditingPermissions] = useState<string[]>(() =>
    member.custom_permissions && member.custom_permissions.length > 0
      ? member.custom_permissions
      : ROLE_PERMISSIONS[member.role] || []
  );
  const [editingAccessibleStoreIds, setEditingAccessibleStoreIds] = useState<string[]>(
    () => member.accessible_store_ids || []
  );

  const handleTogglePermission = (permId: string) => {
    setEditingPermissions((prev) =>
      prev.includes(permId) ? prev.filter((p) => p !== permId) : [...prev, permId]
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const normalizedAccessible = editingAccessibleStoreIds.filter(
        (id) => id !== member.assigned_store_id
      );
      const res = await fetch(`/api/admin/${slug}/staff`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: member.id,
          custom_permissions: editingPermissions,
          accessible_store_ids:
            normalizedAccessible.length > 0 ? normalizedAccessible : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudieron actualizar los permisos');
      toast.success(`Permisos y alcance regional de ${member.full_name} actualizados`);
      onClose();
      await onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error guardando permisos');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalPortal isOpen={true} onClose={onClose}>
      <div className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 rounded-3xl w-full max-w-lg max-h-[90dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between border-b border-stone-100 dark:border-zinc-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-purple-50 dark:bg-purple-950/40 text-purple-600 flex items-center justify-center">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-stone-950 dark:text-white">
                Permisos de {member.full_name}
              </h3>
              <p className="text-xs text-stone-500">
                Rol base: <strong>{ROLE_LABELS_ES[member.role || 'CASHIER']}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Cerrar modal de permisos"
            onClick={onClose}
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full bg-stone-100 dark:bg-zinc-800 text-stone-500 hover:text-stone-900 dark:hover:text-white flex items-center justify-center text-sm font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-stone-800 dark:text-zinc-200">
              Módulos activos: {editingPermissions.length} de {availablePermissions.length}
            </p>
            <button
              type="button"
              onClick={() => setEditingPermissions(ROLE_PERMISSIONS[member.role] || [])}
              className="text-[11px] text-emerald-600 dark:text-emerald-400 font-bold hover:underline cursor-pointer"
            >
              Restablecer por defecto del rol
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto p-1">
            {availablePermissions.map((perm) => {
              const isChecked = editingPermissions.includes(perm.id);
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

        {stores.length > 1 && member.role !== 'OWNER' && (
          <div className="pt-2 border-t border-stone-100 dark:border-zinc-800">
            <RegionalStoresChips
              stores={stores.filter((st) => st.id !== member.assigned_store_id)}
              selectedIds={editingAccessibleStoreIds}
              onToggle={(id) =>
                setEditingAccessibleStoreIds((prev) => toggleStoreId(prev, id))
              }
              label="Alcance Regional — Sedes Adicionales"
              hint="Permite al supervisor/operador consultar y cambiar entre estas sedes adicionales además de su sede principal."
            />
          </div>
        )}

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
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="min-h-11 sm:min-h-0 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs px-4"
          >
            {saving ? 'Guardando...' : 'Guardar Permisos'}
          </Button>
        </div>
      </div>
    </ModalPortal>
  );
}
