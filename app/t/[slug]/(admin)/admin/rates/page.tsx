'use client';

import React, { Suspense, useState, useEffect, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useParams, useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  RefreshCw,
  Search,
  Calendar,
  ExternalLink,
  ArrowUpRight,
  ArrowDownRight,
  List,
  LayoutGrid,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ResponsiveDataView } from '@/components/ui/responsive-data-view';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  parseEnumParam,
  parsePositiveIntParam,
  useUrlQuerySync,
} from '@/lib/ui/use-url-query-state';
import Link from 'next/link';
import { RatesHeroPanel } from './rates-hero-panel';

const RatesManualModal = dynamic(
  () => import('./rates-manual-modal').then((m) => m.RatesManualModal),
  { ssr: false }
);

interface ExchangeRateHistoryItem {
  id: string;
  date_rate: string;
  rate_ves_usd: string;
  rate_eur_usd?: string | null;
  rate_usdt?: string | null;
  source: string;
  variation?: number;
  created_at: string;
}

interface RatesApiResponse {
  isPluginActive: boolean;
  primaryCurrency: string;
  activeRate: number;
  secondaryCurrency: string;
  liveBcv: {
    usdRate: number;
    eurRate?: number;
    usdtRate?: number;
    source: string;
    timestamp: string;
  };
  bcvRegime?: {
    mode: string;
    customRate?: number | null;
  };
  history: ExchangeRateHistoryItem[];
}

