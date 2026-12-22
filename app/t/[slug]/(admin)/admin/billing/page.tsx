'use client';

import dynamic from 'next/dynamic';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
<<<<<<< ours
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
=======
>>>>>>> theirs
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
import {
  AlertTriangle, CheckCircle2, Plus,
  Printer, Receipt, Search, Truck,
} from 'lucide-react';
import { toast } from 'sonner';
import { DEFAULT_BILLING_POLICY, type TenantBillingPolicy } from '@/lib/fiscal/types';
import { BillingTables, type DocSortKey } from './billing-tables';
<<<<<<< ours
=======
import { FiscalBooksExportBar, type FiscalBooksStoreOption } from './fiscal-books-export-bar';
import type { BillingIssueSeriesOption } from './billing-issue-modal';
>>>>>>> theirs

const BillingIssueModal = dynamic(() => import('./billing-issue-modal').then((m) => m.BillingIssueModal));
const BillingCreditVoidModal = dynamic(() => import('./billing-credit-void-modal').then((m) => m.BillingCreditVoidModal));
const BillingWithholdingModal = dynamic(() => import('./billing-withholding-modal').then((m) => m.BillingWithholdingModal));
const BillingSettingsTab = dynamic(() => import('./billing-settings-tab').then((m) => m.BillingSettingsTab));
const BillingPrintDrawer = dynamic(() => import('./billing-print-drawer').then((m) => m.BillingPrintDrawer));
const WaybillIssueModal = dynamic(() => import('@/components/fiscal/waybill-issue-modal').then((m) => m.WaybillIssueModal));

type TabKey = 'DOCUMENTS' | 'WITHHOLDINGS' | 'WAYBILLS' | 'SETTINGS';

function AdminBillingPageInner() {
  const { slug } = useParams<{ slug: string }>();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get('q') ?? '';
  const [tab, setTab] = useState<TabKey>(() =>
    parseEnumParam(searchParams.get('tab'), ['DOCUMENTS', 'WITHHOLDINGS', 'WAYBILLS', 'SETTINGS'] as const, 'DOCUMENTS')
  );
  const [summary, setSummary] = useState<Record<string, unknown>>({});
  const [docs, setDocs] = useState<Array<Record<string, unknown>>>([]);
  const [vouchers, setVouchers] = useState<Array<Record<string, unknown>>>([]);
  const [waybills, setWaybills] = useState<Array<Record<string, unknown>>>([]);
  const [stores, setStores] = useState<Array<Record<string, unknown>>>([]);
  const [series, setSeries] = useState<Array<Record<string, unknown>>>([]);
  const [taxRates, setTaxRates] = useState<Array<Record<string, unknown>>>([]);
  const [isLocalVenezuela, setIsLocalVenezuela] = useState(false);
  const [canWriteFiscal, setCanWriteFiscal] = useState(true);
  const [canManageSettings, setCanManageSettings] = useState(true);
  const [pendingContingencies, setPendingContingencies] = useState<Array<Record<string, unknown>>>([]);
  const [markingContingency, setMarkingContingency] = useState<string | null>(null);
  const [billingPolicy, setBillingPolicy] = useState<TenantBillingPolicy>(DEFAULT_BILLING_POLICY);
  const [concepts, setConcepts] = useState<Array<{ id: string; code: string; name: string; tax_category: string; rate_percent: string | number }>>([]);
  const [docTypeFilter, setDocTypeFilter] = useState<string>(() =>
    parseEnumParam(
      searchParams.get('type'),
      ['ALL', 'INVOICE', 'DELIVERY_NOTE', 'CREDIT_NOTE', 'DEBIT_NOTE'] as const,
      'ALL'
    )
  );
  const [search, setSearch] = useState(initialQ);
  const [debouncedSearch, setDebouncedSearch] = useState(initialQ.trim());
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [page, setPage] = useState(() => parsePositiveIntParam(searchParams.get('page'), 1));
  const [pageSize, setPageSize] = useState(25);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });
  const [docSort, setDocSort] = useState<SortState<DocSortKey>>(() =>
    parseSortParam(
      searchParams.get('sort_by'),
      searchParams.get('sort_dir'),
      ['document', 'party', 'date', 'total', 'status'] as const
    )
  );
  const docsAbortRef = useRef<AbortController | null>(null);

  const [issueOpen, setIssueOpen] = useState(false);
  const [whtOpen, setWhtOpen] = useState(false);
  const [wbOpen, setWbOpen] = useState(false);
  const [adjustTarget, setAdjustTarget] = useState<{ doc: Record<string, unknown>; mode: 'VOID' | 'CREDIT_NOTE' | 'DEBIT_NOTE' } | null>(null);
  const [printTarget, setPrintTarget] = useState<{ kind: 'DOCUMENT' | 'WITHHOLDING' | 'WAYBILL'; id: string } | null>(null);

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === debouncedSearch) return;
    const t = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
      setPage((prev) => (prev === 1 ? prev : 1));
    }, 300);
    return () => window.clearTimeout(t);
  }, [search, debouncedSearch]);

  useUrlQuerySync(
    {
      tab,
      type: docTypeFilter,
      q: debouncedSearch,
      page,
      sort_by: docSort?.key ?? '',
      sort_dir: docSort?.dir ?? '',
    },
    { tab: 'DOCUMENTS', type: 'ALL', q: '', page: 1, sort_by: '', sort_dir: '' }
  );

  const refreshSummary = useCallback(async () => {
    const sumR = await fetch(`/api/tenant/${slug}/fiscal/documents?summary=1`, { cache: 'no-store' }).then((r) => r.json());
    if (sumR.success) setSummary(sumR.summary || {});
  }, [slug]);

