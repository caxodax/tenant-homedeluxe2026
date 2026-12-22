'use client';

import { useCallback, useEffect, useState } from 'react';
<<<<<<< ours
import { RefreshCw, Save } from 'lucide-react';
=======
import { Pencil, RefreshCw, Save, X } from 'lucide-react';
>>>>>>> theirs
import { toast } from 'sonner';
import { BillingPolicyCard } from '@/components/fiscal/billing-policy-card';
import type { TenantBillingPolicy } from '@/lib/fiscal/types';

interface AccountingMappingRow {
  operation_key: string;
  account_code: string;
  account_name: string;
  account_type?: string;
}

interface Props {
  slug: string;
  stores: Array<Record<string, unknown>>;
  series: Array<Record<string, unknown>>;
  taxRates: Array<Record<string, unknown>>;
  billingPolicy?: TenantBillingPolicy;
  readOnly?: boolean;
  onPolicySaved?: (policy: TenantBillingPolicy) => void;
  onRefresh: () => void;
}

const CARD_CLS = 'rounded-2xl border border-stone-200 dark:border-zinc-800 p-5 space-y-3 bg-white dark:bg-[#141416] shadow-xs';
const INPUT_CLS = 'w-full min-h-11 sm:min-h-0 sm:h-9 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-3 text-base sm:text-xs text-stone-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30';
const LBL_CLS = 'block text-[11px] font-semibold text-stone-600 dark:text-zinc-400 mb-1';

export function BillingSettingsTab({ slug, stores, series, taxRates, billingPolicy, readOnly = false, onPolicySaved, onRefresh }: Props) {
  const [selectedStoreId, setSelectedStoreId] = useState(String(stores[0]?.id || ''));
  const currentStore = stores.find((s) => String(s.id) === selectedStoreId) || stores[0];
  const [branchCode, setBranchCode] = useState(String(currentStore?.branch_fiscal_code || '0001'));
  const [fiscalName, setFiscalName] = useState(String(currentStore?.fiscal_name || ''));
  const [taxIdType, setTaxIdType] = useState(String(currentStore?.tax_id_type || ''));
  const [taxIdNumber, setTaxIdNumber] = useState(String(currentStore?.tax_id_number || ''));
  const [countryCode, setCountryCode] = useState(String(currentStore?.country_code || ''));

  const [editingSeriesId, setEditingSeriesId] = useState<string | null>(null);
  const [newDocType, setNewDocType] = useState('INVOICE');
  const [newCode, setNewCode] = useState('B');
  const [newPrefix, setNewPrefix] = useState('FAC-B-');
  const [newMode, setNewMode] = useState('STANDARD_INTERNAL');
  const [newProvider, setNewProvider] = useState('edi_rest_gateway');
  const [newIsContingency, setNewIsContingency] = useState(false);
  const [newAuthResolution, setNewAuthResolution] = useState('');
  const [newAuthRangeFrom, setNewAuthRangeFrom] = useState('');
  const [newAuthRangeTo, setNewAuthRangeTo] = useState('');

  const [ediConfigs, setEdiConfigs] = useState<Array<Record<string, unknown>>>([]);
  const [ediQueue, setEdiQueue] = useState<Array<Record<string, unknown>>>([]);
  const [providerCode, setProviderCode] = useState('edi_rest_gateway');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiToken, setApiToken] = useState('');

  const [rateCode, setRateCode] = useState('');
  const [rateName, setRateName] = useState('');
  const [ratePercent, setRatePercent] = useState('16');

<<<<<<< ours
=======
  const [mappings, setMappings] = useState<AccountingMappingRow[]>([]);
  const [canEditMappings, setCanEditMappings] = useState(!readOnly);
  const [loadingMappings, setLoadingMappings] = useState(true);
  const [savingMappings, setSavingMappings] = useState(false);

>>>>>>> theirs
  const loadEdi = useCallback(async () => {
    const res = await fetch(`/api/tenant/${slug}/fiscal/edi-config`);
    const json = await res.json();
    if (json.success) {
      setEdiConfigs(json.configs || []);
      setEdiQueue(json.dispatches || []);
    }
  }, [slug]);
