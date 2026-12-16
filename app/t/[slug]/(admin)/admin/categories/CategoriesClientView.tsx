'use client';

import dynamic from 'next/dynamic';
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Archive,
  Edit2,
  ExternalLink,
  Loader2,
  Package,
  Plus,
  Power,
  RotateCcw,
  Search,
  Tag,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { parseEnumParam, useUrlQuerySync } from '@/lib/ui/use-url-query-state';
import { cn } from '@/lib/utils';
import type {
  CategoryData,
  CreateCategoryModalProps,
  DeleteCategoryModalProps,
  EditCategoryModalProps,
} from './categories-modals';

export type { CategoryData };

const CreateCategoryModal = dynamic<CreateCategoryModalProps>(
  () => import('./categories-modals').then((m) => m.CreateCategoryModal),
  { ssr: false }
);
const EditCategoryModal = dynamic<EditCategoryModalProps>(
  () => import('./categories-modals').then((m) => m.EditCategoryModal),
  { ssr: false }
);
const DeleteCategoryModal = dynamic<DeleteCategoryModalProps>(
  () => import('./categories-modals').then((m) => m.DeleteCategoryModal),
  { ssr: false }
);

interface CategoriesClientViewProps {
  slug: string;
  initialCategories: CategoryData[];
}