<<<<<<< ours
  const loadCatalog = useCallback(async () => {
    const [serR, taxR] = await Promise.all([
=======
  const loadPendingContingencies = useCallback(async () => {
    try {
      const res = await fetch(`/api/tenant/${slug}/fiscal/documents?contingency_pending=true&limit=50`, { cache: 'no-store' });
      const json = await res.json();
      if (json.success) {
        setPendingContingencies(json.documents || []);
      }
    } catch {
      // Silencioso para no bloquear pantalla principal
    }
  }, [slug]);

  const loadCatalog = useCallback(async () => {
    const [serR, taxR, pmR] = await Promise.all([
>>>>>>> theirs
      fetch(`/api/tenant/${slug}/fiscal/series`, { cache: 'no-store' }).then((r) => r.json()),
      fetch(`/api/tenant/${slug}/fiscal/taxes`, { cache: 'no-store' }).then((r) => r.json()),
      fetch(`/api/admin/${slug}/payment-methods`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
    ]);
    if (serR.success) {
      setStores(serR.stores || []);
      setSeries(serR.series || []);
      if (serR.billing_policy) setBillingPolicy({ ...DEFAULT_BILLING_POLICY, ...serR.billing_policy });
      if (typeof serR.can_write_fiscal === 'boolean') setCanWriteFiscal(serR.can_write_fiscal);
      if (typeof serR.can_manage_settings === 'boolean') {
        setCanManageSettings(serR.can_manage_settings);
        if (!serR.can_manage_settings) {
          setTab((prev) => (prev === 'SETTINGS' ? 'DOCUMENTS' : prev));
        }
      }
      if (typeof serR.is_local_venezuela === 'boolean') {
        setIsLocalVenezuela(serR.is_local_venezuela);
      }
    }
    if (taxR.success) {
      setTaxRates(taxR.tax_rates || []);
      setConcepts(taxR.withholding_concepts || []);
    }
<<<<<<< ours
=======
    if (typeof serR.is_local_venezuela !== 'boolean' && pmR && Array.isArray(pmR.active_plugins)) {
      setIsLocalVenezuela(pmR.active_plugins.includes('local_venezuela'));
    }
>>>>>>> theirs
  }, [slug]);

  const loadDocuments = useCallback(async () => {
    docsAbortRef.current?.abort();
    const controller = new AbortController();
    docsAbortRef.current = controller;
    setLoadingDocs(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: String(pageSize),
        documentType: docTypeFilter,
        search: debouncedSearch,
      });
      if (docSort) {
        qs.set('sort_by', docSort.key);
        qs.set('sort_dir', docSort.dir);
      }
      const [sumR, docsR] = await Promise.all([
        fetch(`/api/tenant/${slug}/fiscal/documents?summary=1`, { cache: 'no-store', signal: controller.signal }).then((r) => r.json()),
        fetch(`/api/tenant/${slug}/fiscal/documents?${qs}`, { cache: 'no-store', signal: controller.signal }).then((r) => r.json()),
      ]);
      if (controller.signal.aborted) return;
      if (sumR.success) setSummary(sumR.summary || {});
      if (docsR.success) {
        setDocs(docsR.documents || []);
        setPagination({
          total: Number(docsR.pagination?.total ?? docsR.documents?.length ?? 0),
          totalPages: Math.max(1, Number(docsR.pagination?.totalPages ?? 1)),
        });
      }
    } catch (err) {
      if ((err instanceof DOMException && err.name === 'AbortError') || controller.signal.aborted) return;
      toast.error('Error cargando documentos fiscales');
    } finally {
      if (!controller.signal.aborted) setLoadingDocs(false);
    }
  }, [slug, page, pageSize, docTypeFilter, debouncedSearch, docSort]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadCatalog();
<<<<<<< ours
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadCatalog]);
=======
      void loadPendingContingencies();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadCatalog, loadPendingContingencies]);