function RatesAdminPageInner() {
  const params = useParams() as { slug: string };
  const slug = params.slug;
  const searchParams = useSearchParams();

  const [data, setData] = useState<RatesApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get('q') || '');
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [manualRateInput, setManualRateInput] = useState('');
  const [savingManual, setSavingManual] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>(() =>
    parseEnumParam(searchParams.get('view'), ['list', 'grid'] as const, 'list')
  );
  const [currentPage, setCurrentPage] = useState(() =>
    parsePositiveIntParam(searchParams.get('page'), 1)
  );
  const pageSize = 15;

  useUrlQuerySync(
    { q: searchQuery.trim(), view: viewMode, page: currentPage },
    { q: '', view: 'list', page: 1 }
  );

  // Cargar datos
  const loadRates = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/admin/${slug}/plugins/local-venezuela`);
      if (res.ok) {
        const json = await res.json();
        setData(json);
      } else {
        const msg = 'No se pudo cargar el monitor de tasas';
        setLoadError(msg);
        toast.error(msg);
      }
    } catch {
      const msg = 'Error de red al consultar tasas';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadRates();
    });
    return () => {
      active = false;
    };
  }, [loadRates]);

  // Sincronizar BCV en vivo
  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await fetch(`/api/admin/${slug}/plugins/local-venezuela`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync' }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        toast.success('Tasa BCV sincronizada exitosamente', {
          description: `USD: ${json.rateInfo.usdRate} Bs. | EUR: ${json.rateInfo.eurRate || 'N/A'} Bs.`,
        });
        await loadRates(true);
      } else {
        toast.error('Error al sincronizar con BCV', { description: json.error });
      }
    } catch {
      toast.error('Fallo de red al solicitar sincronización');
    } finally {
      setSyncing(false);
    }
  };

  // Guardar tasa manual de contingencia
  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseFloat(manualRateInput.replace(',', '.'));
    if (isNaN(val) || val <= 0) {
      toast.error('Ingresa una tasa numérica válida mayor a 0');
      return;
    }

    setSavingManual(true);
    try {
      const res = await fetch(`/api/admin/${slug}/plugins/local-venezuela`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'manual', rate: val }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        toast.success('Tasa manual de contingencia fijada', {
          description: `Tasa activa en catálogo y vitrina: Bs. ${val.toFixed(2)}`,
        });
        setIsManualModalOpen(false);
        setManualRateInput('');
        await loadRates(true);
      } else {
        toast.error('Error al guardar tasa manual', { description: json.error });
      }
    } catch {
      toast.error('Fallo de conexión');
    } finally {
      setSavingManual(false);
    }
  };

  // Tasas calculadas (solo valores reales; sin multiplicadores estimados)
  const liveUsd = Number(data?.liveBcv?.usdRate) || 0;
  const liveEur = Number(data?.liveBcv?.eurRate) || 0;
  const liveAvg = liveUsd > 0 && liveEur > 0 ? (liveUsd + liveEur) / 2 : 0;
  const liveUsdt = Number(data?.liveBcv?.usdtRate) || 0;
  const activeEffectiveRate = Number(data?.activeRate) || liveUsd;
  const missingRateLabels = [
    liveUsd <= 0 ? 'USD BCV' : null,
    liveEur <= 0 ? 'EUR BCV' : null,
    liveUsdt <= 0 ? 'USDT P2P' : null,
  ].filter(Boolean) as string[];

  // Fecha valor / timestamp seguro sin desplazamiento UTC
  const formatRateDate = (dateStr: string | null | undefined) => {
    if (!dateStr) return { dayName: '—', isoDate: '' };
    const isoDate = dateStr.split('T')[0] || '';
    const parts = isoDate.split('-');
    if (parts.length === 3) {
      const year = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      const day = parseInt(parts[2], 10);
      const d = new Date(year, month, day, 12, 0, 0);
      const dayName = d.toLocaleDateString('es-ES', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
      return { dayName, isoDate };
    }
    const dObj = new Date(dateStr);
    return {
      dayName: isNaN(dObj.getTime()) ? isoDate : dObj.toLocaleDateString('es-ES', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }),
      isoDate,
    };
  };

  const dateStr = data?.liveBcv?.timestamp
    ? data.liveBcv.timestamp.split('T')[0]
    : new Date().toISOString().split('T')[0];

  const dateReadable = useMemo(() => {
    try {
      if (data?.liveBcv?.timestamp) {
        return formatRateDate(data.liveBcv.timestamp).dayName;
      }
      return new Date().toLocaleDateString('es-ES', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    } catch {
      return dateStr;
    }
  }, [data?.liveBcv?.timestamp, dateStr]);

  // Historial filtrado
  const history = data?.history;
  const filteredHistory = useMemo(() => {
    if (!history) return [];
    if (!searchQuery.trim()) return history;
    const q = searchQuery.toLowerCase().trim();
    return history.filter((item) => {
      const d = item.date_rate?.toLowerCase() || '';
      const s = item.source?.toLowerCase() || '';
      return d.includes(q) || s.includes(q);
    });
  }, [history, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredHistory.length / pageSize));
  const paginatedHistory = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredHistory.slice(start, start + pageSize);
  }, [filteredHistory, currentPage, pageSize]);

  if (loading) {
    return (
      <div role="status" aria-busy="true" aria-label="Cargando monitor de tasas" className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-28 rounded-2xl bg-stone-200/70 dark:bg-zinc-800/70 animate-pulse" />
          ))}
        </div>
        <div className="p-6 flex items-center justify-center gap-2 text-xs text-stone-500 dark:text-zinc-400 font-mono">
          <RefreshCw className="w-4 h-4 animate-spin text-emerald-600" />
          <span>Cargando monitor de tasas y mercados oficiales...</span>
        </div>
      </div>
    );
  }

  if (loadError && !data) {
    return (
      <div
        role="alert"
        className="rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 p-8 text-center space-y-3"
      >
        <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
        <div>
          <h2 className="text-sm font-bold text-stone-900 dark:text-white">No se pudo cargar el monitor de tasas</h2>
          <p className="text-xs text-stone-500 dark:text-zinc-400 mt-1">{loadError}</p>
        </div>
        <Button
          type="button"
          onClick={() => void loadRates()}
          className="min-h-11 sm:min-h-9 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Reintentar
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* ========================================================================= */}
      {/* 1. CABECERA PRINCIPAL                                                    */}
      {/* ========================================================================= */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-stone-900 dark:text-white tracking-tight">
            Tasas y Divisas (BCV)
          </h1>
          <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5">
            Monitor oficial BCV y fijación de tasas comerciales
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
          {activeEffectiveRate > 0 && (
            <div className="min-h-11 sm:min-h-0 px-3 py-1.5 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs flex items-center gap-1.5 font-bold font-mono text-stone-800 dark:text-zinc-200 shadow-2xs">
              <span className="text-[11px] text-emerald-600 dark:text-emerald-400">Bs.</span>
              <span>
                {activeEffectiveRate.toLocaleString('es-ES', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            </div>
          )}

          <Link
            href={`/t/${slug}`}
            target="_blank"
            className="min-h-11 sm:min-h-0 sm:h-8.5 px-3 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-xs font-bold text-stone-700 dark:text-zinc-300 flex items-center gap-1.5 transition shadow-2xs"
          >
            <span>Vitrina</span>
            <ExternalLink className="w-3 h-3 text-stone-400" />
          </Link>
        </div>
      </div>

      <RatesHeroPanel
        dateStr={dateStr}
        dateReadable={dateReadable}
        syncing={syncing}
        onSyncNow={handleSyncNow}
        liveUsd={liveUsd}
        liveEur={liveEur}
        liveAvg={liveAvg}
        liveUsdt={liveUsdt}
        onOpenManualModal={() => setIsManualModalOpen(true)}
      />
<<<<<<< ours
=======

      {missingRateLabels.length > 0 && (
        <div
          role="status"
          className="p-3.5 rounded-2xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/30 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200"
        >
          <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">Tasa no disponible en la fuente en vivo:</span>{' '}
            <span>
              {missingRateLabels.join(', ')} {missingRateLabels.length === 1 ? 'reporta' : 'reportan'} valor{' '}
              <code className="font-mono font-bold">—</code>. Pulsa &quot;Sincronizar BCV Ahora&quot; o usa carga manual si necesitas operar con una referencia específica.
            </span>
          </div>
        </div>
      )}
>>>>>>> theirs

      {/* ========================================================================= */}
      {/* 3. HISTÓRICO DE TASAS DIARIAS                                            */}
      {/* ========================================================================= */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-extrabold text-base text-stone-900 dark:text-white flex items-center gap-2">
              <Calendar className="w-4 h-4 text-rose-500" />
              <span>Histórico de Tasas Diarias</span>
            </h3>
            <p className="text-xs text-stone-500 dark:text-zinc-400">
              Registro inmutable de tasas según el día de la transacción para auditorías, cortes y contabilidad.
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                type="text"
                placeholder="Buscar fecha o fuente..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                className="pl-8.5 min-h-11 sm:min-h-0 sm:h-9 text-base sm:text-xs rounded-xl"
              />
            </div>

            {/* Selector de Vista: Lista vs Grid (desktop) */}
            <div className="hidden lg:flex items-center rounded-xl bg-stone-100 dark:bg-zinc-800 p-0.5 border border-stone-200/80 dark:border-zinc-700/80 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={cn(
                  'px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer',
                  viewMode === 'list'
                    ? 'bg-white dark:bg-zinc-900 text-stone-900 dark:text-white shadow-2xs font-bold'
                    : 'text-stone-500 hover:text-stone-900 dark:hover:text-white'
                )}
                title="Vista de lista"
              >
                <List className="w-3.5 h-3.5" />
                <span>Lista</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={cn(
                  'px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer',
                  viewMode === 'grid'
                    ? 'bg-white dark:bg-zinc-900 text-stone-900 dark:text-white shadow-2xs font-bold'
                    : 'text-stone-500 hover:text-stone-900 dark:hover:text-white'
                )}
                title="Vista de cuadrícula"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Tarjetas</span>
              </button>
            </div>

            <span className="text-xs font-mono font-bold text-stone-500 dark:text-zinc-400 bg-stone-100 dark:bg-zinc-800 px-2.5 py-1.5 rounded-xl shrink-0">
              {filteredHistory.length} fechas
            </span>
          </div>
        </div>

        {/* VISTA SEGÚN MODO SELECCIONADO (LISTA O TARJETAS) */}
        {viewMode === 'list' ? (
          <ResponsiveDataView
            items={paginatedHistory}
            getKey={(item) => item.id}
            emptyState={
              <div className="py-12 text-center text-xs text-stone-500 dark:text-zinc-400 bg-white dark:bg-[#121214] rounded-2xl border border-stone-200/80 dark:border-zinc-800/80 p-6">
                No hay registros que coincidan con la búsqueda.
              </div>
            }
            renderDesktop={() => (
              <Card className="border-stone-200/80 dark:border-zinc-800/80 overflow-hidden shadow-xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-stone-50/80 dark:bg-zinc-900/60 border-b border-stone-200/80 dark:border-zinc-800 text-[11px] font-black uppercase tracking-wider text-stone-500 dark:text-zinc-400">
                      <tr>
                        <th className="py-3 px-4">FECHA / DÍA</th>
                        <th className="py-3 px-4">TASA USD (BCV)</th>
                        <th className="py-3 px-4">TASA EUR (BCV)</th>
                        <th className="py-3 px-4">USDT PROMEDIO (P2P)</th>
                        <th className="py-3 px-4">FUENTE</th>
                        <th className="py-3 px-4 text-right">VARIACIÓN VS PREVIO</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/80 font-mono">
                      {paginatedHistory.map((item) => {
                        const ves = parseFloat(item.rate_ves_usd);
                        const eur = item.rate_eur_usd ? parseFloat(item.rate_eur_usd) : null;
                        const usdt = item.rate_usdt ? parseFloat(item.rate_usdt) : null;
                        const variation = item.variation ?? 0;
                        const { dayName, isoDate } = formatRateDate(item.date_rate);

                        return (
                          <tr key={item.id} className="hover:bg-stone-50/60 dark:hover:bg-zinc-900/40 transition-colors">
                            <td className="py-3 px-4">
                              <span className="font-bold text-stone-900 dark:text-white capitalize block">
                                {dayName}
                              </span>
                              <span className="text-[10px] text-stone-400">{isoDate}</span>
                            </td>
                            <td className="py-3 px-4 font-black text-stone-900 dark:text-white">
                              Bs. {ves.toFixed(2)}
                            </td>
                            <td className="py-3 px-4 text-stone-600 dark:text-zinc-400">
                              {eur ? `Bs. ${eur.toFixed(2)}` : '—'}
                            </td>
                            <td className="py-3 px-4 text-stone-600 dark:text-zinc-400">
                              {usdt ? `Bs. ${usdt.toFixed(2)}` : '—'}
                            </td>
                            <td className="py-3 px-4">
                              <span className="text-[11px] font-sans px-2 py-0.5 rounded-md bg-stone-100 dark:bg-zinc-800 text-stone-700 dark:text-zinc-300">
                                {item.source}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right">
                              {variation > 0 ? (
                                <span className="inline-flex items-center gap-0.5 text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200/60">
                                  <ArrowUpRight className="w-3 h-3" />
                                  +{variation.toFixed(2)}%
                                </span>
                              ) : variation < 0 ? (
                                <span className="inline-flex items-center gap-0.5 text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-2 py-0.5 rounded-full border border-rose-200/60">
                                  <ArrowDownRight className="w-3 h-3" />
                                  {variation.toFixed(2)}%
                                </span>
                              ) : (
                                <span className="text-xs font-bold text-stone-400">0.00%</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
            renderMobileCard={(item) => {
              const ves = parseFloat(item.rate_ves_usd);
              const eur = item.rate_eur_usd ? parseFloat(item.rate_eur_usd) : null;
              const usdt = item.rate_usdt ? parseFloat(item.rate_usdt) : null;
              const variation = item.variation ?? 0;
              const { dayName, isoDate } = formatRateDate(item.date_rate);

              return (
                <div className="p-4 rounded-2xl bg-white dark:bg-[#121214] border border-stone-200/80 dark:border-zinc-800/80 shadow-xs space-y-3 font-mono">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-xs text-stone-950 dark:text-white capitalize leading-tight">
                        {dayName}
                      </p>
                      <p className="text-[10px] text-stone-400">{isoDate} · {item.source}</p>
                    </div>
                    {variation > 0 ? (
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200/60">
                        <ArrowUpRight className="w-3 h-3" />
                        +{variation.toFixed(2)}%
                      </span>
                    ) : variation < 0 ? (
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-rose-600 bg-rose-50 dark:bg-rose-950/40 px-2 py-0.5 rounded-full border border-rose-200/60">
                        <ArrowDownRight className="w-3 h-3" />
                        {variation.toFixed(2)}%
                      </span>
                    ) : (
                      <span className="text-[11px] font-bold text-stone-400">0.00%</span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800/80 text-center">
                    <div className="p-2 rounded-xl bg-stone-50 dark:bg-zinc-900/60 border border-stone-100 dark:border-zinc-800/50">
                      <span className="text-[9px] font-sans font-bold text-stone-400 block uppercase">USD BCV</span>
                      <span className="text-xs font-black text-stone-900 dark:text-white">Bs. {ves.toFixed(2)}</span>
                    </div>
                    <div className="p-2 rounded-xl bg-stone-50 dark:bg-zinc-900/60 border border-stone-100 dark:border-zinc-800/50">
                      <span className="text-[9px] font-sans font-bold text-stone-400 block uppercase">EUR BCV</span>
                      <span className="text-xs font-bold text-stone-700 dark:text-zinc-300">{eur ? `Bs. ${eur.toFixed(2)}` : '—'}</span>
                    </div>
                    <div className="p-2 rounded-xl bg-stone-50 dark:bg-zinc-900/60 border border-stone-100 dark:border-zinc-800/50">
                      <span className="text-[9px] font-sans font-bold text-stone-400 block uppercase">USDT P2P</span>
                      <span className="text-xs font-bold text-stone-700 dark:text-zinc-300">{usdt ? `Bs. ${usdt.toFixed(2)}` : '—'}</span>
                    </div>
                  </div>
                </div>
              );
            }}
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {paginatedHistory.length === 0 ? (
              <div className="col-span-full py-12 text-center text-stone-500 bg-white dark:bg-[#121214] rounded-2xl border border-stone-200/80 p-6">
                No hay registros que coincidan con la búsqueda.
              </div>
            ) : (
              paginatedHistory.map((item) => {
                const ves = parseFloat(item.rate_ves_usd);
                const eur = item.rate_eur_usd ? parseFloat(item.rate_eur_usd) : null;
                const usdt = item.rate_usdt ? parseFloat(item.rate_usdt) : null;
                const variation = item.variation ?? 0;
                const { dayName, isoDate } = formatRateDate(item.date_rate);

                return (
                  <div
                    key={item.id}
                    className="p-4 rounded-2xl bg-white dark:bg-[#121214] border border-stone-200/80 dark:border-zinc-800/80 shadow-xs space-y-3 font-mono hover:border-stone-300 dark:hover:border-zinc-700 transition"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-bold text-xs text-stone-950 dark:text-white capitalize leading-tight">
                          {dayName}
                        </p>
                        <p className="text-[10px] text-stone-400">{isoDate}</p>
                      </div>

                      {variation > 0 ? (
                        <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200/60">
                          <ArrowUpRight className="w-3 h-3" />
                          +{variation.toFixed(2)}%
                        </span>
                      ) : variation < 0 ? (
                        <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-rose-600 bg-rose-50 dark:bg-rose-950/40 px-2 py-0.5 rounded-full border border-rose-200/60">
                          <ArrowDownRight className="w-3 h-3" />
                          {variation.toFixed(2)}%
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-stone-400">0.00%</span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800/80 text-center">
                      <div className="p-2 rounded-xl bg-stone-50 dark:bg-zinc-900/60 border border-stone-100 dark:border-zinc-800/50">
                        <span className="text-[9px] font-sans font-bold text-stone-400 block uppercase">USD BCV</span>
                        <span className="text-xs font-black text-stone-900 dark:text-white">Bs. {ves.toFixed(2)}</span>
                      </div>
                      <div className="p-2 rounded-xl bg-stone-50 dark:bg-zinc-900/60 border border-stone-100 dark:border-zinc-800/50">
                        <span className="text-[9px] font-sans font-bold text-stone-400 block uppercase">EUR BCV</span>
                        <span className="text-xs font-bold text-stone-700 dark:text-zinc-300">{eur ? `Bs. ${eur.toFixed(2)}` : '—'}</span>
                      </div>
                      <div className="p-2 rounded-xl bg-stone-50 dark:bg-zinc-900/60 border border-stone-100 dark:border-zinc-800/50">
                        <span className="text-[9px] font-sans font-bold text-stone-400 block uppercase">USDT P2P</span>
                        <span className="text-xs font-bold text-stone-700 dark:text-zinc-300">{usdt ? `Bs. ${usdt.toFixed(2)}` : '—'}</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-stone-400 font-sans pt-1">
                      <span>Fuente:</span>
                      <span className="font-semibold text-stone-700 dark:text-zinc-300">{item.source}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Paginación */}
        {totalPages > 1 && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-stone-200/80 dark:border-zinc-800 text-xs text-stone-600 dark:text-zinc-400">
            <div>
              Mostrando <strong className="text-stone-900 dark:text-white">{(currentPage - 1) * pageSize + 1}</strong> a{' '}
              <strong className="text-stone-900 dark:text-white">
                {Math.min(currentPage * pageSize, filteredHistory.length)}
              </strong>{' '}
              de <strong className="text-stone-900 dark:text-white">{filteredHistory.length}</strong> fechas
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="min-h-11 sm:min-h-8 sm:h-8 px-3 text-xs"
              >
                Anterior
              </Button>
              <span className="font-mono font-bold text-stone-900 dark:text-white px-2">
                {currentPage} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="min-h-11 sm:min-h-8 sm:h-8 px-3 text-xs"
              >
                Siguiente
              </Button>
            </div>
          </div>
        )}
      </div>

      {isManualModalOpen && (
        <RatesManualModal
          isOpen={isManualModalOpen}
          savingManual={savingManual}
          manualRateInput={manualRateInput}
          activeEffectiveRate={activeEffectiveRate}
          onManualRateInputChange={setManualRateInput}
          onClose={() => setIsManualModalOpen(false)}
          onSubmit={handleSaveManual}
        />
      )}
    </div>
  );
}

export default function RatesAdminPage() {
  return (
    <Suspense fallback={null}>
      <RatesAdminPageInner />
    </Suspense>
  );
}
