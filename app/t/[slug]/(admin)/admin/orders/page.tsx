'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import {
  parseEnumParam,
  parsePositiveIntParam,
  useUrlQuerySync,
} from '@/lib/ui/use-url-query-state';
import {
  Search,
  RefreshCw,
  ShoppingCart,
  Clock,
  CheckCircle2,
  PackageCheck,
  FileImage,
  Filter,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  TableMobileSortBar,
  TablePaginationBar,
  TableSelectionBar,
} from '@/components/ui/table';
import {
  downloadRowsCsv,
  parseSortParam,
  pruneSelectedIds,
  toggleAllRowIds,
  toggleRowId,
  toggleSort,
  type SortState,
} from '@/lib/ui/table-helpers';
import { getCurrencySymbol } from '@/lib/utils';
import {
  TENANT_ORDERS_DOM_EVENT,
  type TenantOrderRealtimeEvent,
} from '@/lib/realtime/tenant-orders-channel';
import { ADMIN_STORE_EVENT } from '@/lib/admin/admin-shell-logic';
import { createDebouncedInvoker } from '@/lib/plugins/food-service-shared';
import {
  ORDER_STATUS_META,
  OrdersDesktopTable,
  PAYMENT_STATUS_META,
  formatOrderDate,
  type OrderListItem,
  type OrderSortKey,
} from './orders-table';

const ORDER_STATUS_VALUES = ['ALL', ...Object.keys(ORDER_STATUS_META)] as const;
const PAYMENT_STATUS_VALUES = ['ALL', 'PENDING', 'VERIFIED', 'REJECTED'] as const;

