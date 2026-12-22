'use client';

import { Suspense, use, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeftRight, Building2, CheckCircle2, Coins, Landmark,
  Plus, Receipt, Vault, Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { ResponsiveDataView } from '@/components/ui/responsive-data-view';
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableMobileSortBar,
  TablePaginationBar,
  TableRow,
  TableSelectionBar,
  TableSortHeader,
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
import { parseEnumParam, parsePositiveIntParam, useUrlQuerySync } from '@/lib/ui/use-url-query-state';
import {
  TREASURY_STATUS_LABELS,
  formatAdminEnum,
} from '@/lib/admin/enum-labels';
import { uploadTenantMedia } from '@/lib/media-client';
import { formatPrimaryAmount } from '@/lib/utils';
import {
  ADMIN_STORE_EVENT,
  writeClientAdminStoreCookie,
} from '@/lib/admin/admin-shell-logic';
import {
  KIND_LABELS,
  SCOPE_LABELS,
  TreasuryModals,
  type ActiveModal,
  type LedgerRow,
  type StoreOpt,
  type TreasuryAccount,
  type TreasuryTransfer,
} from './treasury-modals';
const STATUS_CLASS: Record<string, string> = {
  IN_TRANSIT: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  CONFIRMED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  DISCREPANCY: 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300',
  CANCELLED: 'bg-stone-200 text-stone-700 dark:bg-zinc-800 dark:text-zinc-400',
};

const TREASURY_STATUS_VALUES = ['ALL', 'IN_TRANSIT', 'CONFIRMED', 'DISCREPANCY'] as const;
type TreasurySortKey = 'folio' | 'route' | 'sent' | 'received' | 'status';

function TreasuryPageInner({ slug }: { slug: string }) {
  const searchParams = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [storeFilter, setStoreFilter] = useState(() => searchParams.get('store_id') ?? '');
  const [resolvedStoreId, setResolvedStoreId] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(() =>
    parseEnumParam(searchParams.get('status'), TREASURY_STATUS_VALUES, 'ALL')
  );
  const [txSort, setTxSort] = useState<SortState<TreasurySortKey>>(() =>
    parseSortParam(
      searchParams.get('sort_by'),
      searchParams.get('sort_dir'),
      ['folio', 'route', 'sent', 'received', 'status'] as const
    )
  );
  const [txPage, setTxPage] = useState(() => parsePositiveIntParam(searchParams.get('page'), 1));
  const [txPageSize, setTxPageSize] = useState(15);
  const [txPagination, setTxPagination] = useState({ total: 0, totalPages: 1 });
  const [txSelectedIds, setTxSelectedIds] = useState<Set<string>>(() => new Set());

  useUrlQuerySync(
    {
      store_id: storeFilter,
      status: statusFilter,
      page: txPage,
      sort_by: txSort?.key ?? '',
      sort_dir: txSort?.dir ?? '',
    },
    { store_id: '', status: 'ALL', page: 1, sort_by: '', sort_dir: '' }
  );
  const [settings, setSettings] = useState({ primary_currency: 'USD', secondary_currency: null as string | null, exchange_rate: 1 });
  const [stores, setStores] = useState<StoreOpt[]>([]);
  const [canSelectStore, setCanSelectStore] = useState(false);
  const [accounts, setAccounts] = useState<TreasuryAccount[]>([]);
  const [transfers, setTransfers] = useState<TreasuryTransfer[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [modal, setModal] = useState<ActiveModal>(null);
  const mainAbortRef = useRef<AbortController | null>(null);

  // Form states compartidos por el modal activo
  const [fName, setFName] = useState('');
  const [fScope, setFScope] = useState<TreasuryAccount['account_scope']>('STORE_SAFE_VAULT');
  const [fType, setFType] = useState('CASH');
  const [fStoreId, setFStoreId] = useState('');
  const [fCurrency, setFCurrency] = useState('');
  const [fKind, setFKind] = useState('VAULT_TO_BANK');
  const [fSrcId, setFSrcId] = useState('');
  const [fDstId, setFDstId] = useState('');
  const [fAmount, setFAmount] = useState('');
  const [fFee, setFFee] = useState('0');
  const [fReceived, setFReceived] = useState('');
  const [fRate, setFRate] = useState('');
  const [fAutoConfirm, setFAutoConfirm] = useState(false);
  const [fNotes, setFNotes] = useState('');
  const [fProof, setFProof] = useState<File | null>(null);

  const loadData = useCallback(async (ledgerAccountId?: string) => {
    let controller: AbortController | null = null;
    if (!ledgerAccountId) {
      mainAbortRef.current?.abort();
      controller = new AbortController();
      mainAbortRef.current = controller;
    }
    try {
      const qs = new URLSearchParams({
        status: statusFilter,
        page: String(txPage),
        limit: String(txPageSize),
      });
      if (storeFilter) qs.set('store_id', storeFilter);
      if (txSort) {
        qs.set('sort_by', txSort.key);
        qs.set('sort_dir', txSort.dir);
      }
      if (ledgerAccountId) qs.set('ledger_account_id', ledgerAccountId);
      const res = await fetch(`/api/tenant/${slug}/treasury/transfers?${qs}`, {
        cache: 'no-store',
        signal: controller?.signal,
      });
      const data = await res.json();
      if (controller?.signal.aborted) return;
      if (!res.ok) throw new Error(data.error || 'Error cargando tesorería');
      setSettings(data.settings);
      setStores(data.stores || []);
      setCanSelectStore(Boolean(data.canSelectStore));
      if (typeof data.activeStoreId === 'string') {
        setResolvedStoreId(data.activeStoreId);
      }
      setAccounts(data.accounts || []);
      const nextTransfers: TreasuryTransfer[] = data.transfers || [];
      setTransfers(nextTransfers);
      if (data.pagination) {
        setTxPagination({
          total: Number(data.pagination.total || 0),
          totalPages: Math.max(1, Number(data.pagination.totalPages || 1)),
        });
      }
      if (!ledgerAccountId) {
        setTxSelectedIds((prev) => pruneSelectedIds(prev, nextTransfers.map((t) => t.id)));
      }
      setSummary(data.summary || {});
      if (ledgerAccountId) setLedger(data.ledger || []);
    } catch (err) {
      if ((err instanceof DOMException && err.name === 'AbortError') || controller?.signal.aborted) {
        return;
      }
      toast.error(err instanceof Error ? err.message : 'Error cargando tesorería');
    } finally {
      if (!controller?.signal.aborted) {
        setLoading(false);
      }
    }
  }, [slug, storeFilter, statusFilter, txPage, txPageSize, txSort]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadData();
    }, 0);
    return () => {
      clearTimeout(t);
      mainAbortRef.current?.abort();
    };
  }, [loadData]);

  useEffect(() => {
    if (!slug) return;
    const handleStoreChanged = (ev: Event) => {
      const custom = ev as CustomEvent<{ slug?: string; storeId?: string }>;
      if (custom.detail?.slug === slug.toLowerCase().trim() && custom.detail?.storeId) {
        setStoreFilter(custom.detail.storeId);
        setTxPage(1);
      }
    };
    window.addEventListener(ADMIN_STORE_EVENT, handleStoreChanged);
    return () => window.removeEventListener(ADMIN_STORE_EVENT, handleStoreChanged);
  }, [slug]);

  const priCur = settings.primary_currency || 'USD';
  const curChoices = Array.from(new Set([priCur, settings.secondary_currency].filter(Boolean) as string[]));

  async function handleAccountSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/${slug}/cxp/payment-accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fName.trim(),
          account_scope: fScope,
          type: fType,
          store_id: ['STORE_SAFE_VAULT', 'STORE_PETTY_CASH'].includes(fScope) ? fStoreId || stores[0]?.id || null : null,
          currency: fCurrency || priCur,
          opening_balance_original: parseFloat(fAmount || '0') || 0,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'No se pudo crear cuenta');
      toast.success('Cuenta de tesorería creada');
      setModal(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error creando cuenta');
    } finally {
      setBusy(false);
    }
  }

  async function handleBalanceSubmit(e: React.FormEvent, acc: TreasuryAccount) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/${slug}/cxp/payment-accounts`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          account_id: acc.id,
          entry_type: acc.track_running_balance ? 'MANUAL_ADJUSTMENT' : 'OPENING_BALANCE',
          delta_original: parseFloat(fAmount || '0'),
          notes: fNotes.trim() || 'Carga de saldo en tesorería',
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'No se pudo ajustar saldo');
      toast.success('Saldo actualizado en ledger');
      setModal(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error actualizando saldo');
    } finally {
      setBusy(false);
    }
  }

  async function handleTransferSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const proofUrl = fProof ? (await uploadTenantMedia(fProof, slug, 'treasury')).url : null;
      const res = await fetch(`/api/tenant/${slug}/treasury/transfers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transfer_kind: fKind,
          source_account_id: fSrcId,
          destination_account_id: fDstId,
          sent_amount_original: parseFloat(fAmount),
          fee_amount_original: parseFloat(fFee || '0') || 0,
          received_amount_original: fAutoConfirm && fReceived ? parseFloat(fReceived) : undefined,
          exchange_rate_applied: parseFloat(fRate || '0') || undefined,
          auto_confirm: fAutoConfirm,
          proof_image_url: proofUrl,
          notes: fNotes.trim() || null,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'No se pudo registrar traslado');
      toast.success(fAutoConfirm ? 'Traslado confirmado en ledger' : 'Remesa enviada en tránsito');
      setModal(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error en traslado');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmSubmit(e: React.FormEvent, tx: TreasuryTransfer) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/treasury/transfers`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transfer_id: tx.id,
          received_amount_original: parseFloat(fReceived || String(tx.sent_amount_original)),
          notes: fNotes.trim() || null,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Error confirmando recepción');
      toast.success(d.result?.status === 'DISCREPANCY' ? 'Confirmado con faltante de custodia' : 'Recepción confirmada');
      setModal(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error confirmando');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-stone-950 dark:text-white flex items-center gap-2">
            <Landmark className="w-6 h-6 text-emerald-600" />
            Tesorería Core · Bóvedas y Bancos
          </h1>
          <p className="text-xs text-stone-600 dark:text-zinc-400">
            Remesas caja POS → bóveda, traslados internos, cambios FX y ledger auditable.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canSelectStore && stores.length > 1 && (
            <select
              aria-label="Filtrar por sucursal"
              value={storeFilter || resolvedStoreId || 'ALL'}
              onChange={(e) => {
                const next = e.target.value;
                setTxPage(1);
                setStoreFilter(next);
                writeClientAdminStoreCookie(slug, next);
              }}
              className="hidden sm:block min-h-11 sm:min-h-0 sm:h-9 px-3 py-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-base sm:text-xs font-bold">
              <option value="ALL">Todas las sedes</option>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          <button type="button" onClick={() => { setFName(''); setFAmount('0'); setFCurrency(priCur); setFStoreId(stores[0]?.id || ''); setModal({ kind: 'account' }); }}
            className="min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> Nueva Cuenta
          </button>
          <button type="button" onClick={() => { setFSrcId(accounts[0]?.id || ''); setFDstId(accounts[1]?.id || ''); setFAmount(''); setFFee('0'); setFReceived(''); setFRate(String(settings.exchange_rate || 1)); setFNotes(''); setFProof(null); setFAutoConfirm(false); setModal({ kind: 'transfer' }); }}
            className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
            <ArrowLeftRight className="w-3.5 h-3.5" /> Nuevo Traslado / FX
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Saldo Bóvedas / Cajas', val: Number(summary.vault_balance_primary || 0), tone: 'text-emerald-700 dark:text-emerald-400', icon: Vault },
          { label: `En Tránsito (${Number(summary.in_transit_count || 0)})`, val: Number(summary.in_transit_primary || 0), tone: 'text-amber-700 dark:text-amber-400', icon: Coins },
          { label: 'Comisiones / Impuestos Mes', val: Number(summary.month_fees_primary || 0), tone: 'text-stone-900 dark:text-white', icon: Receipt },
          { label: 'Faltantes Custodia Mes', val: Number(summary.month_shortages_primary || 0), tone: 'text-rose-700 dark:text-rose-400', icon: Wallet },
        ].map((k) => (
          <div key={k.label} className="p-4 rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase text-stone-500">
              <span>{k.label}</span><k.icon className="w-4 h-4" />
            </div>
            <p className={`text-xl font-black font-mono tabular-nums mt-1 ${k.tone}`}>{formatPrimaryAmount(k.val, priCur)}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {accounts.map((acc) => (
          <div key={acc.id} className="p-4 rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-stone-100 dark:bg-zinc-800 text-stone-700 dark:text-zinc-300">
                  {SCOPE_LABELS[acc.account_scope] || acc.account_scope} · {acc.currency}
                </span>
                <h3 className="font-extrabold text-sm text-stone-950 dark:text-white mt-1.5">{acc.name}</h3>
                {acc.store_name && <p className="text-[11px] text-stone-500 flex items-center gap-1"><Building2 className="w-3 h-3" /> {acc.store_name}</p>}
              </div>
              <div className="text-right">
                {acc.track_running_balance ? (
                  <>
                    <p className="text-base font-black font-mono tabular-nums text-stone-950 dark:text-white">
                      {formatPrimaryAmount(Number(acc.current_balance_original || 0), acc.currency)}
                    </p>
                    {acc.currency !== priCur && (
                      <p className="text-[10px] font-mono tabular-nums text-stone-500">
                        Eq. {formatPrimaryAmount(Number(acc.current_balance_primary || 0), priCur)}
                      </p>
                    )}
                  </>
                ) : (
                  <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">Sin saldo inicial</span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800 text-xs">
              <button type="button" onClick={() => { setFAmount(''); setFNotes(''); setModal({ kind: 'balance', account: acc }); }}
                className="min-h-11 sm:min-h-8 px-3 py-1 rounded-lg bg-stone-100 dark:bg-zinc-800 font-bold hover:bg-stone-200 dark:hover:bg-zinc-700 cursor-pointer">
                {acc.track_running_balance ? 'Ajuste Ledger' : 'Cargar Saldo Inicial'}
              </button>
              <button type="button" onClick={() => { setLedger([]); setModal({ kind: 'ledger', account: acc }); loadData(acc.id); }}
                className="min-h-11 sm:min-h-8 px-3 py-1 rounded-lg border border-stone-200 dark:border-zinc-700 font-bold hover:bg-stone-50 dark:hover:bg-zinc-800 cursor-pointer">
                Kardex
              </button>
            </div>
          </div>
        ))}
      </div>

      {(() => {
        const sortedTx = transfers;
        const visibleIds = sortedTx.map((t) => t.id);
        const allSelected = visibleIds.length > 0 && visibleIds.every((id) => txSelectedIds.has(id));
        const handleSort = (key: string) => {
          setTxSort((p) => toggleSort(p, key as TreasurySortKey));
          setTxPage(1);
        };

        return (
          <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 overflow-hidden">
            <div className="p-4 border-b border-stone-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-extrabold text-sm text-stone-950 dark:text-white">Remesas y Transferencias Internas</h2>
              <select aria-label="Filtrar remesas por estado" value={statusFilter} onChange={(e) => { setTxPage(1); setStatusFilter(e.target.value); }}
                className="min-h-11 sm:min-h-0 sm:h-8 px-2.5 py-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 text-base sm:text-xs font-bold">
                <option value="ALL">Todos los estados</option>
                <option value="IN_TRANSIT">En Tránsito</option>
                <option value="CONFIRMED">Confirmadas</option>
                <option value="DISCREPANCY">Con Discrepancia</option>
              </select>
            </div>
            {txSelectedIds.size > 0 && (
              <div className="p-3 pb-0">
                <TableSelectionBar
                  selectedCount={txSelectedIds.size}
                  onClear={() => setTxSelectedIds(new Set())}
                  onExportCsv={() => {
                    const chosen = sortedTx.filter((t) => txSelectedIds.has(t.id));
                    downloadRowsCsv(
                      'tesoreria-traslados.csv',
                      ['Folio', 'Tipo', 'Origen', 'Destino', 'Enviado', 'Moneda Envio', 'Recibido', 'Moneda Recibo', 'Estado'],
                      chosen.map((t) => [
                        t.transfer_number,
                        KIND_LABELS[t.transfer_kind] || t.transfer_kind,
                        t.source_account_name || t.source_store_name || 'Caja POS',
                        t.destination_account_name,
                        Number(t.sent_amount_original).toFixed(2),
                        t.sent_currency,
                        t.received_amount_original !== null ? Number(t.received_amount_original).toFixed(2) : '',
                        t.received_currency,
                        formatAdminEnum(TREASURY_STATUS_LABELS, t.status),
                      ])
                    );
                  }}
                />
              </div>
            )}
            {loading ? (
              <div role="status" aria-busy="true" aria-label="Cargando tesorería" className="p-4 space-y-2.5">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-14 rounded-xl bg-stone-200/70 dark:bg-zinc-800/70 animate-pulse" />
                ))}
              </div>
            ) : (
              <>
                <div className="px-3 pt-3 lg:hidden">
                  <TableMobileSortBar
                    options={[
                      { value: 'folio' as TreasurySortKey, label: 'Folio / Fecha' },
                      { value: 'sent' as TreasurySortKey, label: 'Monto enviado' },
                      { value: 'received' as TreasurySortKey, label: 'Monto recibido' },
                      { value: 'route' as TreasurySortKey, label: 'Ruta / Cuentas' },
                      { value: 'status' as TreasurySortKey, label: 'Estado' },
                    ]}
                    sort={txSort}
                    onSort={handleSort}
                    className="mb-0"
                  />
                </div>
                <ResponsiveDataView
                items={sortedTx}
                getKey={(t) => t.id}
                emptyState={<div className="p-6 text-center text-stone-500 text-xs">Sin transferencias registradas.</div>}
                mobileClassName="p-3 space-y-3"
                renderDesktop={() => (
                  <Table wrapperClassName="max-h-[70dvh]" className="text-xs">
                    <TableHeader sticky>
                      <TableRow className="hover:bg-transparent text-[10px]">
<<<<<<< ours
                        <TableHead className="w-10 px-3">
                          <input type="checkbox" aria-label="Seleccionar todas las remesas" checked={allSelected} onChange={() => setTxSelectedIds((p) => toggleAllRowIds(p, visibleIds))} className="h-4 w-4 rounded border-stone-300 dark:border-zinc-700 accent-amber-600 cursor-pointer" />
=======
                        <TableHead className="w-11 px-2">
                          <label className="inline-flex min-h-11 min-w-11 items-center justify-center cursor-pointer">
                            <input type="checkbox" aria-label="Seleccionar todas las remesas" checked={allSelected} onChange={() => setTxSelectedIds((p) => toggleAllRowIds(p, visibleIds))} className="h-4 w-4 rounded border-stone-300 dark:border-zinc-700 accent-amber-600 cursor-pointer" />
                          </label>
>>>>>>> theirs
                        </TableHead>
                        <TableSortHeader sortKey="folio" sort={txSort} onSort={handleSort}>Folio / Tipo</TableSortHeader>
                        <TableSortHeader sortKey="route" sort={txSort} onSort={handleSort}>Origen → Destino</TableSortHeader>
                        <TableSortHeader sortKey="sent" sort={txSort} onSort={handleSort} align="right">Enviado</TableSortHeader>
                        <TableSortHeader sortKey="received" sort={txSort} onSort={handleSort} align="right">Recibido</TableSortHeader>
                        <TableSortHeader sortKey="status" sort={txSort} onSort={handleSort} align="center">Estado</TableSortHeader>
                        <TableHead className="text-right p-3 text-[10px]">Acción</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody className="divide-y divide-stone-100 dark:divide-zinc-800">
                      {sortedTx.map((t) => (
                        <TableRow key={t.id}>
<<<<<<< ours
                          <td className="w-10 p-3">
                            <input type="checkbox" aria-label={`Seleccionar traslado ${t.transfer_number}`} checked={txSelectedIds.has(t.id)} onChange={() => setTxSelectedIds((p) => toggleRowId(p, t.id))} className="h-4 w-4 rounded border-stone-300 dark:border-zinc-700 accent-amber-600 cursor-pointer" />
=======
                          <td className="w-11 p-1.5">
                            <label className="inline-flex min-h-11 min-w-11 items-center justify-center cursor-pointer">
                              <input type="checkbox" aria-label={`Seleccionar traslado ${t.transfer_number}`} checked={txSelectedIds.has(t.id)} onChange={() => setTxSelectedIds((p) => toggleRowId(p, t.id))} className="h-4 w-4 rounded border-stone-300 dark:border-zinc-700 accent-amber-600 cursor-pointer" />
                            </label>
>>>>>>> theirs
                          </td>
                          <td className="p-3">
                            <p className="font-mono font-bold text-stone-950 dark:text-white">{t.transfer_number}</p>
                            <p className="text-[11px] text-stone-500">{KIND_LABELS[t.transfer_kind] || t.transfer_kind}</p>
                          </td>
                          <td className="p-3">
                            <p className="font-semibold text-stone-800 dark:text-zinc-200">{t.source_account_name || t.source_store_name || 'Caja POS'} → {t.destination_account_name}</p>
                            {t.notes && <p className="text-[11px] text-stone-500 truncate max-w-xs">{t.notes}</p>}
                          </td>
                          <td className="p-3 text-right font-mono font-bold">
                            {Number(t.sent_amount_original).toFixed(2)} {t.sent_currency}
                            {Number(t.fee_amount_primary) > 0 && <p className="text-[10px] text-stone-500">Fee: {Number(t.fee_amount_primary).toFixed(2)} {priCur}</p>}
                          </td>
                          <td className="p-3 text-right font-mono font-bold">
                            {t.received_amount_original !== null ? `${Number(t.received_amount_original).toFixed(2)} ${t.received_currency}` : '—'}
                          </td>
                          <td className="p-3 text-center">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${STATUS_CLASS[t.status] || ''}`}>
                              {formatAdminEnum(TREASURY_STATUS_LABELS, t.status)}
                            </span>
                          </td>
                          <td className="p-3 text-right space-x-1.5">
                            {t.proof_image_url && <a href={t.proof_image_url} target="_blank" rel="noreferrer" className="underline text-emerald-700 font-semibold">Comprobante</a>}
                            {t.status === 'IN_TRANSIT' && (
                              <button type="button" onClick={() => { setFReceived(String(t.sent_amount_original)); setFNotes(''); setModal({ kind: 'confirm', tx: t }); }}
                                className="min-h-11 sm:min-h-8 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-500 cursor-pointer inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" /> Confirmar
                              </button>
                            )}
                          </td>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
                renderMobileCard={(t) => (
                  <div className="rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50/50 dark:bg-zinc-900/50 p-3.5 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono font-bold text-stone-950 dark:text-white">{t.transfer_number}</p>
                        <p className="text-[11px] text-stone-500">{KIND_LABELS[t.transfer_kind] || t.transfer_kind}</p>
                      </div>
                      <span className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-bold ${STATUS_CLASS[t.status] || ''}`}>
                        {formatAdminEnum(TREASURY_STATUS_LABELS, t.status)}
                      </span>
                    </div>
                    <p className="font-semibold text-stone-800 dark:text-zinc-200 leading-snug">
                      {t.source_account_name || t.source_store_name || 'Caja POS'} → {t.destination_account_name}
                    </p>
                    {t.notes && <p className="text-[11px] text-stone-500 line-clamp-2">{t.notes}</p>}
                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-stone-200/70 dark:border-zinc-800">
                      <div>
                        <p className="text-[10px] uppercase text-stone-500 font-bold">Enviado</p>
                        <p className="font-mono font-bold text-stone-900 dark:text-white">
                          {Number(t.sent_amount_original).toFixed(2)} {t.sent_currency}
                        </p>
                        {Number(t.fee_amount_primary) > 0 && (
                          <p className="text-[10px] text-stone-500 font-mono">Fee: {Number(t.fee_amount_primary).toFixed(2)} {priCur}</p>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] uppercase text-stone-500 font-bold">Recibido</p>
                        <p className="font-mono font-bold text-stone-900 dark:text-white">
                          {t.received_amount_original !== null ? `${Number(t.received_amount_original).toFixed(2)} ${t.received_currency}` : '—'}
                        </p>
                      </div>
                    </div>
                    {(t.proof_image_url || t.status === 'IN_TRANSIT') && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {t.proof_image_url && (
                          <a
                            href={t.proof_image_url}
                            target="_blank"
                            rel="noreferrer"
                            className="min-h-11 px-3 rounded-xl border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-semibold inline-flex items-center justify-center"
                          >
                            Ver comprobante
                          </a>
                        )}
                        {t.status === 'IN_TRANSIT' && (
                          <button
                            type="button"
                            onClick={() => { setFReceived(String(t.sent_amount_original)); setFNotes(''); setModal({ kind: 'confirm', tx: t }); }}
                            className="flex-1 min-h-11 px-3 rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-500 cursor-pointer inline-flex items-center justify-center gap-1.5"
                          >
                            <CheckCircle2 className="w-4 h-4" /> Confirmar recepción
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              />
              </>
            )}
            {txPagination.total > 0 && (
              <div className="p-3 border-t border-stone-100 dark:border-zinc-800">
                <TablePaginationBar
                  page={txPage}
                  totalPages={txPagination.totalPages}
                  totalItems={txPagination.total}
                  pageSize={txPageSize}
                  onPageChange={setTxPage}
                  onPageSizeChange={(n) => { setTxPageSize(n); setTxPage(1); }}
                  itemLabel="remesas"
                  isLoading={loading}
                />
              </div>
            )}
          </div>
        );
      })()}

      <TreasuryModals
        modal={modal}
        busy={busy}
        onClose={() => setModal(null)}
        accounts={accounts}
        stores={stores}
        ledger={ledger}
        curChoices={curChoices}
        fName={fName}
        setFName={setFName}
        fScope={fScope}
        setFScope={setFScope}
        fType={fType}
        setFType={setFType}
        fStoreId={fStoreId}
        setFStoreId={setFStoreId}
        fCurrency={fCurrency}
        setFCurrency={setFCurrency}
        fKind={fKind}
        setFKind={setFKind}
        fSrcId={fSrcId}
        setFSrcId={setFSrcId}
        fDstId={fDstId}
        setFDstId={setFDstId}
        fAmount={fAmount}
        setFAmount={setFAmount}
        fFee={fFee}
        setFFee={setFFee}
        fReceived={fReceived}
        setFReceived={setFReceived}
        fRate={fRate}
        setFRate={setFRate}
        fAutoConfirm={fAutoConfirm}
        setFAutoConfirm={setFAutoConfirm}
        fNotes={fNotes}
        setFNotes={setFNotes}
        fProof={fProof}
        setFProof={setFProof}
        onAccountSubmit={handleAccountSubmit}
        onBalanceSubmit={handleBalanceSubmit}
        onTransferSubmit={handleTransferSubmit}
        onConfirmSubmit={handleConfirmSubmit}
      />
    </div>
  );
}

export default function TreasuryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  return <Suspense fallback={null}><TreasuryPageInner slug={slug} /></Suspense>;
}
