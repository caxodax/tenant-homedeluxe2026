'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, Coins, Percent, RefreshCw, ShoppingBag, TrendingUp } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { getCurrencySymbol } from '@/lib/utils';

interface SalesReportRow {
  sales_rep_id: string;
  sales_rep_name: string;
  total_orders: number;
  total_revenue_primary: number;
  avg_ticket_primary: number;
  quotes_count: number;
  quotes_converted: number;
  conversion_rate_percent: number;
  total_commissions_earned: number;
  commissions_pending: number;
  commissions_settled: number;
}

export function SalesReportSummary({
  slug,
  primaryCurrency = 'USD',
}: {
  slug: string;
  primaryCurrency?: string;
}) {
  const [rows, setRows] = useState<SalesReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<'30d' | 'all'>('30d');

  const symbol = getCurrencySymbol(primaryCurrency);

  const loadReport = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const qs = new URLSearchParams();
      if (range === '30d') {
        const now = new Date();
        const from = new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
        const to = now.toISOString().slice(0, 10);
        qs.set('from', from);
        qs.set('to', to);
      }
      const query = qs.toString();
      const res = await fetch(`/api/admin/${slug}/sales/reports${query ? `?${query}` : ''}`);
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo cargar el resumen de ventas');
      }
      setRows(Array.isArray(data.report) ? data.report : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando reporte de ventas');
    } finally {
      setLoading(false);
    }
  }, [slug, range]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadReport();
    });
    return () => {
      active = false;
    };
  }, [loadReport]);

  const totals = useMemo(() => {
    let revenue = 0;
    let orders = 0;
    let quotes = 0;
    let converted = 0;
    let commissions = 0;
    let pendingCommissions = 0;
    let topRep: SalesReportRow | null = null;

    for (const r of rows) {
      const rev = Number(r.total_revenue_primary || 0);
      revenue += rev;
      orders += Number(r.total_orders || 0);
      quotes += Number(r.quotes_count || 0);
      converted += Number(r.quotes_converted || 0);
      commissions += Number(r.total_commissions_earned || 0);
      pendingCommissions += Number(r.commissions_pending || 0);
      if (!topRep || rev > Number(topRep.total_revenue_primary || 0)) {
        topRep = r;
      }
    }

    const avgTicket = orders > 0 ? revenue / orders : 0;
    const conversionPct = quotes > 0 ? (converted / quotes) * 100 : 0;
    return {
      revenue,
      orders,
      quotes,
      converted,
      avgTicket,
      conversionPct,
      commissions,
      pendingCommissions,
      topRep: topRep && Number(topRep.total_revenue_primary || 0) > 0 ? topRep : null,
    };
  }, [rows]);

  if (forbidden) return null;

  const fmt = (val: number) =>
    `${symbol}${val.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <section aria-label="Resumen de rendimiento de vendedores" className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <h2 className="text-xs font-black uppercase tracking-wider text-stone-600 dark:text-zinc-300">
            Resumen Comercial del Equipo
          </h2>
          {totals.topRep && !loading && (
            <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-900/50">
              Líder: {totals.topRep.sales_rep_name} ({fmt(Number(totals.topRep.total_revenue_primary))})
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="inline-flex rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-100/80 dark:bg-zinc-900 p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setRange('30d')}
              className={`min-h-11 sm:min-h-0 px-2.5 py-1 rounded-lg transition cursor-pointer ${
                range === '30d'
                  ? 'bg-white dark:bg-zinc-800 text-stone-900 dark:text-white shadow-2xs'
                  : 'text-stone-500 hover:text-stone-800 dark:hover:text-zinc-200'
              }`}
            >
              30 días
            </button>
            <button
              type="button"
              onClick={() => setRange('all')}
              className={`min-h-11 sm:min-h-0 px-2.5 py-1 rounded-lg transition cursor-pointer ${
                range === 'all'
                  ? 'bg-white dark:bg-zinc-800 text-stone-900 dark:text-white shadow-2xs'
                  : 'text-stone-500 hover:text-stone-800 dark:hover:text-zinc-200'
              }`}
            >
              Histórico
            </button>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadReport()}
            disabled={loading}
            aria-label="Actualizar resumen de ventas"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:h-8 sm:w-8 p-0 rounded-xl"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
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
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card className="border-stone-200/80 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs">
            <CardContent className="p-4 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase text-stone-500 dark:text-zinc-400">
                <span>Ventas Totales</span>
                <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
              </div>
              <div className="text-lg sm:text-xl font-black font-mono text-stone-900 dark:text-white">
                {fmt(totals.revenue)}
              </div>
              <div className="text-[11px] text-stone-500 dark:text-zinc-400">
                {totals.orders} pedido(s) cerrados
              </div>
            </CardContent>
          </Card>

          <Card className="border-stone-200/80 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs">
            <CardContent className="p-4 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase text-stone-500 dark:text-zinc-400">
                <span>Ticket Promedio</span>
                <ShoppingBag className="w-3.5 h-3.5 text-blue-600" />
              </div>
              <div className="text-lg sm:text-xl font-black font-mono text-stone-900 dark:text-white">
                {fmt(totals.avgTicket)}
              </div>
              <div className="text-[11px] text-stone-500 dark:text-zinc-400">
                {rows.length} vendedor(es) con actividad
              </div>
            </CardContent>
          </Card>

          <Card className="border-stone-200/80 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs">
            <CardContent className="p-4 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase text-stone-500 dark:text-zinc-400">
                <span>Conversión Cotiz.</span>
                <Percent className="w-3.5 h-3.5 text-purple-600" />
              </div>
              <div className="text-lg sm:text-xl font-black font-mono text-stone-900 dark:text-white">
                {totals.conversionPct.toFixed(1)}%
              </div>
              <div className="text-[11px] text-stone-500 dark:text-zinc-400">
                {totals.converted} / {totals.quotes} convertidas
              </div>
            </CardContent>
          </Card>

          <Card className="border-stone-200/80 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs">
            <CardContent className="p-4 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase text-stone-500 dark:text-zinc-400">
                <span>Comisiones</span>
                <Coins className="w-3.5 h-3.5 text-amber-600" />
              </div>
              <div className="text-lg sm:text-xl font-black font-mono text-stone-900 dark:text-white">
                {fmt(totals.commissions)}
              </div>
              <div className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold">
                Por liquidar: {fmt(totals.pendingCommissions)}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </section>
  );
}
