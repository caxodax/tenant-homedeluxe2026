'use client';

import { memo, useEffect, useState } from 'react';
import { Edit2 } from 'lucide-react';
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
  translateCalculationMode,
  translateConceptType,
  translateFrequency,
  type Advance,
  type Concept,
  type Employee,
  type PayrollTab,
} from './payroll-types';

type EmpSortKey = 'name' | 'doc' | 'job' | 'salary' | 'frequency' | 'advances' | 'status';
type AdvSortKey = 'number' | 'employee' | 'approved' | 'pending' | 'installments' | 'status';
type ConSortKey = 'code' | 'name' | 'type' | 'mode' | 'rate' | 'statutory';

const PayrollEmployeeRow = memo(function PayrollEmployeeRow({
  emp,
  priSym,
  selected,
  onToggleSelect,
  onEditEmployee,
}: {
  emp: Employee;
  priSym: string;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onEditEmployee: (emp: Employee) => void;
}) {
  return (
    <tr className="hover:bg-stone-50/50 dark:hover:bg-zinc-800/30 transition">
<<<<<<< ours
      <td className="w-10 py-3.5 px-3">
        <input
          type="checkbox"
          aria-label={`Seleccionar a ${emp.first_name} ${emp.last_name}`}
          checked={selected}
          onChange={() => onToggleSelect(emp.id)}
          className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-rose-600 cursor-pointer"
        />
=======
      <td className="w-11 py-1.5 px-2">
        <label className="inline-flex min-h-11 min-w-11 items-center justify-center cursor-pointer">
          <input
            type="checkbox"
            aria-label={`Seleccionar a ${emp.first_name} ${emp.last_name}`}
            checked={selected}
            onChange={() => onToggleSelect(emp.id)}
            className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-rose-600 cursor-pointer"
          />
        </label>
>>>>>>> theirs
      </td>
      <td className="py-3.5 px-4 font-semibold text-stone-900 dark:text-white">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 flex items-center justify-center font-bold text-xs shrink-0">
            {emp.first_name[0]}
            {emp.last_name[0]}
          </div>
          <div>
            <div>
              {emp.first_name} {emp.last_name}
            </div>
            {emp.phone && (
              <div className="text-xs text-stone-600 dark:text-zinc-400 font-medium">{emp.phone}</div>
            )}
          </div>
        </div>
      </td>
      <td className="py-3.5 px-4 font-mono font-semibold text-stone-800 dark:text-zinc-200">
        {emp.id_document}
      </td>
      <td className="py-3.5 px-4">
        <div className="font-bold text-stone-900 dark:text-white">{emp.job_title}</div>
        <div className="text-xs text-stone-600 dark:text-zinc-400 font-medium">{emp.department}</div>
      </td>
      <td className="py-3.5 px-4 font-bold text-stone-950 dark:text-white font-mono">
        {formatPrimary(emp.base_salary_primary, priSym)}
      </td>
      <td className="py-3.5 px-4">
        <span className="text-xs bg-stone-100 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 px-2.5 py-1 rounded-md text-stone-800 dark:text-zinc-200 font-bold">
          {translateFrequency(emp.payment_frequency)}
        </span>
      </td>
      <td className="py-3.5 px-4">
        {emp.active_advances_balance > 0 ? (
          <span className="text-xs font-bold text-amber-700 dark:text-amber-400 font-mono">
            {formatPrimary(emp.active_advances_balance, priSym)}
          </span>
        ) : (
          <span className="text-xs text-stone-500 font-bold">—</span>
        )}
      </td>
      <td className="py-3.5 px-4">
        {emp.is_active ? (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
            Activo
          </span>
        ) : (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-stone-100 text-stone-600 dark:bg-zinc-800 dark:text-zinc-400">
            Inactivo
          </span>
        )}
      </td>
      <td className="py-3.5 px-4 text-right">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onEditEmployee(emp)}
          aria-label={`Editar a ${emp.first_name} ${emp.last_name}`}
          className="rounded-lg text-xs hover:bg-stone-100 text-stone-600 min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 p-1.5"
        >
          <Edit2 className="w-3.5 h-3.5" />
        </Button>
      </td>
    </tr>
  );
});

