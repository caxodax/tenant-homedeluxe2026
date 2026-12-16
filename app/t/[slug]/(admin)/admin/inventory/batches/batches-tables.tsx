'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Search, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { ResponsiveDataView } from '@/components/ui/responsive-data-view';
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableMobileSortBar,
  TablePaginationBar,
  TableRow,
  TableSelectionBar,
  TableSortHeader,
} from '@/components/ui/table';
import {
  ALERT_SORT_OPTIONS,
  MARGIN_SORT_OPTIONS,
  OFFLINE_SORT_OPTIONS,
  TRACE_SORT_OPTIONS,
  VALUATION_SORT_OPTIONS,
  type AlertSortKey,
  type MarginSortKey,
  type OfflineSortKey,
  type TraceSortKey,
  type ValuationSortKey,
} from './batches-sort-options';
import {
  downloadRowsCsv,
  paginateRows,
  pruneSelectedIds,
  sortRows,
  toggleAllRowIds,
  toggleRowId,
  toggleSort,
  type SortState,
} from '@/lib/ui/table-helpers';
import { BATCH_ORIGIN_LABELS, BATCH_STATUS_LABELS, formatAdminEnum } from '@/lib/admin/enum-labels';

export type BatchTabKey = 'VALUATION' | 'ALERTS' | 'MARGINS' | 'TRACEABILITY' | 'OFFLINE';

interface ActiveBatchOpt {
  id: string;
  batch_number: string;
  store_id: string;
  product_id: string;
  variant_id: string | null;
  current_quantity: string | number;
  expiration_date: string | null;
}

