'use client';

import { useState, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { parseEnumParam, useUrlQuerySync } from '@/lib/ui/use-url-query-state';
import {
  Banknote,
  Plus,
  AlertCircle,
  CheckCircle2,
  FileText,
  Calendar,
  X,
  Users,
  Coins,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getCurrencySymbol } from '@/lib/utils';
import { PayrollTabsViews } from './payroll-tabs-views';
import { sanitizeCsvCell } from '@/lib/plugins/local-venezuela';
import {
  type Advance,
  type Concept,
  type Employee,
  type PaymentAccount,
  type PayrollTab,
  type Period,
  type Run,
  type RunLine,
  type StaffProfile,
  formatPrimary,
  formatSecondary,
} from './payroll-types';

const EmployeeFormModal = dynamic(
  () => import('./modals/employee-form-modal').then((m) => m.EmployeeFormModal),
  { ssr: false }
);
const EditRunLineModal = dynamic(
  () => import('./modals/edit-run-line-modal').then((m) => m.EditRunLineModal),
  { ssr: false }
);
const NewPeriodModal = dynamic(
  () => import('./modals/new-period-modal').then((m) => m.NewPeriodModal),
  { ssr: false }
);
const NewAdvanceModal = dynamic(
  () => import('./modals/new-advance-modal').then((m) => m.NewAdvanceModal),
  { ssr: false }
);
const ApproveRunModal = dynamic(
  () => import('./modals/approve-run-modal').then((m) => m.ApproveRunModal),
  { ssr: false }
);
const DisburseRunModal = dynamic(
  () => import('./modals/disburse-run-modal').then((m) => m.DisburseRunModal),
  { ssr: false }
);
const PayslipModal = dynamic(
  () => import('./modals/payslip-modal').then((m) => m.PayslipModal),
  { ssr: false }
);

export function PayrollManager({
  slug,
  businessName,
  staffRole,
  isPluginActive,
  initialEmployees,
  initialPeriods,
  initialRuns,
  initialAdvances,
  initialConcepts,
  paymentAccounts,
  staffProfiles,
  primaryCurrency,
  secondaryCurrency,
  currentExchangeRate,
}: {
  slug: string;
  businessName: string;
  staffRole: string;
  isPluginActive: boolean;
  initialEmployees: Employee[];
  initialPeriods: Period[];
  initialRuns: Run[];
  initialAdvances: Advance[];
  initialConcepts: Concept[];
  paymentAccounts: PaymentAccount[];
  staffProfiles: StaffProfile[];
  primaryCurrency: string;
  secondaryCurrency: string;
  currentExchangeRate: number;
}) {
  void staffRole;
  void isPluginActive;
  const showSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const secondarySymbol = showSecondary ? getCurrencySymbol(secondaryCurrency) : '';

  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState<PayrollTab>(() =>
    parseEnumParam(searchParams.get('tab'), ['periods', 'employees', 'advances', 'concepts'] as const, 'periods')
  );
  const [employees, setEmployees] = useState<Employee[]>(initialEmployees);
  const [periods, setPeriods] = useState<Period[]>(initialPeriods);
  const [runs, setRuns] = useState<Run[]>(initialRuns);
  const [advances, setAdvances] = useState<Advance[]>(initialAdvances);
  const [concepts] = useState<Concept[]>(initialConcepts);

  const [searchTerm, setSearchTerm] = useState(() => searchParams.get('q') ?? '');
  const [departmentFilter, setDepartmentFilter] = useState(() => searchParams.get('dept') || 'ALL');
  const [selectedRun, setSelectedRun] = useState<Run | null>(null);

  const [isNewEmployeeModalOpen, setIsNewEmployeeModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [isNewPeriodModalOpen, setIsNewPeriodModalOpen] = useState(false);
  const [isNewAdvanceModalOpen, setIsNewAdvanceModalOpen] = useState(false);
  const [isApproveModalOpen, setIsApproveModalOpen] = useState(false);
  const [isDisburseModalOpen, setIsDisburseModalOpen] = useState(false);
  const [selectedPayslipLine, setSelectedPayslipLine] = useState<RunLine | null>(null);
  const [editingLine, setEditingLine] = useState<RunLine | null>(null);

  const [actionLoading, setActionLoading] = useState(false);
  const [loadingRunDetail, setLoadingRunDetail] = useState(false);
  const [runDetailError, setRunDetailError] = useState<{ runId: string; message: string } | null>(null);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useUrlQuerySync(
    { tab: activeTab, dept: departmentFilter, q: searchTerm.trim() },
    { tab: 'periods', dept: 'ALL', q: '' }
  );

  const loadRunDetail = async (runId: string) => {
    setLoadingRunDetail(true);
    setRunDetailError(null);
    try {
      const res = await fetch(`/api/admin/${slug}/payroll/runs/${runId}`);
      const data = await res.json();
      if (!res.ok || !data.success || !data.run) {
        const msg = data.error || 'No se pudo cargar el detalle de la corrida.';
        setRunDetailError({ runId, message: msg });
        setActionMessage({ type: 'error', text: msg });
        return;
      }
      setSelectedRun(data.run);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Error de red al cargar detalle de corrida.';
      setRunDetailError({ runId, message: msg });
      setActionMessage({ type: 'error', text: msg });
    } finally {
      setLoadingRunDetail(false);
    }
  };

  const reloadData = async () => {
    try {
      const [empRes, perRes, advRes, runRes] = await Promise.all([
        fetch(`/api/admin/${slug}/payroll/employees`),
        fetch(`/api/admin/${slug}/payroll/periods`),
        fetch(`/api/admin/${slug}/payroll/advances`),
        fetch(`/api/admin/${slug}/payroll/runs`),
      ]);
      const [empData, perData, advData, runData] = await Promise.all([
        empRes.json(),
        perRes.json(),
        advRes.json(),
        runRes.json(),
      ]);

      if (empData.success) setEmployees(empData.employees);
      if (perData.success) setPeriods(perData.periods);
      if (advData.success) setAdvances(advData.advances);
      if (runData.success) setRuns(runData.runs);

      if (selectedRun) {
        await loadRunDetail(selectedRun.id);
      }
    } catch (e: unknown) {
      console.error('Error al recargar datos de nómina:', e);
    }
  };

  const handleGenerateRun = async (periodId: string) => {
    setActionLoading(true);
    setActionMessage(null);
    try {
      const res = await fetch(`/api/admin/${slug}/payroll/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ period_id: periodId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al generar corrida');
      }
      setActionMessage({
        type: 'success',
        text: `Corrida ${data.run_number} calculada exitosamente para ${data.employees_count} colaboradores.`,
      });
      await reloadData();
      await loadRunDetail(data.run_id);
    } catch (e: unknown) {
      setActionMessage({ type: 'error', text: e instanceof Error ? e.message : 'Error al generar corrida' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleImportCommissions = async (runId: string) => {
    setActionLoading(true);
    setActionMessage(null);
    try {
      const res = await fetch(`/api/admin/${slug}/payroll/runs/${runId}/commissions`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al importar comisiones');
      }
      setActionMessage({
        type: 'success',
        text: `Comisiones importadas: ${primarySymbol}${data.total_commissions_primary} para ${data.imported_count} colaboradores.`,
      });
      await reloadData();
    } catch (e: unknown) {
      setActionMessage({
        type: 'error',
        text: e instanceof Error ? e.message : 'Error al importar comisiones',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const exportRunToCSV = (run: Run) => {
    if (!run.lines || run.lines.length === 0) return;
    const headers = [
      'Recibo',
      'Colaborador',
      'Documento',
      'Cargo',
      'Departamento',
      'Dias',
      `Sueldo Base (${primaryCurrency})`,
      `Comisiones (${primaryCurrency})`,
      `Deducciones (${primaryCurrency})`,
      `Neto (${primaryCurrency})`,
      ...(showSecondary ? [`Neto (${secondaryCurrency})`, 'Tasa'] : []),
    ];
    const rows = run.lines.map((l) => [
      sanitizeCsvCell(l.receipt_number || 'N/A'),
      sanitizeCsvCell(`${l.first_name} ${l.last_name}`),
      sanitizeCsvCell(l.id_document),
      sanitizeCsvCell(l.job_title),
      sanitizeCsvCell(l.department),
      l.days_worked,
      l.base_salary_primary.toFixed(2),
      l.commissions_primary.toFixed(2),
      l.deductions_primary.toFixed(2),
      l.net_salary_primary.toFixed(2),
      ...(showSecondary
        ? [l.net_salary_secondary.toFixed(2), l.exchange_rate_snapshot.toFixed(4)]
        : []),
    ]);

    const csvBody = [headers.map((h) => sanitizeCsvCell(h)).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob(['\uFEFF' + csvBody], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Nomina_${run.period_code}_${run.run_number}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleClearSelectedRun = () => {
    setSelectedRun(null);
    setRunDetailError(null);
  };
  const handleOpenApproveModal = () => setIsApproveModalOpen(true);
  const handleOpenDisburseModal = () => setIsDisburseModalOpen(true);

  const activeEmployees = useMemo(() => employees.filter((e) => e.is_active), [employees]);
  const totalActiveEmployees = activeEmployees.length;
  const totalAdvancesPending = advances
    .filter((a) => a.status === 'APPROVED' || a.status === 'PARTIALLY_DEDUCTED')
    .reduce((acc, a) => acc + a.pending_amount_primary, 0);
  const openPeriodsCount = periods.filter((p) => p.status === 'DRAFT' || p.status === 'PROJECTED').length;
  const latestRun = runs[0];

  return (
    <div className="space-y-6 pb-12 max-w-7xl mx-auto">
      {/* Banner / Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-200 dark:border-zinc-800 pb-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-stone-950 dark:text-white flex items-center gap-2.5">
              <Banknote className="w-6 h-6 sm:w-7 sm:h-7 text-rose-600 dark:text-rose-400 shrink-0" />
              Nómina & Personal
            </h1>
            <Badge variant="outline" className="text-xs bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border-rose-200 font-bold">
              Nómina Activa
            </Badge>
          </div>
          <p className="text-sm text-stone-700 dark:text-zinc-300 font-semibold mt-1">
            {secondaryCurrency === 'VES'
              ? 'Gestión de colaboradores, corridas bimoneda, retenciones de ley (IVSS / FAOV) y liquidación de sueldos.'
              : 'Gestión de colaboradores, corridas de nómina, deducciones legales y liquidación de sueldos.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setIsNewAdvanceModalOpen(true)}
            className="rounded-xl border-stone-300 dark:border-zinc-700 hover:bg-stone-50 dark:hover:bg-zinc-800 transition"
          >
            <Coins className="w-4 h-4 mr-1.5 text-amber-600" />
            + Adelanto
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() => setIsNewPeriodModalOpen(true)}
            className="rounded-xl border-stone-300 dark:border-zinc-700 hover:bg-stone-50 dark:hover:bg-zinc-800 transition"
          >
            <Calendar className="w-4 h-4 mr-1.5 text-emerald-600" />
            + Período
          </Button>

          <Button
            size="sm"
            onClick={() => setIsNewEmployeeModalOpen(true)}
            className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-medium shadow-sm transition"
          >
            <Plus className="w-4 h-4 mr-1.5" />
            + Colaborador
          </Button>
        </div>
      </div>

      {actionMessage && (
        <div
          className={`p-4 rounded-xl flex items-center justify-between text-sm shadow-xs transition ${
            actionMessage.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 border border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {actionMessage.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
            )}
            <span className="font-medium">{actionMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionMessage(null)}
            aria-label="Cerrar notificación"
            className="text-stone-400 hover:text-stone-700 dark:hover:text-zinc-200 min-w-11 min-h-11 -mr-2 flex items-center justify-center rounded-xl shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TARJETAS KPI BIMONEDA */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <Card className="rounded-2xl border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs hover:border-rose-300 transition-colors">
          <CardContent className="p-3 sm:p-4">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-stone-700 dark:text-zinc-300 uppercase tracking-wider truncate">Última Corrida</span>
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 flex items-center justify-center shrink-0">
                <Banknote className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
            </div>
            <div className="mt-2 min-w-0">
              <div className="text-lg sm:text-2xl font-black text-stone-950 dark:text-white font-mono truncate">
                {formatPrimary(latestRun ? latestRun.total_net_primary : 0, primarySymbol)}
              </div>
              {showSecondary && (
                <p className="text-[11px] sm:text-xs text-stone-600 dark:text-zinc-400 mt-0.5 font-mono font-medium truncate">
                  {formatSecondary(latestRun ? latestRun.total_net_secondary : 0, secondarySymbol)}
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs hover:border-blue-300 transition-colors">
          <CardContent className="p-3 sm:p-4">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-stone-700 dark:text-zinc-300 uppercase tracking-wider truncate">Personal Activo</span>
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 flex items-center justify-center shrink-0">
                <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
            </div>
            <div className="mt-2 min-w-0">
              <div className="text-lg sm:text-2xl font-black text-stone-950 dark:text-white font-mono truncate">
                {totalActiveEmployees}
              </div>
              <p className="text-[11px] sm:text-xs text-stone-600 dark:text-zinc-400 mt-0.5 font-medium truncate">En plantilla de pago</p>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs hover:border-amber-300 transition-colors">
          <CardContent className="p-3 sm:p-4">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-stone-700 dark:text-zinc-300 uppercase tracking-wider truncate">Adelantos Activos</span>
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-600 flex items-center justify-center shrink-0">
                <Coins className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
            </div>
            <div className="mt-2 min-w-0">
              <div className="text-lg sm:text-2xl font-black text-amber-700 dark:text-amber-400 font-mono truncate">
                {formatPrimary(totalAdvancesPending, primarySymbol)}
              </div>
              <p className="text-[11px] sm:text-xs text-stone-600 dark:text-zinc-400 mt-0.5 font-medium truncate">Saldo por amortizar</p>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] shadow-xs hover:border-emerald-300 transition-colors">
          <CardContent className="p-3 sm:p-4">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-stone-700 dark:text-zinc-300 uppercase tracking-wider truncate">Períodos Abiertos</span>
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 flex items-center justify-center shrink-0">
                <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
            </div>
            <div className="mt-2 min-w-0">
              <div className="text-lg sm:text-2xl font-black text-stone-950 dark:text-white font-mono truncate">
                {openPeriodsCount}
              </div>
              <p className="text-[11px] sm:text-xs text-stone-600 dark:text-zinc-400 mt-0.5 font-medium truncate">Pendientes de liquidar</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* PESTAÑAS DE NAVEGACIÓN */}
      <div className="flex items-center gap-2 border-b border-stone-200 dark:border-zinc-800 overflow-x-auto flex-nowrap overscroll-x-contain">
        <button
          type="button"
          onClick={() => {
            setActiveTab('periods');
            setSelectedRun(null);
            setRunDetailError(null);
          }}
          className={`min-h-11 py-2.5 px-3 text-sm font-bold transition border-b-2 flex items-center gap-2 shrink-0 whitespace-nowrap ${
            activeTab === 'periods'
              ? 'border-rose-600 text-rose-600 dark:text-rose-400 font-extrabold'
              : 'border-transparent text-stone-700 dark:text-zinc-300 hover:text-stone-950 dark:hover:text-white'
          }`}
        >
          <Calendar className="w-4 h-4" />
          Períodos & Corridas
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('employees')}
          className={`min-h-11 py-2.5 px-3 text-sm font-bold transition border-b-2 flex items-center gap-2 shrink-0 whitespace-nowrap ${
            activeTab === 'employees'
              ? 'border-rose-600 text-rose-600 dark:text-rose-400 font-extrabold'
              : 'border-transparent text-stone-700 dark:text-zinc-300 hover:text-stone-950 dark:hover:text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          Colaboradores ({employees.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('advances')}
          className={`min-h-11 py-2.5 px-3 text-sm font-bold transition border-b-2 flex items-center gap-2 shrink-0 whitespace-nowrap ${
            activeTab === 'advances'
              ? 'border-rose-600 text-rose-600 dark:text-rose-400 font-extrabold'
              : 'border-transparent text-stone-700 dark:text-zinc-300 hover:text-stone-950 dark:hover:text-white'
          }`}
        >
          <Coins className="w-4 h-4" />
          Adelantos ({advances.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('concepts')}
          className={`min-h-11 py-2.5 px-3 text-sm font-bold transition border-b-2 flex items-center gap-2 shrink-0 whitespace-nowrap ${
            activeTab === 'concepts'
              ? 'border-rose-600 text-rose-600 dark:text-rose-400 font-extrabold'
              : 'border-transparent text-stone-700 dark:text-zinc-300 hover:text-stone-950 dark:hover:text-white'
          }`}
        >
          <FileText className="w-4 h-4" />
          Conceptos ({concepts.length})
        </button>
      </div>

      {/* VISTAS POR PESTAÑA */}
      <PayrollTabsViews
        activeTab={activeTab}
        periods={periods}
        employees={employees}
        advances={advances}
        concepts={concepts}
        selectedRun={selectedRun}
        searchTerm={searchTerm}
        departmentFilter={departmentFilter}
        primaryCurrency={primaryCurrency}
        secondaryCurrency={secondaryCurrency}
        actionLoading={actionLoading}
        loadingRunDetail={loadingRunDetail}
        runDetailError={runDetailError}
        onSearchTermChange={setSearchTerm}
        onDepartmentFilterChange={setDepartmentFilter}
        onClearSelectedRun={handleClearSelectedRun}
        onLoadRunDetail={loadRunDetail}
        onGenerateRun={handleGenerateRun}
        onImportCommissions={handleImportCommissions}
        onExportRunCsv={exportRunToCSV}
        onOpenApproveModal={handleOpenApproveModal}
        onOpenDisburseModal={handleOpenDisburseModal}
        onEditLine={setEditingLine}
        onSelectPayslip={setSelectedPayslipLine}
        onEditEmployee={setEditingEmployee}
      />

      {/* MODALES CARGADOS BAJO DEMANDA */}
      {(isNewEmployeeModalOpen || editingEmployee) && (
        <EmployeeFormModal
          slug={slug}
          employee={editingEmployee}
          staffProfiles={staffProfiles}
          primaryCurrency={primaryCurrency}
          onClose={() => {
            setIsNewEmployeeModalOpen(false);
            setEditingEmployee(null);
          }}
          onSuccess={async () => {
            setIsNewEmployeeModalOpen(false);
            setEditingEmployee(null);
            setActionMessage({ type: 'success', text: 'Expediente de colaborador guardado exitosamente.' });
            await reloadData();
          }}
        />
      )}

      {isNewPeriodModalOpen && (
        <NewPeriodModal
          slug={slug}
          onClose={() => setIsNewPeriodModalOpen(false)}
          onSuccess={async () => {
            setIsNewPeriodModalOpen(false);
            setActionMessage({ type: 'success', text: 'Período creado exitosamente.' });
            await reloadData();
          }}
        />
      )}

      {isNewAdvanceModalOpen && (
        <NewAdvanceModal
          slug={slug}
          employees={activeEmployees}
          currentRate={currentExchangeRate}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          onClose={() => setIsNewAdvanceModalOpen(false)}
          onSuccess={async () => {
            setIsNewAdvanceModalOpen(false);
            setActionMessage({ type: 'success', text: 'Adelanto emitido y aprobado exitosamente.' });
            await reloadData();
          }}
        />
      )}

      {isApproveModalOpen && selectedRun && (
        <ApproveRunModal
          slug={slug}
          run={selectedRun}
          defaultRate={currentExchangeRate}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          onClose={() => setIsApproveModalOpen(false)}
          onSuccess={async () => {
            setIsApproveModalOpen(false);
            setActionMessage({
              type: 'success',
              text: 'Corrida aprobada, tasa congelada y números de recibo asignados.',
            });
            await reloadData();
          }}
        />
      )}

      {isDisburseModalOpen && selectedRun && (
        <DisburseRunModal
          slug={slug}
          run={selectedRun}
          paymentAccounts={paymentAccounts}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          onClose={() => setIsDisburseModalOpen(false)}
          onSuccess={async () => {
            setIsDisburseModalOpen(false);
            setActionMessage({
              type: 'success',
              text: 'Nómina dispersada y egreso de tesorería registrado.',
            });
            await reloadData();
          }}
        />
      )}

      {editingLine && selectedRun && (
        <EditRunLineModal
          slug={slug}
          runId={selectedRun.id}
          line={editingLine}
          primaryCurrency={primaryCurrency}
          onClose={() => setEditingLine(null)}
          onSuccess={async () => {
            setEditingLine(null);
            setActionMessage({ type: 'success', text: 'Novedades actualizadas y corrida recalculada.' });
            await reloadData();
          }}
        />
      )}

      {selectedPayslipLine && selectedRun && (
        <PayslipModal
          line={selectedPayslipLine}
          run={selectedRun}
          businessName={businessName}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          onClose={() => setSelectedPayslipLine(null)}
        />
      )}
    </div>
  );
}
