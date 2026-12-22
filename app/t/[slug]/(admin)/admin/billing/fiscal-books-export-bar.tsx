'use client';

import { useState } from 'react';
import { Download, FileText, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatIsoDateInTimeZone } from '@/lib/reports/date-range';

export interface FiscalBooksStoreOption {
  id: string;
  name: string;
  code?: string | null;
  timezone?: string | null;
}

interface Props {
  slug: string;
  stores: FiscalBooksStoreOption[];
  defaultPeriod?: string;
}

interface ExportFormatItem {
  id:
    | 'art177_xlsx'
    | 'art177_csv'
    | 'sales_csv'
    | 'purchases_csv'
    | 'iva_txt'
    | 'islr_xml'
    | 'accounting_xlsx'
    | 'accounting_csv'
    | 'fx_variance_csv';
  label: string;
  ext: string;
  primary?: boolean;
}

const EXPORT_FORMATS: ExportFormatItem[] = [
  { id: 'art177_xlsx', label: 'Art. 177 (.xlsx)', ext: 'xlsx', primary: true },
  { id: 'art177_csv', label: 'Art. 177 (.csv)', ext: 'csv' },
  { id: 'sales_csv', label: 'Ventas (.csv)', ext: 'csv' },
  { id: 'purchases_csv', label: 'Compras (.csv)', ext: 'csv' },
  { id: 'iva_txt', label: 'IVA (.txt)', ext: 'txt' },
  { id: 'islr_xml', label: 'ISLR (.xml)', ext: 'xml' },
];

const ACCOUNTING_FORMATS: ExportFormatItem[] = [
  { id: 'accounting_xlsx', label: 'Asientos VEN-NIF (.xlsx)', ext: 'xlsx', primary: true },
  { id: 'accounting_csv', label: 'Universal (.csv)', ext: 'csv' },
  { id: 'fx_variance_csv', label: 'Diferencial (.csv)', ext: 'csv' },
];

function extractFilenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = header.match(/filename\*?=(?:UTF-8''|")?([^";\n]+)"?/i);
  if (match && match[1]) {
    try {
      return decodeURIComponent(match[1].replace(/"/g, '').trim());
    } catch {
      return match[1].replace(/"/g, '').trim();
    }
  }
  return fallback;
}

export function FiscalBooksExportBar({ slug, stores, defaultPeriod }: Props) {
  const initialPeriod =
    defaultPeriod && /^\d{4}-\d{2}$/.test(defaultPeriod)
      ? defaultPeriod
      : formatIsoDateInTimeZone(new Date(), stores[0]?.timezone).slice(0, 7);

  const [period, setPeriod] = useState(initialPeriod);
  const [storeScope, setStoreScope] = useState('ALL');
  const [downloading, setDownloading] = useState<string | null>(null);

  async function handleDownload(item: ExportFormatItem) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      toast.error('Selecciona un período válido (YYYY-MM).');
      return;
    }
    setDownloading(item.id);
    try {
      const qs = new URLSearchParams({
        format: item.id,
        period,
        store_id: storeScope || 'ALL',
      });
      const res = await fetch(`/api/admin/${slug}/plugins/local-venezuela?${qs.toString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.error || `Error HTTP ${res.status} al exportar`);
      }
      const blob = await res.blob();
      const filename = extractFilenameFromDisposition(
        res.headers.get('content-disposition'),
        `${item.id}_${slug}_${period}.${item.ext}`
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Descargado ${filename}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo exportar el libro fiscal');
    } finally {
      setDownloading(null);
    }
  }

  return (
    <section
      aria-label="Libros y exportación contable"
      className="rounded-xl bg-white dark:bg-[#141416] border border-stone-200/80 dark:border-zinc-800 overflow-hidden"
    >
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 px-4 py-3.5 sm:px-5 border-b border-stone-200/80 dark:border-zinc-800">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-stone-950 dark:text-white">
            Libros y exportación contable
          </h2>
          <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5">
            SNAT/2026/00093 · Costo histórico en Bs. y cierre del período
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
          <label className="flex items-center gap-2 text-xs font-medium text-stone-600 dark:text-zinc-400">
            <span className="sr-only sm:not-sr-only">Período</span>
            <input
              type="month"
              aria-label="Período fiscal YYYY-MM"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="w-full sm:w-auto min-h-11 sm:min-h-0 sm:h-9 rounded-lg border border-stone-200 dark:border-zinc-700 bg-stone-50/70 dark:bg-zinc-900 px-3 text-base sm:text-xs font-mono text-stone-900 dark:text-zinc-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-stone-400/30"
            />
          </label>
          <select
            aria-label="Alcance de sucursal para libros fiscales"
            value={storeScope}
            onChange={(e) => setStoreScope(e.target.value)}
            className="min-h-11 sm:min-h-0 sm:h-9 rounded-lg border border-stone-200 dark:border-zinc-700 bg-stone-50/70 dark:bg-zinc-900 px-3 text-base sm:text-xs font-medium text-stone-800 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-stone-400/30"
          >
            <option value="ALL">Consolidado RIF</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}{s.code ? ` (${s.code})` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-stone-200/80 dark:divide-zinc-800">
        <div className="p-4 sm:px-5 space-y-2.5">
          <p className="text-xs font-medium text-stone-600 dark:text-zinc-400">
            Libros SENIAT e inventario Art. 177
          </p>
          <div className="flex flex-wrap gap-2">
            {EXPORT_FORMATS.map((fmt) => {
              const isBusy = downloading === fmt.id;
              return (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => void handleDownload(fmt)}
                  disabled={downloading !== null}
                  className={`min-h-11 sm:min-h-0 sm:h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 ${
                    fmt.primary
                      ? 'bg-stone-900 hover:bg-stone-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-stone-900'
                      : 'border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-stone-700 dark:text-zinc-300'
                  }`}
                >
                  {isBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : fmt.primary ? (
                    <Download className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 shrink-0 text-stone-400 dark:text-zinc-500" />
                  )}
                  <span>{fmt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-4 sm:px-5 space-y-2.5">
          <p className="text-xs font-medium text-stone-600 dark:text-zinc-400">
            Puente contable VEN-NIF y diferencial cambiario
          </p>
          <div className="flex flex-wrap gap-2">
            {ACCOUNTING_FORMATS.map((fmt) => {
              const isBusy = downloading === fmt.id;
              return (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => void handleDownload(fmt)}
                  disabled={downloading !== null}
                  className={`min-h-11 sm:min-h-0 sm:h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 ${
                    fmt.primary
                      ? 'bg-stone-900 hover:bg-stone-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-stone-900'
                      : 'border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-stone-700 dark:text-zinc-300'
                  }`}
                >
                  {isBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : fmt.primary ? (
                    <Download className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 shrink-0 text-stone-400 dark:text-zinc-500" />
                  )}
                  <span>{fmt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
