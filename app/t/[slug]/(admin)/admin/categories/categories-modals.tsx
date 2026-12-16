'use client';

import { useState } from 'react';
import {
  Archive,
  ArrowUpDown,
  CheckCircle2,
  Edit2,
  Loader2,
  Tag,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ModalPortal } from '@/components/ui/modal-portal';

export interface CategoryData {
  id: string;
  name: string;
  slug: string;
  sort_order: number;
  is_active: boolean;
  deleted_at?: string | null;
  product_count: number;
  created_at: string;
}

export interface CreateCategoryModalProps {
  slug: string;
  isOpen: boolean;
  defaultSortOrder: number;
  onClose: () => void;
  onCreated: (cat: CategoryData) => void;
}

export function CreateCategoryModal({
  slug,
  isOpen,
  defaultSortOrder,
  onClose,
  onCreated,
}: CreateCategoryModalProps) {
  const [name, setName] = useState('');
  const [sortOrder, setSortOrder] = useState<number>(defaultSortOrder);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error('El nombre de la categoría es obligatorio');
      return;
    }

    try {
      setSaving(true);
      const res = await fetch(`/api/admin/${slug}/categories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmed,
          sort_order: Number(sortOrder) || 0,
          is_active: isActive,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al crear categoría');

      toast.success(`Categoría "${data.category.name}" creada exitosamente`);
      onCreated({
        ...data.category,
        deleted_at: null,
        product_count: 0,
      });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al crear categoría');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal
      isOpen={isOpen}
      onClose={() => !saving && onClose()}
      isDirty={Boolean(name.trim())}
      backdropClassName="bg-black/70 backdrop-blur-xs"
      containerClassName="p-4 items-center"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#121214] border border-stone-200 dark:border-zinc-800 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 animate-in zoom-in-95 duration-200"
      >
        <div className="flex items-center justify-between pb-3 border-b border-stone-200/80 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <Tag className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold text-base text-stone-900 dark:text-white leading-tight">
                Nueva Categoría
              </h2>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Estructura tu catálogo para navegación web y caja
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Cerrar creación de categoría"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full bg-stone-100 dark:bg-zinc-800 text-stone-500 hover:text-stone-900 dark:hover:text-white flex items-center justify-center cursor-pointer transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1">
              Nombre de la Categoría *
            </label>
            <Input
              autoFocus
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej: Víveres, Bebidas, Lácteos, Limpieza..."
              className="min-h-11 sm:min-h-0 sm:h-10 sm:text-sm rounded-xl font-medium"
              disabled={saving}
            />
          </div>

          <div>
            <label className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1">
              Orden de Visualización
            </label>
            <div className="relative">
              <ArrowUpDown className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                type="number"
                value={sortOrder}
                onChange={(e) => setSortOrder(parseInt(e.target.value) || 0)}
                placeholder="0"
                className="pl-9 min-h-11 sm:min-h-0 sm:h-10 sm:text-xs rounded-xl"
                disabled={saving}
              />
            </div>
            <p className="text-[11px] text-stone-400 dark:text-zinc-500 mt-1">
              Menor número aparece primero en el menú y filtros.
            </p>
          </div>

          <div className="pt-2 flex items-center gap-2">
            <input
              type="checkbox"
              id="new_category_active"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="w-4 h-4 rounded border-stone-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
              disabled={saving}
            />
            <label
              htmlFor="new_category_active"
              className="text-xs font-medium text-stone-700 dark:text-zinc-300 cursor-pointer"
            >
              Visible y activa en el catálogo y POS
            </label>
          </div>

          <div className="pt-3 border-t border-stone-200/80 dark:border-zinc-800 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={saving}
              className="min-h-11 sm:min-h-0 sm:h-10 text-xs px-4 rounded-xl cursor-pointer"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={saving || !name.trim()}
              className="min-h-11 sm:min-h-0 sm:h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-xs cursor-pointer"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                  Guardando...
                </>
              ) : (
                'Guardar Categoría'
              )}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}

export interface EditCategoryModalProps {
  slug: string;
  category: CategoryData;
  onClose: () => void;
  onSaved: (updated: CategoryData) => void;
}

export function EditCategoryModal({
  slug,
  category,
  onClose,
  onSaved,
}: EditCategoryModalProps) {
  const [name, setName] = useState(category.name);
  const [sortOrder, setSortOrder] = useState<number>(category.sort_order ?? 0);
  const [isActive, setIsActive] = useState(category.is_active);
  const [saving, setSaving] = useState(false);

  const isDirty =
    name !== category.name ||
    sortOrder !== (category.sort_order ?? 0) ||
    isActive !== category.is_active;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error('El nombre no puede estar vacío');
      return;
    }

    try {
      setSaving(true);
      const res = await fetch(`/api/admin/${slug}/categories/${category.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmed,
          sort_order: Number(sortOrder) || 0,
          is_active: isActive,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al actualizar categoría');

      toast.success('Categoría actualizada');
      onSaved({
        ...category,
        name: data.category.name,
        slug: data.category.slug,
        sort_order: data.category.sort_order,
        is_active: data.category.is_active,
      });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al guardar cambios');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !saving && onClose()}
      isDirty={isDirty}
      backdropClassName="bg-black/70 backdrop-blur-xs"
      containerClassName="p-4 items-center"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#121214] border border-stone-200 dark:border-zinc-800 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 animate-in zoom-in-95 duration-200"
      >
        <div className="flex items-center justify-between pb-3 border-b border-stone-200/80 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-500/10 border border-blue-500/30 flex items-center justify-center text-blue-600 dark:text-blue-400">
              <Edit2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold text-base text-stone-900 dark:text-white leading-tight">
                Editar Categoría
              </h2>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Modifica el nombre, orden o estado
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Cerrar edición de categoría"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full bg-stone-100 dark:bg-zinc-800 text-stone-500 hover:text-stone-900 dark:hover:text-white flex items-center justify-center cursor-pointer transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1">
              Nombre de la Categoría *
            </label>
            <Input
              autoFocus
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="min-h-11 sm:min-h-0 sm:h-10 sm:text-sm rounded-xl font-medium"
              disabled={saving}
            />
          </div>

          <div>
            <label className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1">
              Slug / Identificador URL
            </label>
            <div className="h-9 px-3 rounded-xl bg-stone-100 dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 text-xs font-mono flex items-center text-stone-500 dark:text-zinc-400">
              /{category.slug}
            </div>
            <p className="text-[11px] text-stone-400 dark:text-zinc-500 mt-1">
              Se actualiza automáticamente al cambiar el nombre.
            </p>
          </div>

          <div>
            <label className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1">
              Orden de Visualización
            </label>
            <div className="relative">
              <ArrowUpDown className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                type="number"
                value={sortOrder}
                onChange={(e) => setSortOrder(parseInt(e.target.value) || 0)}
                className="pl-9 min-h-11 sm:min-h-0 sm:h-10 sm:text-xs rounded-xl"
                disabled={saving}
              />
            </div>
          </div>

          <div className="pt-2 flex items-center gap-2">
            <input
              type="checkbox"
              id="edit_category_active"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="w-4 h-4 rounded border-stone-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
              disabled={saving}
            />
            <label
              htmlFor="edit_category_active"
              className="text-xs font-medium text-stone-700 dark:text-zinc-300 cursor-pointer"
            >
              Categoría activa (visible en Vitrina y POS)
            </label>
          </div>

          <div className="pt-3 border-t border-stone-200/80 dark:border-zinc-800 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={saving}
              className="min-h-11 sm:min-h-0 sm:h-10 text-xs px-4 rounded-xl cursor-pointer"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={saving || !name.trim()}
              className="min-h-11 sm:min-h-0 sm:h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-xs cursor-pointer"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                  Guardando...
                </>
              ) : (
                'Guardar Cambios'
              )}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}

