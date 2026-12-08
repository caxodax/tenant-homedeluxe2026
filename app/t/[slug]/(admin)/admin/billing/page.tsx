'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  FileCheck2, FileText, FileWarning, Plus, Receipt,
  Search, Settings2, Truck,
} from 'lucide-react';
import { toast } from 'sonner';
import { DEFAULT_BILLING_POLICY, type TenantBillingPolicy } from '@/lib/fiscal/types';
import { BillingTables } from './billing-tables';

const BillingIssueModal = dynamic(() => import('./billing-issue-modal').then((m) => m.BillingIssueModal));
const BillingCreditVoidModal = dynamic(() => import('./billing-credit-void-modal').then((m) => m.BillingCreditVoidModal));
const BillingWithholdingModal = dynamic(() => import('./billing-withholding-modal').then((m) => m.BillingWithholdingModal));
const BillingSettingsTab = dynamic(() => import('./billing-settings-tab').then((m) => m.BillingSettingsTab));
const BillingPrintDrawer = dynamic(() => import('./billing-print-drawer').then((m) => m.BillingPrintDrawer));
const WaybillIssueModal = dynamic(() => import('@/components/fiscal/waybill-issue-modal').then((m) => m.WaybillIssueModal));

type TabKey = 'DOCUMENTS' | 'WITHHOLDINGS' | 'WAYBILLS' | 'SETTINGS';