function CategoriesClientViewInner({ slug, initialCategories }: CategoriesClientViewProps) {
  const searchParams = useSearchParams();
  const [categories, setCategories] = useState<CategoryData[]>(initialCategories);
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [activeTab, setActiveTab] = useState<'active' | 'archived'>(() =>
    parseEnumParam(searchParams.get('tab'), ['active', 'archived'] as const, 'active')
  );

  const [quickName, setQuickName] = useState('');
  const [isQuickCreating, setIsQuickCreating] = useState(false);

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<CategoryData | null>(null);
  const [deletingCategory, setDeletingCategory] = useState<CategoryData | null>(null);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  useUrlQuerySync(
    { search: search.trim(), tab: activeTab },
    { search: '', tab: 'active' }
  );

  const activeCategories = categories.filter((c) => !c.deleted_at);
  const archivedCategories = categories.filter((c) => !!c.deleted_at);
  const currentList = activeTab === 'active' ? activeCategories : archivedCategories;

  const filtered = currentList.filter((c) => {
    const q = search.toLowerCase().trim();
    if (!q) return true;
    return c.name.toLowerCase().includes(q) || c.slug.toLowerCase().includes(q);
  });

  const activeCount = activeCategories.filter((c) => c.is_active).length;
  const totalProducts = activeCategories.reduce((acc, c) => acc + (c.product_count || 0), 0);

  async function handleQuickCreate(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = quickName.trim();
    if (!trimmed) {
      toast.info('Escribe el nombre de la categoría para continuar');
      return;
    }

    try {
      setIsQuickCreating(true);
      const res = await fetch(`/api/admin/${slug}/categories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed, sort_order: activeCategories.length }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al crear categoría');

      toast.success(`Categoría "${data.category.name}" creada exitosamente`);
      setCategories((prev) =>
        [
          ...prev,
          {
            ...data.category,
            deleted_at: null,
            product_count: 0,
          },
        ].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name))
      );
      setQuickName('');
      setActiveTab('active');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al crear categoría');
    } finally {
      setIsQuickCreating(false);
    }
  }

  async function handleToggleActive(cat: CategoryData) {
    const nextState = !cat.is_active;
    setActionLoadingId(cat.id);

    try {
      const res = await fetch(`/api/admin/${slug}/categories/${cat.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: nextState }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al cambiar estado');

      toast.success(`Categoría ${nextState ? 'activada en vitrina y POS' : 'pausada / desactivada'}`);
      setCategories((prev) =>
        prev.map((c) => (c.id === cat.id ? { ...c, is_active: nextState } : c))
      );
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al cambiar estado');
    } finally {
      setActionLoadingId(null);
    }
  }

  async function handleRestoreCategory(cat: CategoryData) {
    setActionLoadingId(cat.id);

    try {
      const res = await fetch(`/api/admin/${slug}/categories/${cat.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restore: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al restaurar categoría');

      toast.success(`Categoría "${cat.name}" restaurada con éxito`);
      setCategories((prev) =>
        prev.map((c) => (c.id === cat.id ? { ...c, deleted_at: null, is_active: true } : c))
      );
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al restaurar categoría');
    } finally {
      setActionLoadingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-stone-200/80 dark:border-zinc-800/80">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200/60 dark:border-emerald-800/40">
              <Tag className="w-5 h-5" />
            </span>
            <h1 className="text-xl sm:text-2xl font-extrabold text-stone-900 dark:text-white tracking-tight">
              Categorías de Productos
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="px-3 py-1.5 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span className="font-bold text-stone-900 dark:text-white">{activeCount}</span>
            <span className="text-stone-400 dark:text-zinc-500">activas</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs flex items-center gap-2">
            <Package className="w-3.5 h-3.5 text-stone-400" />
            <span className="font-bold text-stone-900 dark:text-white">{totalProducts}</span>
            <span className="text-stone-400 dark:text-zinc-500">productos</span>
          </div>

          <Button
            type="button"
            onClick={() => setIsCreateModalOpen(true)}
            className="min-h-11 sm:min-h-0 sm:h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-sm hover:shadow transition flex items-center gap-2 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Nueva Categoría</span>
          </Button>
        </div>
      </div>

      {activeTab === 'active' && (
        <Card className="border-emerald-200/60 dark:border-emerald-900/40 bg-gradient-to-r from-emerald-50/40 via-white to-white dark:from-emerald-950/20 dark:via-zinc-900 dark:to-zinc-900">
          <CardContent className="p-4 sm:p-5">
            <form onSubmit={handleQuickCreate} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <div className="relative flex-1">
                <Tag className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <Input
                  type="text"
                  value={quickName}
                  onChange={(e) => setQuickName(e.target.value)}
                  placeholder="Creación rápida: escribe el nombre (ej: Bebidas, Víveres, Panadería...)"
                  className="pl-9.5 h-11 sm:text-sm rounded-xl font-medium bg-white dark:bg-zinc-900 border-stone-200 dark:border-zinc-800 focus-visible:ring-emerald-500"
                  disabled={isQuickCreating}
                />
              </div>
              <Button
                type="submit"
                disabled={isQuickCreating}
                className="h-11 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shrink-0 shadow-xs transition cursor-pointer"
              >
                {isQuickCreating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                    Creando...
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 mr-1.5" />
                    Crear Rápido
                  </>
                )}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 border-b sm:border-b-0 border-stone-200 dark:border-zinc-800 pb-2 sm:pb-0">
          <button
            type="button"
            onClick={() => setActiveTab('active')}
            className={cn(
              'min-h-11 sm:min-h-0 px-4 py-2 text-xs font-bold rounded-xl transition flex items-center gap-2 cursor-pointer',
              activeTab === 'active'
                ? 'bg-stone-900 text-white dark:bg-white dark:text-stone-900 shadow-sm'
                : 'text-stone-600 dark:text-zinc-400 hover:bg-stone-100 dark:hover:bg-zinc-800'
            )}
          >
            <span>Catálogo Activo</span>
            <Badge
              variant="neutral"
              className={cn(
                'text-[10px] px-1.5 py-0.2',
                activeTab === 'active'
                  ? 'bg-stone-800 text-white dark:bg-stone-100 dark:text-stone-900'
                  : 'bg-stone-200 dark:bg-zinc-800'
              )}
            >
              {activeCategories.length}
            </Badge>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('archived')}
            className={cn(
              'min-h-11 sm:min-h-0 px-4 py-2 text-xs font-bold rounded-xl transition flex items-center gap-2 cursor-pointer',
              activeTab === 'archived'
                ? 'bg-stone-900 text-white dark:bg-white dark:text-stone-900 shadow-sm'
                : 'text-stone-600 dark:text-zinc-400 hover:bg-stone-100 dark:hover:bg-zinc-800'
            )}
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Papelera / Archivadas</span>
            {archivedCategories.length > 0 && (
              <Badge
                variant="outline"
                className="text-[10px] px-1.5 py-0.2 border-amber-300 dark:border-amber-800 text-amber-600 bg-amber-50 dark:bg-amber-950/30"
              >
                {archivedCategories.length}
              </Badge>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar categoría..."
              className="pl-9 min-h-11 sm:min-h-0 sm:h-9.5 sm:text-xs rounded-xl bg-white dark:bg-zinc-900 border-stone-200 dark:border-zinc-800"
            />
          </div>
          {search && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setSearch('')}
              className="min-h-11 sm:min-h-0 sm:h-9.5 text-xs px-2.5 text-stone-500 hover:text-stone-900 dark:hover:text-white"
            >
              Limpiar
            </Button>
          )}
        </div>
      </div>

      <Card>
        <CardHeader className="py-4 px-5 border-b border-stone-200/80 dark:border-zinc-800/80 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-bold text-stone-800 dark:text-zinc-200">
            {activeTab === 'active'
              ? `Listado del Catálogo (${filtered.length})`
              : `Categorías Archivadas / Papelera (${filtered.length})`}
          </CardTitle>
          <Link
            href={`/t/${slug}/admin/inventory`}
            className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1 font-semibold"
          >
            <span>Ir a Inventario</span>
            <ExternalLink className="w-3 h-3" />
          </Link>
        </CardHeader>
        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <div className="py-12 px-4 text-center">
              <div className="w-12 h-12 rounded-2xl bg-stone-100 dark:bg-zinc-800 text-stone-400 flex items-center justify-center mx-auto mb-3">
                {activeTab === 'active' ? <Tag className="w-6 h-6" /> : <Archive className="w-6 h-6" />}
              </div>
              <h3 className="text-sm font-bold text-stone-800 dark:text-zinc-200">
                {search
                  ? 'Sin resultados para la búsqueda'
                  : activeTab === 'active'
                  ? 'Aún no tienes categorías'
                  : 'La papelera está vacía'}
              </h3>
              <p className="text-xs text-stone-500 dark:text-zinc-400 mt-1 max-w-sm mx-auto">
                {search
                  ? 'Prueba con otro término o limpia el buscador.'
                  : activeTab === 'active'
                  ? 'Crea tu primera categoría con el botón "+ Nueva Categoría" o con el campo rápido de arriba.'
                  : 'Las categorías que elimines lógicamente aparecerán aquí para auditoría y restauración.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-stone-200/80 dark:divide-zinc-800/80">
              {filtered.map((cat) => {
                const isLoadingAction = actionLoadingId === cat.id;
                const isArchived = !!cat.deleted_at;

                return (
                  <div
                    key={cat.id}
                    className={cn(
                      'p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors',
                      isArchived
                        ? 'bg-rose-50/20 dark:bg-rose-950/10'
                        : !cat.is_active
                        ? 'bg-stone-50/60 dark:bg-zinc-900/30 opacity-75'
                        : 'hover:bg-stone-50/50 dark:hover:bg-zinc-900/40'
                    )}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={cn(
                              'font-bold text-sm',
                              isArchived
                                ? 'text-stone-500 dark:text-zinc-400 line-through'
                                : 'text-stone-900 dark:text-white'
                            )}
                          >
                            {cat.name}
                          </span>
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-stone-100 dark:bg-zinc-800 text-stone-600 dark:text-zinc-400 border border-stone-200 dark:border-zinc-700">
                            /{cat.slug}
                          </span>
                          {cat.sort_order !== undefined && !isArchived && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800/40 font-mono">
                              #{cat.sort_order}
                            </span>
                          )}

                          {isArchived ? (
                            <Badge
                              variant="outline"
                              className="text-[10px] text-rose-600 border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30"
                            >
                              En Papelera (Archivada)
                            </Badge>
                          ) : !cat.is_active ? (
                            <Badge
                              variant="outline"
                              className="text-[10px] text-amber-600 border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30"
                            >
                              Pausada
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="text-[10px] text-emerald-600 border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30"
                            >
                              Activa
                            </Badge>
                          )}
                        </div>

                        <div className="flex items-center gap-3 text-[11px] text-stone-400 dark:text-zinc-500">
                          <span className="flex items-center gap-1">
                            <Package className="w-3 h-3" />
                            {cat.product_count} {cat.product_count === 1 ? 'producto vinculado' : 'productos vinculados'}
                          </span>
                          {isArchived && cat.deleted_at && (
                            <span className="text-stone-400 dark:text-zinc-500 italic">
                              Archivada el {new Date(cat.deleted_at).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 self-end sm:self-center shrink-0 flex-wrap">
                      {isArchived ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isLoadingAction}
                          onClick={() => handleRestoreCategory(cat)}
                          className="min-h-11 sm:min-h-0 sm:h-8 px-3 text-xs border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg font-bold cursor-pointer transition flex items-center gap-1.5"
                          title="Restaurar categoría al catálogo activo"
                        >
                          {isLoadingAction ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5" />
                          )}
                          <span>Restaurar</span>
                        </Button>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditingCategory(cat)}
                            className="min-h-11 sm:min-h-0 sm:h-8 px-2.5 text-xs text-stone-700 dark:text-zinc-300 hover:bg-stone-200/60 dark:hover:bg-zinc-800 rounded-lg font-medium cursor-pointer"
                            title="Editar nombre, orden y estado"
                          >
                            <Edit2 className="w-3.5 h-3.5 mr-1 text-stone-500" />
                            Editar
                          </Button>

                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isLoadingAction}
                            onClick={() => handleToggleActive(cat)}
                            className={cn(
                              'min-h-11 sm:min-h-0 sm:h-8 px-2.5 text-xs rounded-lg font-medium transition cursor-pointer',
                              cat.is_active
                                ? 'text-stone-700 dark:text-zinc-300 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                                : 'text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-semibold'
                            )}
                            title={cat.is_active ? 'Pausar visibilidad en vitrina y caja' : 'Reactivar en vitrina y caja'}
                          >
                            {isLoadingAction ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                            ) : (
                              <Power className="w-3.5 h-3.5 mr-1" />
                            )}
                            {cat.is_active ? 'Pausar' : 'Activar'}
                          </Button>

                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setDeletingCategory(cat)}
                            className="min-h-11 sm:min-h-0 sm:h-8 px-2.5 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg font-medium cursor-pointer"
                            title="Mover a la papelera (eliminación lógica)"
                          >
                            <Trash2 className="w-3.5 h-3.5 mr-1" />
                            Papelera
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {isCreateModalOpen && (
        <CreateCategoryModal
          slug={slug}
          isOpen={isCreateModalOpen}
          defaultSortOrder={activeCategories.length}
          onClose={() => setIsCreateModalOpen(false)}
          onCreated={(newCat) => {
            setCategories((prev) =>
              [...prev, newCat].sort(
                (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name)
              )
            );
            setIsCreateModalOpen(false);
            setActiveTab('active');
          }}
        />
      )}

      {editingCategory && (
        <EditCategoryModal
          key={editingCategory.id}
          slug={slug}
          category={editingCategory}
          onClose={() => setEditingCategory(null)}
          onSaved={(updated) => {
            setCategories((prev) =>
              prev
                .map((c) => (c.id === updated.id ? updated : c))
                .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name))
            );
            setEditingCategory(null);
          }}
        />
      )}

      {deletingCategory && (
        <DeleteCategoryModal
          slug={slug}
          category={deletingCategory}
          onClose={() => setDeletingCategory(null)}
          onDeleted={(id, nowIso) => {
            setCategories((prev) =>
              prev.map((c) => (c.id === id ? { ...c, deleted_at: nowIso, is_active: false } : c))
            );
            setDeletingCategory(null);
          }}
        />
      )}
    </div>
  );
}

export function CategoriesClientView(props: CategoriesClientViewProps) {
  return (
    <Suspense fallback={null}>
      <CategoriesClientViewInner {...props} />
    </Suspense>
  );
}
