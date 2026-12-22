'use client';

import {
  Suspense,
  useState,
  useEffect,
  useRef,
  useCallback,
  useDeferredValue,
} from 'react';
import dynamic from 'next/dynamic';
<<<<<<< ours
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import {
  parseEnumParam,
  parsePositiveIntParam,
  useUrlQuerySync,
} from '@/lib/ui/use-url-query-state';
import {
  parseSortParam,
  toggleSort,
  type SortState,
} from '@/lib/ui/table-helpers';
import { RefreshCw, ExternalLink, Store } from 'lucide-react';
import { getCurrencySymbol, getRateLabel } from '@/lib/utils';
import { toast } from 'sonner';
import {
  ADMIN_STORE_EVENT,
  writeClientAdminStoreCookie,
} from '@/lib/admin/admin-shell-logic';
import {
  downloadInventoryTemplateCsv,
  parseInventoryCsvText,
} from './inventory-bulk-modals';
import {
=======
import { useParams, useSearchParams } from 'next/navigation';
import {
  parseEnumParam,
  parsePositiveIntParam,
  useUrlQuerySync,
} from '@/lib/ui/use-url-query-state';
import {
  parseSortParam,
  toggleSort,
  type SortState,
} from '@/lib/ui/table-helpers';
import { InventoryPageHeader } from './inventory-page-header';
import { getCurrencySymbol } from '@/lib/utils';
import { toast } from 'sonner';
import { ADMIN_STORE_EVENT } from '@/lib/admin/admin-shell-logic';
import {
  downloadInventoryTemplateCsv,
  parseInventoryCsvText,
} from './inventory-bulk-modals';
import {
>>>>>>> theirs
  InventoryCatalogControls,
  InventoryPagination,
  InventoryProductList,
  type InvSortKey,
} from './inventory-product-list';
import type { UpdatedStockBalance } from './inventory-stock-ops-modal';
import type {
  BranchStoreItem,
  FoodServiceInventoryData,
  Product,
  TenantPlanInfo,
} from './inventory-types';

export type { Product } from './inventory-types';

const InventoryProductFormModal = dynamic(
  () => import('./inventory-product-form-modal').then((m) => m.InventoryProductFormModal),
  { ssr: false }
);
const InventoryImportModal = dynamic(
  () => import('./inventory-bulk-modals').then((m) => m.InventoryImportModal),
  { ssr: false }
);
const InventoryDeleteModal = dynamic(
  () => import('./inventory-bulk-modals').then((m) => m.InventoryDeleteModal),
  { ssr: false }
);
const InventoryStockOpsModal = dynamic(
  () => import('./inventory-stock-ops-modal').then((m) => m.InventoryStockOpsModal),
  { ssr: false }
);
<<<<<<< ours
=======
const ShrinkageApprovalsModal = dynamic(
  () => import('./shrinkage-approvals-modal').then((m) => m.ShrinkageApprovalsModal),
  { ssr: false }
);
>>>>>>> theirs

interface InventoryApiResponse {
  error?: string;
  products?: Product[];
  stores?: BranchStoreItem[];
  activeStoreId?: string;
  canSwitchStore?: boolean;
  settings?: {
    primary_currency?: string;
    secondary_currency?: string | null;
    exchange_rate?: number | string;
  };
  plan?: {
    plan_name?: string;
    max_products?: number | string;
  };
  foodService?: FoodServiceInventoryData;
  isInventoryBatchesActive?: boolean;
  catalogSummary?: {
    active_count?: number;
    archived_count?: number;
    categories?: Array<{ id: string; name: string; count: number }>;
  } | null;
  pagination?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
  };
}

