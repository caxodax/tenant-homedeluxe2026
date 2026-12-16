'use client';

import dynamic from 'next/dynamic';
import { memo, useEffect, useMemo, useState } from 'react';
import { Coins, Download, FileText, Lock, Search, Sliders, Wallet } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import type { PayrollAuxTabsProps } from './payroll-aux-tabs';
import type { PayrollPeriodsListTabProps } from './payroll-periods-list-tab';
import {
  formatPrimary,
  formatSecondary,
  type Advance,
  type Concept,
  type Employee,
  type PayrollTab,
  type Period,
  type Run,
  type RunLine,
} from './payroll-types';

const PayrollPeriodsListTab = dynamic<PayrollPeriodsListTabProps>(
  () => import('./payroll-periods-list-tab').then((m) => m.PayrollPeriodsListTab),
  { ssr: false }
);
const PayrollAuxTabs = dynamic<PayrollAuxTabsProps>(
  () => import('./payroll-aux-tabs').then((m) => m.PayrollAuxTabs),
  { ssr: false }
);

type RunLineSortKey = 'employee' | 'days' | 'base' | 'commissions' | 'deductions' | 'net';

const PayrollRunLineRow = memo(function PayrollRunLineRow({
  line,
  priSym,
  secSym,
  selected,
  onToggleSelect,
  isEditable,
  onEditLine,
  onSelectPayslip,
}: {
  line: RunLine;
  priSym: string;
  secSym: string;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  isEditable: boolean;
  onEditLine: (line: RunLine) => void;
  onSelectPayslip: (line: RunLine) => void;
}) {
  return (
    <tr className="hover:bg-stone-50/50 dark:hover:bg-zinc-800/30 transition">
      <td className="w-10 py-3.5 px-3">
        <input
          type="checkbox"
          aria-label={`Seleccionar recibo de ${line.first_name} ${line.last_name}`}
          checked={selected}
          onChange={() => onToggleSelect(line.id)}
          className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-rose-600 cursor-pointer"
        />
      </td>
      <td className="py-3.5 px-4">
        <div className="font-semibold text-stone-900 dark:text-white">
          {line.first_name} {line.last_name}
        </div>
        <div className="text-xs text-stone-400">
          {line.receipt_number && (
            <span className="font-mono font-bold text-rose-600 mr-1.5">{line.receipt_number}</span>
          )}
          {line.id_document} • {line.job_title} ({line.department})
        </div>
      </td>
      <td className="py-3.5 px-4 font-mono text-stone-700 dark:text-zinc-300">
        {line.days_worked} d
      </td>
      <td className="py-3.5 px-4 font-semibold text-stone-900 dark:text-white font-mono">
        {formatPrimary(line.base_salary_primary, priSym)}
      </td>
      <td className="py-3.5 px-4 text-purple-600 font-semibold font-mono">
        {formatPrimary(line.commissions_primary, priSym)}
      </td>
      <td className="py-3.5 px-4 text-rose-600 font-semibold font-mono">
        -{formatPrimary(line.deductions_primary, priSym)}
      </td>
      <td className="py-3.5 px-4">
        <div className="font-extrabold text-emerald-600 dark:text-emerald-400 font-mono">
          {formatPrimary(line.net_salary_primary, priSym)}
        </div>
        {secSym && (
          <div className="text-xs text-stone-400 font-mono">
            {formatSecondary(line.net_salary_secondary, secSym)}
          </div>
        )}
      </td>
      <td className="py-3.5 px-4 text-right space-x-1">
        {isEditable && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onEditLine(line)}
            className="rounded-lg text-xs hover:bg-stone-100 dark:hover:bg-zinc-800 text-stone-600"
            title="Ajustar Novedades (Días, bonos, deducciones)"
          >
            <Sliders className="w-3.5 h-3.5 mr-1" />
            Ajustar
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onSelectPayslip(line)}
          className="rounded-lg text-xs hover:bg-stone-100 dark:hover:bg-zinc-800 text-stone-900 dark:text-white"
        >
          <FileText className="w-3.5 h-3.5 mr-1 text-rose-600" />
          Recibo
        </Button>
      </td>
    </tr>
  );
});

