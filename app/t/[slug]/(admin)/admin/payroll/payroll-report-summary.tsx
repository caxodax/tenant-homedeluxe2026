'use client';

import { useCallback, useEffect, useState } from 'react';
import { Banknote, BarChart3, Coins, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { getCurrencySymbol } from '@/lib/utils';

interface PayrollReportPayload {
  success?: boolean;
  from_date?: string;
  to_date?: string;
  runs_count?: number;
  total_payslips?: number;
  total_base_primary?: number | string;
  total_commissions_primary?: number | string;
  total_deductions_primary?: number | string;
  total_net_primary?: number | string;
  total_net_secondary?: number | string;
  active_advances_count?: number;
  advances_pending_primary?: number | string;
  department_breakdown?: Array<{
    department: string | null;
    employees_count: number;
    net_primary: number | string;
  }>;
}

export function PayrollReportSummary({
  slug,
  primaryCurrency = 'USD',
}: {
  slug: string;
  primaryCurrency?: string;
}) {
  const [report, setReport] = useState<PayrollReportPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const symbol = getCurrencySymbol(primaryCurrency);

  const loadReport = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await fetch(`/api/admin/${slug}/payroll/reports`);
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      const data = (await res.json().catch(() => ({}))) as PayrollReportPayload & { error?: string };
      if (!res.ok || data.success === false) {
        throw new Error(data.error || 'No se pudo cargar el reporte ejecutivo de nómina');
      }
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando reporte de nómina');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadReport();
    });
    return () => {
      active = false;
    };
  }, [loadReport]);

  if (forbidden) return null;

  const fmt = (val: number | string | undefined) =>
    `${symbol}${(Number(val) || 0).toLocaleString('es-ES', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  return (
    <section aria-label="Resumen ejecutivo de nómina" className="space-y-3 mb-6">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <BarChart3 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h2 className="text-xs font-black uppercase tracking-wider text-stone-600 dark:text-zinc-300">
            Resumen Ejecutivo de Nómina
          </h2>
          {report?.from_date && report?.to_date && !loading && (
            <span className="text-[11px] font-mono text-stone-500 dark:text-zinc-400">
              ({report.from_date} → {report.to_date})
            </span>
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void loadReport()}
          disabled={loading}
          aria-label="Actualizar reporte de nómina"
          className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:h-8 sm:w-8 p-0 rounded-xl"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      {error ? (
        <div className="p-4 rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 flex items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300">
          <span>{error}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void loadReport()}
            className="min-h-11 sm:min-h-8 text-xs font-bold shrink-0"
          >
            Reintentar
          </Button>
        </div>
      ) : loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 animate-pulse">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="h-24 rounded-2xl bg-white dark:bg-[#141416] border border-stone-200/80 dark:border-zinc-800 p-4 space-y-2"
            >
              <div className="h-3 w-24 rounded bg-stone-200 dark:bg-zinc-800" />
              <div className="h-6 w-28 rounded bg-stone-200/80 dark:bg-zinc-800/80" />
            </div>
          ))}
        </div>
      ) : report ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card className="border-stone-200/80 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs">
              <CardContent className="p-4 space-y-1">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase text-stone-500 dark:text-zinc-400">
                  <span>Neto Dispersado</span>
                  <Banknote className="w-3.5 h-3.5 text-emerald-600" />
                </div>
                <div className="text-lg sm:text-xl font-black font-mono text-stone-900 dark:text-white">
                  {fmt(report.total_net_primary)}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-zinc-400">
                  {Number(report.runs_count || 0)} corrida(s) • {Number(report.total_payslips || 0)} recibos
                </div>
              </CardContent>
            </Card>

            <Card className="border-stone-200/80 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs">
              <CardContent className="p-4 space-y-1">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase text-stone-500 dark:text-zinc-400">
                  <span>Base + Comisiones</span>
                  <Coins className="w-3.5 h-3.5 text-blue-600" />
                </div>
                <div className="text-lg sm:text-xl font-black font-mono text-stone-900 dark:text-white">
                  {fmt(Number(report.total_base_primary || 0) + Number(report.total_commissions_primary || 0))}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-zinc-400">
                  Comisiones: {fmt(report.total_commissions_primary)}
                </div>
              </CardContent>
            </Card>

            <Card className="border-stone-200/80 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs">
              <CardContent className="p-4 space-y-1">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase text-stone-500 dark:text-zinc-400">
                  <span>Deducciones</span>
                  <ShieldCheck className="w-3.5 h-3.5 text-purple-600" />
                </div>
                <div className="text-lg sm:text-xl font-black font-mono text-stone-900 dark:text-white">
                  {fmt(report.total_deductions_primary)}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-zinc-400">
                  Retenciones y cuotas aplicadas
                </div>
              </CardContent>
            </Card>

            <Card className="border-stone-200/80 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs">
              <CardContent className="p-4 space-y-1">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase text-stone-500 dark:text-zinc-400">
                  <span>Adelantos Pend.</span>
                  <Wallet className="w-3.5 h-3.5 text-amber-600" />
                </div>
                <div className="text-lg sm:text-xl font-black font-mono text-amber-700 dark:text-amber-400">
                  {fmt(report.advances_pending_primary)}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-zinc-400">
                  {Number(report.active_advances_count || 0)} adelanto(s) activos
                </div>
              </CardContent>
            </Card>
          </div>

          {Array.isArray(report.department_breakdown) && report.department_breakdown.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="font-bold text-stone-500 dark:text-zinc-400 uppercase tracking-wide">
                Por departamento:
              </span>
              {report.department_breakdown.slice(0, 6).map((dept, idx) => (
                <span
                  key={`${dept.department || 'general'}-${idx}`}
                  className="px-2.5 py-1 rounded-full border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-stone-700 dark:text-zinc-300 font-medium"
                >
                  {dept.department || 'General'} ({dept.employees_count}):{' '}
                  <strong className="font-mono">{fmt(dept.net_primary)}</strong>
                </span>
              ))}
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
