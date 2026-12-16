'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
  parseEnumParam,
  parsePositiveIntParam,
  useUrlQuerySync,
} from '@/lib/ui/use-url-query-state';
import {
  DollarSign,
  AlertCircle,
  Clock,
  Package,
  Layers,
  CheckCircle2,
  FileText,
  Truck,
  ArrowRightLeft,
  RefreshCw,
  Wallet,
  Building2,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { getCurrencySymbol } from '@/lib/utils';
import { parseSortParam, toggleSort, type SortState } from '@/lib/ui/table-helpers';
import { CxpTabsViews, type CxpBillSortKey } from './cxp-tabs-views';
import type {
  AdvanceRow,
  BillRow,
  CompensationRow,
  CxpAgingData,
  CxpBillFilter,
  CxpKpis,
  CxpTab,
  GoodsReceiptRow,
  PaymentAccountItem,
  ProductItem,
  StoreItem,
  SupplierItem,
} from './cxp-types';

export type {
  AdvanceRow,
  BillRow,
  CompensationRow,
  GoodsReceiptRow,
  PaymentAccountItem,
  ProductItem,
  StoreItem,
  SupplierItem,
} from './cxp-types';

const PaymentModal = dynamic(
  () => import('./modals/payment-modal').then((m) => m.PaymentModal),
  { ssr: false }
);
const GoodsReceiptModal = dynamic(
  () => import('./cxp-modals').then((m) => m.GoodsReceiptModal),
  { ssr: false }
);
const AdvanceModal = dynamic(
  () => import('./modals/advance-modal').then((m) => m.AdvanceModal),
  { ssr: false }
);
const CompensationModal = dynamic(
  () => import('./modals/compensation-modal').then((m) => m.CompensationModal),
  { ssr: false }
);
const NewSupplierModal = dynamic(
  () => import('./modals/new-supplier-modal').then((m) => m.NewSupplierModal),
  { ssr: false }
);

interface CxpManagerProps {
  slug: string;
  isPluginActive: boolean;
  isInventoryBatchesActive?: boolean;
  isLocalVenezuela?: boolean;
  staffRole: string;
  suppliers: SupplierItem[];
  paymentAccounts: PaymentAccountItem[];
  stores: StoreItem[];
  products: ProductItem[];
  withholdingConcepts?: Array<{ id: string; name: string; rate_percent: string | number }>;
  primaryCurrency: string;
  secondaryCurrency: string;
  exchangeRate: number;
}

export function CxpManager({
  slug,
  isPluginActive,
  isInventoryBatchesActive = false,
  isLocalVenezuela = false,
  staffRole,
  suppliers: initialSuppliers,
  paymentAccounts: initialAccounts,
  stores,
  products,
  withholdingConcepts,
  primaryCurrency,
  secondaryCurrency,
  exchangeRate,
}: CxpManagerProps) {
  void isPluginActive;
  void staffRole;

  const searchParams = useSearchParams();
  const initialQ = searchParams.get('q') ?? '';
  const [activeTab, setActiveTab] = useState<CxpTab>(() =>
    parseEnumParam(
      searchParams.get('tab'),
      ['BILLS', 'RECEIPTS', 'ADVANCES', 'COMPENSATIONS', 'AGING', 'SUPPLIERS'] as const,
      'BILLS'
    )
  );

  const [bills, setBills] = useState<BillRow[]>([]);
  const [receipts, setReceipts] = useState<GoodsReceiptRow[]>([]);
  const [advances, setAdvances] = useState<AdvanceRow[]>([]);
  const [compensations, setCompensations] = useState<CompensationRow[]>([]);
  const [suppliersList, setSuppliersList] = useState<SupplierItem[]>(initialSuppliers);
  const [paymentAccountsList] = useState<PaymentAccountItem[]>(initialAccounts);
  const [agingData, setAgingData] = useState<CxpAgingData | null>(null);

  const [kpis, setKpis] = useState<CxpKpis>({
    total_payable_primary: 0,
    total_payable_usd: 0,
    overdue_primary: 0,
    overdue_usd: 0,
    paid_month_primary: 0,
    paid_month_usd: 0,
    overdue_count: 0,
    open_advances_primary: 0,
    open_advances_usd: 0,
  });

  const [billFilter, setBillFilter] = useState<CxpBillFilter>(() =>
    parseEnumParam(searchParams.get('status'), ['ALL', 'PENDING', 'OVERDUE', 'PAID'] as const, 'PENDING')
  );
  const [supplierFilter, setSupplierFilter] = useState<string>(() => searchParams.get('supplier') ?? '');
  const [search, setSearch] = useState(initialQ);
  const [debouncedSearch, setDebouncedSearch] = useState(initialQ.trim());
  const [page, setPage] = useState(() => parsePositiveIntParam(searchParams.get('page'), 1));
  const [pageSize, setPageSize] = useState(15);
  const [sort, setSort] = useState<SortState<CxpBillSortKey>>(() =>
    parseSortParam(
      searchParams.get('sort_by'),
      searchParams.get('sort_dir'),
      ['number', 'supplier', 'due', 'total', 'balance', 'status'] as const
    )
  );
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const billsAbortRef = useRef<AbortController | null>(null);

  const [isPaymentOpen, setIsPaymentOpen] = useState(false);
  const [selectedBillForPayment, setSelectedBillForPayment] = useState<BillRow | null>(null);
  const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false);
  const [isAdvanceModalOpen, setIsAdvanceModalOpen] = useState(false);
  const [isCompModalOpen, setIsCompModalOpen] = useState(false);
  const [isSupplierModalOpen, setIsSupplierModalOpen] = useState(false);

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
    {
      tab: activeTab,
      status: billFilter,
      supplier: supplierFilter,
      q: debouncedSearch,
      page,
      sort_by: sort?.key ?? '',
      sort_dir: sort?.dir ?? '',
    },
    { tab: 'BILLS', status: 'PENDING', supplier: '', q: '', page: 1, sort_by: '', sort_dir: '' }
  );

  const loadBills = useCallback(async () => {
    billsAbortRef.current?.abort();
    const controller = new AbortController();
    billsAbortRef.current = controller;
    setIsLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({
        status: billFilter,
        page: String(page),
        pageSize: String(pageSize),
      });
      if (supplierFilter) params.append('supplier_id', supplierFilter);
      if (debouncedSearch) params.append('search', debouncedSearch);
      if (sort) {
        params.append('sort_by', sort.key);
        params.append('sort_dir', sort.dir);
      }

      const res = await fetch(`/api/admin/${slug}/cxp/bills?${params.toString()}`, {
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al cargar facturas de CxP');
      }
      setBills(data.bills || []);
      if (data.kpis) setKpis(data.kpis);
      if (data.pagination) {
        setTotalPages(data.pagination.totalPages || 1);
        setTotalCount(data.pagination.totalCount || 0);
      }
    } catch (err) {
      if ((err instanceof DOMException && err.name === 'AbortError') || controller.signal.aborted) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Error al cargar facturas de CxP';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, [slug, billFilter, supplierFilter, debouncedSearch, page, pageSize, sort]);

  const fetchTabData = useCallback(
    async (
      url: string,
      apply: (data: Record<string, unknown>) => void,
      fallbackMsg: string
    ) => {
      setLoadError(null);
      try {
        const res = await fetch(url);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error || fallbackMsg);
        apply(data);
      } catch (err) {
        const msg = err instanceof Error ? err.message : fallbackMsg;
        setLoadError(msg);
        toast.error(msg);
      }
    },
    []
  );

  const loadReceipts = useCallback(
    () => fetchTabData(`/api/admin/${slug}/cxp/receipts`, (d) => setReceipts((d.receipts as GoodsReceiptRow[]) || []), 'Error al cargar recepciones'),
    [slug, fetchTabData]
  );
  const loadAdvances = useCallback(
    () => fetchTabData(`/api/admin/${slug}/cxp/advances`, (d) => setAdvances((d.advances as AdvanceRow[]) || []), 'Error al cargar anticipos'),
    [slug, fetchTabData]
  );
  const loadCompensations = useCallback(
    () => fetchTabData(`/api/admin/${slug}/cxp/compensations`, (d) => setCompensations((d.compensations as CompensationRow[]) || []), 'Error al cargar compensaciones'),
    [slug, fetchTabData]
  );
  const loadAging = useCallback(
    () => fetchTabData(`/api/admin/${slug}/cxp/aging`, (d) => setAgingData(d as unknown as CxpAgingData), 'Error al cargar libro mayor'),
    [slug, fetchTabData]
  );
  const loadSuppliers = useCallback(
    () => fetchTabData(`/api/admin/${slug}/cxp/suppliers`, (d) => setSuppliersList((d.suppliers as SupplierItem[]) || []), 'Error al cargar proveedores'),
    [slug, fetchTabData]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadBills();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      billsAbortRef.current?.abort();
    };
  }, [loadBills]);

  const reloadActiveTab = useCallback(() => {
    if (activeTab === 'BILLS') void loadBills();
    else if (activeTab === 'RECEIPTS') void loadReceipts();
    else if (activeTab === 'ADVANCES') void loadAdvances();
    else if (activeTab === 'COMPENSATIONS') void loadCompensations();
    else if (activeTab === 'AGING') void loadAging();
    else if (activeTab === 'SUPPLIERS') void loadSuppliers();
  }, [activeTab, loadBills, loadReceipts, loadAdvances, loadCompensations, loadAging, loadSuppliers]);

  useEffect(() => {
    if (activeTab === 'BILLS') return;
    const timer = window.setTimeout(() => {
      reloadActiveTab();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeTab, reloadActiveTab]);

  const currencySymbol = getCurrencySymbol(primaryCurrency);

  const formatPrimary = useCallback(
    (val: number | string) => {
      const num = Number(val) || 0;
      return `${currencySymbol}${num.toLocaleString('es-ES', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
    },
    [currencySymbol]
  );

  const formatSecondary = useCallback(
    (valPrimary: number | string) => {
      if (!secondaryCurrency || secondaryCurrency === primaryCurrency) return '';
      const num = (Number(valPrimary) || 0) * exchangeRate;
      return `${secondaryCurrency} ${num.toLocaleString('es-ES', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
    },
    [exchangeRate, secondaryCurrency, primaryCurrency]
  );

  const handleBillFilterChange = useCallback((next: CxpBillFilter) => {
    setBillFilter(next);
    setPage(1);
  }, []);

  const handleSupplierFilterChange = useCallback((next: string) => {
    setSupplierFilter(next);
    setPage(1);
  }, []);

  const handleSearchChange = useCallback((next: string) => {
    setSearch(next);
  }, []);

  const handlePayBill = useCallback((bill: BillRow) => {
    setSelectedBillForPayment(bill);
    setIsPaymentOpen(true);
  }, []);

  const handleOpenReceiptModal = useCallback(() => setIsReceiptModalOpen(true), []);
  const handleOpenAdvanceModal = useCallback(() => setIsAdvanceModalOpen(true), []);
  const handleOpenCompModal = useCallback(() => setIsCompModalOpen(true), []);
  const handleOpenSupplierModal = useCallback(() => setIsSupplierModalOpen(true), []);

  return (
    <div className="space-y-6">
      {/* 1. Header principal */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-slate-200/60 dark:border-zinc-800/60">
        <div>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
            <Truck className="w-7 h-7 text-indigo-600 dark:text-indigo-400" />
            Cuentas por Pagar & Proveedores
          </h1>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              loadBills();
              loadReceipts();
              loadAdvances();
              loadCompensations();
              loadAging();
              loadSuppliers();
            }}
            disabled={isLoading}
            className="min-h-11 sm:min-h-0 sm:h-9 border-slate-200 dark:border-zinc-800 text-xs font-semibold"
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${isLoading ? 'animate-spin' : ''}`} />
            Actualizar
          </Button>

          <Button
            onClick={handleOpenReceiptModal}
            className="min-h-11 sm:min-h-0 sm:h-9 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-xs flex items-center gap-1.5"
          >
            <Package className="w-4 h-4" />
            + Recibir Mercancía (Kardex)
          </Button>

          <Button
            onClick={handleOpenAdvanceModal}
            className="min-h-11 sm:min-h-0 sm:h-9 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs flex items-center gap-1.5"
          >
            <DollarSign className="w-4 h-4" />
            + Anticipo a Proveedor
          </Button>

          <Button
            onClick={handleOpenSupplierModal}
            variant="outline"
            className="min-h-11 sm:min-h-0 sm:h-9 border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-200 font-bold text-xs shadow-xs flex items-center gap-1.5"
          >
            <Building2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            + Nuevo Proveedor
          </Button>
        </div>
      </div>

      {/* 2. Tarjetas KPI Bimoneda de Pasivos */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Card className="border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xs">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Por Pagar Total
              </span>
              <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                <DollarSign className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2">
              <div className="text-xl sm:text-2xl font-black font-mono text-slate-900 dark:text-white">
                {formatPrimary(kpis.total_payable_primary ?? kpis.total_payable_usd)}
              </div>
              {formatSecondary(kpis.total_payable_primary ?? kpis.total_payable_usd) && (
                <div className="text-[10px] sm:text-xs font-mono text-slate-400 dark:text-zinc-500 mt-0.5">
                  ≈ {formatSecondary(kpis.total_payable_primary ?? kpis.total_payable_usd)}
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
                {formatPrimary(kpis.overdue_primary ?? kpis.overdue_usd)}
              </div>
              <div className="text-[10px] sm:text-xs font-semibold text-rose-600/80 dark:text-rose-400/80 mt-0.5">
                {kpis.overdue_count} facturas vencidas
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border border-emerald-200/80 dark:border-emerald-900/40 bg-emerald-50/30 dark:bg-emerald-950/20 shadow-xs">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                <Wallet className="w-3.5 h-3.5" />
                Anticipos a Favor
              </span>
              <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 flex items-center justify-center text-emerald-600 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2">
              <div className="text-xl sm:text-2xl font-black font-mono text-emerald-700 dark:text-emerald-300">
                {formatPrimary(kpis.open_advances_primary ?? kpis.open_advances_usd)}
              </div>
              <div className="text-[10px] sm:text-xs font-medium text-emerald-600/80 dark:text-emerald-400/80 mt-0.5">
                Dinero entregado a proveedores
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border border-sky-200/80 dark:border-sky-900/40 bg-sky-50/30 dark:bg-sky-950/20 shadow-xs">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5" />
                Liquidado en el Mes
              </span>
              <div className="w-8 h-8 rounded-lg bg-sky-100 dark:bg-sky-900/50 flex items-center justify-center text-sky-600 dark:text-sky-300">
                <Building2 className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2">
              <div className="text-xl sm:text-2xl font-black font-mono text-sky-700 dark:text-sky-300">
                {formatPrimary(kpis.paid_month_primary ?? kpis.paid_month_usd)}
              </div>
              {formatSecondary(kpis.paid_month_primary ?? kpis.paid_month_usd) && (
                <div className="text-[10px] sm:text-xs font-medium text-sky-600/80 dark:text-sky-400/80 mt-0.5">
                  ≈ {formatSecondary(kpis.paid_month_primary ?? kpis.paid_month_usd)}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 3. Navegación: Combobox en Móvil y Tabs en Desktop */}
      <div className="bg-white dark:bg-zinc-900 p-2 sm:p-3 rounded-2xl border border-slate-200/80 dark:border-zinc-800 shadow-xs">
        <div className="block sm:hidden w-full">
          <select
            value={activeTab}
            onChange={(e) => setActiveTab(e.target.value as CxpTab)}
            className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-base sm:text-xs font-bold text-slate-800 dark:text-zinc-100 shadow-xs"
          >
            <option value="BILLS">📄 Facturas & Deudas ({totalCount})</option>
            <option value="RECEIPTS">📦 Recepción de Mercancía (Kardex)</option>
            <option value="ADVANCES">💵 Anticipos a Proveedores</option>
            <option value="COMPENSATIONS">🔄 Cruces entre Proveedores</option>
            <option value="AGING">📊 Libro Mayor / Aging Mensual (Excel)</option>
            <option value="SUPPLIERS">🏢 Proveedores & Billeteras</option>
          </select>
        </div>

        <div className="hidden sm:flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0 scrollbar-none">
          <button
            type="button"
            onClick={() => setActiveTab('BILLS')}
            className={`px-3 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap min-h-11 sm:min-h-[38px] flex items-center gap-1.5 ${
              activeTab === 'BILLS'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            Facturas & Deudas ({totalCount})
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('RECEIPTS')}
            className={`px-3 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap min-h-11 sm:min-h-[38px] flex items-center gap-1.5 ${
              activeTab === 'RECEIPTS'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            Recepción Mercancía
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('ADVANCES')}
            className={`px-3 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap min-h-11 sm:min-h-[38px] flex items-center gap-1.5 ${
              activeTab === 'ADVANCES'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'
            }`}
          >
            <DollarSign className="w-3.5 h-3.5" />
            Anticipos Proveedores
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('COMPENSATIONS')}
            className={`px-3 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap min-h-11 sm:min-h-[38px] flex items-center gap-1.5 ${
              activeTab === 'COMPENSATIONS'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'
            }`}
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            Cruces Proveedores
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('AGING')}
            className={`px-3 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap min-h-11 sm:min-h-[38px] flex items-center gap-1.5 ${
              activeTab === 'AGING'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Libro Mayor (Excel)
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('SUPPLIERS')}
            className={`px-3 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap min-h-11 sm:min-h-[38px] flex items-center gap-1.5 ${
              activeTab === 'SUPPLIERS'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            Proveedores & Billeteras
          </button>
        </div>
      </div>

      {/* 4. Banner de error recuperable */}
      {loadError && (
        <div className="p-4 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={reloadActiveTab}
            className="min-h-11 sm:min-h-9 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs gap-1.5 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Reintentar
          </Button>
        </div>
      )}

      {/* 5. Contenido principal por pestaña */}
      <CxpTabsViews
        activeTab={activeTab}
        bills={bills}
        receipts={receipts}
        advances={advances}
        compensations={compensations}
        suppliersList={suppliersList}
        agingData={agingData}
        billFilter={billFilter}
        supplierFilter={supplierFilter}
        search={search}
        page={page}
        pageSize={pageSize}
        totalPages={totalPages}
        totalCount={totalCount}
        isLoading={isLoading}
        sort={sort}
        onSort={(key) => {
          setSort((prev) => toggleSort(prev, key));
          setPage(1);
        }}
        currencySymbol={currencySymbol}
        formatPrimary={formatPrimary}
        formatSecondary={formatSecondary}
        onBillFilterChange={handleBillFilterChange}
        onSupplierFilterChange={handleSupplierFilterChange}
        onSearchChange={handleSearchChange}
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setPageSize(next);
          setPage(1);
        }}
        onPayBill={handlePayBill}
        onOpenReceiptModal={handleOpenReceiptModal}
        onOpenAdvanceModal={handleOpenAdvanceModal}
        onOpenCompModal={handleOpenCompModal}
        onOpenSupplierModal={handleOpenSupplierModal}
      />

      {/* Modales cargados bajo demanda */}
      {isPaymentOpen && selectedBillForPayment && (
        <PaymentModal
          slug={slug}
          bill={selectedBillForPayment}
          paymentAccounts={paymentAccountsList}
          withholdingConcepts={withholdingConcepts}
          exchangeRate={exchangeRate}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          currencySymbol={currencySymbol}
          onClose={() => {
            setIsPaymentOpen(false);
            setSelectedBillForPayment(null);
          }}
          onSuccess={() => {
            setIsPaymentOpen(false);
            setSelectedBillForPayment(null);
            loadBills();
          }}
        />
      )}

      {isReceiptModalOpen && (
        <GoodsReceiptModal
          slug={slug}
          suppliers={suppliersList}
          products={products}
          stores={stores}
          isInventoryBatchesActive={isInventoryBatchesActive}
          primaryCurrency={primaryCurrency}
          currencySymbol={currencySymbol}
          onClose={() => setIsReceiptModalOpen(false)}
          onSuccess={() => {
            setIsReceiptModalOpen(false);
            loadReceipts();
            loadBills();
          }}
        />
      )}

      {isAdvanceModalOpen && (
        <AdvanceModal
          slug={slug}
          suppliers={suppliersList}
          paymentAccounts={paymentAccountsList}
          exchangeRate={exchangeRate}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          currencySymbol={currencySymbol}
          onClose={() => setIsAdvanceModalOpen(false)}
          onSuccess={() => {
            setIsAdvanceModalOpen(false);
            loadAdvances();
            loadBills();
          }}
        />
      )}

      {isCompModalOpen && (
        <CompensationModal
          slug={slug}
          suppliers={suppliersList}
          bills={bills}
          primaryCurrency={primaryCurrency}
          currencySymbol={currencySymbol}
          onClose={() => setIsCompModalOpen(false)}
          onSuccess={() => {
            setIsCompModalOpen(false);
            loadCompensations();
            loadBills();
          }}
        />
      )}

      {isSupplierModalOpen && (
        <NewSupplierModal
          slug={slug}
          isLocalVenezuela={isLocalVenezuela}
          onClose={() => setIsSupplierModalOpen(false)}
          onSuccess={() => {
            setIsSupplierModalOpen(false);
            loadSuppliers();
          }}
        />
      )}
    </div>
  );
}
