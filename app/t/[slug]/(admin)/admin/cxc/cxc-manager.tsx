'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
  parseEnumParam,
  parsePositiveIntParam,
  useUrlQuerySync,
} from '@/lib/ui/use-url-query-state';
import {
  Receipt,
  Search,
  Plus,
  DollarSign,
  AlertCircle,
  Clock,
  Package,
  Layers,
  RefreshCw,
  Lock,
  Percent,
} from 'lucide-react';
import { toast } from 'sonner';
import { getBnplLabel, getCurrencySymbol } from '@/lib/utils';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { parseSortParam, toggleSort, type SortState } from '@/lib/ui/table-helpers';
import { CxcAccountsList, type CxcSortKey } from './cxc-accounts-list';
import type {
  CxcAccountRow,
  CxcFilterTab,
  CxcKpis,
  CxcPluginConfig,
  StaffSeller,
} from './cxc-types';

export type { CxcAccountRow } from './cxc-types';

const PaymentModal = dynamic(
  () => import('./modals/payment-modal').then((m) => m.PaymentModal),
  { ssr: false }
);
const NewAccountModal = dynamic(
  () => import('./modals/new-account-modal').then((m) => m.NewAccountModal),
  { ssr: false }
);
const AccountDetailModal = dynamic(
  () => import('./cxc-modals').then((m) => m.AccountDetailModal),
  { ssr: false }
);