function InventoryPageInner() {
  const params = useParams() as { slug: string };
  const slug = params?.slug;
  const searchParams = useSearchParams();
  const initialQ = searchParams.get('q') ?? '';

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [exchangeRate, setExchangeRate] = useState<number>(0);
  const [primaryCurrency, setPrimaryCurrency] = useState<string>('USD');
  const [secondaryCurrency, setSecondaryCurrency] = useState<string | null>(null);
  const [stores, setStores] = useState<BranchStoreItem[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string>('');
  const [canSwitchStore, setCanSwitchStore] = useState<boolean>(false);
  const [planInfo, setPlanInfo] = useState<TenantPlanInfo>({
    plan_name: 'PRO COMERCIAL',
    max_products: 300,
  });

  const [currentPage, setCurrentPage] = useState<number>(() =>
    parsePositiveIntParam(searchParams.get('page'), 1)
  );
  const [pageSize, setPageSize] = useState<number>(15);
  const [serverTotalItems, setServerTotalItems] = useState(0);
  const [serverTotalPages, setServerTotalPages] = useState(1);
  const [summaryCounts, setSummaryCounts] = useState({ activeCount: 0, archivedCount: 0 });
  const [serverCategories, setServerCategories] = useState<
    Array<{ id: string; name: string; count: number }>
  >([]);

  const [searchQuery, setSearchQuery] = useState(initialQ);
  const [debouncedSearch, setDebouncedSearch] = useState(initialQ.trim());
  const deferredSearch = useDeferredValue(searchQuery);
  const [selectedCategory, setSelectedCategory] = useState<string>(
    () => searchParams.get('category') || 'all'
  );
  const [viewMode, setViewMode] = useState<'list' | 'grid'>(() =>
    parseEnumParam(searchParams.get('view'), ['list', 'grid'] as const, 'list')
  );
  const [activeTab, setActiveTab] = useState<'active' | 'archived'>(() =>
    parseEnumParam(searchParams.get('tab'), ['active', 'archived'] as const, 'active')
  );
  const [stockFilter, setStockFilter] = useState<'all' | 'low_stock'>(() =>
    parseEnumParam(searchParams.get('filter'), ['all', 'low_stock'] as const, 'all')
  );
  const [sort, setSort] = useState<SortState<InvSortKey>>(() =>
    parseSortParam(
      searchParams.get('sort_by'),
      searchParams.get('sort_dir'),
      ['name', 'category', 'price', 'stock', 'status'] as const
    )
  );

  const selectedStoreIdRef = useRef('');
  useEffect(() => {
    selectedStoreIdRef.current = selectedStoreId;
  }, [selectedStoreId]);
  const productsRef = useRef<Product[]>([]);
  useEffect(() => {
    productsRef.current = products;
  }, [products]);
  const sortRef = useRef<SortState<InvSortKey>>(sort);
  useEffect(() => {
    sortRef.current = sort;
  }, [sort]);
  const metaLoadedRef = useRef(false);
  const fetchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed === debouncedSearch) return;
    const timer = setTimeout(() => {
      setDebouncedSearch(trimmed);
      setCurrentPage((prev) => (prev === 1 ? prev : 1));
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, debouncedSearch]);

  useUrlQuerySync(
    {
      tab: activeTab,
      filter: stockFilter,
      category: selectedCategory,
      view: viewMode,
      q: deferredSearch.trim(),
      page: currentPage,
      sort_by: sort?.key ?? '',
      sort_dir: sort?.dir ?? '',
    },
    { tab: 'active', filter: 'all', category: 'all', view: 'list', q: '', page: 1, sort_by: '', sort_dir: '' }
  );

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [initialModalSku, setInitialModalSku] = useState('');

  const [foodServiceData, setFoodServiceData] = useState<FoodServiceInventoryData>({
    isActive: false,
    config: { stock_control_mode: 'SIMPLE' },
    modifierGroups: [],
    rawMaterials: [],
    recipes: [],
  });

  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importRows, setImportRows] = useState<Array<Record<string, unknown>>>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [deletingProduct, setDeletingProduct] = useState<Product | null>(null);
  const [stockOpsProduct, setStockOpsProduct] = useState<Product | null>(null);
  const [isInventoryBatchesActive, setIsInventoryBatchesActive] = useState(false);
