'use client';

import React, { Suspense, useState, useEffect, useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useParams, useSearchParams } from 'next/navigation';
import { parseEnumParam, useUrlQuerySync } from '@/lib/ui/use-url-query-state';
import { AlertCircle, UtensilsCrossed, Plus, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { getCurrencySymbol, getRateLabel } from '@/lib/utils';
import type { FsZone, FsTable } from '@/lib/plugins/food-service-shared';
import type { PaymentMethodInfo } from './food-service-types';
import { FoodServiceFloorPlan } from './food-service-floor-plan';

const FoodService86Tab = dynamic(
  () => import('./food-service-86-tab').then((m) => m.FoodService86Tab),
  { ssr: false }
);
const ZoneCreateModal = dynamic(
  () => import('./modals/zone-create-modal').then((m) => m.ZoneCreateModal),
  { ssr: false }
);
const TableAddModal = dynamic(
  () => import('./modals/table-add-modal').then((m) => m.TableAddModal),
  { ssr: false }
);
const TableOpenModal = dynamic(
  () => import('./modals/table-open-modal').then((m) => m.TableOpenModal),
  { ssr: false }
);
const TablePreBillModal = dynamic(
  () => import('./modals/table-prebill-modal').then((m) => m.TablePreBillModal),
  { ssr: false }
);
const TableMoveModal = dynamic(
  () => import('./modals/table-move-modal').then((m) => m.TableMoveModal),
  { ssr: false }
);
const FoodServicePayModal = dynamic(
  () => import('./food-service-pay-modal').then((m) => m.FoodServicePayModal),
  { ssr: false }
);

function FoodServiceAdminInner() {
  const params = useParams();
  const slug = (params?.slug as string) || '';
  const searchParams = useSearchParams();

  const [activeTab, setActiveTab] = useState<'tables' | '86'>(() =>
    parseEnumParam(searchParams.get('tab'), ['tables', '86'] as const, 'tables')
  );
  useUrlQuerySync({ tab: activeTab }, { tab: 'tables' });
  const [zones, setZones] = useState<FsZone[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [canManageTables, setCanManageTables] = useState(false);
  const [canValidatePayments, setCanValidatePayments] = useState(false);
  const [staffRole, setStaffRole] = useState<string>('WAITER');
  const [exchangeRate, setExchangeRate] = useState<number>(0);
  const [primaryCurrency, setPrimaryCurrency] = useState<string>('USD');
  const [secondaryCurrency, setSecondaryCurrency] = useState<string>('');
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodInfo[]>([]);

  const [isZoneModalOpen, setIsZoneModalOpen] = useState(false);
  const [addingTableToZone, setAddingTableToZone] = useState<FsZone | null>(null);
  const [openingTable, setOpeningTable] = useState<FsTable | null>(null);
  const [preBillTable, setPreBillTable] = useState<FsTable | null>(null);
  const [movingTable, setMovingTable] = useState<FsTable | null>(null);
  const [payingTable, setPayingTable] = useState<FsTable | null>(null);

  const [products86, setProducts86] = useState<string[]>([]);
  const [loading86, setLoading86] = useState<boolean>(false);

  const loadZonesAndTables = useCallback(async () => {
    if (!slug) return;
    setLoadError(null);
    try {
      const res = await fetch(`/api/tenant/${slug}/food-service/tables`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !Array.isArray(data.zones)) {
        throw new Error(data.error || 'No se pudo cargar el plano de mesas');
      }
      setZones(data.zones);
      setCanManageTables(Boolean(data.can_manage_tables));
      setCanValidatePayments(Boolean(data.can_validate_payments));
      if (data.staff_role) setStaffRole(data.staff_role);
      setExchangeRate(Number(data.exchange_rate || 0));
      if (data.primary_currency) setPrimaryCurrency(String(data.primary_currency).toUpperCase());
      setSecondaryCurrency(data.secondary_currency ? String(data.secondary_currency).toUpperCase() : '');
      if (Array.isArray(data.payment_methods)) {
        setPaymentMethods(data.payment_methods);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de conexión al cargar mesas';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  const load86Data = useCallback(async () => {
    if (!slug) return;
    setLoading86(true);
    try {
      const res86 = await fetch(`/api/tenant/${slug}/food-service/86`);
      const data86 = await res86.json().catch(() => ({}));
      if (!res86.ok || !data86.success) {
        throw new Error(data86.error || 'No se pudieron cargar los platos agotados (86)');
      }
      setProducts86(data86.products_86 || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al cargar datos 86');
    } finally {
      setLoading86(false);
    }
  }, [slug]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadZonesAndTables();
    });
    return () => {
      active = false;
    };
  }, [loadZonesAndTables]);

  useEffect(() => {
    if (activeTab !== '86') return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void load86Data();
    });
    return () => {
      active = false;
    };
  }, [activeTab, load86Data]);

  const freeTablesList = useMemo(() => {
    const list: Array<{ id: string; label: string; zoneName: string; seats: number }> = [];
    zones.forEach((z) => {
      z.tables?.forEach((t) => {
        if (t.status === 'FREE') {
          list.push({ id: t.id, label: t.label, zoneName: z.name, seats: t.seats });
        }
      });
    });
    return list;
  }, [zones]);

  const pendingValidationTables = useMemo(() => {
    const list: FsTable[] = [];
    zones.forEach((z) => {
      z.tables?.forEach((t) => {
        if (t.current_ticket?.pending_payments && t.current_ticket.pending_payments.length > 0) {
          list.push(t);
        }
      });
    });
    return list;
  }, [zones]);

  const pagoMovilConfig = useMemo(() => {
    return paymentMethods.find((m) => m.code === 'PAGO_MOVIL')?.config || null;
  }, [paymentMethods]);

  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const showSecondaryCurrency = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const secondarySymbol = showSecondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';

  const availablePayOptions = useMemo(() => {
    if (paymentMethods.length > 0) {
      const base = paymentMethods.map((m) => ({ code: m.code, label: m.name }));
      if (!base.some((b) => b.code === 'CASH')) {
        base.unshift({ code: 'CASH', label: `Efectivo (${primarySymbol})` });
      }
      return base;
    }
    return [
      { code: 'CASH', label: `Efectivo (${primarySymbol})` },
      ...(secondaryCurrency === 'VES'
        ? [{ code: 'PAGO_MOVIL', label: `Pago Móvil (${secondarySymbol})` }]
        : []),
      { code: 'ZELLE', label: 'Zelle / Transferencia' },
      { code: 'PUNTO', label: 'Punto de Venta / Tarjeta' },
    ];
  }, [paymentMethods, primarySymbol, secondarySymbol, secondaryCurrency]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400 border border-orange-200/60 dark:border-orange-800/60">
              <UtensilsCrossed className="w-5 h-5" />
            </span>
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-stone-950 dark:text-white tracking-tight">
                Salón, Mesas & Gastronomía
              </h1>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Comandas por mesa, división de cuenta parcial o por ítems, validación de pagos y agotados
                (86)
                {showSecondaryCurrency &&
                  (exchangeRate > 0
                    ? ` · ${getRateLabel(secondaryCurrency === 'VES')}: ${secondarySymbol} ${exchangeRate.toFixed(2)}`
                    : ` · ⚠️ ${getRateLabel(secondaryCurrency === 'VES')} no configurada`)}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageTables && activeTab === 'tables' && (
            <button
              onClick={() => setIsZoneModalOpen(true)}
              className="min-h-11 sm:min-h-9 px-3.5 py-2 rounded-xl bg-stone-900 dark:bg-white text-white dark:text-stone-950 text-xs font-extrabold flex items-center gap-1.5 shadow-xs hover:opacity-90 transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Nueva Zona
            </button>
          )}

          <div className="inline-flex rounded-xl bg-stone-100 dark:bg-zinc-800 p-1 border border-stone-200 dark:border-zinc-700">
            <button
              onClick={() => setActiveTab('tables')}
              className={`min-h-11 sm:min-h-9 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'tables'
                  ? 'bg-white dark:bg-zinc-900 text-stone-900 dark:text-white shadow-xs'
                  : 'text-stone-500 hover:text-stone-900 dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              Plano de Mesas
            </button>
            <button
              onClick={() => setActiveTab('86')}
              className={`min-h-11 sm:min-h-9 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === '86'
                  ? 'bg-white dark:bg-zinc-900 text-stone-900 dark:text-white shadow-xs'
                  : 'text-stone-500 hover:text-stone-900 dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              Agotados Hoy (86) ({products86.length})
            </button>
          </div>

          <button
            onClick={activeTab === 'tables' ? loadZonesAndTables : load86Data}
            title="Refrescar datos"
            aria-label="Refrescar datos"
            className="min-w-11 min-h-11 sm:min-w-9 sm:min-h-9 inline-flex items-center justify-center p-2.5 rounded-xl border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 text-stone-600 dark:text-zinc-300 transition-all cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {activeTab === 'tables' && loadError && (
        <div className="p-4 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadZonesAndTables()}
            className="min-h-11 sm:min-h-9 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Reintentar
          </button>
        </div>
      )}

      {activeTab === 'tables' && (
        <FoodServiceFloorPlan
          slug={slug}
          loading={loading}
          zones={zones}
          canManageTables={canManageTables}
          canValidatePayments={canValidatePayments}
          staffRole={staffRole}
          exchangeRate={exchangeRate}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          pendingValidationTables={pendingValidationTables}
          freeTablesList={freeTablesList}
          onOpenNewZone={() => setIsZoneModalOpen(true)}
          onAddTableToZone={(z) => setAddingTableToZone(z)}
          onOpenTableModal={(t) => setOpeningTable(t)}
          onOpenPreBill={(t) => setPreBillTable(t)}
          onOpenPayModal={(t) => setPayingTable(t)}
          onOpenMoveModal={(t) => setMovingTable(t)}
          onRefresh={loadZonesAndTables}
        />
      )}

      {activeTab === '86' && (
        <FoodService86Tab
          slug={slug}
          primaryCurrency={primaryCurrency}
          loading86={loading86}
          products86={products86}
          setProducts86={setProducts86}
        />
      )}

      {isZoneModalOpen && (
        <ZoneCreateModal
          slug={slug}
          zonesCount={zones.length}
          onClose={() => setIsZoneModalOpen(false)}
          onSuccess={loadZonesAndTables}
        />
      )}

      {addingTableToZone && (
        <TableAddModal
          slug={slug}
          zone={addingTableToZone}
          onClose={() => setAddingTableToZone(null)}
          onSuccess={loadZonesAndTables}
        />
      )}

      {openingTable && (
        <TableOpenModal
          slug={slug}
          table={openingTable}
          onClose={() => setOpeningTable(null)}
          onSuccess={loadZonesAndTables}
        />
      )}

      {preBillTable && preBillTable.current_ticket && (
        <TablePreBillModal
          table={preBillTable}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          exchangeRate={exchangeRate}
          pagoMovilConfig={pagoMovilConfig}
          onClose={() => setPreBillTable(null)}
          onGoToPay={(t) => setPayingTable(t)}
        />
      )}

      {movingTable && (
        <TableMoveModal
          slug={slug}
          table={movingTable}
          freeTablesList={freeTablesList}
          onClose={() => setMovingTable(null)}
          onSuccess={loadZonesAndTables}
        />
      )}

      {payingTable && payingTable.current_ticket && (
        <FoodServicePayModal
          slug={slug}
          table={payingTable}
          staffRole={staffRole}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          exchangeRate={exchangeRate}
          availablePayOptions={availablePayOptions}
          onClose={() => setPayingTable(null)}
          onSuccess={loadZonesAndTables}
        />
      )}
    </div>
  );
}

export default function FoodServiceAdminPage() {
  return (
    <Suspense fallback={null}>
      <FoodServiceAdminInner />
    </Suspense>
  );
}