export interface DeleteCategoryModalProps {
  slug: string;
  category: CategoryData;
  onClose: () => void;
  onDeleted: (id: string, nowIso: string) => void;
}

export function DeleteCategoryModal({
  slug,
  category,
  onClose,
  onDeleted,
}: DeleteCategoryModalProps) {
  const [isDeleting, setIsDeleting] = useState(false);

  async function handleConfirmDelete() {
    try {
      setIsDeleting(true);
      const res = await fetch(`/api/admin/${slug}/categories/${category.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al archivar categoría');

      toast.success(`Categoría "${category.name}" movida a la papelera`);
      onDeleted(category.id, new Date().toISOString());
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al archivar categoría');
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !isDeleting && onClose()}
      backdropClassName="bg-black/70 backdrop-blur-xs"
      containerClassName="p-4 items-center"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#121214] border border-amber-200 dark:border-amber-950/60 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-in zoom-in-95 duration-200"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900/60 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
            <Archive className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="font-extrabold text-base text-stone-900 dark:text-white">
              ¿Mover categoría a la papelera?
            </h3>
            <p className="text-xs text-stone-600 dark:text-zinc-400 leading-relaxed">
              Estás a punto de archivar la categoría{' '}
              <strong className="text-stone-900 dark:text-white font-bold">
                &quot;{category.name}&quot;
              </strong>
              .
            </p>
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-zinc-900 border border-stone-200/80 dark:border-zinc-800 text-xs text-stone-700 dark:text-zinc-300 space-y-2">
          <p className="flex items-center gap-1.5 font-bold text-stone-800 dark:text-zinc-200">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            Eliminación Lógica Protegida (Soft-Delete)
          </p>
          <p className="text-[11px] leading-relaxed text-stone-500 dark:text-zinc-400">
            La categoría dejará de mostrarse en la vitrina web y en caja. Ningún dato ni producto se eliminará de la base de datos, y podrás restaurarla cuando lo desees desde la pestaña &quot;Papelera / Archivadas&quot;.
          </p>
          {category.product_count > 0 && (
            <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
              {category.product_count} producto(s) vinculado(s) conservan su referencia.
            </p>
          )}
        </div>

        <div className="pt-3 border-t border-stone-200/80 dark:border-zinc-800 flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={isDeleting}
            className="min-h-11 sm:min-h-0 sm:h-10 text-xs px-4 rounded-xl cursor-pointer"
          >
            Cancelar
          </Button>
          <Button
            type="button"
            onClick={handleConfirmDelete}
            disabled={isDeleting}
            className="min-h-11 sm:min-h-0 sm:h-10 px-5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs shadow-xs cursor-pointer flex items-center gap-1.5"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                Archivando...
              </>
            ) : (
              <>
                <Archive className="w-4 h-4" />
                <span>Mover a Papelera</span>
              </>
            )}
          </Button>
        </div>
      </div>
    </ModalPortal>
  );
}