<<<<<<< ours
=======
  const [pendingShrinkagesCount, setPendingShrinkagesCount] = useState(0);
  const [isShrinkagesModalOpen, setIsShrinkagesModalOpen] = useState(false);
>>>>>>> theirs

  const applyInventoryResponse = useCallback((data: InventoryApiResponse) => {
    setProducts(data.products || []);
    if (data.pagination) {
      setServerTotalItems(Number(data.pagination.total ?? data.products?.length ?? 0));
      setServerTotalPages(Math.max(1, Number(data.pagination.totalPages ?? 1)));
    }
    if (data.catalogSummary) {
      setSummaryCounts({
        activeCount: Number(data.catalogSummary.active_count ?? 0),
        archivedCount: Number(data.catalogSummary.archived_count ?? 0),
      });
      if (Array.isArray(data.catalogSummary.categories)) {
        setServerCategories(data.catalogSummary.categories);
      }
      metaLoadedRef.current = true;
    }
    if (Array.isArray(data.stores)) setStores(data.stores);
    if (data.activeStoreId) setSelectedStoreId(data.activeStoreId);
    if (typeof data.canSwitchStore === 'boolean') setCanSwitchStore(data.canSwitchStore);
    if (data.settings?.primary_currency) setPrimaryCurrency(data.settings.primary_currency);
    if (data.settings && 'secondary_currency' in data.settings) {
      setSecondaryCurrency(data.settings.secondary_currency || null);
    }
    if (data.settings?.exchange_rate) {
      setExchangeRate(Number(data.settings.exchange_rate) || 0);
    }
    if (data.plan) {
      setPlanInfo({
        plan_name: data.plan.plan_name || 'PRO COMERCIAL',
        max_products: Number(data.plan.max_products) || 300,
      });
    }
    if (data.foodService) setFoodServiceData(data.foodService);
    if (typeof data.isInventoryBatchesActive === 'boolean') {
      setIsInventoryBatchesActive(data.isInventoryBatchesActive);
    }
  }, []);

  const buildProductsQueryString = useCallback(
    (overrideStoreId?: string, includeMeta = false) => {
      const qs = new URLSearchParams({
        page: String(currentPage),
        limit: String(pageSize),
        deleted_only: activeTab === 'archived' ? 'true' : 'false',
      });
      const targetStore = overrideStoreId ?? selectedStoreIdRef.current;
      if (targetStore) qs.set('store_id', targetStore);
      if (debouncedSearch) qs.set('q', debouncedSearch);
      if (selectedCategory !== 'all') qs.set('category_id', selectedCategory);
      if (stockFilter === 'low_stock' && activeTab === 'active') qs.set('filter', 'low_stock');
      if (sort) {
        qs.set('sort_by', sort.key);
        qs.set('sort_dir', sort.dir);
      }
      if (!includeMeta) qs.set('skip_meta', '1');
      return qs.toString();
    },
    [currentPage, pageSize, activeTab, stockFilter, debouncedSearch, selectedCategory, sort]
  );

  const loadInventoryData = useCallback(
    async (overrideStoreId?: string) => {
      if (!slug) return;
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;
      try {
        const res = await fetch(
          `/api/admin/${slug}/products?${buildProductsQueryString(overrideStoreId, true)}`,
          { signal: controller.signal }
        );
        const data: InventoryApiResponse = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) throw new Error(data.error || 'Error al cargar productos');
        applyInventoryResponse(data);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        toast.error('Error al sincronizar inventario con el servidor');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
<<<<<<< ours
      }
    },
    [slug, buildProductsQueryString, applyInventoryResponse]
  );

  const loadBranchDelta = useCallback(
    async (nextStoreId: string) => {
      if (!slug) return;
      const visibleIds = productsRef.current.map((p) => p.id);
      if (visibleIds.length === 0) return;
      try {
        const res = await fetch(
          `/api/admin/${slug}/products?mode=branch_delta&store_id=${encodeURIComponent(nextStoreId)}&ids=${encodeURIComponent(visibleIds.join(','))}`
        );
        const data = await res.json();
        if (!res.ok || data.mode !== 'branch_delta') {
          throw new Error(data.error || 'Error cambiando de sede');
        }
        const deltas = (data.deltas || {}) as Record<
          string,
          {
            current_stock?: number;
            in_transit_quantity?: number;
            quarantine_quantity?: number;
            min_stock_alert?: number;
            price_override?: number | null;
            store_is_available?: boolean;
            variant_stock?: Record<string, number>;
          }
        >;
        setProducts((prev) =>
          prev.map((p) => {
            const d = deltas[p.id];
            return {
              ...p,
              current_stock: d ? Number(d.current_stock ?? 0) : 0,
              in_transit_quantity: d ? Number(d.in_transit_quantity ?? 0) : 0,
              quarantine_quantity: d ? Number(d.quarantine_quantity ?? 0) : 0,
              min_stock_alert:
                d?.min_stock_alert !== undefined ? Number(d.min_stock_alert) : p.min_stock_alert,
              price_override: d?.price_override ?? null,
              store_is_available: d?.store_is_available ?? true,
              variants: Array.isArray(p.variants)
                ? p.variants.map((v) => ({
                    ...v,
                    current_stock: Number(d?.variant_stock?.[v.id] ?? 0),
                  }))
                : p.variants,
            };
          })
        );
      } catch {
        toast.error('No se pudo cargar el stock de la sede seleccionada');
      }
    },
    [slug]
  );

  useEffect(() => {
    if (!slug) return;
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    const includeMeta = !metaLoadedRef.current;

    fetch(`/api/admin/${slug}/products?${buildProductsQueryString(undefined, includeMeta)}`, {
      signal: controller.signal,
    })
      .then((res) => res.json().then((data: InventoryApiResponse) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (controller.signal.aborted) return;
        if (!ok) throw new Error(data.error || 'Error al cargar productos');
        applyInventoryResponse(data);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          toast.error('Error al sincronizar inventario con el servidor');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [slug, buildProductsQueryString, applyInventoryResponse]);

  const handleStoreSwitchRefresh = useCallback(
    (nextStoreId: string) => {
      const sortKey = sortRef.current?.key;
      if (sortKey === 'stock' || sortKey === 'price') {
        void loadInventoryData(nextStoreId);
      } else {
        void loadBranchDelta(nextStoreId);
      }
    },
    [loadBranchDelta, loadInventoryData]
  );

  useEffect(() => {
    if (!slug) return;
    const handleStoreChanged = (ev: Event) => {
      const custom = ev as CustomEvent<{ slug?: string; storeId?: string }>;
      if (
        custom.detail?.slug === slug.toLowerCase().trim() &&
        custom.detail?.storeId &&
        custom.detail.storeId !== 'ALL'
      ) {
        setSelectedStoreId(custom.detail.storeId);
        handleStoreSwitchRefresh(custom.detail.storeId);
      }
=======
      }
    },
    [slug, buildProductsQueryString, applyInventoryResponse]
  );

  const loadBranchDelta = useCallback(
    async (nextStoreId: string) => {
      if (!slug) return;
      const visibleIds = productsRef.current.map((p) => p.id);
      if (visibleIds.length === 0) return;
      try {
        const res = await fetch(
          `/api/admin/${slug}/products?mode=branch_delta&store_id=${encodeURIComponent(nextStoreId)}&ids=${encodeURIComponent(visibleIds.join(','))}`
        );
        const data = await res.json();
        if (!res.ok || data.mode !== 'branch_delta') {
          throw new Error(data.error || 'Error cambiando de sede');
        }
        const deltas = (data.deltas || {}) as Record<
          string,
          {
            current_stock?: number;
            in_transit_quantity?: number;
            quarantine_quantity?: number;
            min_stock_alert?: number;
            price_override?: number | null;
            store_is_available?: boolean;
            variant_stock?: Record<string, number>;
          }
        >;
        setProducts((prev) =>
          prev.map((p) => {
            const d = deltas[p.id];
            return {
              ...p,
              current_stock: d ? Number(d.current_stock ?? 0) : 0,
              in_transit_quantity: d ? Number(d.in_transit_quantity ?? 0) : 0,
              quarantine_quantity: d ? Number(d.quarantine_quantity ?? 0) : 0,
              min_stock_alert:
                d?.min_stock_alert !== undefined ? Number(d.min_stock_alert) : p.min_stock_alert,
              price_override: d?.price_override ?? null,
              store_is_available: d?.store_is_available ?? true,
              variants: Array.isArray(p.variants)
                ? p.variants.map((v) => ({
                    ...v,
                    current_stock: Number(d?.variant_stock?.[v.id] ?? 0),
                  }))
                : p.variants,
            };
          })
        );
      } catch {
        toast.error('No se pudo cargar el stock de la sede seleccionada');
      }
    },
    [slug]
  );

  useEffect(() => {
    if (!slug) return;
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    const includeMeta = !metaLoadedRef.current;

    fetch(`/api/admin/${slug}/products?${buildProductsQueryString(undefined, includeMeta)}`, {
      signal: controller.signal,
    })
      .then((res) => res.json().then((data: InventoryApiResponse) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (controller.signal.aborted) return;
        if (!ok) throw new Error(data.error || 'Error al cargar productos');
        applyInventoryResponse(data);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          toast.error('Error al sincronizar inventario con el servidor');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [slug, buildProductsQueryString, applyInventoryResponse]);

  const handleStoreSwitchRefresh = useCallback(
    (nextStoreId: string) => {
      const sortKey = sortRef.current?.key;
      if (sortKey === 'stock' || sortKey === 'price') {
        void loadInventoryData(nextStoreId);
      } else {
        void loadBranchDelta(nextStoreId);
      }
    },
    [loadBranchDelta, loadInventoryData]
  );

  useEffect(() => {
    if (!slug) return;
    const handleStoreChanged = (ev: Event) => {
      const custom = ev as CustomEvent<{ slug?: string; storeId?: string }>;
      if (
        custom.detail?.slug === slug.toLowerCase().trim() &&
        custom.detail?.storeId &&
        custom.detail.storeId !== 'ALL'
      ) {
        setSelectedStoreId(custom.detail.storeId);
        handleStoreSwitchRefresh(custom.detail.storeId);
      }
>>>>>>> theirs
    };
    window.addEventListener(ADMIN_STORE_EVENT, handleStoreChanged);
    return () => window.removeEventListener(ADMIN_STORE_EVENT, handleStoreChanged);
  }, [slug, handleStoreSwitchRefresh]);

<<<<<<< ours
  const handleStockMutated = useCallback(
    (balances: UpdatedStockBalance[]) => {
=======
  const loadPendingShrinkagesCount = useCallback(
    async (overrideStoreId?: string) => {
      if (!slug) return;
      try {
        const qs = new URLSearchParams({ status: 'PENDING_APPROVAL', limit: '1' });
        const targetStore = overrideStoreId ?? selectedStoreIdRef.current;
        if (targetStore) qs.set('store_id', targetStore);
        const res = await fetch(`/api/tenant/${slug}/inventory/shrinkages?${qs.toString()}`);
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (data?.success && data?.pagination) {
          setPendingShrinkagesCount(Number(data.pagination.total ?? 0));
        }
      } catch {
        // Silencioso: no bloquea carga principal de inventario
      }
    },
    [slug]
  );

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadPendingShrinkagesCount(selectedStoreId || undefined);
    });
    return () => {
      active = false;
    };
  }, [loadPendingShrinkagesCount, selectedStoreId]);

  const handleStockMutated = useCallback(
    (balances: UpdatedStockBalance[]) => {
      void loadPendingShrinkagesCount();
>>>>>>> theirs
      const matching = balances.filter((b) => !selectedStoreId || b.store_id === selectedStoreId);
      if (matching.length === 0) return;
      setProducts((prev) =>
        prev.map((p) => {
          const productHits = matching.filter((b) => b.product_id === p.id);
          if (productHits.length === 0) return p;
          let nextStock = p.current_stock;
          let nextTransit = Number(p.in_transit_quantity || 0);
          let nextQuarantine = Number(p.quarantine_quantity || 0);
          let nextVariants = p.variants;

          for (const hit of productHits) {
            if (hit.variant_id && Array.isArray(nextVariants)) {
              nextVariants = nextVariants.map((v) =>
                v.id === hit.variant_id ? { ...v, current_stock: Number(hit.quantity) } : v
              );
              nextQuarantine = Number(hit.quarantine_quantity ?? nextQuarantine);
            } else {
              nextStock = Number(hit.quantity);
              nextTransit = Number(hit.in_transit_quantity ?? 0);
              nextQuarantine = Number(hit.quarantine_quantity ?? 0);
            }
          }
          return {
            ...p,
            current_stock: nextStock,
            in_transit_quantity: nextTransit,
            quarantine_quantity: nextQuarantine,
            variants: nextVariants,
          };
        })
      );
    },
<<<<<<< ours
    [selectedStoreId]
=======
    [selectedStoreId, loadPendingShrinkagesCount]
>>>>>>> theirs
  );

  const currencySymbol = primaryCurrency === 'EUR' ? '€' : '$';

  function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = parseInventoryCsvText((event.target?.result as string) || '');
        if (parsed.length === 0) {
          toast.error('No se pudieron extraer productos válidos del archivo.');
          return;
        }
        setImportRows(parsed);
        setIsImportModalOpen(true);
      } catch (err: unknown) {
        toast.error(
          err instanceof Error
            ? err.message
            : 'Error al procesar el archivo. Asegúrate de usar formato CSV/Excel UTF-8.'
        );
      }
    };
    reader.readAsText(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function openCreateModal() {
    setEditingProduct(null);
    setInitialModalSku(`SKU-${Math.floor(100 + Math.random() * 900)}`);
    setIsModalOpen(true);
  }

  const openEditModal = useCallback((prod: Product) => {
    setEditingProduct(prod);
    setInitialModalSku('');
    setIsModalOpen(true);
  }, []);

  const handleToggleActive = useCallback(
    async (prod: Product) => {
      const nextState = !prod.is_active;
      try {
        setProducts((prev) =>
          prev.map((p) => (p.id === prod.id ? { ...p, is_active: nextState } : p))
        );
        const res = await fetch(`/api/admin/${slug}/products/${prod.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_active: nextState }),
        });
        if (res.ok) {
          toast.success(`Producto ${nextState ? 'activado' : 'pausado'} en vitrina y caja`);
        } else {
          setProducts((prev) =>
            prev.map((p) => (p.id === prod.id ? { ...p, is_active: prod.is_active } : p))
          );
          toast.error('Error al cambiar estado del producto');
        }
      } catch {
        setProducts((prev) =>
          prev.map((p) => (p.id === prod.id ? { ...p, is_active: prod.is_active } : p))
        );
        toast.error('Error de conexión');
      }
    },
    [slug]
  );

  const handleRestoreProduct = useCallback(
    async (prod: Product) => {
      try {
        const res = await fetch(`/api/admin/${slug}/products/${prod.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ restore: true }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error al restaurar producto');
        toast.success(`Producto "${prod.name}" restaurado al catálogo activo`);
        void loadInventoryData();
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : 'Error al restaurar');
      }
    },
    [slug, loadInventoryData]
  );

  const handleProductDeleted = useCallback(
    (_productId: string) => {
      setDeletingProduct(null);
      void loadInventoryData();
    },
    [loadInventoryData]
  );

  if (loading) {
    return (
      <div
        className="space-y-6 animate-pulse"
        aria-busy="true"
        aria-label="Cargando inventario maestro"
      >
        <div className="h-24 rounded-2xl bg-stone-200/80 dark:bg-zinc-800/80" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {[1, 2, 3, 4, 5, 6].map((idx) => (
            <div
              key={idx}
              className="h-32 rounded-2xl bg-white dark:bg-[#121214] border border-stone-200/80 dark:border-zinc-800 p-4 space-y-3"
            >
              <div className="flex items-center gap-3">
                <div className="w-14 h-14 rounded-xl bg-stone-200 dark:bg-zinc-800 shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-3/4 rounded bg-stone-200 dark:bg-zinc-800" />
                  <div className="h-3 w-1/2 rounded bg-stone-100 dark:bg-zinc-900" />
                </div>
              </div>
              <div className="h-8 rounded-lg bg-stone-100 dark:bg-zinc-900" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv,application/vnd.ms-excel"
        className="hidden"
        onChange={handleFileSelected}
      />

<<<<<<< ours
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-2 border-b border-stone-200/80 dark:border-zinc-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-stone-900 dark:text-white tracking-tight">
            Inventario en Tienda
          </h1>
          <p className="text-xs sm:text-sm text-stone-500 dark:text-zinc-400">
            Catálogo de productos, existencias y precios en tiempo real
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
          {stores.length > 1 && (
            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xs">
              <Store className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <select
                aria-label="Seleccionar sucursal"
                value={selectedStoreId}
                disabled={!canSwitchStore}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedStoreId(nextId);
                  writeClientAdminStoreCookie(slug, nextId);
                  handleStoreSwitchRefresh(nextId);
                }}
                className="bg-white dark:bg-zinc-900 text-base sm:text-xs font-bold text-stone-800 dark:text-zinc-100 focus:outline-none disabled:opacity-70 cursor-pointer"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id} className="bg-white dark:bg-zinc-900">
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>
          )}

          {secondaryCurrency && secondaryCurrency !== primaryCurrency && exchangeRate > 0 && (
            <Link
              href={`/t/${slug}/admin/rates`}
              className="px-3 py-1.5 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-xs flex items-center gap-1.5 font-bold font-mono text-stone-800 dark:text-zinc-200 shadow-2xs transition cursor-pointer"
              title={`Ver monitor de ${getRateLabel(secondaryCurrency === 'VES')}`}
            >
              <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                {getCurrencySymbol(secondaryCurrency)}
              </span>
              <span>
                {exchangeRate.toLocaleString('es-ES', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
              <RefreshCw className="w-3 h-3 text-stone-400 ml-0.5" />
            </Link>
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
=======
      <InventoryPageHeader
        slug={slug}
        stores={stores}
        selectedStoreId={selectedStoreId}
        canSwitchStore={canSwitchStore}
        primaryCurrency={primaryCurrency}
        secondaryCurrency={secondaryCurrency}
        exchangeRate={exchangeRate}
        pendingShrinkagesCount={pendingShrinkagesCount}
        onStoreChange={(nextId) => {
          setSelectedStoreId(nextId);
          handleStoreSwitchRefresh(nextId);
        }}
        onOpenShrinkages={() => setIsShrinkagesModalOpen(true)}
      />
>>>>>>> theirs

      <InventoryCatalogControls
        slug={slug}
        planInfo={planInfo}
        activeCount={summaryCounts.activeCount}
        archivedCount={summaryCounts.archivedCount}
        activeTab={activeTab}
        lowStockOnly={stockFilter === 'low_stock'}
        viewMode={viewMode}
        searchQuery={searchQuery}
        selectedCategory={selectedCategory}
        categoriesFilterOptions={serverCategories}
        onDownloadTemplate={() => downloadInventoryTemplateCsv(slug)}
        onTriggerImport={() => fileInputRef.current?.click()}
        onCreateProduct={openCreateModal}
        onTabChange={(tab) => {
          setActiveTab(tab);
          setCurrentPage(1);
        }}
        onLowStockToggle={() => {
          setActiveTab('active');
          setStockFilter((p) => (p === 'low_stock' ? 'all' : 'low_stock'));
          setCurrentPage(1);
        }}
        onViewModeChange={setViewMode}
        onSearchChange={(q) => {
          setSearchQuery(q);
          setCurrentPage(1);
        }}
        onCategoryChange={(cat) => {
          setSelectedCategory(cat);
          setCurrentPage(1);
        }}
        onClearSearch={() => {
          setSearchQuery('');
          setDebouncedSearch('');
          setStockFilter('all');
          setCurrentPage(1);
        }}
      />

      <InventoryProductList
        slug={slug}
        selectedStoreId={selectedStoreId}
        paginatedProducts={products}
        filteredCount={serverTotalItems}
        searchQuery={searchQuery}
        activeTab={activeTab}
        viewMode={viewMode}
        primaryCurrency={primaryCurrency}
        secondaryCurrency={secondaryCurrency}
        currencySymbol={currencySymbol}
        exchangeRate={exchangeRate}
        sort={sort}
        onSort={(key) => {
          setSort((prev) => toggleSort(prev, key));
          setCurrentPage(1);
        }}
        onStockAdjusted={(id, nextStock) =>
          setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, current_stock: nextStock } : p)))
        }
        openEditModal={openEditModal}
        handleToggleActive={handleToggleActive}
        handleRestoreProduct={handleRestoreProduct}
        onStockOps={setStockOpsProduct}
        onDelete={setDeletingProduct}
      />

      <InventoryPagination
        currentPage={currentPage}
        pageSize={pageSize}
        totalItems={serverTotalItems}
        totalPages={serverTotalPages}
        onPageChange={setCurrentPage}
        onPageSizeChange={(nextSize) => {
          setPageSize(nextSize);
          setCurrentPage(1);
        }}
      />

      {isModalOpen && (
        <InventoryProductFormModal
          key={editingProduct?.id ?? `new-${initialModalSku}`}
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          editingProduct={editingProduct}
          initialSku={initialModalSku}
          slug={slug}
          stores={stores}
          selectedStoreId={selectedStoreId}
          primaryCurrency={primaryCurrency}
          currencySymbol={currencySymbol}
          foodServiceData={foodServiceData}
          onSaved={() => void loadInventoryData()}
        />
      )}

      {isImportModalOpen && (
        <InventoryImportModal
          isOpen={isImportModalOpen}
          slug={slug}
          selectedStoreId={selectedStoreId}
          importRows={importRows}
          onClose={() => setIsImportModalOpen(false)}
          onImported={() => {
            setIsImportModalOpen(false);
            setImportRows([]);
            void loadInventoryData();
          }}
        />
      )}

      {deletingProduct && (
        <InventoryDeleteModal
          slug={slug}
          deletingProduct={deletingProduct}
          onClose={() => setDeletingProduct(null)}
          onDeleted={handleProductDeleted}
        />
      )}

      {stockOpsProduct && (
        <InventoryStockOpsModal
          slug={slug}
          storeId={selectedStoreId}
          product={stockOpsProduct}
          isInventoryBatchesActive={isInventoryBatchesActive}
<<<<<<< ours
          onClose={() => setStockOpsProduct(null)}
          onStockMutated={handleStockMutated}
        />
      )}
=======
          onClose={() => {
            setStockOpsProduct(null);
            void loadPendingShrinkagesCount();
          }}
          onStockMutated={handleStockMutated}
        />
      )}

      {isShrinkagesModalOpen && (
        <ShrinkageApprovalsModal
          isOpen={isShrinkagesModalOpen}
          slug={slug}
          storeId={selectedStoreId || undefined}
          onClose={() => setIsShrinkagesModalOpen(false)}
          onResolved={() => {
            void loadPendingShrinkagesCount();
            void loadInventoryData();
          }}
        />
      )}
>>>>>>> theirs
    </div>
  );
}

export default function InventoryPage() {
  return (
    <Suspense fallback={null}>
      <InventoryPageInner />
    </Suspense>
  );
}