export default function AdminBillingPage() {
  const { slug } = useParams<{ slug: string }>();
  const [tab, setTab] = useState<TabKey>('DOCUMENTS');
  const [summary, setSummary] = useState<Record<string, unknown>>({});
  const [docs, setDocs] = useState<Array<Record<string, unknown>>>([]);
  const [nextCursor, setNextCursor] = useState<{ createdAt: string; id: string } | null>(null);
  const [vouchers, setVouchers] = useState<Array<Record<string, unknown>>>([]);
  const [waybills, setWaybills] = useState<Array<Record<string, unknown>>>([]);
  const [stores, setStores] = useState<Array<Record<string, unknown>>>([]);
  const [series, setSeries] = useState<Array<Record<string, unknown>>>([]);
  const [taxRates, setTaxRates] = useState<Array<Record<string, unknown>>>([]);
  const [billingPolicy, setBillingPolicy] = useState<TenantBillingPolicy>(DEFAULT_BILLING_POLICY);
  const [concepts, setConcepts] = useState<Array<{ id: string; code: string; name: string; tax_category: string; rate_percent: string | number }>>([]);
  const [docTypeFilter, setDocTypeFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const [issueOpen, setIssueOpen] = useState(false);
  const [whtOpen, setWhtOpen] = useState(false);
  const [wbOpen, setWbOpen] = useState(false);
  const [adjustTarget, setAdjustTarget] = useState<{ doc: Record<string, unknown>; mode: 'VOID' | 'CREDIT_NOTE' | 'DEBIT_NOTE' } | null>(null);
  const [printTarget, setPrintTarget] = useState<{ kind: 'DOCUMENT' | 'WITHHOLDING' | 'WAYBILL'; id: string } | null>(null);

  const refreshSummary = useCallback(async () => {
    const sumR = await fetch(`/api/tenant/${slug}/fiscal/documents?summary=1`, { cache: 'no-store' }).then((r) => r.json());
    if (sumR.success) setSummary(sumR.summary || {});
  }, [slug]);

  const loadBase = useCallback(async () => {
    const qs = new URLSearchParams({ limit: '25', documentType: docTypeFilter, search });
    const [sumR, docsR, serR, taxR] = await Promise.all([
      fetch(`/api/tenant/${slug}/fiscal/documents?summary=1`, { cache: 'no-store' }).then((r) => r.json()),
      fetch(`/api/tenant/${slug}/fiscal/documents?${qs}`, { cache: 'no-store' }).then((r) => r.json()),
      fetch(`/api/tenant/${slug}/fiscal/series`, { cache: 'no-store' }).then((r) => r.json()),
      fetch(`/api/tenant/${slug}/fiscal/taxes`, { cache: 'no-store' }).then((r) => r.json()),
    ]);
    if (sumR.success) setSummary(sumR.summary || {});
    if (docsR.success) {
      setDocs(docsR.documents || []);
      setNextCursor(docsR.nextCursor || null);
    }
    if (serR.success) {
      setStores(serR.stores || []);
      setSeries(serR.series || []);
      if (serR.billing_policy) setBillingPolicy({ ...DEFAULT_BILLING_POLICY, ...serR.billing_policy });
    }
    if (taxR.success) {
      setTaxRates(taxR.tax_rates || []);
      setConcepts(taxR.withholding_concepts || []);
    }
  }, [slug, docTypeFilter, search]);

  useEffect(() => {
    loadBase();
  }, [loadBase]);

  useEffect(() => {
    if (tab === 'WITHHOLDINGS') {
      fetch(`/api/tenant/${slug}/fiscal/withholdings`).then((r) => r.json()).then((d) => d.success && setVouchers(d.vouchers || []));
    } else if (tab === 'WAYBILLS') {
      fetch(`/api/tenant/${slug}/fiscal/waybills`).then((r) => r.json()).then((d) => d.success && setWaybills(d.waybills || []));
    }
  }, [slug, tab]);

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

  async function loadMore() {
    if (!nextCursor) return;
    const qs = new URLSearchParams({
      limit: '25', documentType: docTypeFilter, search,
      cursorCreatedAt: nextCursor.createdAt, cursorId: nextCursor.id,
    });
    const d = await fetch(`/api/tenant/${slug}/fiscal/documents?${qs}`).then((r) => r.json());
    if (d.success) {
      setDocs((prev) => [...prev, ...(d.documents || [])]);
      setNextCursor(d.nextCursor || null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-stone-950 dark:text-white flex items-center gap-2">
            <FileCheck2 className="w-6 h-6 text-emerald-600" />
            Facturación & Documentos ERP
          </h1>
          <p className="text-xs text-stone-600 dark:text-zinc-400">
            Notas de Entrega (0% IVA), Facturas Fiscales, NC/ND, Retenciones, Guías y EDI multi-país.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setWhtOpen(true)}
            className="h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-stone-800 dark:text-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Receipt className="w-3.5 h-3.5" /> Retención
          </button>
          <button
            type="button"
            onClick={() => setWbOpen(true)}
            className="h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-stone-800 dark:text-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Truck className="w-3.5 h-3.5" /> Guía
          </button>
          <button
            type="button"
            onClick={() => setIssueOpen(true)}
            className="h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" /> Emitir Doc.
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Facturas Venta (Mes)', val: Number(summary.sales_invoiced_primary || 0).toFixed(2), sub: `${Number(summary.sales_invoices_count || 0)} docs · Imp: ${Number(summary.sales_tax_primary || 0).toFixed(2)}`, tone: 'text-emerald-700 dark:text-emerald-400', icon: FileCheck2 },
          { label: 'Notas Entrega Abiertas', val: String(Number(summary.pending_delivery_notes_count || 0)), sub: `Por facturar: ${Number(summary.pending_delivery_notes_primary || 0).toFixed(2)}`, tone: 'text-amber-700 dark:text-amber-400', icon: FileText },
          { label: 'NC / ND / Retenciones', val: `${Number(summary.sales_credit_notes_count || 0)} NC / ${Number(summary.sales_debit_notes_count || 0)} ND`, sub: `Retenciones: ${Number(summary.withholding_vouchers_count || 0)}`, tone: 'text-stone-950 dark:text-white', icon: FileWarning },
          { label: 'Guías & Cola EDI', val: `${Number(summary.active_waybills_count || 0)} guías`, sub: `EDI cola: ${Number(summary.edi_queued_count || 0)} · Rech: ${Number(summary.edi_rejected_count || 0)}`, tone: 'text-sky-700 dark:text-sky-400', icon: Truck },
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

      <div className="inline-flex flex-wrap gap-1 p-1 rounded-2xl bg-stone-200/70 dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800">
        {(['DOCUMENTS', 'WITHHOLDINGS', 'WAYBILLS', 'SETTINGS'] as TabKey[]).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
              tab === k
                ? 'bg-white dark:bg-zinc-800 text-stone-950 dark:text-white shadow-xs'
                : 'text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            {k === 'SETTINGS' && <Settings2 className="w-3.5 h-3.5" />}
            {k === 'DOCUMENTS' ? 'Documentos' : k === 'WITHHOLDINGS' ? 'Retenciones' : k === 'WAYBILLS' ? 'Guías de Despacho' : 'Reglas, Series & EDI'}
          </button>
        ))}
      </div>

      {tab === 'DOCUMENTS' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2.5 p-3 rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs">
            <select
              className="h-9 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-3 text-xs font-bold text-stone-800 dark:text-zinc-200"
              value={docTypeFilter}
              onChange={(e) => setDocTypeFilter(e.target.value)}
            >
              <option value="ALL">Todos los tipos</option>
              <option value="INVOICE">Facturas Fiscales</option>
              <option value="DELIVERY_NOTE">Notas de Entrega (0% IVA)</option>
              <option value="CREDIT_NOTE">Notas de Crédito</option>
              <option value="DEBIT_NOTE">Notas de Débito</option>
            </select>
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                className="w-full h-9 pl-8 pr-3 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 text-xs text-stone-900 dark:text-white placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                placeholder="Buscar N°, cliente o ID fiscal..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <BillingTables tab="DOCUMENTS" docs={docs} vouchers={vouchers} waybills={waybills} onPrint={setPrintTarget} onConvertDeliveryNote={convertDeliveryNote} onAdjust={setAdjustTarget} />
          {nextCursor && (
            <button type="button" onClick={loadMore} className="h-9 px-4 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-stone-700 dark:text-zinc-200 hover:bg-stone-50 cursor-pointer">
              Cargar más documentos
            </button>
          )}
        </div>
      )}

      {(tab === 'WITHHOLDINGS' || tab === 'WAYBILLS') && (
        <BillingTables tab={tab} docs={docs} vouchers={vouchers} waybills={waybills} onPrint={setPrintTarget} onConvertDeliveryNote={convertDeliveryNote} onAdjust={setAdjustTarget} />
      )}

      {tab === 'SETTINGS' && (
        <BillingSettingsTab slug={slug} stores={stores} series={series} taxRates={taxRates} billingPolicy={billingPolicy} onPolicySaved={setBillingPolicy} onRefresh={loadBase} />
      )}

      {issueOpen && (
        <BillingIssueModal
          slug={slug}
          stores={stores as Array<{ id: string; name: string }>}
          taxRates={taxRates as Array<{ id: string; code: string; name: string; rate_percent: string | number; tax_category: string; tax_scope: string; is_default: boolean }>}
          onClose={() => setIssueOpen(false)}
          onIssued={(newDoc) => {
            setIssueOpen(false);
            setDocs((prev) => [newDoc, ...prev]);
            refreshSummary();
          }}
        />
      )}
      {adjustTarget && (
        <BillingCreditVoidModal
          slug={slug}
          document={adjustTarget.doc}
          initialMode={adjustTarget.mode}
          onClose={() => setAdjustTarget(null)}
          onDone={({ voidedDoc, newDocument }) => {
            setAdjustTarget(null);
            if (voidedDoc) setDocs((prev) => prev.map((r) => (r.id === voidedDoc.id ? { ...r, ...voidedDoc } : r)));
            else if (newDocument) setDocs((prev) => [newDocument, ...prev]);
            refreshSummary();
          }}
        />
      )}
      {whtOpen && (
        <BillingWithholdingModal slug={slug} documents={docs} concepts={concepts} onClose={() => setWhtOpen(false)} onRecorded={() => { setWhtOpen(false); setTab('WITHHOLDINGS'); loadBase(); }} />
      )}
      {wbOpen && (
        <WaybillIssueModal slug={slug} stores={stores as Array<{ id: string; name: string }>} onClose={() => setWbOpen(false)} onIssued={(wb) => { setWbOpen(false); setWaybills((prev) => [wb, ...prev]); setTab('WAYBILLS'); refreshSummary(); }} />
      )}
      <BillingPrintDrawer slug={slug} target={printTarget} onClose={() => setPrintTarget(null)} />
    </div>
  );
}
