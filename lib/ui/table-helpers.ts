import { sanitizeCsvCell } from '@/lib/plugins/local-venezuela';

export type SortDir = 'asc' | 'desc';

export type SortState<K extends string = string> = {
  key: K;
  dir: SortDir;
} | null;

/** Cicla ordenamiento de columna: sin orden -> asc -> desc -> sin orden. */
export function toggleSort<K extends string>(
  prev: SortState<K>,
  key: K
): SortState<K> {
  if (!prev || prev.key !== key) return { key, dir: 'asc' };
  if (prev.dir === 'asc') return { key, dir: 'desc' };
  return null;
}

/** Parsea parámetros URL `sort_by` y `sort_dir` validando contra claves permitidas. */
export function parseSortParam<K extends string>(
  rawKey: string | null | undefined,
  rawDir: string | null | undefined,
  allowed: readonly K[]
): SortState<K> {
  if (!rawKey || !(allowed as readonly string[]).includes(rawKey)) return null;
  return { key: rawKey as K, dir: rawDir === 'desc' ? 'desc' : 'asc' };
}

/** Ordena filas sin mutar el arreglo original, ubicando nulos siempre al final. */
export function sortRows<T, K extends string>(
  rows: readonly T[],
  sort: SortState<K>,
  getters: Partial<Record<K, (row: T) => string | number | null | undefined>>
): T[] {
  if (!sort) return [...rows];
  const getter = getters[sort.key];
  if (!getter) return [...rows];

  const dirFactor = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = getter(a);
    const vb = getter(b);
    const aEmpty = va === null || va === undefined || va === '';
    const bEmpty = vb === null || vb === undefined || vb === '';
    if (aEmpty && bEmpty) return 0;
    if (aEmpty) return 1;
    if (bEmpty) return -1;

    if (typeof va === 'number' && typeof vb === 'number') {
      const aNum = Number.isFinite(va) ? va : 0;
      const bNum = Number.isFinite(vb) ? vb : 0;
      return aNum === bNum ? 0 : aNum > bNum ? dirFactor : -dirFactor;
    }

    return (
      String(va).localeCompare(String(vb), 'es', {
        numeric: true,
        sensitivity: 'base',
      }) * dirFactor
    );
  });
}

/** Pagina en memoria manteniendo página segura dentro del rango válido. */
export function paginateRows<T>(
  rows: readonly T[],
  page: number,
  pageSize: number
): { items: T[]; totalPages: number; safePage: number } {
  const safeSize = Math.max(1, Math.floor(pageSize || 15));
  const totalPages = Math.max(1, Math.ceil(rows.length / safeSize));
  const safePage = Math.min(totalPages, Math.max(1, Math.floor(page || 1)));
  const start = (safePage - 1) * safeSize;
  return {
    items: rows.slice(start, start + safeSize),
    totalPages,
    safePage,
  };
}

export function toggleRowId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function toggleAllRowIds(
  selected: ReadonlySet<string>,
  ids: readonly string[]
): Set<string> {
  if (ids.length === 0) return new Set();
  const allSelected = ids.every((id) => selected.has(id));
  const next = new Set(selected);
  if (allSelected) {
    for (const id of ids) next.delete(id);
  } else {
    for (const id of ids) next.add(id);
  }
  return next;
}

/** Poda selectedIds dejando únicamente los IDs presentes en la página/vista actual (UX4-09). */
export function pruneSelectedIds(
  prev: Set<string>,
  visibleIds: Iterable<string>
): Set<string> {
  if (prev.size === 0) return prev;
  const visible = new Set(visibleIds);
  const next = new Set<string>();
  for (const id of prev) {
    if (visible.has(id)) next.add(id);
  }
  return next.size === prev.size ? prev : next;
}

/** Descarga un CSV seguro frente a Formula Injection reutilizando sanitizeCsvCell. */
export function downloadRowsCsv(
  filename: string,
  headers: readonly string[],
  rows: readonly (readonly unknown[])[]
): void {
  if (typeof document === 'undefined') return;
  const csvBody = [
    headers.map((h) => sanitizeCsvCell(h)).join(','),
    ...rows.map((r) => r.map((cell) => sanitizeCsvCell(cell)).join(',')),
  ].join('\r\n');
  const blob = new Blob(['\uFEFF' + csvBody], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
