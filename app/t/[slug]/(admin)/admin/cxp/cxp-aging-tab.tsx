'use client';

import { useEffect, useState } from 'react';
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
  downloadRowsCsv,
  paginateRows,
  pruneSelectedIds,
  sortRows,
  toggleAllRowIds,
  toggleRowId,
  toggleSort,
  type SortState,
} from '@/lib/ui/table-helpers';
import type { CxpAgingData } from './cxp-types';

type AgingSortKey = 'supplier' | 'initial' | 'purchases' | 'payments' | 'final';

interface CxpAgingTabProps {
  agingData: CxpAgingData | null;
  currencySymbol: string;
  formatPrimary: (val: number | string) => string;
}

export function CxpAgingTab({
  agingData,
  currencySymbol,
  formatPrimary,
}: CxpAgingTabProps) {
  const [sort, setSort] = useState<SortState<AgingSortKey>>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const rows = agingData?.suppliers_ledger || [];
  const sorted = sortRows(rows, sort, {
    supplier: (r) => String(r.supplier_name || ''),
    initial: (r) => Number(r.initial_balance_primary ?? r.initial_balance_usd ?? 0),
    purchases: (r) => Number(r.month_purchases_primary ?? r.month_purchases_usd ?? 0),
    payments: (r) => Number(r.month_payments_primary ?? r.month_payments_usd ?? 0),
    final: (r) => Number(r.final_balance_primary ?? r.final_balance_usd ?? 0),
  });
  const paged = paginateRows(sorted, page, pageSize);
  const visibleIds = paged.items.map((r) => String(r.supplier_id));
  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
  const agingRowsKey = rows.map((r) => String(r.supplier_id)).join(',');
  useEffect(() => {
    const id = window.setTimeout(() => {
      setSelectedIds((prev) => pruneSelectedIds(prev, agingRowsKey ? agingRowsKey.split(',') : []));
    }, 0);
    return () => window.clearTimeout(id);
  }, [agingRowsKey]);

  const handleSort = (key: string) => {
    setSort((p) => toggleSort(p, key as AgingSortKey));
    setPage(1);
  };

  const handleExportCsv = () => {
    const selected = sorted.filter((r) => selectedIds.has(String(r.supplier_id)));
    if (selected.length === 0) return;
    downloadRowsCsv(
      'cxp-conciliacion.csv',
      [
        'Proveedor',
        `Saldo Inicial (${currencySymbol})`,
        `Compras Mes (${currencySymbol})`,
        `Abonos Mes (${currencySymbol})`,
        `Saldo Final (${currencySymbol})`,
      ],
      selected.map((r) => [
        String(r.supplier_name || ''),
        Number(r.initial_balance_primary ?? r.initial_balance_usd ?? 0).toFixed(2),
        Number(r.month_purchases_primary ?? r.month_purchases_usd ?? 0).toFixed(2),
        Number(r.month_payments_primary ?? r.month_payments_usd ?? 0).toFixed(2),
        Number(r.final_balance_primary ?? r.final_balance_usd ?? 0).toFixed(2),
      ])
    );
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-zinc-900 p-4 rounded-2xl border border-slate-200/80 dark:border-zinc-800">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
          Libro Mayor y Conciliación Mensual por Proveedor
        </h3>
        <p className="text-xs text-slate-500 mt-0.5">
          Fórmula contable de conciliación mensual:{' '}
          <strong>Saldo Inicial + Compras del Mes − Abonos del Mes = Saldo Final</strong>.
        </p>
      </div>

      {agingData && (
        <div className="space-y-3">
          <TableSelectionBar
            selectedCount={selectedIds.size}
            onClear={() => setSelectedIds(new Set())}
            onExportCsv={handleExportCsv}
          />
          <TableMobileSortBar
            options={[
              { value: 'supplier' as AgingSortKey, label: 'Proveedor' },
              { value: 'final' as AgingSortKey, label: 'Saldo final' },
              { value: 'purchases' as AgingSortKey, label: 'Compras del mes' },
              { value: 'payments' as AgingSortKey, label: 'Abonos del mes' },
              { value: 'initial' as AgingSortKey, label: 'Saldo inicial' },
            ]}
            sort={sort}
            onSort={handleSort}
          />

          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200/80 dark:border-zinc-800 overflow-hidden shadow-xs">
            <ResponsiveDataView
              items={paged.items}
              getKey={(row) => String(row.supplier_id)}
              mobileClassName="p-3 space-y-3"
              emptyState={
                <div className="p-6 text-center text-xs text-slate-500">
                  Sin movimientos de proveedores en este período.
                </div>
              }
              mobileFooter={
                <div className="rounded-xl bg-slate-100/90 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 p-3.5 space-y-2 text-xs font-bold">
                  <div className="flex items-center justify-between">
                    <span>TOTAL CONSOLIDADO</span>
                    <span className="font-mono font-black text-sm">
                      {formatPrimary(
                        agingData.totals?.final_balance_primary ??
                          agingData.totals?.final_balance_usd ??
                          0
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800 font-mono text-[11px]">
                    <div>
                      <span className="font-sans text-[10px] text-slate-500 block">Inicial</span>
                      {formatPrimary(
                        agingData.totals?.initial_balance_primary ??
                          agingData.totals?.initial_balance_usd ??
                          0
                      )}
                    </div>
                    <div className="text-indigo-600">
                      <span className="font-sans text-[10px] text-slate-500 block">Compras</span>
                      {formatPrimary(
                        agingData.totals?.month_purchases_primary ??
                          agingData.totals?.month_purchases_usd ??
                          0
                      )}
                    </div>
                    <div className="text-right text-emerald-600">
                      <span className="font-sans text-[10px] text-slate-500 block">Abonos</span>
                      {formatPrimary(
                        agingData.totals?.month_payments_primary ??
                          agingData.totals?.month_payments_usd ??
                          0
                      )}
                    </div>
                  </div>
                </div>
              }
              renderDesktop={() => (
                <Table wrapperClassName="max-h-[70dvh]" className="text-xs">
                  <TableHeader sticky>
                    <TableRow className="hover:bg-transparent text-[10px]">
                      <TableHead className="w-10 px-3">
                        <input
                          type="checkbox"
                          aria-label="Seleccionar todos los proveedores"
                          checked={allSelected}
                          onChange={() =>
                            setSelectedIds((prev) => toggleAllRowIds(prev, visibleIds))
                          }
                          className="h-4 w-4 rounded border-slate-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
                        />
                      </TableHead>
                      <TableSortHeader
                        sortKey="supplier"
                        sort={sort}
                        onSort={handleSort}
                      >
                        Proveedor
                      </TableSortHeader>
                      <TableSortHeader
                        sortKey="initial"
                        sort={sort}
                        onSort={handleSort}
                        align="right"
                      >
                        Saldo Inicial ({currencySymbol})
                      </TableSortHeader>
                      <TableSortHeader
                        sortKey="purchases"
                        sort={sort}
                        onSort={handleSort}
                        align="right"
                      >
                        Compras del Mes ({currencySymbol})
                      </TableSortHeader>
                      <TableSortHeader
                        sortKey="payments"
                        sort={sort}
                        onSort={handleSort}
                        align="right"
                      >
                        Abonos del Mes ({currencySymbol})
                      </TableSortHeader>
                      <TableSortHeader
                        sortKey="final"
                        sort={sort}
                        onSort={handleSort}
                        align="right"
                      >
                        Saldo Final Mes ({currencySymbol})
                      </TableSortHeader>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="divide-y divide-slate-100 dark:divide-zinc-800">
                    {paged.items.map((row) => {
                      const rowId = String(row.supplier_id);
                      return (
                        <TableRow
                          key={rowId}
                          className="hover:bg-slate-50/50 dark:hover:bg-zinc-800/40"
                        >
                          <td className="w-10 px-3 py-3.5">
                            <input
                              type="checkbox"
                              aria-label={`Seleccionar proveedor ${String(row.supplier_name || '')}`}
                              checked={selectedIds.has(rowId)}
                              onChange={() =>
                                setSelectedIds((prev) => toggleRowId(prev, rowId))
                              }
                              className="h-4 w-4 rounded border-slate-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
                            />
                          </td>
                          <td className="px-4 py-3.5 font-bold text-slate-900 dark:text-white">
                            {row.supplier_name}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono text-slate-600 dark:text-zinc-400">
                            {formatPrimary(
                              row.initial_balance_primary ?? row.initial_balance_usd ?? 0
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono text-indigo-600 font-bold">
                            {formatPrimary(
                              row.month_purchases_primary ?? row.month_purchases_usd ?? 0
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono text-emerald-600 font-bold">
                            {formatPrimary(
                              row.month_payments_primary ?? row.month_payments_usd ?? 0
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono font-black text-sm text-slate-900 dark:text-white">
                            {formatPrimary(
                              row.final_balance_primary ?? row.final_balance_usd ?? 0
                            )}
                          </td>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                  <tfoot>
                    <tr className="bg-slate-100/75 dark:bg-zinc-950 border-t-2 border-slate-200 dark:border-zinc-800 font-bold">
                      <td className="px-3 py-3" />
                      <td className="px-4 py-3">TOTAL CONSOLIDADO</td>
                      <td className="px-4 py-3 text-right font-mono">
                        {formatPrimary(
                          agingData.totals?.initial_balance_primary ??
                            agingData.totals?.initial_balance_usd ??
                            0
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-indigo-600">
                        {formatPrimary(
                          agingData.totals?.month_purchases_primary ??
                            agingData.totals?.month_purchases_usd ??
                            0
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-emerald-600">
                        {formatPrimary(
                          agingData.totals?.month_payments_primary ??
                            agingData.totals?.month_payments_usd ??
                            0
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-black text-sm">
                        {formatPrimary(
                          agingData.totals?.final_balance_primary ??
                            agingData.totals?.final_balance_usd ??
                            0
                        )}
                      </td>
                    </tr>
                  </tfoot>
                </Table>
              )}
              renderMobileCard={(row) => (
                <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950/40 p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-bold text-slate-900 dark:text-white">
                      {String(row.supplier_name || '')}
                    </p>
                    <span className="font-mono font-black text-sm text-slate-900 dark:text-white shrink-0">
                      {formatPrimary(
                        Number(row.final_balance_primary ?? row.final_balance_usd ?? 0)
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/70 dark:border-zinc-800 font-mono text-[11px]">
                    <div>
                      <span className="font-sans text-[10px] text-slate-500 block font-bold">
                        Inicial
                      </span>
                      {formatPrimary(
                        Number(row.initial_balance_primary ?? row.initial_balance_usd ?? 0)
                      )}
                    </div>
                    <div className="text-indigo-600 font-bold">
                      <span className="font-sans text-[10px] text-slate-500 block">Compras</span>
                      {formatPrimary(
                        Number(row.month_purchases_primary ?? row.month_purchases_usd ?? 0)
                      )}
                    </div>
                    <div className="text-right text-emerald-600 font-bold">
                      <span className="font-sans text-[10px] text-slate-500 block">Abonos</span>
                      {formatPrimary(
                        Number(row.month_payments_primary ?? row.month_payments_usd ?? 0)
                      )}
                    </div>
                  </div>
                </div>
              )}
            />
          </div>

          {sorted.length > 0 && (
            <TablePaginationBar
              page={paged.safePage}
              totalPages={paged.totalPages}
              totalItems={sorted.length}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next);
                setPage(1);
              }}
              itemLabel="proveedores"
            />
          )}
        </div>
      )}
    </div>
  );
}
