'use client';

import { useEffect, useState } from 'react';
import { ChevronRight, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ResponsiveDataView } from '@/components/ui/responsive-data-view';
import {
  TableMobileSortBar,
  TablePaginationBar,
  TableSelectionBar,
  TableSortHeader,
} from '@/components/ui/table';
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
import { getCurrencySymbol } from '@/lib/utils';
import {
  formatPrimary,
  formatSecondary,
  translateFrequency,
  type Period,
} from './payroll-types';

type PeriodSortKey = 'code' | 'dates' | 'frequency' | 'net' | 'status';

export interface PayrollPeriodsListTabProps {
  periods: Period[];
  primaryCurrency?: string;
  secondaryCurrency?: string;
  actionLoading: boolean;
  loadingRunDetail: boolean;
  runDetailError: { runId: string; message: string } | null;
  onLoadRunDetail: (runId: string) => void;
  onGenerateRun: (periodId: string) => void;
}

export function PayrollPeriodsListTab({
  periods,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  actionLoading,
  loadingRunDetail,
  runDetailError,
  onLoadRunDetail,
  onGenerateRun,
}: PayrollPeriodsListTabProps) {
  const [sort, setSort] = useState<SortState<PeriodSortKey>>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const showSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const priSym = getCurrencySymbol(primaryCurrency);
  const secSym = showSecondary ? getCurrencySymbol(secondaryCurrency) : '';

  const sorted = sortRows(periods, sort, {
    code: (p) => p.period_code,
    dates: (p) => p.start_date,
    frequency: (p) => translateFrequency(p.payment_frequency),
    net: (p) => Number(p.total_net_primary || 0),
    status: (p) => p.status,
  });
  const paged = paginateRows(sorted, page, pageSize);
  const visibleIds = paged.items.map((p) => p.id);
  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
  const periodsKey = periods.map((p) => p.id).join(',');
  useEffect(() => {
    const id = window.setTimeout(() => {
      setSelectedIds((prev) => pruneSelectedIds(prev, periodsKey ? periodsKey.split(',') : []));
    }, 0);
    return () => window.clearTimeout(id);
  }, [periodsKey]);

  const handleExportCsv = () => {
    const chosen = sorted.filter((p) => selectedIds.has(p.id));
    if (chosen.length === 0) return;
    downloadRowsCsv(
      'nomina-periodos.csv',
      ['Código', 'Corrida', 'Inicio', 'Fin', 'Frecuencia', `Neto (${primaryCurrency})`, 'Estado'],
      chosen.map((p) => [
        p.period_code,
        p.run_number || '',
        p.start_date,
        p.end_date,
        translateFrequency(p.payment_frequency),
        p.total_net_primary ? Number(p.total_net_primary).toFixed(2) : '',
        p.status,
      ])
    );
  };

  return (
    <div className="space-y-4">
      {loadingRunDetail && (
        <div
          aria-busy="true"
          className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] p-4 space-y-2 animate-pulse"
        >
          <div className="h-4 w-44 rounded bg-stone-200 dark:bg-zinc-800" />
          <div className="h-3 w-full max-w-md rounded bg-stone-100 dark:bg-zinc-900" />
        </div>
      )}
      {runDetailError && !loadingRunDetail && (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200">
          <span className="font-medium">{runDetailError.message}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onLoadRunDetail(runDetailError.runId)}
            className="rounded-xl min-h-11 sm:min-h-8 border-rose-300 text-rose-700 dark:text-rose-200"
          >
            Reintentar
          </Button>
        </div>
      )}

      <TableSelectionBar
        selectedCount={selectedIds.size}
        onClear={() => setSelectedIds(new Set())}
        onExportCsv={handleExportCsv}
      />

      <TableMobileSortBar
        options={[
          { value: 'dates' as PeriodSortKey, label: 'Fechas' },
          { value: 'net' as PeriodSortKey, label: 'Neto a pagar' },
          { value: 'code' as PeriodSortKey, label: 'Código' },
          { value: 'frequency' as PeriodSortKey, label: 'Frecuencia' },
          { value: 'status' as PeriodSortKey, label: 'Estado' },
        ]}
        sort={sort}
        onSort={(k) => {
          setSort((p) => toggleSort(p, k));
          setPage(1);
        }}
      />

      <ResponsiveDataView
        items={paged.items}
        getKey={(period) => period.id}
        emptyState={
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs py-8 text-center text-sm text-stone-400">
            No hay períodos registrados. Crea uno con &quot;+ Período&quot;.
          </div>
        }
        renderDesktop={() => (
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 overflow-hidden bg-white dark:bg-[#18181b] shadow-xs">
            <div className="overflow-x-auto overscroll-x-contain max-h-[70dvh]">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 z-10 bg-stone-100/95 dark:bg-zinc-800/95 backdrop-blur-xs text-stone-800 dark:text-zinc-100 text-xs uppercase font-extrabold border-b border-stone-200 dark:border-zinc-700">
                  <tr>
<<<<<<< ours
                    <th className="w-10 py-3 px-3">
                      <input
                        type="checkbox"
                        aria-label="Seleccionar todos los períodos"
                        checked={allSelected}
                        onChange={() => setSelectedIds((p) => toggleAllRowIds(p, visibleIds))}
                        className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-rose-600 cursor-pointer"
                      />
=======
                    <th className="w-11 py-1.5 px-2">
                      <label className="inline-flex min-h-11 min-w-11 items-center justify-center cursor-pointer">
                        <input
                          type="checkbox"
                          aria-label="Seleccionar todos los períodos"
                          checked={allSelected}
                          onChange={() => setSelectedIds((p) => toggleAllRowIds(p, visibleIds))}
                          className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-rose-600 cursor-pointer"
                        />
                      </label>
>>>>>>> theirs
                    </th>
                    <TableSortHeader sortKey="code" sort={sort} onSort={(k) => setSort((p) => toggleSort(p, k as PeriodSortKey))}>Código / Período</TableSortHeader>
                    <TableSortHeader sortKey="dates" sort={sort} onSort={(k) => setSort((p) => toggleSort(p, k as PeriodSortKey))}>Fechas</TableSortHeader>
                    <TableSortHeader sortKey="frequency" sort={sort} onSort={(k) => setSort((p) => toggleSort(p, k as PeriodSortKey))}>Frecuencia</TableSortHeader>
                    <TableSortHeader sortKey="net" sort={sort} onSort={(k) => setSort((p) => toggleSort(p, k as PeriodSortKey))}>Monto Neto</TableSortHeader>
                    <TableSortHeader sortKey="status" sort={sort} onSort={(k) => setSort((p) => toggleSort(p, k as PeriodSortKey))}>Estado</TableSortHeader>
                    <th className="py-3 px-4 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200 dark:divide-zinc-800">
                  {paged.items.map((period) => (
                    <tr key={period.id} className="hover:bg-stone-50/50 dark:hover:bg-zinc-800/30 transition">
<<<<<<< ours
                      <td className="w-10 py-3.5 px-3">
                        <input
                          type="checkbox"
                          aria-label={`Seleccionar período ${period.period_code}`}
                          checked={selectedIds.has(period.id)}
                          onChange={() => setSelectedIds((p) => toggleRowId(p, period.id))}
                          className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-rose-600 cursor-pointer"
                        />
=======
                      <td className="w-11 py-1.5 px-2">
                        <label className="inline-flex min-h-11 min-w-11 items-center justify-center cursor-pointer">
                          <input
                            type="checkbox"
                            aria-label={`Seleccionar período ${period.period_code}`}
                            checked={selectedIds.has(period.id)}
                            onChange={() => setSelectedIds((p) => toggleRowId(p, period.id))}
                            className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-rose-600 cursor-pointer"
                          />
                        </label>
>>>>>>> theirs
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-stone-900 dark:text-white font-mono">
                          {period.period_code}
                        </div>
                        {period.run_number && (
                          <div className="text-xs text-stone-400 font-mono">
                            {period.run_number}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-stone-600 dark:text-zinc-300">
                        {period.start_date} al {period.end_date}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="text-xs bg-stone-100 dark:bg-zinc-800 px-2.5 py-1 rounded-md text-stone-700 dark:text-zinc-300 font-medium">
                          {translateFrequency(period.payment_frequency)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        {period.total_net_primary ? (
                          <div>
                            <div className="font-semibold text-stone-900 dark:text-white font-mono">
                              {formatPrimary(period.total_net_primary, priSym)}
                            </div>
                            {showSecondary && (
                              <div className="text-xs text-stone-400 font-mono">
                                {formatSecondary(period.total_net_secondary || 0, secSym)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-stone-400">—</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        {period.status === 'DISBURSED' && (
                          <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 font-medium">
                            ✓ PAGADO
                          </Badge>
                        )}
                        {period.status === 'APPROVED' && (
                          <Badge className="bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 font-medium">
                            🔒 APROBADO
                          </Badge>
                        )}
                        {period.status === 'PROJECTED' && (
                          <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-medium">
                            ⚙️ CALCULADO
                          </Badge>
                        )}
                        {period.status === 'DRAFT' && (
                          <Badge variant="outline" className="text-stone-500 font-medium">
                            BORRADOR
                          </Badge>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {period.run_id ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => onLoadRunDetail(period.run_id!)}
                            className="rounded-xl border-stone-300 text-xs hover:bg-stone-50 dark:hover:bg-zinc-800 transition"
                          >
                            Ver Corrida
                            <ChevronRight className="w-3.5 h-3.5 ml-1" />
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            onClick={() => onGenerateRun(period.id)}
                            disabled={actionLoading}
                            className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs shadow-sm transition"
                          >
                            <Sparkles className="w-3.5 h-3.5 mr-1" />
                            Generar Corrida
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        renderMobileCard={(period) => (
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs p-4 space-y-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-mono font-bold text-sm text-stone-900 dark:text-white">{period.period_code}</p>
                {period.run_number && <p className="font-mono text-stone-400">{period.run_number}</p>}
                <p className="text-stone-600 dark:text-zinc-300 mt-0.5">{period.start_date} al {period.end_date}</p>
              </div>
              <div className="shrink-0">
                {period.status === 'DISBURSED' && (
                  <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 font-medium">✓ PAGADO</Badge>
                )}
                {period.status === 'APPROVED' && (
                  <Badge className="bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 font-medium">🔒 APROBADO</Badge>
                )}
                {period.status === 'PROJECTED' && (
                  <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-medium">⚙️ CALCULADO</Badge>
                )}
                {period.status === 'DRAFT' && (
                  <Badge variant="outline" className="text-stone-500 font-medium">BORRADOR</Badge>
                )}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-200/70 dark:border-zinc-800">
              <span className="bg-stone-100 dark:bg-zinc-800 px-2.5 py-1 rounded-md text-stone-700 dark:text-zinc-300 font-medium">
                {translateFrequency(period.payment_frequency)}
              </span>
              {period.total_net_primary ? (
                <div className="text-right font-mono">
                  <p className="font-bold text-sm text-stone-900 dark:text-white">{formatPrimary(period.total_net_primary, priSym)}</p>
                  {showSecondary && (
                    <p className="text-[11px] text-stone-400">{formatSecondary(period.total_net_secondary || 0, secSym)}</p>
                  )}
                </div>
              ) : (
                <span className="text-stone-400">Sin calcular</span>
              )}
            </div>
            {period.run_id ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onLoadRunDetail(period.run_id!)}
                className="w-full min-h-11 rounded-xl border-stone-300 text-xs hover:bg-stone-50 dark:hover:bg-zinc-800 transition"
              >
                Ver Corrida <ChevronRight className="w-4 h-4 ml-1" />
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => onGenerateRun(period.id)}
                disabled={actionLoading}
                className="w-full min-h-11 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs shadow-sm transition"
              >
                <Sparkles className="w-4 h-4 mr-1" /> Generar Corrida
              </Button>
            )}
          </div>
        )}
      />

      {sorted.length > 0 && (
        <TablePaginationBar
          page={paged.safePage}
          totalPages={paged.totalPages}
          totalItems={sorted.length}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
          itemLabel="períodos"
        />
      )}
    </div>
  );
}