const PayrollEmployeeCard = memo(function PayrollEmployeeCard({
  emp,
  priSym,
  onEditEmployee,
}: {
  emp: Employee;
  priSym: string;
  onEditEmployee: (emp: Employee) => void;
}) {
  return (
    <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs p-4 space-y-3 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-full bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 flex items-center justify-center font-bold text-xs shrink-0">
            {emp.first_name[0]}
            {emp.last_name[0]}
          </div>
          <div className="min-w-0">
            <p className="font-bold text-sm text-stone-900 dark:text-white truncate">
              {emp.first_name} {emp.last_name}
            </p>
            <p className="text-stone-500 font-mono">
              {emp.id_document} · {emp.job_title}
            </p>
          </div>
        </div>
        <span
          className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
            emp.is_active
              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
              : 'bg-stone-100 text-stone-600 dark:bg-zinc-800 dark:text-zinc-400'
          }`}
        >
          {emp.is_active ? 'Activo' : 'Inactivo'}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-stone-200/70 dark:border-zinc-800 font-mono">
        <div className="min-w-0">
          <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Sueldo</p>
          <p className="font-bold text-stone-950 dark:text-white truncate">
            {formatPrimary(emp.base_salary_primary, priSym)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Frec.</p>
          <p className="font-sans font-semibold truncate">{translateFrequency(emp.payment_frequency)}</p>
        </div>
        <div className="min-w-0 text-right">
          <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Adelantos</p>
          <p className={emp.active_advances_balance > 0 ? 'font-bold text-amber-600 truncate' : 'text-stone-400'}>
            {emp.active_advances_balance > 0 ? formatPrimary(emp.active_advances_balance, priSym) : '—'}
          </p>
        </div>
      </div>
      <Button
        size="sm"
        variant="outline"
        onClick={() => onEditEmployee(emp)}
        className="w-full min-h-11 rounded-xl text-xs"
      >
        <Edit2 className="w-4 h-4 mr-1.5" /> Editar colaborador
      </Button>
    </div>
  );
});

export interface PayrollAuxTabsProps {
  activeTab: Exclude<PayrollTab, 'periods'>;
  employees: Employee[];
  filteredEmployees: Employee[];
  advances: Advance[];
  concepts: Concept[];
  primaryCurrency?: string;
  empPage: number;
  onEmpPageChange: (page: number) => void;
  onEditEmployee: (emp: Employee) => void;
}

export function PayrollAuxTabs({
  activeTab,
  employees,
  filteredEmployees,
  advances,
  concepts,
  primaryCurrency = 'USD',
  empPage,
  onEmpPageChange,
  onEditEmployee,
}: PayrollAuxTabsProps) {
  const priSym = getCurrencySymbol(primaryCurrency);
  const [pageSize, setPageSize] = useState(15);
  const [empSort, setEmpSort] = useState<SortState<EmpSortKey>>(null);
  const [empSelected, setEmpSelected] = useState<Set<string>>(() => new Set());
  const [advSort, setAdvSort] = useState<SortState<AdvSortKey>>(null);
  const [advPage, setAdvPage] = useState(1);
  const [advSelected, setAdvSelected] = useState<Set<string>>(() => new Set());
  const [conSort, setConSort] = useState<SortState<ConSortKey>>(null);
  const [conPage, setConPage] = useState(1);

  const filteredEmpIdsKey = filteredEmployees.map((e) => e.id).join(',');
  const advancesIdsKey = advances.map((a) => a.id).join(',');
  useEffect(() => {
    const id = window.setTimeout(() => {
      setEmpSelected((prev) => pruneSelectedIds(prev, filteredEmpIdsKey ? filteredEmpIdsKey.split(',') : []));
      setAdvSelected((prev) => pruneSelectedIds(prev, advancesIdsKey ? advancesIdsKey.split(',') : []));
    }, 0);
    return () => window.clearTimeout(id);
  }, [filteredEmpIdsKey, advancesIdsKey, activeTab]);

  if (activeTab === 'employees') {
    const sorted = sortRows(filteredEmployees, empSort, {
      name: (e) => `${e.first_name} ${e.last_name}`,
      doc: (e) => e.id_document,
      job: (e) => `${e.job_title} ${e.department}`,
      salary: (e) => Number(e.base_salary_primary),
      frequency: (e) => translateFrequency(e.payment_frequency),
      advances: (e) => Number(e.active_advances_balance),
      status: (e) => (e.is_active ? 'Activo' : 'Inactivo'),
    });
    const paged = paginateRows(sorted, empPage, pageSize);
    const visibleIds = paged.items.map((e) => e.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => empSelected.has(id));

    return (
      <div className="space-y-4">
        <TableSelectionBar
          selectedCount={empSelected.size}
          onClear={() => setEmpSelected(new Set())}
          onExportCsv={() => {
            const chosen = sorted.filter((e) => empSelected.has(e.id));
            downloadRowsCsv(
              'nomina-colaboradores.csv',
              ['Nombre', 'Documento / ID', 'Cargo', 'Departamento', `Sueldo (${primaryCurrency})`, 'Frecuencia', 'Adelantos', 'Estado'],
              chosen.map((e) => [
                `${e.first_name} ${e.last_name}`,
                e.id_document,
                e.job_title,
                e.department,
                Number(e.base_salary_primary).toFixed(2),
                translateFrequency(e.payment_frequency),
                Number(e.active_advances_balance).toFixed(2),
                e.is_active ? 'Activo' : 'Inactivo',
              ])
            );
          }}
        />

        <TableMobileSortBar
          options={[
            { value: 'name' as EmpSortKey, label: 'Nombre' },
            { value: 'salary' as EmpSortKey, label: 'Sueldo base' },
            { value: 'advances' as EmpSortKey, label: 'Adelantos' },
            { value: 'job' as EmpSortKey, label: 'Cargo / Depto.' },
            { value: 'status' as EmpSortKey, label: 'Estado' },
          ]}
          sort={empSort}
          onSort={(k) => {
            setEmpSort((p) => toggleSort(p, k));
            onEmpPageChange(1);
          }}
        />

        <ResponsiveDataView
          items={paged.items}
          getKey={(emp) => emp.id}
          emptyState={
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs py-8 text-center text-sm text-stone-400">
              {employees.length === 0 ? 'No hay colaboradores registrados.' : 'Sin colaboradores para el filtro actual.'}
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
                          aria-label="Seleccionar todos los colaboradores"
                          checked={allSelected}
                          onChange={() => setEmpSelected((p) => toggleAllRowIds(p, visibleIds))}
                          className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-rose-600 cursor-pointer"
                        />
                      </th>
                      <TableSortHeader sortKey="name" sort={empSort} onSort={(k) => setEmpSort((p) => toggleSort(p, k as EmpSortKey))}>Colaborador</TableSortHeader>
                      <TableSortHeader sortKey="doc" sort={empSort} onSort={(k) => setEmpSort((p) => toggleSort(p, k as EmpSortKey))}>Documento / ID</TableSortHeader>
                      <TableSortHeader sortKey="job" sort={empSort} onSort={(k) => setEmpSort((p) => toggleSort(p, k as EmpSortKey))}>Cargo / Dpto</TableSortHeader>
                      <TableSortHeader sortKey="salary" sort={empSort} onSort={(k) => setEmpSort((p) => toggleSort(p, k as EmpSortKey))}>Sueldo Base ({priSym})</TableSortHeader>
                      <TableSortHeader sortKey="frequency" sort={empSort} onSort={(k) => setEmpSort((p) => toggleSort(p, k as EmpSortKey))}>Frecuencia</TableSortHeader>
                      <TableSortHeader sortKey="advances" sort={empSort} onSort={(k) => setEmpSort((p) => toggleSort(p, k as EmpSortKey))}>Adelantos Activos</TableSortHeader>
                      <TableSortHeader sortKey="status" sort={empSort} onSort={(k) => setEmpSort((p) => toggleSort(p, k as EmpSortKey))}>Estado</TableSortHeader>
                      <th className="py-3 px-4 text-right">Editar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200 dark:divide-zinc-800">
                    {paged.items.map((emp) => (
                      <PayrollEmployeeRow
                        key={emp.id}
                        emp={emp}
                        priSym={priSym}
                        selected={empSelected.has(emp.id)}
                        onToggleSelect={(id) => setEmpSelected((p) => toggleRowId(p, id))}
                        onEditEmployee={onEditEmployee}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          renderMobileCard={(emp) => (
            <PayrollEmployeeCard emp={emp} priSym={priSym} onEditEmployee={onEditEmployee} />
          )}
        />

        {sorted.length > 0 && (
          <TablePaginationBar
            page={paged.safePage}
            totalPages={paged.totalPages}
            totalItems={sorted.length}
            pageSize={pageSize}
            onPageChange={onEmpPageChange}
            onPageSizeChange={(n) => { setPageSize(n); onEmpPageChange(1); }}
            itemLabel="colaboradores"
          />
        )}
      </div>
    );
  }

  if (activeTab === 'advances') {
    const sorted = sortRows(advances, advSort, {
      number: (a) => a.advance_number,
      employee: (a) => `${a.first_name} ${a.last_name}`,
      approved: (a) => Number(a.approved_amount_primary),
      pending: (a) => Number(a.pending_amount_primary),
      installments: (a) => Number(a.installments_remaining),
      status: (a) => a.status,
    });
    const paged = paginateRows(sorted, advPage, pageSize);
    const visibleIds = paged.items.map((a) => a.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => advSelected.has(id));

    return (
      <div className="space-y-4">
        <TableSelectionBar
          selectedCount={advSelected.size}
          onClear={() => setAdvSelected(new Set())}
          onExportCsv={() => {
            const chosen = sorted.filter((a) => advSelected.has(a.id));
            downloadRowsCsv(
              'nomina-adelantos.csv',
              ['N° Adelanto', 'Colaborador', `Aprobado (${primaryCurrency})`, `Pendiente (${primaryCurrency})`, 'Cuotas', 'Estado'],
              chosen.map((a) => [
                a.advance_number,
                `${a.first_name} ${a.last_name}`,
                Number(a.approved_amount_primary).toFixed(2),
                Number(a.pending_amount_primary).toFixed(2),
                `${a.installments_remaining}/${a.installments_total}`,
                a.status,
              ])
            );
          }}
        />

        <TableMobileSortBar
          options={[
            { value: 'number' as AdvSortKey, label: 'N° adelanto' },
            { value: 'employee' as AdvSortKey, label: 'Colaborador' },
            { value: 'pending' as AdvSortKey, label: 'Saldo pendiente' },
            { value: 'approved' as AdvSortKey, label: 'Monto aprobado' },
            { value: 'status' as AdvSortKey, label: 'Estado' },
          ]}
          sort={advSort}
          onSort={(k) => {
            setAdvSort((p) => toggleSort(p, k));
            setAdvPage(1);
          }}
        />

        <ResponsiveDataView
          items={paged.items}
          getKey={(adv) => adv.id}
          emptyState={
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs py-8 text-center text-sm text-stone-400">
              No hay adelantos registrados. Emite uno con &quot;+ Adelanto&quot;.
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
                          aria-label="Seleccionar todos los adelantos"
                          checked={allSelected}
                          onChange={() => setAdvSelected((p) => toggleAllRowIds(p, visibleIds))}
                          className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-rose-600 cursor-pointer"
                        />
                      </th>
                      <TableSortHeader sortKey="number" sort={advSort} onSort={(k) => setAdvSort((p) => toggleSort(p, k as AdvSortKey))}>Nº Adelanto</TableSortHeader>
                      <TableSortHeader sortKey="employee" sort={advSort} onSort={(k) => setAdvSort((p) => toggleSort(p, k as AdvSortKey))}>Colaborador</TableSortHeader>
                      <TableSortHeader sortKey="approved" sort={advSort} onSort={(k) => setAdvSort((p) => toggleSort(p, k as AdvSortKey))}>Aprobado ({priSym})</TableSortHeader>
                      <TableSortHeader sortKey="pending" sort={advSort} onSort={(k) => setAdvSort((p) => toggleSort(p, k as AdvSortKey))}>Saldo Pendiente</TableSortHeader>
                      <TableSortHeader sortKey="installments" sort={advSort} onSort={(k) => setAdvSort((p) => toggleSort(p, k as AdvSortKey))}>Cuotas Restantes</TableSortHeader>
                      <th className="py-3 px-4">Motivo</th>
                      <TableSortHeader sortKey="status" sort={advSort} onSort={(k) => setAdvSort((p) => toggleSort(p, k as AdvSortKey))}>Estado</TableSortHeader>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200 dark:divide-zinc-800">
                    {paged.items.map((adv) => (
                      <tr key={adv.id} className="hover:bg-stone-50/50 dark:hover:bg-zinc-800/30 transition">
                        <td className="w-10 py-3.5 px-3">
                          <input
                            type="checkbox"
                            aria-label={`Seleccionar adelanto ${adv.advance_number}`}
                            checked={advSelected.has(adv.id)}
                            onChange={() => setAdvSelected((p) => toggleRowId(p, adv.id))}
                            className="h-4 w-4 rounded border-stone-300 dark:border-zinc-600 accent-rose-600 cursor-pointer"
                          />
                        </td>
                        <td className="py-3.5 px-4 font-mono font-semibold text-stone-900 dark:text-white">
                          {adv.advance_number}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-stone-900 dark:text-white">
                            {adv.first_name} {adv.last_name}
                          </div>
                          <div className="text-xs text-stone-400">{adv.job_title}</div>
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-stone-900 dark:text-white font-mono">
                          {formatPrimary(adv.approved_amount_primary, priSym)}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-amber-600 font-mono">
                          {formatPrimary(adv.pending_amount_primary, priSym)}
                        </td>
                        <td className="py-3.5 px-4 font-mono">
                          {adv.installments_remaining} de {adv.installments_total}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-stone-600 dark:text-zinc-300 max-w-xs truncate">
                          {adv.reason}
                        </td>
                        <td className="py-3.5 px-4">
                          {adv.status === 'SETTLED' ? (
                            <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 font-medium">
                              ✓ AMORTIZADO
                            </Badge>
                          ) : (
                            <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-medium">
                              ⏳ ACTIVO
                            </Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          renderMobileCard={(adv) => (
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-mono font-bold text-stone-900 dark:text-white">{adv.advance_number}</p>
                  <p className="font-semibold text-stone-900 dark:text-white">
                    {adv.first_name} {adv.last_name}
                  </p>
                  <p className="text-stone-400">{adv.job_title}</p>
                </div>
                {adv.status === 'SETTLED' ? (
                  <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 font-medium shrink-0">
                    ✓ AMORTIZADO
                  </Badge>
                ) : (
                  <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-medium shrink-0">
                    ⏳ ACTIVO
                  </Badge>
                )}
              </div>
              {adv.reason && <p className="text-stone-600 dark:text-zinc-300">{adv.reason}</p>}
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-stone-200/70 dark:border-zinc-800 font-mono">
                <div className="min-w-0">
                  <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Aprobado</p>
                  <p className="font-semibold text-stone-900 dark:text-white truncate">
                    {formatPrimary(adv.approved_amount_primary, priSym)}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Pendiente</p>
                  <p className="font-semibold text-amber-600 truncate">
                    {formatPrimary(adv.pending_amount_primary, priSym)}
                  </p>
                </div>
                <div className="min-w-0 text-right">
                  <p className="font-sans text-[10px] uppercase text-stone-500 font-bold">Cuotas</p>
                  <p className="truncate">
                    {adv.installments_remaining} / {adv.installments_total}
                  </p>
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
            onPageChange={setAdvPage}
            onPageSizeChange={(n) => { setPageSize(n); setAdvPage(1); }}
            itemLabel="adelantos"
          />
        )}
      </div>
    );
  }

  const sortedConcepts = sortRows(concepts, conSort, {
    code: (c) => c.code,
    name: (c) => c.name,
    type: (c) => translateConceptType(c.concept_type),
    mode: (c) => translateCalculationMode(c.calculation_mode),
    rate: (c) => Number(c.percentage_rate || 0),
    statutory: (c) => (c.is_statutory ? 1 : 0),
  });
  const pagedConcepts = paginateRows(sortedConcepts, conPage, pageSize);

  return (
    <div className="space-y-4">
      <TableMobileSortBar
        options={[
          { value: 'code' as ConSortKey, label: 'Código' },
          { value: 'name' as ConSortKey, label: 'Nombre' },
          { value: 'type' as ConSortKey, label: 'Tipo' },
          { value: 'rate' as ConSortKey, label: 'Porcentaje' },
        ]}
        sort={conSort}
        onSort={(k) => {
          setConSort((p) => toggleSort(p, k));
          setConPage(1);
        }}
      />
      <ResponsiveDataView
        items={pagedConcepts.items}
        getKey={(concept) => concept.id}
        emptyState={
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs py-8 text-center text-sm text-stone-400">
            No hay conceptos configurados.
          </div>
        }
        renderDesktop={() => (
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 overflow-hidden bg-white dark:bg-[#18181b] shadow-xs">
            <div className="overflow-x-auto overscroll-x-contain max-h-[70dvh]">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 z-10 bg-stone-100/95 dark:bg-zinc-800/95 backdrop-blur-xs text-stone-800 dark:text-zinc-100 text-xs uppercase font-extrabold border-b border-stone-200 dark:border-zinc-700">
                  <tr>
                    <TableSortHeader sortKey="code" sort={conSort} onSort={(k) => setConSort((p) => toggleSort(p, k as ConSortKey))}>Código</TableSortHeader>
                    <TableSortHeader sortKey="name" sort={conSort} onSort={(k) => setConSort((p) => toggleSort(p, k as ConSortKey))}>Nombre del Concepto</TableSortHeader>
                    <TableSortHeader sortKey="type" sort={conSort} onSort={(k) => setConSort((p) => toggleSort(p, k as ConSortKey))}>Tipo</TableSortHeader>
                    <TableSortHeader sortKey="mode" sort={conSort} onSort={(k) => setConSort((p) => toggleSort(p, k as ConSortKey))}>Modo de Cálculo</TableSortHeader>
                    <TableSortHeader sortKey="rate" sort={conSort} onSort={(k) => setConSort((p) => toggleSort(p, k as ConSortKey))}>Tasa / Porcentaje</TableSortHeader>
                    <TableSortHeader sortKey="statutory" sort={conSort} onSort={(k) => setConSort((p) => toggleSort(p, k as ConSortKey))}>De Ley (Legal)</TableSortHeader>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200 dark:divide-zinc-800">
                  {pagedConcepts.items.map((concept) => (
                    <tr key={concept.id} className="hover:bg-stone-50/50 dark:hover:bg-zinc-800/30 transition">
                      <td className="py-3.5 px-4 font-mono font-semibold text-stone-900 dark:text-white">
                        {concept.code}
                      </td>
                      <td className="py-3.5 px-4 font-medium text-stone-900 dark:text-white">
                        {concept.name}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="text-xs bg-stone-100 dark:bg-zinc-800 px-2 py-0.5 rounded-md font-medium text-stone-600 dark:text-zinc-300">
                          {translateConceptType(concept.concept_type)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-mono text-stone-500">
                        {translateCalculationMode(concept.calculation_mode)}
                      </td>
                      <td className="py-3.5 px-4 font-mono font-semibold">
                        {concept.percentage_rate > 0 ? `${concept.percentage_rate}%` : '—'}
                      </td>
                      <td className="py-3.5 px-4">
                        {concept.is_statutory ? (
                          <span className="text-xs text-rose-600 font-semibold flex items-center gap-1">
                            ✓ Obligatorio
                          </span>
                        ) : (
                          <span className="text-xs text-stone-400">Opcional</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        renderMobileCard={(concept) => (
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs p-4 space-y-2.5 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-mono font-bold text-stone-900 dark:text-white">{concept.code}</p>
                <p className="font-semibold text-sm text-stone-900 dark:text-white">{concept.name}</p>
              </div>
              <span className={concept.is_statutory ? 'text-rose-600 font-bold shrink-0' : 'text-stone-400 shrink-0'}>
                {concept.is_statutory ? '✓ Obligatorio' : 'Opcional'}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-200/70 dark:border-zinc-800">
              <span className="bg-stone-100 dark:bg-zinc-800 px-2 py-0.5 rounded-md font-medium text-stone-700 dark:text-zinc-300">
                {translateConceptType(concept.concept_type)}
              </span>
              <span className="font-mono text-stone-500">{translateCalculationMode(concept.calculation_mode)}</span>
              <span className="font-mono font-bold text-stone-900 dark:text-white">
                {concept.percentage_rate > 0 ? `${concept.percentage_rate}%` : '—'}
              </span>
            </div>
          </div>
        )}
      />

      {sortedConcepts.length > 0 && (
        <TablePaginationBar
          page={pagedConcepts.safePage}
          totalPages={pagedConcepts.totalPages}
          totalItems={sortedConcepts.length}
          pageSize={pageSize}
          onPageChange={setConPage}
          onPageSizeChange={(n) => { setPageSize(n); setConPage(1); }}
          itemLabel="conceptos"
        />
      )}
    </div>
  );
}