function AdminOrdersPageInner() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get('q') ?? '';

  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [primaryCurrency, setPrimaryCurrency] = useState('USD');
  const [secondaryCurrency, setSecondaryCurrency] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [search, setSearch] = useState(initialQ);
  const [debouncedSearch, setDebouncedSearch] = useState(initialQ.trim());
  const [statusFilter, setStatusFilter] = useState<string>(() =>
    parseEnumParam(searchParams.get('status'), ORDER_STATUS_VALUES, 'ALL')
  );
  const [paymentFilter, setPaymentFilter] = useState<string>(() =>
    parseEnumParam(searchParams.get('payment'), PAYMENT_STATUS_VALUES, 'ALL')
  );
  const [storeFilter, setStoreFilter] = useState(() => searchParams.get('store_id') ?? '');
  const [currentPage, setCurrentPage] = useState(() =>
    parsePositiveIntParam(searchParams.get('page'), 1)
  );
  const [pageSize, setPageSize] = useState(15);
  const [sort, setSort] = useState<SortState<OrderSortKey>>(() =>
    parseSortParam(
      searchParams.get('sort_by'),
      searchParams.get('sort_dir'),
      ['order', 'customer', 'total', 'status', 'date'] as const
    )
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });
  const [metrics, setMetrics] = useState({
    total: 0,
    pendingPayments: 0,
    inProgress: 0,
    delivered: 0,
  });

  const abortRef = useRef<AbortController | null>(null);
  const metricsStoreKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === debouncedSearch) return;
    const timer = setTimeout(() => {
      setDebouncedSearch(trimmed);
      setCurrentPage((prev) => (prev === 1 ? prev : 1));
    }, 300);
    return () => clearTimeout(timer);
  }, [search, debouncedSearch]);

  useUrlQuerySync(
    {
      status: statusFilter,
      payment: paymentFilter,
      q: debouncedSearch,
      page: currentPage,
      sort_by: sort?.key ?? '',
      sort_dir: sort?.dir ?? '',
    },
    { status: 'ALL', payment: 'ALL', q: '', page: 1, sort_by: '', sort_dir: '' }
  );

  const fetchOrders = useCallback(
    async (silent = false) => {
      if (!slug) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      if (silent) setRefreshing(true);
      try {
        const currentStoreKey = storeFilter || '__DEFAULT__';
        const shouldSkipMetrics = !silent && metricsStoreKeyRef.current === currentStoreKey;
        const qs = new URLSearchParams({
          page: String(currentPage),
          limit: String(pageSize),
        });
        if (shouldSkipMetrics) qs.set('skip_metrics', '1');
        if (debouncedSearch) qs.set('q', debouncedSearch);
        if (statusFilter !== 'ALL') qs.set('status', statusFilter);
        if (paymentFilter !== 'ALL') qs.set('payment_status', paymentFilter);
        if (storeFilter) qs.set('store_id', storeFilter);
        if (sort) {
          qs.set('sort_by', sort.key);
          qs.set('sort_dir', sort.dir);
        }

        const res = await fetch(`/api/admin/${slug}/orders?${qs.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) throw new Error(data.error || 'No se pudieron cargar los pedidos');
        const nextOrders: OrderListItem[] = data.orders || [];
        setOrders(nextOrders);
        if (typeof data.primaryCurrency === 'string' && data.primaryCurrency) {
          setPrimaryCurrency(data.primaryCurrency);
        }
        if (typeof data.secondaryCurrency === 'string') {
          setSecondaryCurrency(data.secondaryCurrency);
        } else {
          setSecondaryCurrency('');
        }
        setSelectedIds((prev) => pruneSelectedIds(prev, nextOrders.map((o) => o.id)));
        if (data.pagination) {
          setPagination({
            total: Number(data.pagination.total || 0),
            totalPages: Math.max(1, Number(data.pagination.totalPages || 1)),
          });
        }
        if (data.metrics) {
          metricsStoreKeyRef.current = currentStoreKey;
          setMetrics({
            total: Number(data.metrics.total || 0),
            pendingPayments: Number(data.metrics.pendingPayments || 0),
            inProgress: Number(data.metrics.inProgress || 0),
            delivered: Number(data.metrics.delivered || 0),
          });
        }
      } catch (err) {
        if ((err instanceof DOMException && err.name === 'AbortError') || controller.signal.aborted) {
          return;
        }
        toast.error(err instanceof Error ? err.message : 'Error cargando pedidos');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [slug, currentPage, pageSize, debouncedSearch, statusFilter, paymentFilter, storeFilter, sort]
  );

  const fetchOrdersRef = useRef(fetchOrders);
  useEffect(() => {
    fetchOrdersRef.current = fetchOrders;
  }, [fetchOrders]);

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchOrders(false);
    }, 0);
    return () => {
      clearTimeout(t);
      abortRef.current?.abort();
    };
  }, [fetchOrders]);

  useEffect(() => {
    if (!slug) return;

    const debouncedSilentRefresh = createDebouncedInvoker(() => {
      void fetchOrdersRef.current(true);
    }, 300);

    const handleRealtimeEvent = (ev: Event) => {
      const custom = ev as CustomEvent<{
        slug?: string;
        event?: TenantOrderRealtimeEvent;
      }>;
      if (custom.detail?.slug === slug && custom.detail?.event) {
        debouncedSilentRefresh.trigger();
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        debouncedSilentRefresh.trigger();
      }
    };

    const handleStoreChanged = (ev: Event) => {
      const custom = ev as CustomEvent<{ slug?: string; storeId?: string }>;
      if (custom.detail?.slug === slug.toLowerCase().trim() && custom.detail?.storeId) {
        setCurrentPage(1);
        setStoreFilter(custom.detail.storeId);
      }
    };

    window.addEventListener(TENANT_ORDERS_DOM_EVENT, handleRealtimeEvent);
    window.addEventListener(ADMIN_STORE_EVENT, handleStoreChanged);
    document.addEventListener('visibilitychange', handleVisibility);
    const interval = setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        window.__marketosRealtimeStatus?.[slug] !== 'SUBSCRIBED'
      ) {
        void fetchOrdersRef.current(true);
      }
    }, 60000);

    return () => {
      debouncedSilentRefresh.cancel();
      window.removeEventListener(TENANT_ORDERS_DOM_EVENT, handleRealtimeEvent);
      window.removeEventListener(ADMIN_STORE_EVENT, handleStoreChanged);
      document.removeEventListener('visibilitychange', handleVisibility);
      clearInterval(interval);
    };
  }, [slug]);

  const totalPages = pagination.totalPages;
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const hasSecondaryCurrency = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const secondarySymbol = hasSecondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const paginatedOrders = orders;

  const handleExportCsv = () => {
    const selected = paginatedOrders.filter((o) => selectedIds.has(o.id));
    if (selected.length === 0) return;
    downloadRowsCsv(
      `pedidos-${slug}.csv`,
      [
        'Orden',
        'Cliente',
        'Teléfono',
        'Canal / Pago',
        `Total (${primaryCurrency})`,
        ...(hasSecondaryCurrency ? [`Total (${secondaryCurrency})`] : []),
        'Estado',
        'Pago',
        'Fecha',
      ],
      selected.map((o) => [
        o.order_number,
        o.customer_name,
        o.customer_phone,
        o.payment_method || o.delivery_type,
        Number(o.total_usd || 0).toFixed(2),
        ...(hasSecondaryCurrency ? [o.total_secondary ? Number(o.total_secondary).toFixed(2) : ''] : []),
        ORDER_STATUS_META[o.status]?.label ?? o.status,
        o.payment_status ? PAYMENT_STATUS_META[o.payment_status]?.label ?? o.payment_status : 'Sin pago',
        formatOrderDate(o.created_at),
      ])
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-950 dark:text-white tracking-tight">
            Pedidos y Verificación de Pagos
          </h1>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <Button
            variant="outline"
            onClick={() => fetchOrders(true)}
            disabled={refreshing}
            className="bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 text-slate-900 dark:text-white font-semibold"
          >
            <RefreshCw className={`w-4 h-4 mr-2 ${refreshing ? 'animate-spin' : ''}`} />
            Actualizar
          </Button>
        </div>
      </div>

      {/* KPI Strip (en móvil strip horizontal compacto de 1 fila; en sm+ grilla completa) */}
      <div className="flex overflow-x-auto snap-x gap-2.5 pb-1 sm:pb-0 sm:grid sm:grid-cols-2 lg:grid-cols-4 sm:gap-3.5">
        <button
          type="button"
          onClick={() => {
            setCurrentPage(1);
            setStatusFilter('ALL');
            setPaymentFilter('ALL');
          }}
          className={`shrink-0 min-w-[138px] sm:min-w-0 snap-start p-3 sm:p-4 rounded-2xl border text-left transition-all shadow-sm cursor-pointer ${
            statusFilter === 'ALL' && paymentFilter === 'ALL'
              ? 'bg-emerald-500/10 border-emerald-500/50'
              : 'bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 hover:border-emerald-500/40'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
            <span className="truncate">Total Pedidos</span>
            <ShoppingCart className="w-4 h-4 text-[var(--tenant-primary)] shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-black text-slate-950 dark:text-white mt-1 sm:mt-2">
            {metrics.total}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setCurrentPage(1);
            setPaymentFilter((prev) => (prev === 'PENDING' ? 'ALL' : 'PENDING'));
          }}
          className={`shrink-0 min-w-[148px] sm:min-w-0 snap-start p-3 sm:p-4 rounded-2xl border text-left transition-all shadow-sm cursor-pointer ${
            paymentFilter === 'PENDING'
              ? 'bg-amber-500/10 border-amber-500/50'
              : 'bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 hover:border-amber-500/40'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
            <span className="truncate">Por Verificar</span>
            <Clock className="w-4 h-4 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-black text-slate-950 dark:text-white mt-1 sm:mt-2">
            {metrics.pendingPayments}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setCurrentPage(1);
            setStatusFilter((prev) => (prev === 'IN_PROGRESS' ? 'ALL' : 'IN_PROGRESS'));
          }}
          className={`shrink-0 min-w-[132px] sm:min-w-0 snap-start p-3 sm:p-4 rounded-2xl border text-left transition-all shadow-sm cursor-pointer ${
            statusFilter === 'IN_PROGRESS'
              ? 'bg-sky-500/10 border-sky-500/50'
              : 'bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 hover:border-sky-500/40'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs font-bold uppercase tracking-wider text-sky-800 dark:text-sky-300">
            <span className="truncate">En Curso</span>
            <PackageCheck className="w-4 h-4 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-black text-slate-950 dark:text-white mt-1 sm:mt-2">
            {metrics.inProgress}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setCurrentPage(1);
            setStatusFilter((prev) => (prev === 'DELIVERED' ? 'ALL' : 'DELIVERED'));
          }}
          className={`shrink-0 min-w-[132px] sm:min-w-0 snap-start p-3 sm:p-4 rounded-2xl border text-left transition-all shadow-sm cursor-pointer ${
            statusFilter === 'DELIVERED'
              ? 'bg-emerald-500/10 border-emerald-500/50'
              : 'bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 hover:border-emerald-500/40'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
            <span className="truncate">Entregados</span>
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-black text-slate-950 dark:text-white mt-1 sm:mt-2">
            {metrics.delivered}
          </p>
        </button>
      </div>

      {/* Main Card */}
      <div className="bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-sm">
        {/* Search & Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 min-w-0">
          <div className="flex items-center gap-2 flex-1 w-full lg:max-w-md min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-zinc-400" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
                placeholder="Buscar por orden, cliente, teléfono o referencia..."
                className="pl-9 w-full min-h-11 sm:min-h-0 bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 text-slate-950 dark:text-white text-base sm:text-sm placeholder:text-slate-500"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowMobileFilters((v) => !v)}
              aria-expanded={showMobileFilters}
              aria-label="Mostrar u ocultar filtros"
              className="sm:hidden min-h-11 px-3 rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-xs font-bold text-slate-800 dark:text-zinc-100 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>
                Filtros
                {(statusFilter !== 'ALL' ? 1 : 0) + (paymentFilter !== 'ALL' ? 1 : 0) > 0
                  ? ` (${(statusFilter !== 'ALL' ? 1 : 0) + (paymentFilter !== 'ALL' ? 1 : 0)})`
                  : ''}
              </span>
            </button>
          </div>

          <div
            className={`${
              showMobileFilters ? 'grid' : 'hidden'
            } grid-cols-1 sm:flex sm:flex-wrap sm:items-center gap-2.5 min-w-0`}
          >
            <div className="hidden sm:flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-zinc-300">
              <Filter className="w-3.5 h-3.5" />
              <span>Filtros:</span>
            </div>

            <select
              value={statusFilter}
              onChange={(e) => {
                setCurrentPage(1);
                setStatusFilter(e.target.value);
              }}
              aria-label="Filtrar por estado del pedido"
              className="min-h-11 sm:min-h-0 sm:h-9 w-full sm:w-auto max-w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 px-3 text-base sm:text-sm font-medium text-slate-900 dark:text-zinc-100"
            >
              <option value="ALL">Estado: Todos</option>
              <option value="IN_PROGRESS">En curso (activos)</option>
              <option value="PENDING_PAYMENT_VERIFICATION">Pago por verificar</option>
              <option value="CREATED">Recibido</option>
              <option value="CONFIRMED">Confirmado</option>
              <option value="PREPARING">Preparando</option>
              <option value="READY_FOR_PICKUP">Listo para retirar</option>
              <option value="EN_ROUTE">En camino</option>
              <option value="DELIVERED">Entregado</option>
              <option value="CANCELLED">Cancelado</option>
            </select>

            <select
              value={paymentFilter}
              onChange={(e) => {
                setCurrentPage(1);
                setPaymentFilter(e.target.value);
              }}
              aria-label="Filtrar por estado del pago"
              className="min-h-11 sm:min-h-0 sm:h-9 w-full sm:w-auto max-w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 px-3 text-base sm:text-sm font-medium text-slate-900 dark:text-zinc-100"
            >
              <option value="ALL">Pago: Todos</option>
              <option value="PENDING">Pago Pendiente</option>
              <option value="VERIFIED">Pago Verificado</option>
              <option value="REJECTED">Pago Rechazado</option>
            </select>
          </div>
        </div>

        {/* Loading Skeleton / Empty */}
        {loading ? (
          <div className="space-y-3" aria-busy="true" aria-label="Cargando pedidos">
            <div className="hidden lg:block space-y-2.5">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="h-14 rounded-xl bg-slate-100/80 dark:bg-zinc-900/70 animate-pulse border border-slate-200/60 dark:border-zinc-800/60"
                />
              ))}
            </div>
            <div className="lg:hidden space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="h-28 rounded-xl bg-slate-100/80 dark:bg-zinc-900/70 animate-pulse border border-slate-200/60 dark:border-zinc-800/60"
                />
              ))}
            </div>
          </div>
        ) : orders.length === 0 ? (
          <div className="py-12 text-center rounded-xl border border-dashed border-slate-300 dark:border-zinc-800 space-y-2">
            <ShoppingCart className="w-8 h-8 mx-auto text-slate-400 dark:text-zinc-600" />
            <p className="text-sm font-semibold text-slate-800 dark:text-zinc-200">
              No hay pedidos que coincidan con tu búsqueda
            </p>
            {(search || statusFilter !== 'ALL' || paymentFilter !== 'ALL') && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCurrentPage(1);
                  setSearch('');
                  setDebouncedSearch('');
                  setStatusFilter('ALL');
                  setPaymentFilter('ALL');
                }}
              >
                Limpiar filtros
              </Button>
            )}
          </div>
        ) : (
          <>
            <TableSelectionBar
              selectedCount={selectedIds.size}
              onClear={() => setSelectedIds(new Set())}
              onExportCsv={handleExportCsv}
            />

            <TableMobileSortBar
              options={[
                { value: 'date' as OrderSortKey, label: 'Fecha' },
                { value: 'total' as OrderSortKey, label: 'Total' },
                { value: 'customer' as OrderSortKey, label: 'Cliente' },
                { value: 'order' as OrderSortKey, label: 'N° pedido' },
                { value: 'status' as OrderSortKey, label: 'Estado' },
              ]}
              sort={sort}
              onSort={(key) => {
                setSort((prev) => toggleSort(prev, key));
                setCurrentPage(1);
              }}
            />

            {/* Desktop Table */}
            <OrdersDesktopTable
              slug={slug}
              orders={paginatedOrders}
              primarySymbol={primarySymbol}
              secondarySymbol={secondarySymbol}
              sort={sort}
              onSort={(key) => {
                setSort((prev) => toggleSort(prev, key as OrderSortKey));
                setCurrentPage(1);
              }}
              selectedIds={selectedIds}
              onToggleRow={(id) => setSelectedIds((prev) => toggleRowId(prev, id))}
              onToggleAll={() =>
                setSelectedIds((prev) =>
                  toggleAllRowIds(
                    prev,
                    paginatedOrders.map((o) => o.id)
                  )
                )
              }
              onRowClick={(orderId) => router.push(`/t/${slug}/admin/orders/${orderId}`)}
            />

            {/* Mobile Cards */}
            <div className="lg:hidden space-y-3">
              {paginatedOrders.map((order) => {
                const st = ORDER_STATUS_META[order.status] || {
                  label: order.status,
                  className: 'bg-slate-100 text-slate-800 border-slate-300',
                };
                const paySt = order.payment_status
                  ? PAYMENT_STATUS_META[order.payment_status]
                  : null;

                return (
                  <Link
                    key={order.id}
                    href={`/t/${slug}/admin/orders/${order.id}`}
                    className="block p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 hover:border-[var(--tenant-primary)] transition-colors space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-sm font-black text-[var(--tenant-primary)]">
                          {order.order_number}
                        </p>
                        <p className="text-sm font-bold text-slate-950 dark:text-white">
                          {order.customer_name}
                        </p>
                        <p className="text-xs font-mono text-slate-600 dark:text-zinc-400">
                          {order.customer_phone}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-base font-mono font-black text-slate-950 dark:text-white">
                          {primarySymbol}{parseFloat(order.total_usd).toFixed(2)} {primaryCurrency}
                        </p>
                        {order.discount_primary && parseFloat(String(order.discount_primary)) > 0 && (
                          <p className="text-[11px] font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                            Desc: -{primarySymbol}{parseFloat(String(order.discount_primary)).toFixed(2)}
                          </p>
                        )}
                        {hasSecondaryCurrency && order.total_secondary && parseFloat(order.total_secondary) > 0 && (
                          <p className="text-xs font-mono font-bold text-slate-500 dark:text-zinc-400">
                            {secondarySymbol} {parseFloat(order.total_secondary).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </p>
                        )}
                        <p className="text-[11px] text-slate-600 dark:text-zinc-400">
                          {formatOrderDate(order.created_at)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${st.className}`}
                      >
                        {st.label}
                      </span>
                      {paySt && (
                        <span
                          className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${paySt.className}`}
                        >
                          Pago: {paySt.label}
                        </span>
                      )}
                      {order.payment_proof_url && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20">
                          <FileImage className="w-3 h-3" />
                          Comprobante
                        </span>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>

            {/* Controles de Paginación */}
            <TablePaginationBar
              page={currentPage}
              totalPages={totalPages}
              totalItems={pagination.total}
              pageSize={pageSize}
              onPageChange={(nextPage) => setCurrentPage(nextPage)}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setCurrentPage(1);
              }}
              itemLabel="pedidos"
              isLoading={loading}
            />
          </>
        )}
      </div>
    </div>
  );
}

export default function AdminOrdersPage() {
  return (
    <Suspense fallback={null}>
      <AdminOrdersPageInner />
    </Suspense>
  );
}
