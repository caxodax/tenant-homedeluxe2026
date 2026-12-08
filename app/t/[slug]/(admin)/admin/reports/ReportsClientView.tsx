'use client';

import { useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  BarChart3, TrendingUp, DollarSign, ShoppingBag, Percent, Calendar,
  Download, Filter, Bike, UserCheck, Tag, ShieldAlert,
} from 'lucide-react';
import { SalesChart, type TrendItem } from '../components/sales-chart';
import { toast } from 'sonner';

const CHANNEL_LABELS: Record<string, string> = {
  POS: 'Mostrador POS',
  POS_DESK: 'Mostrador POS',
  PICKUP: 'Vitrina Web (Pick-up)',
  DELIVERY: 'Vitrina Web (Delivery)',
};

export interface ExportOrderItem {
  order_number: string;
  created_at: string;
  customer_name: string;
  customer_phone: string;
  channel: string;
  total_primary: number;
  total_secondary: number;
  discount_primary?: number;
  exchange_rate_applied: number;
  status: string;
  payment_method: string;
}

export interface ReportDataPayload {
  primaryCurrency: string;
  secondaryCurrency?: string | null;
  summary: {
    total_orders: number;
    total_revenue_primary: number;
    avg_ticket_primary: number;
    total_discounts_primary?: number;
  };
  operationsMetrics?: {
    shrinkages_count: number;
    shrinkages_cost_primary: number;
    inventory_in_transit_units: number;
    inventory_in_transit_value_primary: number;
    petty_cash_expenses_count: number;
    petty_cash_expenses_primary: number;
    treasury_fees_primary: number;
    treasury_fx_variance_primary: number;
    cash_in_transit_primary: number;
    custody_shortage_primary: number;
  };
  channels: Array<{ channel: string; orders_count: number; total_primary: number }>;
  methods: Array<{
    method: string;
    method_name: string;
    tx_count: number;
    total_primary: number;
    total_secondary: number;
  }>;
  topProducts: Array<{
    product_id: string;
    name: string;
    sku: string;
    units_sold: number;
    revenue_primary: number;
  }>;
  trend: TrendItem[];
  grossMarginPct: string | null;
  exchangeRate: number;
  activePreset: string;
  activeFrom?: string;
  activeTo?: string;
  rangeLabel: string;
  exportOrders: ExportOrderItem[];
  tenantSlug: string;
  businessName: string;
  stores?: Array<{ id: string; name: string }>;
  activeStoreId?: string | null;
  canSelectStore?: boolean;
  deliveryReport?: {
    delivery_revenue_primary: number;
    total_deliveries: number;
    completed_deliveries: number;
    failed_deliveries: number;
    avg_delivery_minutes: number;
    zones_top_revenue: Array<{ zone_name: string; count: number; total_primary: number }>;
    drivers_performance: Array<{ driver_name: string; license_plate: string; completed_count: number; avg_minutes: number }>;
  } | null;
}

export type CurrencyMode = 'PRIMARY' | 'SECONDARY' | 'BOTH';