const PayrollRunLineCard = memo(function PayrollRunLineCard({
  line,
  priSym,
  secSym,
  isEditable,
  onEditLine,
  onSelectPayslip,
}: {
  line: RunLine;
  priSym: string;
  secSym: string;
  isEditable: boolean;
  onEditLine: (line: RunLine) => void;
  onSelectPayslip: (line: RunLine) => void;
}) {
  return (
    <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs p-4 space-y-3 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-bold text-sm text-stone-900 dark:text-white">
            {line.first_name} {line.last_name}
          </p>
          <p className="text-stone-500">
            {line.receipt_number && (
              <span className="font-mono font-bold text-rose-600 mr-1.5">{line.receipt_number}</span>
            )}
            {line.job_title} · {line.days_worked} d
          </p>
        </div>
        <div className="text-right font-mono shrink-0">
          <p className="font-extrabold text-sm text-emerald-600 dark:text-emerald-400">
            {formatPrimary(line.net_salary_primary, priSym)}
          </p>
          {secSym && (
            <p className="text-[11px] text-stone-400">
              {formatSecondary(line.net_salary_secondary, secSym)}
            </p>
          )}
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-stone-200/70 dark:border-zinc-800 font-mono">
        <div className="min-w-0">
          <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Base</p>
          <p className="font-semibold text-stone-900 dark:text-white truncate">
            {formatPrimary(line.base_salary_primary, priSym)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Comis.</p>
          <p className="font-semibold text-purple-600 truncate">
            {formatPrimary(line.commissions_primary, priSym)}
          </p>
        </div>
        <div className="min-w-0 text-right">
          <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Deduc.</p>
          <p className="font-semibold text-rose-600 truncate">
            -{formatPrimary(line.deductions_primary, priSym)}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 pt-1">
        {isEditable && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onEditLine(line)}
            className="flex-1 min-h-11 rounded-xl text-xs"
          >
            <Sliders className="w-4 h-4 mr-1" /> Ajustar
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => onSelectPayslip(line)}
          className="flex-1 min-h-11 rounded-xl text-xs"
        >
          <FileText className="w-4 h-4 mr-1 text-rose-600" /> Recibo
        </Button>
      </div>
    </div>
  );
});

interface PayrollTabsViewsProps {
  activeTab: PayrollTab;
  periods: Period[];
  employees: Employee[];
  advances: Advance[];
  concepts: Concept[];
  selectedRun: Run | null;
  searchTerm: string;
  departmentFilter: string;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  actionLoading: boolean;
  loadingRunDetail?: boolean;
  runDetailError?: { runId: string; message: string } | null;
  onSearchTermChange: (val: string) => void;
  onDepartmentFilterChange: (val: string) => void;
  onClearSelectedRun: () => void;
  onLoadRunDetail: (runId: string) => void;
  onGenerateRun: (periodId: string) => void;
  onImportCommissions: (runId: string) => void;
  onExportRunCsv: (run: Run) => void;
  onOpenApproveModal: () => void;
  onOpenDisburseModal: () => void;
  onEditLine: (line: RunLine) => void;
  onSelectPayslip: (line: RunLine) => void;
  onEditEmployee: (emp: Employee) => void;
}