<<<<<<< ours
=======

  const loadMappings = useCallback(async () => {
    setLoadingMappings(true);
    try {
      const res = await fetch(`/api/admin/${slug}/accounting/mappings`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setMappings(Array.isArray(json.mappings) ? json.mappings : []);
        setCanEditMappings(!readOnly && Boolean(json.can_edit ?? true));
      } else if (res.status === 403) {
        setCanEditMappings(false);
      }
    } catch {
      // Silencioso si no hay mapeos disponibles
    } finally {
      setLoadingMappings(false);
    }
  }, [slug, readOnly]);
>>>>>>> theirs

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
<<<<<<< ours
      if (active) void loadEdi();
=======
      if (active) {
        void loadEdi();
        void loadMappings();
      }
>>>>>>> theirs
    });
    return () => {
      active = false;
    };
<<<<<<< ours
  }, [loadEdi]);
=======
  }, [loadEdi, loadMappings]);

  async function saveMappings(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || !canEditMappings || mappings.length === 0) return;
    setSavingMappings(true);
    try {
      const res = await fetch(`/api/admin/${slug}/accounting/mappings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mappings: mappings.map((m) => ({
            operation_key: m.operation_key,
            account_code: m.account_code.trim(),
            account_name: m.account_name.trim(),
          })),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error || `Error HTTP ${res.status} al guardar el plan de cuentas`);
        return;
      }
      if (Array.isArray(json?.mappings)) setMappings(json.mappings);
      toast.success('Plan de cuentas contables actualizado');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error guardando plan de cuentas');
    } finally {
      setSavingMappings(false);
    }
  }

  function resetSeriesForm() {
    setEditingSeriesId(null);
    setNewDocType('INVOICE');
    setNewCode('B');
    setNewPrefix('FAC-B-');
    setNewMode('STANDARD_INTERNAL');
    setNewProvider('edi_rest_gateway');
    setNewIsContingency(false);
    setNewAuthResolution('');
    setNewAuthRangeFrom('');
    setNewAuthRangeTo('');
  }

  function startEditSeries(s: Record<string, unknown>) {
    setEditingSeriesId(String(s.id));
    if (s.store_id) setSelectedStoreId(String(s.store_id));
    setNewDocType(String(s.document_type || 'INVOICE'));
    setNewCode(String(s.code || ''));
    setNewPrefix(String(s.prefix || ''));
    const mode = String(s.emission_mode || 'STANDARD_INTERNAL');
    setNewMode(mode === 'HARDWARE_FISCAL' ? 'STANDARD_INTERNAL' : mode);
    setNewProvider(String(s.edi_provider_code || 'edi_rest_gateway'));
    setNewIsContingency(Boolean(s.is_contingency));
    setNewAuthResolution(s.auth_resolution_number ? String(s.auth_resolution_number) : '');
    setNewAuthRangeFrom(s.auth_range_from != null ? String(s.auth_range_from) : '');
    setNewAuthRangeTo(s.auth_range_to != null ? String(s.auth_range_to) : '');
  }
>>>>>>> theirs

  async function saveStoreFiscal(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch(`/api/tenant/${slug}/fiscal/series`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'UPDATE_STORE_FISCAL',
        store_id: selectedStoreId,
        fiscal_name: fiscalName || null,
        branch_fiscal_code: branchCode || '0001',
        tax_id_type: taxIdType || null,
        tax_id_number: taxIdNumber || null,
        country_code: countryCode || null,
      }),
    });
    const json = await res.json();
    if (!res.ok) return toast.error(json.error || 'Error');
    toast.success('Identidad fiscal de sede actualizada');
    onRefresh();
  }

  async function saveSeries(e: React.FormEvent) {
    e.preventDefault();
    if (newMode === 'HARDWARE_FISCAL') {
      toast.error('Máquina Fiscal no disponible aún — Usa Imprenta Digital autorizada (SNAT/2026/00093)');
      return;
    }
    const payload: Record<string, unknown> = {
      action: 'UPSERT_SERIES',
      store_id: selectedStoreId || null,
      channel: 'ALL',
      document_type: newDocType,
      code: newCode,
      prefix: newPrefix,
      emission_mode: newIsContingency ? 'STANDARD_INTERNAL' : newMode,
      edi_provider_code: !newIsContingency && newMode === 'ELECTRONIC_EDI' ? newProvider : null,
      is_contingency: newIsContingency,
      auth_resolution_number: newAuthResolution.trim() || null,
      auth_range_from: newAuthRangeFrom.trim() ? Number(newAuthRangeFrom) : null,
      auth_range_to: newAuthRangeTo.trim() ? Number(newAuthRangeTo) : null,
    };
    if (editingSeriesId) payload.id = editingSeriesId;

    const res = await fetch(`/api/tenant/${slug}/fiscal/series`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) return toast.error(json.error || 'Error');
    toast.success(editingSeriesId ? 'Serie documental actualizada' : 'Serie documental creada');
    resetSeriesForm();
    onRefresh();
  }

  async function saveTaxRate(e: React.FormEvent) {
    e.preventDefault();
    const pct = Number(ratePercent);
    const res = await fetch(`/api/tenant/${slug}/fiscal/taxes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'TAX_RATE',
        code: rateCode,
        name: rateName,
        tax_scope: 'LINE_TAX',
        tax_category: pct === 0 ? 'EXEMPT' : 'STANDARD',
        rate_percent: pct,
        is_exempt: pct === 0,
      }),
    });
    const json = await res.json();
    if (!res.ok) return toast.error(json.error || 'Error');
    toast.success('Tarifa guardada');
    setRateCode('');
    setRateName('');
    onRefresh();
  }

  async function saveEdiConfig(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch(`/api/tenant/${slug}/fiscal/edi-config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'SAVE_CONFIG', provider_code: providerCode, base_url: baseUrl, api_token: apiToken }),
    });
    const json = await res.json();
    if (!res.ok) return toast.error(json.error || 'Error');
    toast.success('Configuración de facturación electrónica guardada de forma segura');
    setApiToken('');
    loadEdi();
  }

  async function retryDispatch(dispatchId: string) {
    const res = await fetch(`/api/tenant/${slug}/fiscal/edi-config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'DISPATCH_NOW', dispatch_id: dispatchId }),
    });
    const json = await res.json();
    if (!res.ok) return toast.error(json.error || 'Error');
    toast.success(`Estado EDI: ${json.result?.status}`);
    loadEdi();
    onRefresh();
  }

  return (
    <div className="space-y-4">
      <BillingPolicyCard slug={slug} initialPolicy={billingPolicy} onSaved={onPolicySaved} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form onSubmit={saveStoreFiscal} className={CARD_CLS}>
          <h3 className="font-extrabold text-sm text-stone-950 dark:text-white">Identidad Fiscal por Sucursal</h3>
          <label className="block">
            <span className={LBL_CLS}>Sucursal</span>
            <select className={INPUT_CLS} value={selectedStoreId} onChange={(e) => setSelectedStoreId(e.target.value)}>
              {stores.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="block">
              <span className={LBL_CLS}>Cód. Sede</span>
              <input className={INPUT_CLS} placeholder="0001" value={branchCode} onChange={(e) => setBranchCode(e.target.value)} />
            </label>
            <label className="block">
              <span className={LBL_CLS}>Tipo ID</span>
              <input className={INPUT_CLS} placeholder="TAX / J" value={taxIdType} onChange={(e) => setTaxIdType(e.target.value)} />
            </label>
            <label className="block">
              <span className={LBL_CLS}>N° ID Fiscal</span>
              <input className={INPUT_CLS} placeholder="Identificación fiscal" value={taxIdNumber} onChange={(e) => setTaxIdNumber(e.target.value)} />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="block sm:col-span-2">
              <span className={LBL_CLS}>Razón Social</span>
              <input className={INPUT_CLS} placeholder="Razón social del comercio" value={fiscalName} onChange={(e) => setFiscalName(e.target.value)} />
            </label>
            <label className="block">
              <span className={LBL_CLS}>País (ISO-2)</span>
              <input className={INPUT_CLS} maxLength={2} placeholder="US / ES / VE" value={countryCode} onChange={(e) => setCountryCode(e.target.value.toUpperCase())} />
            </label>
          </div>
          <button type="submit" className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
            <Save className="w-3.5 h-3.5" /> Guardar Sede
          </button>
        </form>

<<<<<<< ours
        <form onSubmit={createSeries} className={CARD_CLS}>
          <h3 className="font-extrabold text-sm text-stone-950 dark:text-white">Series Documentales ({series.length})</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="block">
              <span className={LBL_CLS}>Tipo Documento</span>
              <select className={INPUT_CLS} value={newDocType} onChange={(e) => setNewDocType(e.target.value)}>
                <option value="INVOICE">Factura</option>
                <option value="DELIVERY_NOTE">Nota Entrega</option>
                <option value="CREDIT_NOTE">Nota Crédito</option>
                <option value="DEBIT_NOTE">Nota Débito</option>
                <option value="WAYBILL">Guía Despacho</option>
                <option value="WITHHOLDING_CERT">Retención</option>
              </select>
            </label>
            <label className="block">
              <span className={LBL_CLS}>Serie</span>
              <input className={INPUT_CLS} placeholder="B" value={newCode} onChange={(e) => setNewCode(e.target.value)} required />
            </label>
            <label className="block">
              <span className={LBL_CLS}>Prefijo</span>
              <input className={INPUT_CLS} placeholder="FAC-B-" value={newPrefix} onChange={(e) => setNewPrefix(e.target.value)} />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="block">
              <span className={LBL_CLS}>Modo Emisión</span>
              <select className={INPUT_CLS} value={newMode} onChange={(e) => setNewMode(e.target.value)}>
                <option value="STANDARD_INTERNAL">Interno Estándar</option>
                <option value="HARDWARE_FISCAL">Máquina Fiscal</option>
                <option value="ELECTRONIC_EDI">Digital EDI</option>
              </select>
            </label>
            {newMode === 'ELECTRONIC_EDI' && (
=======
        <form onSubmit={saveSeries} className={CARD_CLS}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-extrabold text-sm text-stone-950 dark:text-white">
              {editingSeriesId ? 'Editar Serie Documental' : `Series Documentales (${series.length})`}
            </h3>
            {editingSeriesId && (
              <button
                type="button"
                onClick={resetSeriesForm}
                className="min-h-11 sm:min-h-0 sm:h-7 px-2.5 rounded-lg border border-stone-200 dark:border-zinc-700 text-[11px] font-bold text-stone-600 dark:text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3 h-3" /> Cancelar
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="block">
              <span className={LBL_CLS}>Tipo Documento</span>
              <select className={INPUT_CLS} value={newDocType} onChange={(e) => setNewDocType(e.target.value)}>
                <option value="INVOICE">Factura</option>
                <option value="DELIVERY_NOTE">Nota Entrega</option>
                <option value="CREDIT_NOTE">Nota Crédito</option>
                <option value="DEBIT_NOTE">Nota Débito</option>
                <option value="WAYBILL">Guía Despacho</option>
                <option value="WITHHOLDING_CERT">Retención</option>
              </select>
            </label>
            <label className="block">
              <span className={LBL_CLS}>Serie</span>
              <input className={INPUT_CLS} placeholder="B" value={newCode} onChange={(e) => setNewCode(e.target.value)} required />
            </label>
            <label className="block">
              <span className={LBL_CLS}>Prefijo</span>
              <input className={INPUT_CLS} placeholder="FAC-B-" value={newPrefix} onChange={(e) => setNewPrefix(e.target.value)} />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="block">
              <span className={LBL_CLS}>Modo Emisión</span>
              <select className={INPUT_CLS} value={newMode} onChange={(e) => setNewMode(e.target.value)} disabled={newIsContingency}>
                <option value="STANDARD_INTERNAL">Interno Estándar</option>
                <option value="HARDWARE_FISCAL" disabled>Máquina Fiscal (Próximamente)</option>
                <option value="ELECTRONIC_EDI">Digital EDI</option>
              </select>
              <span className="mt-1 block text-[11px] text-stone-500 dark:text-zinc-400">
                Máquina Fiscal: Próximamente — Usa Imprenta Digital autorizada (SNAT/2026/00093).
              </span>
            </label>
            {newMode === 'ELECTRONIC_EDI' && !newIsContingency && (
>>>>>>> theirs
              <label className="block">
                <span className={LBL_CLS}>Proveedor de Facturación</span>
                <input className={INPUT_CLS} placeholder="Proveedor autorizado" value={newProvider} onChange={(e) => setNewProvider(e.target.value)} />
              </label>
            )}
          </div>
<<<<<<< ours
          <button type="submit" className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer">Agregar Serie</button>
          <div className="text-xs divide-y divide-stone-100 dark:divide-zinc-800 max-h-28 overflow-y-auto pt-1">
=======

          <label className="min-h-11 sm:min-h-0 flex items-center gap-2.5 px-3 py-2 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 cursor-pointer">
            <input
              type="checkbox"
              checked={newIsContingency}
              onChange={(e) => {
                const checked = e.target.checked;
                setNewIsContingency(checked);
                if (checked) setNewMode('STANDARD_INTERNAL');
              }}
              className="h-5 w-5 rounded border-amber-400 accent-amber-600 cursor-pointer shrink-0"
            />
            <span className="text-xs font-bold text-amber-950 dark:text-amber-200">
              Talonario de Contingencia Art. 7
            </span>
          </label>

          {newIsContingency && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="block">
                <span className={LBL_CLS}>Resolución / Providencia</span>
                <input className={INPUT_CLS} placeholder="SNAT/..." value={newAuthResolution} onChange={(e) => setNewAuthResolution(e.target.value)} />
              </label>
              <label className="block">
                <span className={LBL_CLS}>Control Desde</span>
                <input className={`${INPUT_CLS} font-mono`} type="number" min="1" placeholder="1" value={newAuthRangeFrom} onChange={(e) => setNewAuthRangeFrom(e.target.value)} />
              </label>
              <label className="block">
                <span className={LBL_CLS}>Control Hasta</span>
                <input className={`${INPUT_CLS} font-mono`} type="number" min="1" placeholder="500" value={newAuthRangeTo} onChange={(e) => setNewAuthRangeTo(e.target.value)} />
              </label>
            </div>
          )}

          <button type="submit" className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer">
            {editingSeriesId ? 'Guardar Cambios' : 'Agregar Serie'}
          </button>
          <div className="text-xs divide-y divide-stone-100 dark:divide-zinc-800 max-h-36 overflow-y-auto pt-1">
>>>>>>> theirs
            {series.map((s) => (
              <div key={String(s.id)} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <div className="min-w-0">
                  <span className="font-mono font-semibold">{String(s.document_type)} · {String(s.prefix)} ({String(s.code)})</span>
                  {Boolean(s.is_contingency) && (
                    <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300 text-[10px] font-bold">
                      Contingencia Art. 7
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-stone-500 dark:text-zinc-400">Sig: {String(s.next_number)} · {String(s.emission_mode)}</span>
                  <button
                    type="button"
                    onClick={() => startEditSeries(s)}
                    aria-label={`Editar serie ${String(s.code)}`}
                    className="min-h-11 sm:min-h-0 px-2 py-1 rounded-lg border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" /> Editar
                  </button>
                </div>
              </div>
            ))}
          </div>
        </form>

        <form onSubmit={saveTaxRate} className={CARD_CLS}>
          <h3 className="font-extrabold text-sm text-stone-950 dark:text-white">Catálogo Multi-Impuesto ({taxRates.length})</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="block">
              <span className={LBL_CLS}>Código</span>
              <input className={INPUT_CLS} placeholder="VAT_21" value={rateCode} onChange={(e) => setRateCode(e.target.value)} required />
            </label>
            <label className="block">
              <span className={LBL_CLS}>Nombre</span>
              <input className={INPUT_CLS} placeholder="Nombre impuesto" value={rateName} onChange={(e) => setRateName(e.target.value)} required />
            </label>
            <label className="block">
              <span className={LBL_CLS}>Porcentaje (%)</span>
              <input className={INPUT_CLS} type="number" step="0.01" placeholder="16.00" value={ratePercent} onChange={(e) => setRatePercent(e.target.value)} required />
            </label>
          </div>
          <button type="submit" className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer">Guardar Impuesto</button>
          <div className="text-xs divide-y divide-stone-100 dark:divide-zinc-800 max-h-28 overflow-y-auto pt-1">
            {taxRates.map((r) => (
              <div key={String(r.id)} className="flex justify-between py-1.5">
                <span>{String(r.name)} ({String(r.code)})</span>
                <span className="font-mono font-bold">{Number(r.rate_percent)}% · {String(r.tax_category)}</span>
              </div>
            ))}
          </div>
        </form>

        <div className={CARD_CLS}>
          <h3 className="font-extrabold text-sm text-stone-950 dark:text-white">Conexión de Facturación Digital</h3>
          <form onSubmit={saveEdiConfig} className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="block">
                <span className={LBL_CLS}>Proveedor de Facturación</span>
                <select className={INPUT_CLS} value={providerCode} onChange={(e) => setProviderCode(e.target.value)}>
                  <option value="edi_rest_gateway">Pasarela de Facturación REST</option>
                  <option value="ubl_generic">Integración Webhook Estándar</option>
                </select>
              </label>
              <label className="block">
                <span className={LBL_CLS}>Clave API (Cifrado seguro)</span>
                <input className={INPUT_CLS} type="password" placeholder="Token cifrado" value={apiToken} onChange={(e) => setApiToken(e.target.value)} required={ediConfigs.length === 0} />
              </label>
            </div>
            <label className="block">
              <span className={LBL_CLS}>URL del Servicio</span>
              <input className={INPUT_CLS} placeholder="https://api.proveedor.com" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} required />
            </label>
            <button type="submit" className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold cursor-pointer">Guardar Credencial Cifrada</button>
          </form>
          {ediConfigs.map((c) => (
            <div key={String(c.id)} className="text-xs flex justify-between bg-stone-50 dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 p-2 rounded-xl">
              <span>{String(c.provider_code)} ({String(c.environment)})</span>
              <span className="font-mono">{String(c.api_token_masked)}</span>
            </div>
          ))}
          {ediQueue.length > 0 && (
            <div className="divide-y divide-stone-100 dark:divide-zinc-800 max-h-24 overflow-y-auto pt-1 text-xs">
              {ediQueue.map((q) => (
                <div key={String(q.id)} className="flex items-center justify-between py-1.5">
                  <span className="truncate max-w-[200px]">{String(q.entity_type)} · {String(q.status)}</span>
                  {q.status !== 'ACCEPTED' && (
                    <button type="button" onClick={() => retryDispatch(String(q.id))} className="min-h-11 sm:min-h-0 px-2.5 py-1 rounded-lg border border-stone-200 dark:border-zinc-700 text-xs inline-flex items-center gap-1 cursor-pointer">
                      <RefreshCw className="w-3 h-3" /> Enviar
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <form onSubmit={saveMappings} className={CARD_CLS}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-extrabold text-sm text-stone-950 dark:text-white">
              Plan de Cuentas Contables (Puente VEN-NIF)
            </h3>
            <p className="text-[11px] text-stone-500 dark:text-zinc-400">
              Cuentas usadas al exportar asientos mensuales en Excel VEN-NIF y CSV Universal.
            </p>
          </div>
          {!readOnly && canEditMappings && mappings.length > 0 && (
            <button
              type="submit"
              disabled={savingMappings}
              className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {savingMappings ? 'Guardando...' : 'Guardar Plan de Cuentas'}
            </button>
          )}
        </div>

        {loadingMappings ? (
          <div className="space-y-2 py-2 animate-pulse">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-9 rounded-xl bg-stone-100 dark:bg-zinc-900" />
            ))}
          </div>
        ) : mappings.length === 0 ? (
          <p className="text-xs text-stone-500 dark:text-zinc-400 py-2">
            Sin cuentas configuradas para este comercio.
          </p>
        ) : (
          <div className="overflow-x-auto max-h-96 overflow-y-auto rounded-xl border border-stone-200 dark:border-zinc-800">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-stone-50 dark:bg-zinc-900 border-b border-stone-200 dark:border-zinc-800 text-[11px] text-stone-600 dark:text-zinc-400 uppercase tracking-wider">
                <tr>
                  <th className="p-2.5 text-left font-bold">Clave Operación</th>
                  <th className="p-2.5 text-left font-bold w-40">Código Cuenta</th>
                  <th className="p-2.5 text-left font-bold">Nombre Cuenta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-zinc-800">
                {mappings.map((m, idx) => (
                  <tr key={m.operation_key}>
                    <td className="p-2">
                      <span className="inline-block font-mono text-[11px] font-bold px-2 py-0.5 rounded-md bg-stone-100 dark:bg-zinc-800 text-stone-700 dark:text-zinc-300">
                        {m.operation_key}
                      </span>
                    </td>
                    <td className="p-2">
                      <input
                        aria-label={`Código de cuenta para ${m.operation_key}`}
                        className={`${INPUT_CLS} font-mono font-bold`}
                        value={m.account_code}
                        disabled={readOnly || !canEditMappings}
                        required
                        onChange={(e) => {
                          const val = e.target.value;
                          setMappings((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, account_code: val } : row))
                          );
                        }}
                      />
                    </td>
                    <td className="p-2">
                      <input
                        aria-label={`Nombre de cuenta para ${m.operation_key}`}
                        className={INPUT_CLS}
                        value={m.account_name}
                        disabled={readOnly || !canEditMappings}
                        required
                        onChange={(e) => {
                          const val = e.target.value;
                          setMappings((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, account_name: val } : row))
                          );
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </form>
    </div>
  );
}