export function ReportsClientView({ data }: { data: ReportDataPayload }) {
  const router = useRouter();
  const pathname = usePathname();

  const [currency, setCurrency] = useState<CurrencyMode>('PRIMARY');
  const [selectedPreset, setSelectedPreset] = useState<string>(data.activePreset || '7d');
  const [customFrom, setCustomFrom] = useState<string>(data.activeFrom || '');
  const [customTo, setCustomTo] = useState<string>(data.activeTo || '');
  const [isExporting, setIsExporting] = useState(false);

  const primaryCur = data.primaryCurrency;
  const secondaryCur =
    data.secondaryCurrency && data.secondaryCurrency !== primaryCur ? data.secondaryCurrency : null;
  const rate = data.exchangeRate > 0 ? data.exchangeRate : 1;
  const hasSecondary = Boolean(secondaryCur && data.exchangeRate > 0);
  const isSec = currency === 'SECONDARY' && hasSecondary;
  const isBoth = currency === 'BOTH' && hasSecondary;

  const formatNum = (val: number) =>
    val.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const getAmounts = (amountPrimary: number, explicitSecondary?: number) => {
    const amountSecondary =
      explicitSecondary !== undefined && explicitSecondary > 0 ? explicitSecondary : amountPrimary * rate;
    return {
      pri: `${formatNum(amountPrimary)} ${primaryCur}`,
      sec: secondaryCur ? `${formatNum(amountSecondary)} ${secondaryCur}` : '',
    };
  };

  const formatMoney = (amountPrimary: number, explicitSecondary?: number) => {
    const { pri, sec } = getAmounts(amountPrimary, explicitSecondary);
    if (isSec && sec) return sec;
    return pri;
  };

  const trendData: TrendItem[] = data.trend.map((t) => ({
    day: t.day,
    revenue: isSec ? t.revenue * rate : t.revenue,
    orders: t.orders,
  }));

  function handlePresetChange(newPreset: string) {
    setSelectedPreset(newPreset);
    if (newPreset !== 'custom') {
      const storeQuery = data.activeStoreId ? `&store_id=${data.activeStoreId}` : '';
      router.push(`${pathname}?preset=${newPreset}${storeQuery}`);
    }
  }

  function handleStoreFilterChange(nextStoreId: string) {
    const storeQuery = nextStoreId && nextStoreId !== 'ALL' ? `&store_id=${nextStoreId}` : '&store_id=ALL';
    const customQuery = selectedPreset === 'custom' && customFrom ? `&from=${customFrom}&to=${customTo}` : '';
    router.push(`${pathname}?preset=${selectedPreset}${customQuery}${storeQuery}`);
  }

  function handleApplyCustomRange() {
    if (!customFrom) {
      toast.error('Por favor selecciona la fecha de inicio');
      return;
    }
    const qp = new URLSearchParams();
    qp.set('preset', 'custom');
    qp.set('from', customFrom);
    if (customTo) qp.set('to', customTo);
    router.push(`${pathname}?${qp.toString()}`);
  }

  function handleExportCsv() {
    if (!data.exportOrders || data.exportOrders.length === 0) {
      toast.error('No hay ventas registradas en el período seleccionado');
      return;
    }

    try {
      setIsExporting(true);
      const secHeader = secondaryCur ? `Total ${secondaryCur}` : 'Total Secundario';
      const rateHeader = secondaryCur ? `Tasa (${secondaryCur}/${primaryCur})` : 'Tasa Aplicada';
      const headers = [
        'Numero de Orden', 'Fecha y Hora', 'Cliente', 'Telefono', 'Canal',
        `Total ${primaryCur}`, secHeader, rateHeader, 'Metodo de Pago', 'Estado',
      ];

      const rows = data.exportOrders.map((o) => {
        const displaySec =
          o.total_secondary > 0
            ? o.total_secondary
            : o.exchange_rate_applied > 0
              ? o.total_primary * o.exchange_rate_applied
              : 0;
        return [
          `"${o.order_number}"`,
          `"${new Date(o.created_at).toLocaleString('es-ES')}"`,
          `"${(o.customer_name || 'Cliente mostrador').replace(/"/g, '""')}"`,
          `"${(o.customer_phone || '-').replace(/"/g, '""')}"`,
          `"${o.channel}"`,
          o.total_primary.toFixed(2),
          displaySec.toFixed(2),
          o.exchange_rate_applied.toFixed(4),
          `"${o.payment_method}"`,
          `"${o.status}"`,
        ].join(';');
      });

      const csvContent = '\uFEFF' + [headers.join(';'), ...rows].join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const todayStr = new Date().toISOString().slice(0, 10);
      link.setAttribute('href', url);
      link.setAttribute('download', `Reporte_Ventas_${data.tenantSlug}_${data.activePreset}_${todayStr}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success(`Reporte CSV descargado con éxito (${data.exportOrders.length} registros)`);
    } catch {
      toast.error('Error al generar el archivo CSV');
    } finally {
      setIsExporting(false);
    }
  }

  const ops = data.operationsMetrics;

  return (
    <div className="space-y-6">
      <div className="space-y-4 pb-4 border-b border-slate-200 dark:border-zinc-800">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-950 dark:text-white tracking-tight">
              Reportes & Analítica Financiera
            </h1>
            <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
              Consolidado de ventas, arqueo de caja multi-moneda y exportación de auditoría.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {data.canSelectStore && data.stores && data.stores.length > 1 && (
              <select
                value={data.activeStoreId || 'ALL'}
                onChange={(e) => handleStoreFilterChange(e.target.value)}
                className="px-3 py-2 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl text-xs sm:text-sm font-bold text-slate-900 dark:text-zinc-100 shadow-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 cursor-pointer"
                title="Filtrar reporte por sucursal"
              >
                <option value="ALL">Todas las sedes (Consolidado)</option>
                {data.stores.map((st) => (
                  <option key={st.id} value={st.id}>{st.name}</option>
                ))}
              </select>
            )}

            <div className="relative">
              <select
                value={selectedPreset}
                onChange={(e) => handlePresetChange(e.target.value)}
                className="pl-8 pr-3 py-2 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl text-xs sm:text-sm font-bold text-slate-900 dark:text-zinc-100 shadow-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 cursor-pointer"
                title="Seleccionar período de reporte"
              >
                <option value="today">Hoy</option>
                <option value="yesterday">Ayer</option>
                <option value="7d">Últimos 7 días</option>
                <option value="30d">Últimos 30 días</option>
                <option value="month">Este mes</option>
                <option value="custom">Personalizado...</option>
              </select>
              <Calendar className="w-3.5 h-3.5 text-slate-500 dark:text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            {hasSecondary && secondaryCur && (
              <div className="flex items-center bg-slate-100 dark:bg-zinc-900 p-1 rounded-xl border border-slate-200 dark:border-zinc-800 shadow-xs">
                {(['PRIMARY', 'SECONDARY', 'BOTH'] as CurrencyMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setCurrency(mode)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      currency === mode
                        ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-zinc-400 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {mode === 'PRIMARY' ? primaryCur : mode === 'SECONDARY' ? secondaryCur : 'Ambas'}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={isExporting || data.exportOrders.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold shadow-xs transition active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              title="Descargar listado detallado de ventas en formato CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Exportar CSV</span>
            </button>
          </div>
        </div>

        {selectedPreset === 'custom' && (
          <div className="p-3 bg-slate-50 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-2xl flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-600 dark:text-zinc-400 flex items-center gap-1">
              <Filter className="w-3.5 h-3.5" /> Rango de fechas:
            </span>
            <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)}
              className="px-2.5 py-1.5 bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700 rounded-xl text-xs font-medium text-slate-900 dark:text-white" />
            <span className="text-xs text-slate-400">hasta</span>
            <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)}
              className="px-2.5 py-1.5 bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700 rounded-xl text-xs font-medium text-slate-900 dark:text-white" />
            <button type="button" onClick={handleApplyCustomRange}
              className="px-3.5 py-1.5 bg-slate-900 dark:bg-white text-white dark:text-slate-950 rounded-xl text-xs font-bold hover:bg-slate-800 dark:hover:bg-zinc-100 transition cursor-pointer">
              Aplicar Filtro
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-zinc-400 pt-1">
          <span>
            Período actual: <strong className="text-slate-900 dark:text-white">{data.rangeLabel}</strong> ({data.exportOrders.length} transacciones registradas)
          </span>
          {(isSec || isBoth) && secondaryCur && (
            <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
              Tasa referencia: {rate.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} {secondaryCur}/{primaryCur}
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
        <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
          <CardContent className="p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2 text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
              <span>Ingresos Totales</span>
              <DollarSign className="w-4 h-4 text-emerald-600 shrink-0" />
            </div>
            <p className="text-lg xl:text-xl font-black font-mono text-slate-950 dark:text-white mt-1.5 truncate">
              {formatMoney(data.summary.total_revenue_primary)}
            </p>
            {isBoth && (
              <p className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 truncate">
                {getAmounts(data.summary.total_revenue_primary).sec}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
          <CardContent className="p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2 text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
              <span>Descuentos</span>
              <Tag className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            </div>
            <p className="text-lg xl:text-xl font-black font-mono text-amber-600 dark:text-amber-400 mt-1.5 truncate">
              {formatMoney(data.summary.total_discounts_primary || 0)}
            </p>
            {isBoth && (
              <p className="text-xs font-mono font-bold text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                {getAmounts(data.summary.total_discounts_primary || 0).sec}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
          <CardContent className="p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2 text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
              <span>Órdenes Válidas</span>
              <ShoppingBag className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            </div>
            <p className="text-lg xl:text-xl font-black font-mono text-slate-950 dark:text-white mt-1.5 truncate">
              {data.summary.total_orders}
            </p>
          </CardContent>
        </Card>

        <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
          <CardContent className="p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2 text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
              <span>Ticket Promedio</span>
              <BarChart3 className="w-4 h-4 text-indigo-600 shrink-0" />
            </div>
            <p className="text-lg xl:text-xl font-black font-mono text-slate-950 dark:text-white mt-1.5 truncate">
              {formatMoney(data.summary.avg_ticket_primary)}
            </p>
            {isBoth && (
              <p className="text-xs font-mono font-bold text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                {getAmounts(data.summary.avg_ticket_primary).sec}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
          <CardContent className="p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2 text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
              <span>Margen Bruto</span>
              <Percent className="w-4 h-4 text-amber-600 shrink-0" />
            </div>
            <p className="text-lg xl:text-xl font-black font-mono text-slate-950 dark:text-white mt-1.5 truncate">
              {data.grossMarginPct ? `${data.grossMarginPct}%` : 'N/D'}
            </p>
          </CardContent>
        </Card>
      </div>

      {ops && (
        <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-extrabold text-slate-950 dark:text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600" />
              Control Operativo, Mermas & Tesorería (Impacto P&L)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800">
                <p className="font-bold text-slate-500 uppercase text-[10px]">Mermas Valorizadas ({ops.shrinkages_count})</p>
                <p className="text-base font-black font-mono text-rose-600 mt-1">{formatMoney(ops.shrinkages_cost_primary)}</p>
                {isBoth && <p className="text-[10px] font-mono text-rose-500">{getAmounts(ops.shrinkages_cost_primary).sec}</p>}
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800">
                <p className="font-bold text-slate-500 uppercase text-[10px]">Stock en Tránsito ({ops.inventory_in_transit_units} und)</p>
                <p className="text-base font-black font-mono text-amber-600 mt-1">{formatMoney(ops.inventory_in_transit_value_primary)}</p>
                {isBoth && <p className="text-[10px] font-mono text-amber-500">{getAmounts(ops.inventory_in_transit_value_primary).sec}</p>}
                <p className="text-[10px] font-mono text-slate-500">Efectivo tránsito: {formatMoney(ops.cash_in_transit_primary)}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800">
                <p className="font-bold text-slate-500 uppercase text-[10px]">Gastos Menores Caja ({ops.petty_cash_expenses_count})</p>
                <p className="text-base font-black font-mono text-slate-950 dark:text-white mt-1">{formatMoney(ops.petty_cash_expenses_primary)}</p>
                {isBoth && <p className="text-[10px] font-mono text-slate-500">{getAmounts(ops.petty_cash_expenses_primary).sec}</p>}
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800">
                <p className="font-bold text-slate-500 uppercase text-[10px]">Comisiones & Faltantes</p>
                <p className="text-base font-black font-mono text-slate-950 dark:text-white mt-1">{formatMoney(ops.treasury_fees_primary + ops.custody_shortage_primary)}</p>
                {isBoth && <p className="text-[10px] font-mono text-slate-500">{getAmounts(ops.treasury_fees_primary + ops.custody_shortage_primary).sec}</p>}
                <p className="text-[10px] font-mono text-slate-500">Var. FX: {ops.treasury_fx_variance_primary >= 0 ? '+' : ''}{formatMoney(ops.treasury_fx_variance_primary)}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
        <CardHeader>
          <CardTitle className="text-base font-extrabold text-slate-950 dark:text-white">
            Tendencia de Ventas en el Período ({data.rangeLabel})
          </CardTitle>
        </CardHeader>
        <CardContent>
          <SalesChart
            data={isSec ? trendData : data.trend}
            exchangeRate={data.exchangeRate}
            primaryCurrency={primaryCur}
            secondaryCurrency={secondaryCur || primaryCur}
          />
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
          <CardHeader>
            <CardTitle className="text-base font-extrabold text-slate-950 dark:text-white">
              Ventas por Canal de Distribución
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.channels.length === 0 ? (
              <p className="text-center py-6 text-sm text-slate-600 dark:text-zinc-400">
                Sin datos de ventas en este período.
              </p>
            ) : (
              data.channels.map((c) => (
                <div key={c.channel} className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800">
                  <div>
                    <p className="text-sm font-bold text-slate-950 dark:text-white">{CHANNEL_LABELS[c.channel] || c.channel}</p>
                    <p className="text-xs text-slate-600 dark:text-zinc-400">{c.orders_count} órdenes procesadas</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-black font-mono text-slate-900 dark:text-white">{formatMoney(c.total_primary)}</p>
                    {isBoth && <p className="text-xs font-mono font-bold text-slate-500 dark:text-zinc-400">{getAmounts(c.total_primary).sec}</p>}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
          <CardHeader>
            <CardTitle className="text-base font-extrabold text-slate-950 dark:text-white">
              Arqueo por Método de Pago
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.methods.length === 0 ? (
              <p className="text-center py-6 text-sm text-slate-600 dark:text-zinc-400">
                Sin transacciones conciliadas en este período.
              </p>
            ) : (
              data.methods.map((m) => (
                <div key={m.method} className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800">
                  <div className="min-w-0 pr-2">
                    <p className="text-sm font-bold text-slate-950 dark:text-white truncate">{m.method_name}</p>
                    <p className="text-xs text-slate-600 dark:text-zinc-400">{m.tx_count} pagos recibidos</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-black font-mono text-slate-900 dark:text-white">
                      {isSec && secondaryCur
                        ? getAmounts(m.total_primary, m.total_secondary).sec
                        : getAmounts(m.total_primary, m.total_secondary).pri}
                    </p>
                    {isBoth && secondaryCur ? (
                      <p className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        {getAmounts(m.total_primary, m.total_secondary).sec}
                      </p>
                    ) : isSec && m.total_primary > 0 ? (
                      <p className="text-[11px] font-mono text-slate-500">
                        {formatNum(m.total_primary)} {primaryCur} eq.
                      </p>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {data.deliveryReport && (
        <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bike className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <CardTitle className="text-base font-extrabold text-slate-950 dark:text-white">
                    Inteligencia Logística · Delivery Fleet
                  </CardTitle>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Despachos, tiempos promedio de entrega y rendimiento por zona y chofer
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                Plugin Capa 2
              </span>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800">
                <p className="text-[11px] font-bold text-slate-500 uppercase">Total Pedidos Delivery</p>
                <p className="text-xl font-black font-mono text-slate-950 dark:text-white mt-0.5">{data.deliveryReport.total_deliveries}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800">
                <p className="text-[11px] font-bold text-slate-500 uppercase">Entregas Exitosas</p>
                <p className="text-xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">{data.deliveryReport.completed_deliveries}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800">
                <p className="text-[11px] font-bold text-slate-500 uppercase">Tiempo Promedio</p>
                <p className="text-xl font-black font-mono text-blue-600 dark:text-blue-400 mt-0.5">
                  {data.deliveryReport.avg_delivery_minutes > 0 ? `${data.deliveryReport.avg_delivery_minutes} min` : 'N/A'}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800">
                <p className="text-[11px] font-bold text-slate-500 uppercase">Recaudación Fletes</p>
                <p className="text-xl font-black font-mono text-slate-950 dark:text-white mt-0.5">
                  {formatMoney(Number(data.deliveryReport.delivery_revenue_primary || 0))}
                </p>
              </div>
            </div>

            {data.deliveryReport.drivers_performance && data.deliveryReport.drivers_performance.length > 0 && (
              <div className="pt-2">
                <p className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-2 flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5 text-emerald-500" /> Rendimiento por Repartidor
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {data.deliveryReport.drivers_performance.map((drv) => (
                    <div key={drv.driver_name} className="p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-bold text-slate-950 dark:text-white">{drv.driver_name}</p>
                        <p className="text-[10px] text-slate-500 font-mono">{drv.license_plate}</p>
                      </div>
                      <div className="text-right">
                        <span className="font-black text-emerald-600 font-mono">{drv.completed_count} entregas</span>
                        {drv.avg_minutes > 0 && <p className="text-[10px] text-slate-400 font-mono">{drv.avg_minutes} min prom</p>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
        <CardHeader>
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <CardTitle className="text-base font-extrabold text-slate-950 dark:text-white">
              Top Productos Más Vendidos
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.topProducts.length === 0 ? (
            <p className="text-center py-8 text-sm text-slate-600 dark:text-zinc-400">
              Sin movimientos de venta registrados en este período.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {data.topProducts.map((p) => (
                <div key={p.product_id || p.sku} className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800">
                  <div className="min-w-0 pr-3">
                    <p className="text-sm font-bold text-slate-950 dark:text-white truncate">{p.name}</p>
                    <p className="text-xs font-mono text-slate-600 dark:text-zinc-400">SKU: {p.sku}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-black font-mono text-emerald-700 dark:text-emerald-400">{formatMoney(p.revenue_primary)}</p>
                    <p className="text-xs text-slate-600 dark:text-zinc-400 font-mono">{p.units_sold} uds vendidas</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
