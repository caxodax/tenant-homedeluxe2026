'use client';

import dynamic from 'next/dynamic';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { parseEnumParam, useUrlQuerySync } from '@/lib/ui/use-url-query-state';
import { AlertTriangle, Layers, PackageCheck, Plus, ShieldAlert, TrendingUp, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import { BatchesTables, type BatchTabKey } from './batches-tables';
import type { BatchProductOption, BatchStoreOption } from './batch-create-modal';

const BatchCreateModal = dynamic(() => import('./batch-create-modal').then((m) => m.BatchCreateModal));

function InventoryBatchesInner() {
  const { slug } = useParams<{ slug: string }>();
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<BatchTabKey>(() =>
    parseEnumParam(searchParams.get('tab'), ['VALUATION', 'ALERTS', 'MARGINS', 'TRACEABILITY', 'OFFLINE'] as const, 'VALUATION')
  );
  const [storeId, setStoreId] = useState(() => searchParams.get('store_id') || 'ALL');
  const [searchBatch, setSearchBatch] = useState(() => searchParams.get('q') ?? '');
  useUrlQuerySync(
    { tab, store_id: storeId, q: searchBatch.trim() },
    { tab: 'VALUATION', store_id: 'ALL', q: '' }
  );
  const [report, setReport] = useState<Record<string, unknown>>({});
  const [stores, setStores] = useState<BatchStoreOption[]>([]);
  const [products, setProducts] = useState<BatchProductOption[]>([]);
  const [activeBatches, setActiveBatches] = useState<Array<{
    id: string; batch_number: string; store_id: string; product_id: string; variant_id: string | null;
    current_quantity: string | number; expiration_date: string | null;
  }>>([]);
  const [currency, setCurrency] = useState('USD');
  const [createOpen, setCreateOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ mode: 'valuation' });
      if (storeId !== 'ALL') qs.set('store_id', storeId);
      if (searchBatch.trim()) qs.set('search', searchBatch.trim());
      const res = await fetch(`/api/tenant/${slug}/inventory/batches?${qs}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Error cargando lotes');
      setReport(data.report || {});
      setStores(data.stores || []);
      setProducts(data.products || []);
      setActiveBatches(data.active_batches || []);
      setCurrency(data.settings?.primary_currency || 'USD');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error cargando centro de lotes');
    } finally {
      setLoading(false);
    }
  }, [slug, storeId, searchBatch]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const summary = (report.summary as Record<string, unknown>) || {};
  const expiringCount = Number(summary.expiring_soon_count || 0) + Number(summary.expired_with_stock_count || 0);
  const offlineCount = Number(summary.unassigned_offline_count || 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-stone-950 dark:text-white flex items-center gap-2">
            <Layers className="w-6 h-6 text-emerald-600" />
            Lotes, Vencimientos & Valuación PEPS
          </h1>
          <p className="text-xs text-stone-600 dark:text-zinc-400">
            Kardex valorizado por lote real, alertas FEFO, margen bruto real y trazabilidad proveedor ↔ cliente.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={storeId}
            onChange={(e) => setStoreId(e.target.value)}
            aria-label="Filtrar por sucursal"
            className="min-h-11 sm:min-h-9 sm:h-9 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-base sm:text-xs font-bold text-stone-800 dark:text-zinc-200"
          >
            {stores.length > 1 && <option value="ALL">Todas las sucursales</option>}
            {stores.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="min-h-11 sm:min-h-9 sm:h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" /> Nuevo Lote
          </button>
        </div>
      </div>

      {loading ? (
        <div role="status" aria-busy="true" aria-label="Cargando lotes y valuación" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 rounded-2xl bg-stone-200/70 dark:bg-zinc-800/70 animate-pulse" />
          ))}
        </div>
      ) : (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            label: `Valor Vendible (${currency})`,
            val: Number(summary.total_sellable_value_primary || 0).toFixed(2),
            sub: `${Number(summary.active_batches_count || 0)} lotes activos`,
            tone: 'text-emerald-700 dark:text-emerald-400',
            icon: PackageCheck,
          },
          {
            label: `En Cuarentena (${currency})`,
            val: Number(summary.total_quarantine_value_primary || 0).toFixed(2),
            sub: 'Stock inmovilizado',
            tone: 'text-amber-700 dark:text-amber-400',
            icon: ShieldAlert,
          },
          {
            label: 'Alertas Vencimiento',
            val: String(expiringCount),
            sub: `${Number(summary.expired_with_stock_count || 0)} vencidos · ${Number(summary.expiring_soon_count || 0)} por vencer`,
            tone: expiringCount > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-stone-950 dark:text-white',
            icon: AlertTriangle,
          },
          {
            label: 'Pendientes Offline',
            val: String(offlineCount),
            sub: offlineCount > 0 ? 'Requiere asignar lote real' : 'Todo conciliado',
            tone: offlineCount > 0 ? 'text-sky-700 dark:text-sky-400' : 'text-stone-950 dark:text-white',
            icon: offlineCount > 0 ? WifiOff : TrendingUp,
          },
        ].map((k) => (
          <div key={k.label} className="p-4 rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">
              <span>{k.label}</span>
              <k.icon className="w-4 h-4" />
            </div>
            <p className={`text-xl font-black font-mono mt-1 ${k.tone}`}>{k.val}</p>
            <p className="text-[11px] text-stone-500 dark:text-zinc-400 mt-0.5 font-mono">{k.sub}</p>
          </div>
        ))}
      </div>
      )}

      <div className="inline-flex flex-wrap gap-1 p-1 rounded-2xl bg-stone-200/70 dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800">
        {([
          ['VALUATION', 'Kardex Valorizado'],
          ['ALERTS', `Vencimientos (${expiringCount})`],
          ['MARGINS', 'Margen Real'],
          ['TRACEABILITY', 'Trazabilidad Inversa'],
          ['OFFLINE', `Offline Pendientes (${offlineCount})`],
        ] as Array<[BatchTabKey, string]>).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`min-h-11 sm:min-h-0 px-3.5 py-2 sm:py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              tab === k ? 'bg-white dark:bg-zinc-800 text-stone-950 dark:text-white shadow-xs' : 'text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <BatchesTables
        slug={slug}
        tab={tab}
        currency={currency}
        report={report}
        activeBatches={activeBatches}
        searchBatch={searchBatch}
        onSearchChange={setSearchBatch}
        onRefresh={loadData}
      />

      {createOpen && (
        <BatchCreateModal
          slug={slug}
          isOpen={createOpen}
          stores={stores}
          products={products}
          defaultStoreId={storeId !== 'ALL' ? storeId : stores[0]?.id}
          currency={currency}
          onClose={() => setCreateOpen(false)}
          onCreated={loadData}
        />
      )}
    </div>
  );
}

export default function InventoryBatchesPage() {
  return (
    <Suspense fallback={null}>
      <InventoryBatchesInner />
    </Suspense>
  );
}