export function PayrollTabsViews({
  activeTab,
  periods,
  employees,
  advances,
  concepts,
  selectedRun,
  searchTerm,
  departmentFilter,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  actionLoading,
  loadingRunDetail = false,
  runDetailError = null,
  onSearchTermChange,
  onDepartmentFilterChange,
  onClearSelectedRun,
  onLoadRunDetail,
  onGenerateRun,
  onImportCommissions,
  onExportRunCsv,
  onOpenApproveModal,
  onOpenDisburseModal,
  onEditLine,
  onSelectPayslip,
  onEditEmployee,
}: PayrollTabsViewsProps) {
  const [lineSort, setLineSort] = useState<SortState<RunLineSortKey>>(null);
  const [linePage, setLinePage] = useState(1);
  const [linePageSize, setLinePageSize] = useState(15);
  const [lineSelected, setLineSelected] = useState<Set<string>>(() => new Set());
  const [empPage, setEmpPage] = useState(1);

  useEffect(() => {
    const id = window.setTimeout(() => {
      const visible = (selectedRun?.lines || []).map((l) => l.id);
      setLineSelected((prev) => pruneSelectedIds(prev, visible));
    }, 0);
    return () => window.clearTimeout(id);
  }, [selectedRun]);

  const showSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const priSym = getCurrencySymbol(primaryCurrency);
  const secSym = showSecondary ? getCurrencySymbol(secondaryCurrency) : '';

  const departments = useMemo(() => {
    return Array.from(
      new Set(
        employees
          .map((e) => e.department?.trim())
          .filter((d): d is string => Boolean(d))
      )
    ).sort((a, b) => a.localeCompare(b, 'es'));
  }, [employees]);

  const filteredEmployees = useMemo(() => {
    const q = searchTerm.toLowerCase();
    return employees.filter((e) => {
      const matchesSearch = `${e.first_name} ${e.last_name} ${e.id_document} ${e.job_title}`
        .toLowerCase()
        .includes(q);
      const matchesDept = departmentFilter === 'ALL' || e.department === departmentFilter;
      return matchesSearch && matchesDept;
    });
  }, [employees, searchTerm, departmentFilter]);

  if (activeTab === 'periods' && !selectedRun) {
    return (
      <PayrollPeriodsListTab
        periods={periods}
        primaryCurrency={primaryCurrency}
        secondaryCurrency={secondaryCurrency}
        actionLoading={actionLoading}
        loadingRunDetail={loadingRunDetail}
        runDetailError={runDetailError}
        onLoadRunDetail={onLoadRunDetail}
        onGenerateRun={onGenerateRun}
      />
    );
  }

  if (activeTab === 'periods' && selectedRun) {
    const isEditable = selectedRun.status !== 'APPROVED' && selectedRun.status !== 'DISBURSED';
    const sortedLines = sortRows(selectedRun.lines || [], lineSort, {
      employee: (l) => `${l.first_name} ${l.last_name}`,
      days: (l) => Number(l.days_worked),
      base: (l) => Number(l.base_salary_primary),
      commissions: (l) => Number(l.commissions_primary),
      deductions: (l) => Number(l.deductions_primary),
      net: (l) => Number(l.net_salary_primary),
    });
    const pagedLines = paginateRows(sortedLines, linePage, linePageSize);
    const visibleIds = pagedLines.items.map((l) => l.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => lineSelected.has(id));

    return (
      <div className="space-y-4">
        <div className="bg-stone-50 dark:bg-zinc-800/40 p-5 rounded-2xl border border-stone-200 dark:border-zinc-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={onClearSelectedRun}
                  className="rounded-lg text-xs"
                >
                  ← Períodos
                </Button>
                <h2 className="font-bold text-lg text-stone-900 dark:text-white flex items-center gap-2">
                  Corrida {selectedRun.run_number}
                </h2>
              </div>
              <p className="text-xs text-stone-500 mt-1">
                Período: <strong>{selectedRun.period_code}</strong> ({selectedRun.start_date} al {selectedRun.end_date})
                {showSecondary && selectedRun.exchange_rate_snapshot > 0 && (
                  <span className="ml-2 font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                    • Tasa ({secSym}/{priSym}): {selectedRun.exchange_rate_snapshot.toFixed(4)}
                  </span>
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => onExportRunCsv(selectedRun)}
                className="rounded-xl text-xs border-stone-300"
              >
                <Download className="w-3.5 h-3.5 mr-1" />
                Exportar CSV
              </Button>

              {isEditable && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onImportCommissions(selectedRun.id)}
                    disabled={actionLoading}
                    className="rounded-xl text-xs border-stone-300 hover:bg-stone-100"
                  >
                    <Coins className="w-3.5 h-3.5 mr-1 text-purple-600" />
                    Importar Comisiones
                  </Button>

                  <Button
                    size="sm"
                    onClick={onOpenApproveModal}
                    className="rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm"
                  >
                    <Lock className="w-3.5 h-3.5 mr-1" />
                    Aprobar & Congelar Tasa
                  </Button>
                </>
              )}

              {selectedRun.status === 'APPROVED' && (
                <Button
                  size="sm"
                  onClick={onOpenDisburseModal}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm"
                >
                  <Wallet className="w-3.5 h-3.5 mr-1" />
                  Liquidar Nómina (Pagar)
                </Button>
              )}

              {selectedRun.status === 'DISBURSED' && (
                <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-xs py-1 px-3 font-semibold">
                  ✓ LIQUIDADA Y DISPERSADA
                </Badge>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 sm:gap-3 pt-3 border-t border-stone-200 dark:border-zinc-800/80 text-xs">
            <div className="p-2.5 bg-white dark:bg-zinc-900 rounded-xl border border-stone-200/80 dark:border-zinc-800 min-w-0">
              <span className="text-stone-400 block text-[10px] uppercase font-bold truncate">Total Base</span>
              <span className="font-mono font-bold text-stone-900 dark:text-white text-sm">
                {formatPrimary(selectedRun.total_base_primary, priSym)}
              </span>
            </div>
            <div className="p-2.5 bg-white dark:bg-zinc-900 rounded-xl border border-stone-200/80 dark:border-zinc-800 min-w-0">
              <span className="text-stone-400 block text-[10px] uppercase font-bold truncate">Comisiones</span>
              <span className="font-mono font-bold text-purple-600 text-sm">
                {formatPrimary(selectedRun.total_commissions_primary, priSym)}
              </span>
            </div>
            <div className="p-2.5 bg-white dark:bg-zinc-900 rounded-xl border border-stone-200/80 dark:border-zinc-800 col-span-2 sm:col-span-1 min-w-0">
              <span className="text-stone-400 block text-[10px] uppercase font-bold truncate">Deducciones (Ley/Adelantos)</span>
              <span className="font-mono font-bold text-rose-600 text-sm">
                -{formatPrimary(selectedRun.total_deductions_primary, priSym)}
              </span>
            </div>
            <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl border border-emerald-200 dark:border-emerald-900 col-span-2 min-w-0">
              <span className="text-emerald-700 dark:text-emerald-400 block text-[10px] uppercase font-bold">Total Neto a Pagar</span>
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-mono font-extrabold text-emerald-700 dark:text-emerald-300 text-base">
                  {formatPrimary(selectedRun.total_net_primary, priSym)}
                </span>
                {showSecondary && (
                  <span className="font-mono text-emerald-600 dark:text-emerald-400 text-xs">
                    ({formatSecondary(selectedRun.total_net_secondary, secSym)})
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <TableSelectionBar
          selectedCount={lineSelected.size}
          onClear={() => setLineSelected(new Set())}
          onExportCsv={() => {
            const chosen = sortedLines.filter((l) => lineSelected.has(l.id));
            downloadRowsCsv(
              `corrida-${selectedRun.run_number}.csv`,
              ['Recibo', 'Colaborador', 'Documento / ID', 'Días', `Base (${primaryCurrency})`, `Comisiones (${primaryCurrency})`, `Deducciones (${primaryCurrency})`, `Neto (${primaryCurrency})`],
              chosen.map((l) => [
                l.receipt_number || '',
                `${l.first_name} ${l.last_name}`,
                l.id_document,
                l.days_worked,
                Number(l.base_salary_primary).toFixed(2),
                Number(l.commissions_primary).toFixed(2),
                Number(l.deductions_primary).toFixed(2),
                Number(l.net_salary_primary).toFixed(2),
              ])
            );
          }}
        />

        <TableMobileSortBar
          options={[
            { value: 'employee' as RunLineSortKey, label: 'Colaborador' },
            { value: 'net' as RunLineSortKey, label: 'Neto a cobrar' },
            { value: 'base' as RunLineSortKey, label: 'Sueldo base' },
            { value: 'commissions' as RunLineSortKey, label: 'Comisiones' },
            { value: 'days' as RunLineSortKey, label: 'Días trabajados' },
          ]}
          sort={lineSort}
          onSort={(k) => {
            setLineSort((p) => toggleSort(p, k));
            setLinePage(1);
          }}
        />

        <ResponsiveDataView
          items={pagedLines.items}
          getKey={(line) => line.id}
          emptyState={
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs py-8 text-center text-sm text-stone-400">
              No hay colaboradores en esta corrida.
            </div>
          }
          renderDesktop={() => (
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 overflow-hidden bg-white dark:bg-[#18181b] shadow-xs">
              <div className="overflow-x-auto overscroll-x-contain max-h-[70dvh]">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-stone-100/95 dark:bg-zinc-800/95 backdrop-blur-xs text-stone-800 dark:text-zinc-100 text-xs uppercase font-extrabold border-b border-stone-200 dark:border-zinc-700">
                    <tr>
                      <th className="w-10 py-3 px-3">
                        <input
                          type="checkbox"
                          aria-label="Seleccionar todos los recibos"
                          checked={allSelected}
                          onChange={() => setLineSelected((p) => toggleAllRowIds(p, visibleIds))}
                          className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-rose-600 cursor-pointer"
                        />
                      </th>
                      <TableSortHeader sortKey="employee" sort={lineSort} onSort={(k) => setLineSort((p) => toggleSort(p, k as RunLineSortKey))}>Recibo / Colaborador</TableSortHeader>
                      <TableSortHeader sortKey="days" sort={lineSort} onSort={(k) => setLineSort((p) => toggleSort(p, k as RunLineSortKey))}>Días</TableSortHeader>
                      <TableSortHeader sortKey="base" sort={lineSort} onSort={(k) => setLineSort((p) => toggleSort(p, k as RunLineSortKey))}>Sueldo Base</TableSortHeader>
                      <TableSortHeader sortKey="commissions" sort={lineSort} onSort={(k) => setLineSort((p) => toggleSort(p, k as RunLineSortKey))}>Comisiones</TableSortHeader>
                      <TableSortHeader sortKey="deductions" sort={lineSort} onSort={(k) => setLineSort((p) => toggleSort(p, k as RunLineSortKey))}>Deducciones</TableSortHeader>
                      <TableSortHeader sortKey="net" sort={lineSort} onSort={(k) => setLineSort((p) => toggleSort(p, k as RunLineSortKey))}>Neto a Cobrar</TableSortHeader>
                      <th className="py-3 px-4 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200 dark:divide-zinc-800">
                    {pagedLines.items.map((line) => (
                      <PayrollRunLineRow
                        key={line.id}
                        line={line}
                        priSym={priSym}
                        secSym={secSym}
                        selected={lineSelected.has(line.id)}
                        onToggleSelect={(id) => setLineSelected((p) => toggleRowId(p, id))}
                        isEditable={isEditable}
                        onEditLine={onEditLine}
                        onSelectPayslip={onSelectPayslip}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          renderMobileCard={(line) => (
            <PayrollRunLineCard
              line={line}
              priSym={priSym}
              secSym={secSym}
              isEditable={isEditable}
              onEditLine={onEditLine}
              onSelectPayslip={onSelectPayslip}
            />
          )}
        />

        {sortedLines.length > 0 && (
          <TablePaginationBar
            page={pagedLines.safePage}
            totalPages={pagedLines.totalPages}
            totalItems={sortedLines.length}
            pageSize={linePageSize}
            onPageChange={setLinePage}
            onPageSizeChange={(n) => { setLinePageSize(n); setLinePage(1); }}
            itemLabel="recibos"
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {activeTab === 'employees' && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:flex-1 sm:max-w-sm">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
            <Input
              placeholder="Buscar por nombre, cédula o cargo..."
              value={searchTerm}
              onChange={(e) => {
                onSearchTermChange(e.target.value);
                setEmpPage(1);
              }}
              className="pl-9 rounded-xl border-stone-200 dark:border-zinc-800"
            />
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <select
              aria-label="Filtrar por departamento"
              value={departmentFilter}
              onChange={(e) => {
                onDepartmentFilterChange(e.target.value);
                setEmpPage(1);
              }}
              className="min-h-11 sm:min-h-10 text-base sm:text-xs w-full sm:w-auto bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-stone-700 dark:text-zinc-300"
            >
              <option value="ALL">Todos los departamentos</option>
              {departments.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <PayrollAuxTabs
        activeTab={activeTab as Exclude<PayrollTab, 'periods'>}
        employees={employees}
        filteredEmployees={filteredEmployees}
        advances={advances}
        concepts={concepts}
        primaryCurrency={primaryCurrency}
        empPage={empPage}
        onEmpPageChange={setEmpPage}
        onEditEmployee={onEditEmployee}
      />
    </div>
  );
}