>>>>>>> theirs

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadDocuments();
    }, 0);
    return () => {
      window.clearTimeout(id);
      docsAbortRef.current?.abort();
    };
  }, [loadDocuments]);

  useEffect(() => {
    if (tab === 'WITHHOLDINGS') {
      fetch(`/api/tenant/${slug}/fiscal/withholdings`).then((r) => r.json()).then((d) => d.success && setVouchers(d.vouchers || []));
    } else if (tab === 'WAYBILLS') {
      fetch(`/api/tenant/${slug}/fiscal/waybills`).then((r) => r.json()).then((d) => d.success && setWaybills(d.waybills || []));
    }
  }, [slug, tab]);

  async function markContingencyReported(ids: string[], key: string) {
    if (ids.length === 0) return;
    setMarkingContingency(key);
    try {
      const body =
        ids.length === 1
          ? { action: 'MARK_CONTINGENCY_REPORTED', document_id: ids[0] }
          : { action: 'MARK_CONTINGENCY_REPORTED', document_ids: ids };
      const res = await fetch(`/api/tenant/${slug}/fiscal/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error marcando contingencia como remitida');
      const idSet = new Set(ids);
      setPendingContingencies((prev) => prev.filter((row) => !idSet.has(String(row.id))));
      setDocs((prev) =>
        prev.map((row) =>
          idSet.has(String(row.id))
            ? { ...row, contingency_reported_at: new Date().toISOString() }
            : row
        )
      );
      toast.success(
        ids.length === 1
          ? 'Contingencia Art. 7 marcada como remitida'
          : `${json.updated_count || ids.length} contingencias marcadas como remitidas`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setMarkingContingency(null);
    }
  }

  async function convertDeliveryNote(dn: Record<string, unknown>) {
    try {
      const res = await fetch(`/api/tenant/${slug}/fiscal/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ISSUE',
          idempotency_key: crypto.randomUUID(),
          direction: 'SALE',
          document_type: 'INVOICE',
          delivery_note_ids: [String(dn.id)],
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error');
      toast.success(`Nota de Entrega convertida a ${json.document.document_number}`);
      setDocs((prev) => [
        json.document,
        ...prev.map((row) => (row.id === dn.id ? { ...row, converted_to_invoice_id: json.document.id } : row)),
      ]);
      refreshSummary();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-stone-950 dark:text-white">
            Facturación y documentos
          </h1>
          <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5">
            Facturas fiscales, notas de entrega, retenciones y libros del período
          </p>
        </div>
<<<<<<< ours
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setWhtOpen(true)}
            className="min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-stone-800 dark:text-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Receipt className="w-3.5 h-3.5" /> Retención
          </button>
          <button
            type="button"
            onClick={() => setWbOpen(true)}
            className="min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-stone-800 dark:text-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Truck className="w-3.5 h-3.5" /> Guía
          </button>
          <button
            type="button"
            onClick={() => setIssueOpen(true)}
            className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" /> Emitir Doc.
          </button>
        </div>
=======
        {canWriteFiscal && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setWhtOpen(true)}
              className="min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-lg border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-stone-700 dark:text-zinc-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Receipt className="w-3.5 h-3.5 text-stone-500 dark:text-zinc-400" /> Retención
            </button>
            <button
              type="button"
              onClick={() => setWbOpen(true)}
              className="min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-lg border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-stone-700 dark:text-zinc-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Truck className="w-3.5 h-3.5 text-stone-500 dark:text-zinc-400" /> Guía
            </button>
            <button
              type="button"
              onClick={() => setIssueOpen(true)}
              className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> Emitir documento
            </button>
          </div>
        )}