export function BatchesTables({
  slug,
  tab,
  currency,
  report,
  activeBatches,
  searchBatch,
  onSearchChange,
  onRefresh,
}: {
  slug: string;
  tab: BatchTabKey;
  currency: string;
  report: Record<string, unknown>;
  activeBatches: ActiveBatchOpt[];
  searchBatch: string;
  onSearchChange: (val: string) => void;
  onRefresh: () => void;
}) {
  const [selectedRegBatches, setSelectedRegBatches] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState(15);
  const [valPage, setValPage] = useState(1);
  const [valSort, setValSort] = useState<SortState<ValuationSortKey>>(null);
  const [valSelected, setValSelected] = useState<Set<string>>(() => new Set());
  const [alertPage, setAlertPage] = useState(1);
  const [alertSort, setAlertSort] = useState<SortState<AlertSortKey>>(null);
  const [marginPage, setMarginPage] = useState(1);
  const [marginSort, setMarginSort] = useState<SortState<MarginSortKey>>(null);
  const [offPage, setOffPage] = useState(1);
  const [offSort, setOffSort] = useState<SortState<OfflineSortKey>>(null);
  const [tracePage, setTracePage] = useState(1);
  const [traceSort, setTraceSort] = useState<SortState<TraceSortKey>>(null);
  const [traceSelected, setTraceSelected] = useState<Set<string>>(() => new Set());

  const valuation = (report.valuation_by_product as Array<Record<string, unknown>>) || [];
  const alerts = (report.expiring_alerts as Array<Record<string, unknown>>) || [];
  const margins = (report.margin_by_product as Array<Record<string, unknown>>) || [];
  const trace = (report.traceability as Array<Record<string, unknown>>) || [];
  const unassigned = (report.unassigned_offline as Array<Record<string, unknown>>) || [];

  useEffect(() => {
    const id = window.setTimeout(() => {
      const valKeys = ((report.valuation_by_product as Array<Record<string, unknown>>) || []).map(
        (r) => `${String(r.product_id)}-${String(r.variant_id || 'base')}`
      );
      const traceIds = ((report.traceability as Array<Record<string, unknown>>) || []).map((t) =>
        String(t.batch_id)
      );
      setValSelected((prev) => pruneSelectedIds(prev, valKeys));
      setTraceSelected((prev) => pruneSelectedIds(prev, traceIds));
    }, 0);
    return () => window.clearTimeout(id);
  }, [report.valuation_by_product, report.traceability, tab]);

  const handleRegularize = async (oibId: string) => {
    const batchId = selectedRegBatches[oibId];
    if (!batchId) {
      toast.error('Selecciona el lote real al cual imputar esta venta.');
      return;
    }
    setBusyId(oibId);
    try {
      const res = await fetch(`/api/tenant/${slug}/inventory/batches`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'REGULARIZE_OFFLINE', oib_id: oibId, batch_id: batchId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Error regularizando lote');
      toast.success('Venta offline vinculada al lote real');
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error regularizando');
    } finally {
      setBusyId(null);
    }
  };

  if (tab === 'VALUATION') {
    const valKey = (r: Record<string, unknown>) => `${String(r.product_id)}-${String(r.variant_id || 'base')}`;
    const sorted = sortRows(valuation, valSort, {
      product: (r) => `${String(r.product_name || '')} ${String(r.variant_name || '')}`,
      batches: (r) => Number(r.active_batches || 0),
      sellable: (r) => Number(r.sellable_qty || 0),
      quarantine: (r) => Number(r.quarantine_qty || 0),
      avgCost: (r) => Number(r.weighted_avg_cost_primary || 0),
      value: (r) => Number(r.sellable_value_primary || 0),
    });
    const paged = paginateRows(sorted, valPage, pageSize);
    const visibleKeys = paged.items.map(valKey);
    const allValSelected = visibleKeys.length > 0 && visibleKeys.every((k) => valSelected.has(k));

    return (
      <div className="space-y-3">
        <TableSelectionBar
          selectedCount={valSelected.size}
          onClear={() => setValSelected(new Set())}
          onExportCsv={() => {
            const chosen = sorted.filter((r) => valSelected.has(valKey(r)));
            downloadRowsCsv(
              'lotes-valorizacion.csv',
              ['Producto', 'Variante', 'Lotes', 'Vendible', 'Cuarentena', `Costo Prom. (${currency})`, `Valor (${currency})`],
              chosen.map((r) => [
                String(r.product_name || ''),
                String(r.variant_name || ''),
                Number(r.active_batches || 0),
                Number(r.sellable_qty || 0).toFixed(3),
                Number(r.quarantine_qty || 0).toFixed(3),
                Number(r.weighted_avg_cost_primary || 0).toFixed(4),
                Number(r.sellable_value_primary || 0).toFixed(2),
              ])
            );
          }}
        />
        <TableMobileSortBar options={VALUATION_SORT_OPTIONS} sort={valSort} onSort={(k) => setValSort((p) => toggleSort(p, k))} />
        <ResponsiveDataView
          items={paged.items}
          getKey={(r, i) => `${valKey(r)}-${i}`}
          emptyState={
            <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs px-4 py-8 text-center text-xs text-stone-500">
              Sin inventario valorizado por lotes.
            </div>
          }
          renderDesktop={() => (
            <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs overflow-hidden">
              <Table wrapperClassName="max-h-[70dvh]" className="text-xs text-left">
                <TableHeader sticky>
                  <TableRow className="hover:bg-transparent text-[11px]">
                    <TableHead className="w-10 px-3">
                      <input
                        type="checkbox"
                        aria-label="Seleccionar todos los productos valorizados"
                        checked={allValSelected}
                        onChange={() => setValSelected((p) => toggleAllRowIds(p, visibleKeys))}
                        className="h-4 w-4 rounded border-stone-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
                      />
                    </TableHead>
                    <TableSortHeader sortKey="product" sort={valSort} onSort={(k) => setValSort((p) => toggleSort(p, k as ValuationSortKey))}>Producto / Variante</TableSortHeader>
                    <TableSortHeader sortKey="batches" sort={valSort} onSort={(k) => setValSort((p) => toggleSort(p, k as ValuationSortKey))} align="right">Lotes</TableSortHeader>
                    <TableSortHeader sortKey="sellable" sort={valSort} onSort={(k) => setValSort((p) => toggleSort(p, k as ValuationSortKey))} align="right">Vendible</TableSortHeader>
                    <TableSortHeader sortKey="quarantine" sort={valSort} onSort={(k) => setValSort((p) => toggleSort(p, k as ValuationSortKey))} align="right">Cuarentena</TableSortHeader>
                    <TableSortHeader sortKey="avgCost" sort={valSort} onSort={(k) => setValSort((p) => toggleSort(p, k as ValuationSortKey))} align="right">Costo Prom. ({currency})</TableSortHeader>
                    <TableSortHeader sortKey="value" sort={valSort} onSort={(k) => setValSort((p) => toggleSort(p, k as ValuationSortKey))} align="right">Valor Almacén ({currency})</TableSortHeader>
                  </TableRow>
                </TableHeader>
                <TableBody className="divide-y divide-stone-100 dark:divide-zinc-800/70">
                  {paged.items.map((r, i) => {
                    const rowId = valKey(r);
                    return (
                      <TableRow key={`${rowId}-${i}`} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/40">
                        <td className="w-10 px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Seleccionar ${String(r.product_name || rowId)}`}
                            checked={valSelected.has(rowId)}
                            onChange={() => setValSelected((p) => toggleRowId(p, rowId))}
                            className="h-4 w-4 rounded border-stone-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
                          />
                        </td>
                        <td className="px-4 py-3 font-semibold text-stone-900 dark:text-white">
                          {String(r.product_name || '')}
                          {r.variant_name ? <span className="ml-1.5 text-stone-500 font-normal">· {String(r.variant_name)}</span> : null}
                        </td>
                        <td className="px-4 py-3 text-right font-mono">{Number(r.active_batches || 0)}</td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">{Number(r.sellable_qty || 0).toFixed(3)}</td>
                        <td className="px-4 py-3 text-right font-mono text-amber-600 dark:text-amber-400">{Number(r.quarantine_qty || 0).toFixed(3)}</td>
                        <td className="px-4 py-3 text-right font-mono">{Number(r.weighted_avg_cost_primary || 0).toFixed(4)}</td>
                        <td className="px-4 py-3 text-right font-mono font-black text-stone-950 dark:text-white">{Number(r.sellable_value_primary || 0).toFixed(2)}</td>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          renderMobileCard={(r) => (
            <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs p-4 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold text-stone-950 dark:text-white leading-snug">
                    {String(r.product_name || '')}
                    {r.variant_name ? <span className="text-stone-500 font-normal"> · {String(r.variant_name)}</span> : null}
                  </p>
                  <p className="text-[11px] text-stone-500 mt-0.5">{Number(r.active_batches || 0)} lotes activos</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-[10px] uppercase text-stone-500 font-bold">Valor ({currency})</p>
                  <p className="font-mono font-black text-sm text-stone-950 dark:text-white">{Number(r.sellable_value_primary || 0).toFixed(2)}</p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800 font-mono">
                <div>
                  <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Vendible</p>
                  <p className="font-bold text-emerald-700 dark:text-emerald-400">{Number(r.sellable_qty || 0).toFixed(3)}</p>
                </div>
                <div>
                  <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Cuarentena</p>
                  <p className="text-amber-600 dark:text-amber-400">{Number(r.quarantine_qty || 0).toFixed(3)}</p>
                </div>
                <div className="text-right">
                  <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Costo Prom.</p>
                  <p>{Number(r.weighted_avg_cost_primary || 0).toFixed(4)}</p>
                </div>
              </div>
            </div>
          )}
        />
        {sorted.length > 0 && (
          <TablePaginationBar
            page={paged.safePage}
            totalPages={paged.totalPages}
            totalItems={sorted.length}
            pageSize={pageSize}
            onPageChange={setValPage}
            onPageSizeChange={(n) => { setPageSize(n); setValPage(1); }}
            itemLabel="productos"
          />
        )}
      </div>
    );
  }

  if (tab === 'ALERTS') {
    const sorted = sortRows(alerts, alertSort, {
      batch: (a) => String(a.batch_number || ''),
      product: (a) => String(a.product_name || ''),
      balance: (a) => Number(a.current_quantity || 0) + Number(a.quarantine_quantity || 0),
      expires: (a) => String(a.expiration_date || ''),
      status: (a) => Number(a.days_to_expiry ?? 0),
    });
    const paged = paginateRows(sorted, alertPage, pageSize);

    return (
      <div className="space-y-3">
        <TableMobileSortBar options={ALERT_SORT_OPTIONS} sort={alertSort} onSort={(k) => setAlertSort((p) => toggleSort(p, k))} />
        <ResponsiveDataView
          items={paged.items}
          getKey={(a) => String(a.batch_id)}
          emptyState={
            <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs px-4 py-8 text-center text-xs text-stone-500">
              Sin lotes vencidos ni próximos a vencer.
            </div>
          }
          renderDesktop={() => (
            <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs overflow-hidden">
              <Table wrapperClassName="max-h-[70dvh]" className="text-xs text-left">
                <TableHeader sticky>
                  <TableRow className="hover:bg-transparent text-[11px]">
                    <TableSortHeader sortKey="batch" sort={alertSort} onSort={(k) => setAlertSort((p) => toggleSort(p, k as AlertSortKey))}>Lote</TableSortHeader>
                    <TableSortHeader sortKey="product" sort={alertSort} onSort={(k) => setAlertSort((p) => toggleSort(p, k as AlertSortKey))}>Sucursal / Producto</TableSortHeader>
                    <TableSortHeader sortKey="balance" sort={alertSort} onSort={(k) => setAlertSort((p) => toggleSort(p, k as AlertSortKey))} align="right">Saldo Vivo</TableSortHeader>
                    <TableSortHeader sortKey="expires" sort={alertSort} onSort={(k) => setAlertSort((p) => toggleSort(p, k as AlertSortKey))}>Vence</TableSortHeader>
                    <TableSortHeader sortKey="status" sort={alertSort} onSort={(k) => setAlertSort((p) => toggleSort(p, k as AlertSortKey))}>Estado</TableSortHeader>
                  </TableRow>
                </TableHeader>
                <TableBody className="divide-y divide-stone-100 dark:divide-zinc-800/70">
                  {paged.items.map((a) => {
                    const days = Number(a.days_to_expiry ?? 0);
                    const expired = days < 0 || a.status === 'EXPIRED';
                    return (
                      <TableRow key={String(a.batch_id)} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/40">
                        <td className="px-4 py-3 font-mono font-bold text-stone-900 dark:text-white">{String(a.batch_number)}</td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-stone-900 dark:text-white">{String(a.product_name)}</div>
                          <div className="text-[11px] text-stone-500">{String(a.store_name)}{a.variant_name ? ` · ${String(a.variant_name)}` : ''}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold">{(Number(a.current_quantity || 0) + Number(a.quarantine_quantity || 0)).toFixed(3)}</td>
                        <td className="px-4 py-3 font-mono">{String(a.expiration_date || '—')}</td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${expired ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400' : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'}`}>
                            {expired ? <ShieldAlert className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                            {expired ? `Vencido (${Math.abs(days)}d)` : `Vence en ${days}d`}
                          </span>
                        </td>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          renderMobileCard={(a) => {
            const days = Number(a.days_to_expiry ?? 0);
            const expired = days < 0 || a.status === 'EXPIRED';
            return (
              <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-mono font-bold text-stone-950 dark:text-white">{String(a.batch_number)}</span>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${expired ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400' : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'}`}>
                    {expired ? <ShieldAlert className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                    {expired ? `Vencido (${Math.abs(days)}d)` : `Vence en ${days}d`}
                  </span>
                </div>
                <div>
                  <p className="font-semibold text-stone-900 dark:text-white">{String(a.product_name)}</p>
                  <p className="text-[11px] text-stone-500">{String(a.store_name)}{a.variant_name ? ` · ${String(a.variant_name)}` : ''}</p>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-stone-100 dark:border-zinc-800 font-mono">
                  <span className="text-stone-500">Vence: {String(a.expiration_date || '—')}</span>
                  <span className="font-bold text-stone-950 dark:text-white">
                    Saldo: {(Number(a.current_quantity || 0) + Number(a.quarantine_quantity || 0)).toFixed(3)}
                  </span>
                </div>
              </div>
            );
          }}
        />
        {sorted.length > 0 && (
          <TablePaginationBar
            page={paged.safePage}
            totalPages={paged.totalPages}
            totalItems={sorted.length}
            pageSize={pageSize}
            onPageChange={setAlertPage}
            onPageSizeChange={(n) => { setPageSize(n); setAlertPage(1); }}
            itemLabel="alertas"
          />
        )}
      </div>
    );
  }

  if (tab === 'MARGINS') {
    const sorted = sortRows(margins, marginSort, {
      product: (m) => String(m.product_name || ''),
      units: (m) => Number(m.units_sold || 0),
      revenue: (m) => Number(m.net_revenue_primary || 0),
      cogs: (m) => Number(m.cogs_primary || 0),
      margin: (m) => Number(m.gross_margin_primary || 0),
    });
    const paged = paginateRows(sorted, marginPage, pageSize);

    return (
      <div className="space-y-3">
        <TableMobileSortBar options={MARGIN_SORT_OPTIONS} sort={marginSort} onSort={(k) => setMarginSort((p) => toggleSort(p, k))} />
        <ResponsiveDataView
          items={paged.items}
          getKey={(m, i) => `${m.product_id}-${i}`}
          emptyState={
            <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs px-4 py-8 text-center text-xs text-stone-500">
              Sin ventas facturadas/ordenadas vinculadas a lotes en el período.
            </div>
          }
          renderDesktop={() => (
            <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs overflow-hidden">
              <Table wrapperClassName="max-h-[70dvh]" className="text-xs text-left">
                <TableHeader sticky>
                  <TableRow className="hover:bg-transparent text-[11px]">
                    <TableSortHeader sortKey="product" sort={marginSort} onSort={(k) => setMarginSort((p) => toggleSort(p, k as MarginSortKey))}>Producto</TableSortHeader>
                    <TableSortHeader sortKey="units" sort={marginSort} onSort={(k) => setMarginSort((p) => toggleSort(p, k as MarginSortKey))} align="right">Uds Vendidas</TableSortHeader>
                    <TableSortHeader sortKey="revenue" sort={marginSort} onSort={(k) => setMarginSort((p) => toggleSort(p, k as MarginSortKey))} align="right">Ingreso Neto ({currency})</TableSortHeader>
                    <TableSortHeader sortKey="cogs" sort={marginSort} onSort={(k) => setMarginSort((p) => toggleSort(p, k as MarginSortKey))} align="right">COGS Real ({currency})</TableSortHeader>
                    <TableSortHeader sortKey="margin" sort={marginSort} onSort={(k) => setMarginSort((p) => toggleSort(p, k as MarginSortKey))} align="right">Margen Bruto</TableSortHeader>
                  </TableRow>
                </TableHeader>
                <TableBody className="divide-y divide-stone-100 dark:divide-zinc-800/70">
                  {paged.items.map((m, i) => (
                    <TableRow key={`${m.product_id}-${i}`} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/40">
                      <td className="px-4 py-3 font-semibold text-stone-900 dark:text-white">
                        {String(m.product_name || '')}
                        {m.has_estimated_cost ? <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">Incl. costo offline est.</span> : null}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">{Number(m.units_sold || 0).toFixed(3)}</td>
                      <td className="px-4 py-3 text-right font-mono">{Number(m.net_revenue_primary || 0).toFixed(2)}</td>
                      <td className="px-4 py-3 text-right font-mono">{Number(m.cogs_primary || 0).toFixed(2)}</td>
                      <td className="px-4 py-3 text-right font-mono font-black text-emerald-700 dark:text-emerald-400">
                        {Number(m.gross_margin_primary || 0).toFixed(2)} ({Number(m.margin_percent || 0).toFixed(1)}%)
                      </td>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          renderMobileCard={(m) => (
            <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold text-stone-950 dark:text-white">{String(m.product_name || '')}</p>
                  {m.has_estimated_cost ? (
                    <span className="inline-block mt-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">
                      Incl. costo offline est.
                    </span>
                  ) : null}
                </div>
                <span className="shrink-0 font-mono font-black text-emerald-700 dark:text-emerald-400">
                  {Number(m.gross_margin_primary || 0).toFixed(2)} ({Number(m.margin_percent || 0).toFixed(1)}%)
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800 font-mono">
                <div>
                  <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Uds</p>
                  <p>{Number(m.units_sold || 0).toFixed(3)}</p>
                </div>
                <div>
                  <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Ingreso</p>
                  <p>{Number(m.net_revenue_primary || 0).toFixed(2)}</p>
                </div>
                <div className="text-right">
                  <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">COGS</p>
                  <p>{Number(m.cogs_primary || 0).toFixed(2)}</p>
                </div>
              </div>
            </div>
          )}
        />
        {sorted.length > 0 && (
          <TablePaginationBar
            page={paged.safePage}
            totalPages={paged.totalPages}
            totalItems={sorted.length}
            pageSize={pageSize}
            onPageChange={setMarginPage}
            onPageSizeChange={(n) => { setPageSize(n); setMarginPage(1); }}
            itemLabel="productos"
          />
        )}
      </div>
    );
  }

  if (tab === 'OFFLINE') {
    const sorted = sortRows(unassigned, offSort, {
      order: (u) => String(u.order_number || u.order_id || ''),
      product: (u) => String(u.product_name || ''),
      pending: (u) => Number(u.pending_quantity || 0),
    });
    const paged = paginateRows(sorted, offPage, pageSize);

    return (
      <div className="space-y-3">
        <TableMobileSortBar options={OFFLINE_SORT_OPTIONS} sort={offSort} onSort={(k) => setOffSort((p) => toggleSort(p, k))} />
        <ResponsiveDataView
          items={paged.items}
          getKey={(u) => String(u.id)}
          emptyState={
            <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs px-4 py-8 text-center text-xs text-stone-500">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 mx-auto mb-1" />
              Cero ventas offline pendientes por regularizar.
            </div>
          }
          renderDesktop={() => (
            <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs overflow-hidden">
              <Table wrapperClassName="max-h-[70dvh]" className="text-xs text-left">
                <TableHeader sticky>
                  <TableRow className="hover:bg-transparent text-[11px]">
                    <TableSortHeader sortKey="order" sort={offSort} onSort={(k) => setOffSort((p) => toggleSort(p, k as OfflineSortKey))}>Orden Offline</TableSortHeader>
                    <TableSortHeader sortKey="product" sort={offSort} onSort={(k) => setOffSort((p) => toggleSort(p, k as OfflineSortKey))}>Producto / Sucursal</TableSortHeader>
                    <TableSortHeader sortKey="pending" sort={offSort} onSort={(k) => setOffSort((p) => toggleSort(p, k as OfflineSortKey))} align="right">Pendiente</TableSortHeader>
                    <TableHead className="px-4 py-3 text-[11px] uppercase tracking-wider">Lote a Imputar</TableHead>
                    <TableHead className="px-4 py-3 text-right text-[11px] uppercase tracking-wider">Acción</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="divide-y divide-stone-100 dark:divide-zinc-800/70">
                  {paged.items.map((u) => {
                    const id = String(u.id);
                    const pendingQty = Number(u.pending_quantity || 0);
                    const candidates = activeBatches.filter(
                      (b) => b.store_id === u.store_id && b.product_id === u.product_id && (b.variant_id || null) === (u.variant_id || null) && Number(b.current_quantity) >= pendingQty - 0.0005
                    );
                    return (
                      <TableRow key={id}>
                        <td className="px-4 py-3 font-mono font-bold">{String(u.order_number || u.order_id || '—')}</td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-stone-900 dark:text-white">{String(u.product_name)}{u.variant_name ? ` (${String(u.variant_name)})` : ''}</div>
                          <div className="text-[11px] text-stone-500">{String(u.store_name)}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-amber-600">{pendingQty.toFixed(3)}</td>
                        <td className="px-4 py-3">
                          <select
                            aria-label={`Seleccionar lote para ${String(u.order_number || u.order_id || id)}`}
                            value={selectedRegBatches[id] || ''}
                            onChange={(e) => setSelectedRegBatches((p) => ({ ...p, [id]: e.target.value }))}
                            className="h-8 rounded-lg border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-2 text-base sm:text-xs font-mono"
                          >
                            <option value="">{candidates.length === 0 ? 'Sin lote con saldo suficiente' : 'Elegir lote...'}</option>
                            {candidates.map((c) => (
                              <option key={c.id} value={c.id}>{c.batch_number} (disp: {Number(c.current_quantity).toFixed(2)})</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            disabled={busyId === id || !selectedRegBatches[id]}
                            onClick={() => handleRegularize(id)}
                            className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold cursor-pointer"
                          >
                            {busyId === id ? 'Aplicando...' : 'Regularizar'}
                          </button>
                        </td>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          renderMobileCard={(u) => {
            const id = String(u.id);
            const pendingQty = Number(u.pending_quantity || 0);
            const candidates = activeBatches.filter(
              (b) => b.store_id === u.store_id && b.product_id === u.product_id && (b.variant_id || null) === (u.variant_id || null) && Number(b.current_quantity) >= pendingQty - 0.0005
            );
            return (
              <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono font-bold text-stone-950 dark:text-white">{String(u.order_number || u.order_id || '—')}</p>
                    <p className="font-semibold text-stone-900 dark:text-white mt-0.5">
                      {String(u.product_name)}{u.variant_name ? ` (${String(u.variant_name)})` : ''}
                    </p>
                    <p className="text-[11px] text-stone-500">{String(u.store_name)}</p>
                  </div>
                  <span className="font-mono font-bold text-amber-600 shrink-0">{pendingQty.toFixed(3)} pend.</span>
                </div>
                <select
                  aria-label={`Lote a imputar para orden ${String(u.order_number || u.order_id || id)}`}
                  value={selectedRegBatches[id] || ''}
                  onChange={(e) => setSelectedRegBatches((p) => ({ ...p, [id]: e.target.value }))}
                  className="w-full min-h-11 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-base sm:text-xs font-mono text-stone-950 dark:text-white"
                >
                  <option value="">{candidates.length === 0 ? 'Sin lote con saldo suficiente' : 'Elegir lote...'}</option>
                  {candidates.map((c) => (
                    <option key={c.id} value={c.id}>{c.batch_number} (disp: {Number(c.current_quantity).toFixed(2)})</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busyId === id || !selectedRegBatches[id]}
                  onClick={() => handleRegularize(id)}
                  className="w-full min-h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold cursor-pointer"
                >
                  {busyId === id ? 'Aplicando...' : 'Regularizar'}
                </button>
              </div>
            );
          }}
        />
        {sorted.length > 0 && (
          <TablePaginationBar
            page={paged.safePage}
            totalPages={paged.totalPages}
            totalItems={sorted.length}
            pageSize={pageSize}
            onPageChange={setOffPage}
            onPageSizeChange={(n) => { setPageSize(n); setOffPage(1); }}
            itemLabel="órdenes"
          />
        )}
      </div>
    );
  }

  const sortedTrace = sortRows(trace, traceSort, {
    batch: (t) => String(t.batch_number || ''),
    product: (t) => String(t.product_name || ''),
    qty: (t) => Number(t.current_quantity || 0),
  });
  const pagedTrace = paginateRows(sortedTrace, tracePage, pageSize);
  const traceIds = pagedTrace.items.map((t) => String(t.batch_id));
  const allTraceSelected = traceIds.length > 0 && traceIds.every((id) => traceSelected.has(id));

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 p-3 rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs min-h-11">
        <Search className="w-4 h-4 text-stone-400 shrink-0" />
        <input
          aria-label="Buscar lote, producto o proveedor"
          value={searchBatch}
          onChange={(e) => {
            onSearchChange(e.target.value);
            setTracePage(1);
          }}
          placeholder="Buscar por N° de lote, producto o proveedor..."
          className="w-full bg-transparent text-base sm:text-xs outline-none text-stone-900 dark:text-white"
        />
      </div>
      <TableSelectionBar
        selectedCount={traceSelected.size}
        onClear={() => setTraceSelected(new Set())}
        onExportCsv={() => {
          const chosen = sortedTrace.filter((t) => traceSelected.has(String(t.batch_id)));
          downloadRowsCsv(
            'lotes-trazabilidad.csv',
            ['Lote', 'Origen', 'Estado', 'Producto', 'Proveedor / Sede', 'Inicial', 'Vivo'],
            chosen.map((t) => [
              String(t.batch_number || ''),
              formatAdminEnum(BATCH_ORIGIN_LABELS, t.origin_type),
              formatAdminEnum(BATCH_STATUS_LABELS, t.status),
              `${String(t.product_name || '')}${t.variant_name ? ` (${String(t.variant_name)})` : ''}`,
              t.supplier_name ? String(t.supplier_name) : String(t.store_name || ''),
              Number(t.initial_quantity || 0).toFixed(2),
              Number(t.current_quantity || 0).toFixed(2),
            ])
          );
        }}
      />
      <TableMobileSortBar options={TRACE_SORT_OPTIONS} sort={traceSort} onSort={(k) => setTraceSort((p) => toggleSort(p, k))} />
      <ResponsiveDataView
        items={pagedTrace.items}
        getKey={(t) => String(t.batch_id)}
        emptyState={
          <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs px-4 py-8 text-center text-xs text-stone-500">
            Sin registros para el filtro actual.
          </div>
        }
        renderDesktop={() => (
          <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs overflow-hidden">
            <Table wrapperClassName="max-h-[70dvh]" className="text-xs text-left">
              <TableHeader sticky>
                <TableRow className="hover:bg-transparent text-[11px]">
                  <TableHead className="w-10 px-3">
                    <input
                      type="checkbox"
                      aria-label="Seleccionar todos los lotes trazados"
                      checked={allTraceSelected}
                      onChange={() => setTraceSelected((p) => toggleAllRowIds(p, traceIds))}
                      className="h-4 w-4 rounded border-stone-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
                    />
                  </TableHead>
                  <TableSortHeader sortKey="batch" sort={traceSort} onSort={(k) => setTraceSort((p) => toggleSort(p, k as TraceSortKey))}>Lote / Origen</TableSortHeader>
                  <TableSortHeader sortKey="product" sort={traceSort} onSort={(k) => setTraceSort((p) => toggleSort(p, k as TraceSortKey))}>Producto / Proveedor</TableSortHeader>
                  <TableSortHeader sortKey="qty" sort={traceSort} onSort={(k) => setTraceSort((p) => toggleSort(p, k as TraceSortKey))} align="right">Inicial / Vivo</TableSortHeader>
                  <TableHead className="px-4 py-3 text-[11px] uppercase tracking-wider">Clientes / Órdenes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="divide-y divide-stone-100 dark:divide-zinc-800/70">
                {pagedTrace.items.map((t) => {
                  const rowId = String(t.batch_id);
                  const soldTo = (t.sold_to as Array<Record<string, unknown>>) || [];
                  return (
                    <TableRow key={rowId}>
                      <td className="w-10 px-3 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Seleccionar lote ${String(t.batch_number || rowId)}`}
                          checked={traceSelected.has(rowId)}
                          onChange={() => setTraceSelected((p) => toggleRowId(p, rowId))}
                          className="h-4 w-4 rounded border-stone-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-stone-950 dark:text-white">{String(t.batch_number)}</div>
                        <div className="text-[11px] text-stone-500">
                          {formatAdminEnum(BATCH_ORIGIN_LABELS, t.origin_type)} · {formatAdminEnum(BATCH_STATUS_LABELS, t.status)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-stone-900 dark:text-white">{String(t.product_name)}{t.variant_name ? ` (${String(t.variant_name)})` : ''}</div>
                        <div className="text-[11px] text-stone-500">{t.supplier_name ? `Prov: ${String(t.supplier_name)} · ${String(t.receipt_number || '')}` : String(t.store_name)}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        {Number(t.initial_quantity || 0).toFixed(2)} / <strong className="text-emerald-700 dark:text-emerald-400">{Number(t.current_quantity || 0).toFixed(2)}</strong>
                      </td>
                      <td className="px-4 py-3">
                        {soldTo.length === 0 ? (
                          <span className="text-stone-400">Sin despachos a clientes</span>
                        ) : soldTo.map((s, idx) => (
                          <div key={idx} className="text-[11px] font-mono">
                            {String(s.order_number || 'Doc.')} · {String(s.customer_name || 'Cliente')} ({Number(s.quantity || 0).toFixed(2)})
                          </div>
                        ))}
                      </td>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
        renderMobileCard={(t) => {
          const soldTo = (t.sold_to as Array<Record<string, unknown>>) || [];
          return (
            <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono font-bold text-stone-950 dark:text-white">{String(t.batch_number)}</p>
                  <p className="text-[11px] text-stone-500">
                    {formatAdminEnum(BATCH_ORIGIN_LABELS, t.origin_type)} · {formatAdminEnum(BATCH_STATUS_LABELS, t.status)}
                  </p>
                </div>
                <div className="text-right font-mono shrink-0">
                  <span className="text-stone-500">{Number(t.initial_quantity || 0).toFixed(2)} / </span>
                  <strong className="text-emerald-700 dark:text-emerald-400">{Number(t.current_quantity || 0).toFixed(2)}</strong>
                </div>
              </div>
              <div>
                <p className="font-semibold text-stone-900 dark:text-white">
                  {String(t.product_name)}{t.variant_name ? ` (${String(t.variant_name)})` : ''}
                </p>
                <p className="text-[11px] text-stone-500">
                  {t.supplier_name ? `Prov: ${String(t.supplier_name)} · ${String(t.receipt_number || '')}` : String(t.store_name)}
                </p>
              </div>
              <div className="pt-2 border-t border-stone-100 dark:border-zinc-800">
                {soldTo.length === 0 ? (
                  <span className="text-stone-400">Sin despachos a clientes</span>
                ) : (
                  <div className="space-y-1">
                    {soldTo.map((s, idx) => (
                      <div key={idx} className="text-[11px] font-mono text-stone-700 dark:text-zinc-300">
                        {String(s.order_number || 'Doc.')} · {String(s.customer_name || 'Cliente')} ({Number(s.quantity || 0).toFixed(2)})
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        }}
      />
      {sortedTrace.length > 0 && (
        <TablePaginationBar
          page={pagedTrace.safePage}
          totalPages={pagedTrace.totalPages}
          totalItems={sortedTrace.length}
          pageSize={pageSize}
          onPageChange={setTracePage}
          onPageSizeChange={(n) => { setPageSize(n); setTracePage(1); }}
          itemLabel="lotes"
        />
      )}
    </div>
  );
}