export function CxcManager({
  slug,
  isPluginActive,
  isLocalVenezuela = false,
  staffRole,
  sellers,
  businessName = 'Nuestro comercio',
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  exchangeRate = 1.0,
  pluginConfig,
}: {
  slug: string;
  isPluginActive: boolean;
  isLocalVenezuela?: boolean;
  staffRole: string;
  sellers: StaffSeller[];
  businessName?: string;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  exchangeRate?: number;
  pluginConfig: CxcPluginConfig;
}) {
  void isPluginActive;
  const bnplLabel = getBnplLabel(isLocalVenezuela);

  const [accounts, setAccounts] = useState<CxcAccountRow[]>([]);
  const [kpis, setKpis] = useState<CxcKpis>({
    total_receivable_usd: 0,
    overdue_amount_usd: 0,
    layaways_in_custody_count: 0,
    layaways_in_custody_balance_usd: 0,
    cashea_pending_usd: 0,
    month_collected_usd: 0,
  });
  const searchParams = useSearchParams();
  const initialQ = searchParams.get('q') ?? '';
  const [activeTab, setActiveTab] = useState<CxcFilterTab>(() =>
    parseEnumParam(searchParams.get('tab'), ['ALL', 'LAYAWAY', 'BNPL_FINANCING', 'OVERDUE'] as const, 'ALL')
  );
  const [search, setSearch] = useState(initialQ);
  const [debouncedSearch, setDebouncedSearch] = useState(initialQ.trim());
  const [statusFilter] = useState<'ALL' | 'CURRENT' | 'OVERDUE' | 'SETTLED'>('ALL');
  const [page, setPage] = useState(() => parsePositiveIntParam(searchParams.get('page'), 1));
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState<SortState<CxcSortKey>>(() =>
    parseSortParam(
      searchParams.get('sort_by'),
      searchParams.get('sort_dir'),
      ['account', 'customer', 'type', 'original', 'paid', 'balance', 'progress', 'due'] as const
    )
  );
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [paymentAccount, setPaymentAccount] = useState<CxcAccountRow | null>(null);
  const [detailAccountId, setDetailAccountId] = useState<string | null>(null);
  const [isNewAccountOpen, setIsNewAccountOpen] = useState(false);

  const handleTabChange = (nextTab: CxcFilterTab) => {
    setActiveTab(nextTab);
    setPage(1);
  };

  const handleSearchChange = (nextSearch: string) => {
    setSearch(nextSearch);
  };

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === debouncedSearch) return;
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
      setPage((prev) => (prev === 1 ? prev : 1));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search, debouncedSearch]);

  useUrlQuerySync(
    { tab: activeTab, q: debouncedSearch, page, sort_by: sort?.key ?? '', sort_dir: sort?.dir ?? '' },
    { tab: 'ALL', q: '', page: 1, sort_by: '', sort_dir: '' }
  );

  const loadAccounts = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setIsLoading(true);
    setLoadError(null);
    try {
      const sp = new URLSearchParams();
      if (debouncedSearch) sp.set('search', debouncedSearch);
      sp.set('page', String(page));
      sp.set('pageSize', String(pageSize));
      if (sort) {
        sp.set('sort_by', sort.key);
        sp.set('sort_dir', sort.dir);
      }

      if (activeTab === 'LAYAWAY') {
        sp.set('account_type', 'LAYAWAY');
      } else if (activeTab === 'BNPL_FINANCING') {
        sp.set('account_type', 'BNPL_FINANCING');
      } else if (activeTab === 'OVERDUE') {
        sp.set('status', 'OVERDUE');
      } else if (statusFilter !== 'ALL') {
        sp.set('status', statusFilter);
      }

      const res = await fetch(`/api/admin/${slug}/cxc/accounts?${sp.toString()}`, {
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'No se pudieron cargar las cuentas por cobrar');
      }
      setAccounts(data.accounts || []);
      if (data.kpis) setKpis(data.kpis);
      setTotalCount(data.total || 0);
      setTotalPages(data.totalPages || 1);
    } catch (err) {
      if ((err instanceof DOMException && err.name === 'AbortError') || controller.signal.aborted) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Error de conexión al cargar cuentas por cobrar';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, [slug, debouncedSearch, activeTab, statusFilter, page, pageSize, sort]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAccounts();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadAccounts]);

  const currencySymbol = useMemo(() => getCurrencySymbol(primaryCurrency), [primaryCurrency]);
  const secondarySymbol = useMemo(
    () => (secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : ''),
    [secondaryCurrency]
  );

  const formatUSD = useCallback(
    (val: number | string) => {
      const num = Number(val) || 0;
      return `${currencySymbol}${num.toLocaleString('es-ES', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
    },
    [currencySymbol]
  );

  const formatBs = useCallback(
    (valPrimary: number | string) => {
      if (!secondaryCurrency || secondaryCurrency === primaryCurrency) return '';
      const num = (Number(valPrimary) || 0) * (exchangeRate || 1.0);
      return `${secondarySymbol} ${num.toLocaleString('es-ES', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
    },
    [exchangeRate, secondarySymbol, secondaryCurrency, primaryCurrency]
  );

  const handleOpenDetail = useCallback((accountId: string) => {
    setDetailAccountId(accountId);
  }, []);

  const handleOpenPayment = useCallback((account: CxcAccountRow) => {
    setPaymentAccount(account);
  }, []);

  return (
    <div className="space-y-6">
      {/* 1. Header principal */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-slate-200/60 dark:border-zinc-800/60">
        <div>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
            <Receipt className="w-7 h-7 text-blue-600 dark:text-blue-400" />
            Cuentas por Cobrar & Cartera
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={loadAccounts}
            disabled={isLoading}
            className="min-h-11 sm:min-h-0 sm:h-9 border-slate-200 dark:border-zinc-800 text-xs font-semibold"
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${isLoading ? 'animate-spin' : ''}`} />
            Actualizar
          </Button>

          <Button
            onClick={() => setIsNewAccountOpen(true)}
            className="min-h-11 sm:min-h-0 sm:h-9 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Nueva Cuenta / Apartado
          </Button>
        </div>
      </div>

      {/* 2. Tarjetas KPI de Cartera */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Card className="border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xs">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Por Cobrar Total
              </span>
              <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/50 flex items-center justify-center text-blue-600 dark:text-blue-400">
                <DollarSign className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2">
              <div className="text-xl sm:text-2xl font-black font-mono text-slate-900 dark:text-white">
                {formatUSD(kpis.total_receivable_usd)}
              </div>
              {secondaryCurrency && secondaryCurrency !== primaryCurrency && (
                <div className="text-[10px] sm:text-xs font-mono text-stone-700 dark:text-zinc-300 font-semibold mt-0.5">
                  ≈ {formatBs(kpis.total_receivable_usd)}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="border border-rose-200/80 dark:border-rose-900/40 bg-rose-50/30 dark:bg-rose-950/20 shadow-xs">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" />
                Vencido / Exigible
              </span>
              <div className="w-8 h-8 rounded-lg bg-rose-100 dark:bg-rose-900/50 flex items-center justify-center text-rose-600 dark:text-rose-300">
                <Clock className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2">
              <div className="text-xl sm:text-2xl font-black font-mono text-rose-700 dark:text-rose-300">
                {formatUSD(kpis.overdue_amount_usd)}
              </div>
              <div className="text-[10px] sm:text-xs font-semibold text-rose-600/80 dark:text-rose-400/80 mt-0.5">
                Prioridad de cobranza
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border border-purple-200/80 dark:border-purple-900/40 bg-purple-50/30 dark:bg-purple-950/20 shadow-xs">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-purple-700 dark:text-purple-400 flex items-center gap-1">
                <Lock className="w-3.5 h-3.5" />
                Apartados Custodia
              </span>
              <div className="w-8 h-8 rounded-lg bg-purple-100 dark:bg-purple-900/50 flex items-center justify-center text-purple-600 dark:text-purple-300">
                <Package className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2">
              <div className="text-xl sm:text-2xl font-black font-mono text-purple-700 dark:text-purple-300">
                {kpis.layaways_in_custody_count}{' '}
                <span className="text-sm font-medium font-sans text-purple-600/80">apartados</span>
              </div>
              <div className="text-[10px] sm:text-xs font-mono text-purple-600/80 dark:text-purple-400/80 mt-0.5">
                Saldo: {formatUSD(kpis.layaways_in_custody_balance_usd)}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border border-sky-200/80 dark:border-sky-900/40 bg-sky-50/30 dark:bg-sky-950/20 shadow-xs">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5" />
                {bnplLabel} por Liquidar
              </span>
              <div className="w-8 h-8 rounded-lg bg-sky-100 dark:bg-sky-900/50 flex items-center justify-center text-sky-600 dark:text-sky-300">
                <Percent className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2">
              <div className="text-xl sm:text-2xl font-black font-mono text-sky-700 dark:text-sky-300">
                {formatUSD(kpis.cashea_pending_usd)}
              </div>
              <div className="text-[10px] sm:text-xs font-medium text-sky-600/80 dark:text-sky-400/80 mt-0.5">
                Cobrado en mes: {formatUSD(kpis.month_collected_usd)}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 3. Filtros: COMBOBOX en Móvil y Pestañas en Desktop */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white dark:bg-zinc-900 p-2 sm:p-3 rounded-2xl border border-slate-200/80 dark:border-zinc-800 shadow-xs">
        <div className="block sm:hidden w-full">
          <select
            value={activeTab}
            onChange={(e) => handleTabChange(e.target.value as CxcFilterTab)}
            aria-label="Filtrar cartera por modalidad"
            className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-base sm:text-xs font-bold text-slate-800 dark:text-zinc-100 shadow-xs"
          >
            <option value="ALL">📁 Todos los Créditos ({totalCount})</option>
            <option value="LAYAWAY">🔒 Sistema de Apartado (En Custodia)</option>
            <option value="BNPL_FINANCING">⚡ {bnplLabel} (Financiamiento 3 Cuotas)</option>
            <option value="OVERDUE">⚠️ Morosos / Vencidos</option>
          </select>
        </div>

        <div className="hidden sm:flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0 scrollbar-none">
          <button
            type="button"
            onClick={() => handleTabChange('ALL')}
            className={`px-3 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap min-h-11 sm:min-h-[38px] ${
              activeTab === 'ALL'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'
            }`}
          >
            Todos ({totalCount})
          </button>

          <button
            type="button"
            onClick={() => handleTabChange('LAYAWAY')}
            className={`px-3 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap min-h-11 sm:min-h-[38px] flex items-center gap-1.5 ${
              activeTab === 'LAYAWAY'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            Apartados
          </button>

          <button
            type="button"
            onClick={() => handleTabChange('BNPL_FINANCING')}
            className={`px-3 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap min-h-11 sm:min-h-[38px] flex items-center gap-1.5 ${
              activeTab === 'BNPL_FINANCING'
                ? 'bg-sky-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            {bnplLabel} / Cuotas
          </button>

          <button
            type="button"
            onClick={() => handleTabChange('OVERDUE')}
            className={`px-3 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap min-h-11 sm:min-h-[38px] flex items-center gap-1.5 ${
              activeTab === 'OVERDUE'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'
            }`}
          >
            <AlertCircle className={`w-3.5 h-3.5 ${activeTab === 'OVERDUE' ? 'text-white' : 'text-rose-500'}`} />
            Morosos
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <Input
            aria-label="Buscar cliente, cédula o cuenta"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Buscar cliente, cédula o cuenta..."
            className="pl-9 min-h-11 sm:min-h-0 sm:h-10 sm:text-xs bg-slate-50/50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800"
          />
        </div>
      </div>

      {/* 4. Lista de Cuentas */}
      {isLoading ? (
        <div className="space-y-3 animate-pulse" aria-busy="true" aria-label="Cargando cuentas por cobrar">
          {[1, 2, 3, 4].map((idx) => (
            <div key={idx} className="h-20 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 p-4 flex items-center justify-between gap-4">
              <div className="space-y-2 flex-1">
                <div className="h-4 w-44 rounded bg-slate-200 dark:bg-zinc-800" />
                <div className="h-3 w-32 rounded bg-slate-100 dark:bg-zinc-900" />
              </div>
              <div className="h-7 w-24 rounded-lg bg-slate-200 dark:bg-zinc-800" />
            </div>
          ))}
        </div>
      ) : loadError ? (
        <div className="p-8 text-center bg-white dark:bg-zinc-900 rounded-2xl border border-rose-200 dark:border-rose-900/50 space-y-3">
          <AlertCircle className="w-10 h-10 mx-auto text-rose-500" />
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              No se pudieron cargar las cuentas por cobrar
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 max-w-md mx-auto">
              {loadError}
            </p>
          </div>
          <Button
            type="button"
            onClick={() => void loadAccounts()}
            className="min-h-11 sm:min-h-9 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Reintentar
          </Button>
        </div>
      ) : accounts.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200/80 dark:border-zinc-800">
          <Receipt className="w-10 h-10 mx-auto text-slate-300 dark:text-zinc-600 mb-3" />
          <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-200">
            No se encontraron cuentas por cobrar
          </h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 max-w-sm mx-auto">
            {search
              ? 'No hay registros que coincidan con la búsqueda.'
              : `Registra un crédito directo, un sistema de apartado o un plan ${bnplLabel} con el botón superior.`}
          </p>
        </div>
      ) : (
        <CxcAccountsList
          accounts={accounts}
          businessName={businessName}
          primaryCurrency={primaryCurrency}
          bnplLabel={bnplLabel}
          page={page}
          pageSize={pageSize}
          totalCount={totalCount}
          totalPages={totalPages}
          isLoading={isLoading}
          sort={sort}
          onSort={(key) => {
            setSort((prev) => toggleSort(prev, key));
            setPage(1);
          }}
          formatUSD={formatUSD}
          formatBs={formatBs}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          onOpenDetail={handleOpenDetail}
          onOpenPayment={handleOpenPayment}
        />
      )}

      {/* Modales cargados bajo demanda */}
      {paymentAccount && (
        <PaymentModal
          slug={slug}
          businessName={businessName}
          account={paymentAccount}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          exchangeRate={exchangeRate}
          isLocalVenezuela={isLocalVenezuela}
          onClose={() => setPaymentAccount(null)}
          onSuccess={() => {
            setPaymentAccount(null);
            loadAccounts();
          }}
        />
      )}

      {isNewAccountOpen && (
        <NewAccountModal
          slug={slug}
          sellers={sellers}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          exchangeRate={exchangeRate}
          isLocalVenezuela={isLocalVenezuela}
          pluginConfig={pluginConfig}
          onClose={() => setIsNewAccountOpen(false)}
          onSuccess={() => {
            setIsNewAccountOpen(false);
            loadAccounts();
          }}
        />
      )}

      {detailAccountId && (
        <AccountDetailModal
          slug={slug}
          accountId={detailAccountId}
          primaryCurrency={primaryCurrency}
          exchangeRate={exchangeRate}
          isLocalVenezuela={isLocalVenezuela}
          staffRole={staffRole}
          onClose={() => setDetailAccountId(null)}
          onUpdated={loadAccounts}
        />
      )}
    </div>
  );
}