>>>>>>> theirs
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-stone-200/80 dark:divide-zinc-800 rounded-xl bg-white dark:bg-[#141416] border border-stone-200/80 dark:border-zinc-800">
        {[
          { label: 'Facturas del mes', val: Number(summary.sales_invoiced_primary || 0).toFixed(2), sub: `${Number(summary.sales_invoices_count || 0)} docs · Imp. ${Number(summary.sales_tax_primary || 0).toFixed(2)}` },
          { label: 'Notas de entrega abiertas', val: String(Number(summary.pending_delivery_notes_count || 0)), sub: `Por facturar: ${Number(summary.pending_delivery_notes_primary || 0).toFixed(2)}` },
          { label: 'Notas de crédito y débito', val: `${Number(summary.sales_credit_notes_count || 0)} / ${Number(summary.sales_debit_notes_count || 0)}`, sub: `Retenciones: ${Number(summary.withholding_vouchers_count || 0)}` },
          { label: 'Guías y envíos', val: String(Number(summary.active_waybills_count || 0)), sub: `En cola: ${Number(summary.edi_queued_count || 0)} · Rechazados: ${Number(summary.edi_rejected_count || 0)}` },
        ].map((k) => (
          <div key={k.label} className="px-4 py-3.5 sm:px-5">
            <p className="text-xs font-medium text-stone-500 dark:text-zinc-400">
              {k.label}
            </p>
            <p className="text-2xl font-semibold tracking-tight font-mono tabular-nums text-stone-950 dark:text-white mt-1">
              {k.val}
            </p>
            <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5 tabular-nums">
              {k.sub}
            </p>
          </div>
        ))}
      </div>

<<<<<<< ours
      <div className="flex w-full sm:w-auto sm:inline-flex overflow-x-auto flex-nowrap gap-1 p-1 rounded-2xl bg-stone-200/70 dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800">
        {(['DOCUMENTS', 'WITHHOLDINGS', 'WAYBILLS', 'SETTINGS'] as TabKey[]).map((k) => (
=======
      {isLocalVenezuela && (
        <FiscalBooksExportBar slug={slug} stores={stores as unknown as FiscalBooksStoreOption[]} />
      )}

      {pendingContingencies.length > 0 && (
        <section
          aria-label="Contingencias Art. 7 pendientes de remitir"
          className="rounded-2xl border border-amber-300 dark:border-amber-800/80 bg-amber-50/80 dark:bg-amber-950/25 p-3.5 sm:p-4 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start sm:items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
              <div>
                <h2 className="text-xs font-extrabold text-amber-950 dark:text-amber-200 flex items-center gap-2">
                  Contingencias Art. 7 pendientes de remitir
                  <span className="px-2 py-0.5 rounded-full bg-amber-200 dark:bg-amber-900 text-amber-950 dark:text-amber-100 text-[10px] font-mono font-black">
                    {pendingContingencies.length}
                  </span>
                </h2>
                <p className="text-[11px] text-amber-800 dark:text-amber-300">
                  Facturas de talonario físico emitidas bajo contingencia (límite de reporte: día siguiente en imprenta digital / SENIAT).
                </p>
              </div>
            </div>
            {canWriteFiscal && pendingContingencies.length > 1 && (
              <button
                type="button"
                disabled={markingContingency !== null}
                onClick={() => void markContingencyReported(pendingContingencies.map((d) => String(d.id)), 'ALL')}
                className="min-h-11 sm:min-h-0 sm:h-8 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {markingContingency === 'ALL' ? 'Marcando...' : 'Marcar todas remitidas'}
              </button>
            )}
          </div>

          <div className="divide-y divide-amber-200/70 dark:divide-amber-900/50 max-h-44 overflow-y-auto rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-white/80 dark:bg-zinc-900/60">
            {pendingContingencies.map((d) => {
              const docId = String(d.id);
              return (
                <div key={docId} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 font-mono font-bold text-stone-900 dark:text-white">
                      <span>{String(d.document_number)}</span>
                      {Boolean(d.control_code) && (
                        <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                          Ctrl: {String(d.control_code)}
                        </span>
                      )}
                      <span className="text-[11px] font-normal text-stone-500 dark:text-zinc-400">
                        {String(d.issue_date || '').slice(0, 10)}
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-600 dark:text-zinc-300 truncate">
                      {String(d.party_name)} · {String(d.currency)} {Number(d.total_primary || 0).toFixed(2)}
                      {d.contingency_reason ? ` · ${String(d.contingency_reason)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPrintTarget({ kind: 'DOCUMENT', id: docId })}
                      className="min-h-11 sm:min-h-0 sm:h-8 px-2.5 rounded-lg border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-stone-100 dark:hover:bg-zinc-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" /> Ver
                    </button>
                    {canWriteFiscal && (
                      <button
                        type="button"
                        disabled={markingContingency !== null}
                        onClick={() => void markContingencyReported([docId], docId)}
                        className="min-h-11 sm:min-h-0 sm:h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {markingContingency === docId ? 'Marcando...' : 'Marcar remitida'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="border-b border-stone-200 dark:border-zinc-800 flex overflow-x-auto flex-nowrap gap-5">
        {(['DOCUMENTS', 'WITHHOLDINGS', 'WAYBILLS', ...(canManageSettings ? ['SETTINGS'] : [])] as TabKey[]).map((k) => (
>>>>>>> theirs
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
<<<<<<< ours
            className={`shrink-0 whitespace-nowrap min-h-11 sm:min-h-0 px-3.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
=======
            className={`shrink-0 whitespace-nowrap min-h-11 sm:min-h-0 pb-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
>>>>>>> theirs
              tab === k
                ? 'border-stone-950 dark:border-white text-stone-950 dark:text-white'
                : 'border-transparent text-stone-500 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            {k === 'DOCUMENTS' ? 'Documentos' : k === 'WITHHOLDINGS' ? 'Retenciones' : k === 'WAYBILLS' ? 'Guías de despacho' : 'Configuración fiscal'}
          </button>
        ))}
      </div>

      {tab === 'DOCUMENTS' && (
        <div className="rounded-xl bg-white dark:bg-[#141416] border border-stone-200/80 dark:border-zinc-800 overflow-hidden">
          <div className="flex flex-wrap items-center gap-2.5 px-4 py-3 border-b border-stone-200/80 dark:border-zinc-800 bg-stone-50/40 dark:bg-zinc-900/30">
            <select
<<<<<<< ours
              className="min-h-11 sm:min-h-0 sm:h-9 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-3 text-base sm:text-xs font-bold text-stone-800 dark:text-zinc-200"
=======
              className="min-h-11 sm:min-h-0 sm:h-9 rounded-lg border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-base sm:text-xs font-medium text-stone-800 dark:text-zinc-200"
>>>>>>> theirs
              value={docTypeFilter}
              onChange={(e) => {
                setDocTypeFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">Todos los tipos</option>
              <option value="INVOICE">Facturas fiscales</option>
              <option value="DELIVERY_NOTE">Notas de entrega (0% IVA)</option>
              <option value="CREDIT_NOTE">Notas de crédito</option>
              <option value="DEBIT_NOTE">Notas de débito</option>
            </select>
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                aria-label="Buscar documento fiscal"
<<<<<<< ours
                className="w-full min-h-11 sm:min-h-0 sm:h-9 pl-8 pr-3 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 text-base sm:text-xs text-stone-900 dark:text-white placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                placeholder="Buscar N°, cliente o ID fiscal..."
=======
                className="w-full min-h-11 sm:min-h-0 sm:h-9 pl-8 pr-3 rounded-lg border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-base sm:text-xs text-stone-900 dark:text-white placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-stone-400/30"
                placeholder="Buscar por número, cliente o RIF"
>>>>>>> theirs
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          {loadingDocs ? (
<<<<<<< ours
            <div role="status" aria-busy="true" aria-label="Cargando documentos fiscales" className="space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-14 rounded-2xl bg-stone-200/70 dark:bg-zinc-800/70 animate-pulse" />
=======
            <div role="status" aria-busy="true" aria-label="Cargando documentos fiscales" className="p-4 space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-12 rounded-lg bg-stone-100 dark:bg-zinc-800/60" />
>>>>>>> theirs
              ))}
            </div>
          ) : (
            <BillingTables
              tab="DOCUMENTS"
              docs={docs}
              vouchers={vouchers}
              waybills={waybills}
              page={page}
              totalPages={pagination.totalPages}
              totalItems={pagination.total}
              pageSize={pageSize}
              isLoading={loadingDocs}
              docSort={docSort}
              onDocSort={(key) => {
                setDocSort((prev) => toggleSort(prev, key));
                setPage(1);
              }}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next);
                setPage(1);
              }}
              onPrint={setPrintTarget}
              onConvertDeliveryNote={convertDeliveryNote}
              onAdjust={setAdjustTarget}
<<<<<<< ours
=======
              readOnly={!canWriteFiscal}
              embedded
              onIssue={() => setIssueOpen(true)}
>>>>>>> theirs
            />
          )}
        </div>
      )}

      {(tab === 'WITHHOLDINGS' || tab === 'WAYBILLS') && (
        <BillingTables tab={tab} docs={docs} vouchers={vouchers} waybills={waybills} onPrint={setPrintTarget} onConvertDeliveryNote={convertDeliveryNote} onAdjust={setAdjustTarget} />
      )}

<<<<<<< ours
      {tab === 'SETTINGS' && (
=======
      {tab === 'SETTINGS' && canManageSettings && (
>>>>>>> theirs
        <BillingSettingsTab
          slug={slug}
          stores={stores}
          series={series}
          taxRates={taxRates}
          billingPolicy={billingPolicy}
<<<<<<< ours
=======
          readOnly={!canManageSettings}
>>>>>>> theirs
          onPolicySaved={setBillingPolicy}
          onRefresh={() => {
            void loadCatalog();
            void loadDocuments();
          }}
        />
      )}

      {issueOpen && (
        <BillingIssueModal
          slug={slug}
          stores={stores as Array<{ id: string; name: string }>}
          series={series as unknown as BillingIssueSeriesOption[]}
          taxRates={taxRates as Array<{ id: string; code: string; name: string; rate_percent: string | number; tax_category: string; tax_scope: string; is_default: boolean }>}
          onClose={() => setIssueOpen(false)}
          onIssued={(newDoc) => {
            setIssueOpen(false);
            setDocs((prev) => [newDoc, ...prev]);
            if (newDoc.is_contingency) void loadPendingContingencies();
            refreshSummary();
          }}
        />
      )}
      {adjustTarget && (
        <BillingCreditVoidModal
          slug={slug}
          document={adjustTarget.doc}
          initialMode={adjustTarget.mode}
          timeZone={
            (stores.find((s) => String(s.id) === String(adjustTarget.doc.store_id))?.timezone as string | undefined) ??
            (stores[0]?.timezone as string | undefined)
          }
          onClose={() => setAdjustTarget(null)}
          onDone={({ voidedDoc, newDocument }) => {
            setAdjustTarget(null);
            if (voidedDoc) {
              setDocs((prev) => prev.map((r) => (r.id === voidedDoc.id ? { ...r, ...voidedDoc } : r)));
              void loadPendingContingencies();
            } else if (newDocument) {
              setDocs((prev) => [newDocument, ...prev]);
            }
            refreshSummary();
          }}
        />
      )}
      {whtOpen && (
        <BillingWithholdingModal
          slug={slug}
          documents={docs}
          concepts={concepts}
          onClose={() => setWhtOpen(false)}
          onRecorded={() => {
            setWhtOpen(false);
            setTab('WITHHOLDINGS');
            void loadDocuments();
          }}
        />
      )}
      {wbOpen && (
        <WaybillIssueModal slug={slug} stores={stores as Array<{ id: string; name: string }>} onClose={() => setWbOpen(false)} onIssued={(wb) => { setWbOpen(false); setWaybills((prev) => [wb, ...prev]); setTab('WAYBILLS'); refreshSummary(); }} />
      )}
      <BillingPrintDrawer slug={slug} target={printTarget} onClose={() => setPrintTarget(null)} />
    </div>
  );
}

export default function AdminBillingPage() {
  return (
    <Suspense fallback={null}>
      <AdminBillingPageInner />
    </Suspense>
  );
}
