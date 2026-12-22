'use client';

<<<<<<< ours
import { useId, useState } from 'react';
import { FileCheck2, Plus, Trash2, X } from 'lucide-react';
=======
import { useId, useMemo, useState } from 'react';
import { AlertTriangle, FileCheck2, Plus, Trash2, X } from 'lucide-react';
>>>>>>> theirs
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';

export interface BillingIssueSeriesOption {
  id: string;
  store_id?: string | null;
  document_type: string;
  code: string;
  prefix?: string | null;
  is_contingency?: boolean;
  is_active?: boolean;
  is_default?: boolean;
  auth_range_from?: number | null;
  auth_range_to?: number | null;
}

interface Props {
  slug: string;
  stores: Array<{ id: string; name: string }>;
  series?: BillingIssueSeriesOption[];
  taxRates: Array<{ id: string; code: string; name: string; rate_percent: string | number; tax_category: string; tax_scope: string; is_default: boolean }>;
  onClose: () => void;
  onIssued: (doc: Record<string, unknown>) => void;
}

const FIELD_CLS = 'w-full min-h-11 sm:min-h-0 sm:h-9 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-3 text-base sm:text-xs text-stone-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30';

<<<<<<< ours
export function BillingIssueModal({ slug, stores, taxRates, onClose, onIssued }: Props) {
=======
export function BillingIssueModal({ slug, stores, series = [], taxRates, onClose, onIssued }: Props) {
>>>>>>> theirs
  const uid = useId();
  const lineTaxes = taxRates.filter((t) => t.tax_scope === 'LINE_TAX');
  const defaultTax = lineTaxes.find((t) => t.is_default) || lineTaxes[0];

  const [docType, setDocType] = useState<'INVOICE' | 'DELIVERY_NOTE'>('INVOICE');
  const [storeId, setStoreId] = useState(stores[0]?.id || '');
  const [seriesId, setSeriesId] = useState('');
  const [controlCode, setControlCode] = useState('');
  const [contingencyReason, setContingencyReason] = useState('');
  const [sourceOrderId, setSourceOrderId] = useState('');
  const [partyName, setPartyName] = useState('');
  const [taxIdType, setTaxIdType] = useState('TAX');
  const [taxIdNum, setTaxIdNum] = useState('');
  const [address, setAddress] = useState('');
  const [paymentCond, setPaymentCond] = useState<'IMMEDIATE' | 'CREDIT'>('IMMEDIATE');
  const [lines, setLines] = useState([
    { description: '', quantity: 1, unit_price_primary: 0, tax_rate_id: defaultTax?.id || '' },
  ]);
  const [busy, setBusy] = useState(false);

  const eligibleSeries = useMemo(
    () =>
      series.filter(
        (s) =>
          s.is_active !== false &&
          s.document_type === docType &&
          (!s.store_id || !storeId || s.store_id === storeId)
      ),
    [series, docType, storeId]
  );

  const selectedSeries = useMemo(
    () => eligibleSeries.find((s) => s.id === seriesId) ?? null,
    [eligibleSeries, seriesId]
  );
  const isContingency = Boolean(selectedSeries?.is_contingency);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isContingency) {
      if (!controlCode.trim()) {
        toast.error('El N° de control preimpreso es obligatorio para talonarios de contingencia.');
        return;
      }
      if (!contingencyReason.trim()) {
        toast.error('El motivo de contingencia Art. 7 es obligatorio.');
        return;
      }
    }
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        action: 'ISSUE',
        idempotency_key: crypto.randomUUID(),
        direction: 'SALE',
        document_type: docType,
        store_id: storeId || undefined,
        payment_condition: paymentCond,
      };
      if (selectedSeries) {
        payload.series_id = selectedSeries.id;
      }
      if (isContingency) {
        payload.is_contingency = true;
        payload.control_code = controlCode.trim();
        payload.contingency_reason = contingencyReason.trim();
      }
      if (sourceOrderId.trim()) {
        payload.source_order_id = sourceOrderId.trim();
        if (partyName.trim()) payload.party_name = partyName.trim();
        if (taxIdType.trim()) payload.party_tax_id_type = taxIdType.trim();
        if (taxIdNum.trim()) payload.party_tax_id_number = taxIdNum.trim();
      } else {
        payload.party_name = partyName.trim() || 'Cliente General';
        payload.party_tax_id_type = taxIdType.trim() || null;
        payload.party_tax_id_number = taxIdNum.trim() || '00000000';
        payload.party_fiscal_address = address.trim() || null;
        payload.lines = lines.map((l) => ({
          description: l.description.trim() || 'Producto / Servicio',
          quantity: Number(l.quantity) || 1,
          unit_price_primary: Number(l.unit_price_primary) || 0,
          tax_rate_id: docType === 'DELIVERY_NOTE' ? undefined : l.tax_rate_id || undefined,
        }));
      }

      const res = await fetch(`/api/tenant/${slug}/fiscal/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error emitiendo documento');
      toast.success(`Emitido ${json.document.document_number}`);
      onIssued(json.document);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  const isFormDirty = Boolean(
<<<<<<< ours
=======
    seriesId ||
    controlCode.trim() ||
    contingencyReason.trim() ||
>>>>>>> theirs
    sourceOrderId.trim() ||
    partyName.trim() ||
    taxIdNum.trim() ||
    address.trim() ||
    lines.length > 1 ||
    lines.some((l) => l.description.trim() || l.unit_price_primary > 0 || l.quantity !== 1)
  );

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !busy && onClose()}
      closeOnBackdropClick={!busy}
      closeOnEscape={!busy}
      isDirty={isFormDirty && !busy}
    >
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 rounded-3xl shadow-2xl w-full max-w-2xl p-4 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
        >
          <div className="flex items-center justify-between border-b border-stone-100 dark:border-zinc-800 pb-3">
            <h2 className="text-base font-black text-stone-950 dark:text-white flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-emerald-600" /> Emitir Documento de Venta
            </h2>
            <button type="button" onClick={onClose} aria-label="Cerrar emisión de documento" className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor={`${uid}-docType`} className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Tipo</label>
<<<<<<< ours
              <select id={`${uid}-docType`} className={`${FIELD_CLS} mt-1 font-bold`} value={docType} onChange={(e) => setDocType(e.target.value as 'INVOICE' | 'DELIVERY_NOTE')}>
=======
              <select
                id={`${uid}-docType`}
                className={`${FIELD_CLS} mt-1 font-bold`}
                value={docType}
                onChange={(e) => {
                  setDocType(e.target.value as 'INVOICE' | 'DELIVERY_NOTE');
                  setSeriesId('');
                }}
              >
>>>>>>> theirs
                <option value="INVOICE">Factura Fiscal</option>
                <option value="DELIVERY_NOTE">Nota de Entrega (0% IVA)</option>
              </select>
            </div>
            <div>
              <label htmlFor={`${uid}-store`} className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Sucursal</label>
<<<<<<< ours
              <select id={`${uid}-store`} className={`${FIELD_CLS} mt-1`} value={storeId} onChange={(e) => setStoreId(e.target.value)}>
=======
              <select
                id={`${uid}-store`}
                className={`${FIELD_CLS} mt-1`}
                value={storeId}
                onChange={(e) => {
                  setStoreId(e.target.value);
                  setSeriesId('');
                }}
              >
>>>>>>> theirs
                {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={`${uid}-cond`} className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Condición</label>
              <select id={`${uid}-cond`} className={`${FIELD_CLS} mt-1`} value={paymentCond} onChange={(e) => setPaymentCond(e.target.value as 'IMMEDIATE' | 'CREDIT')}>
                <option value="IMMEDIATE">Contado</option>
                <option value="CREDIT">Crédito</option>
              </select>
            </div>
          </div>

          {eligibleSeries.length > 0 && (
            <div>
              <label htmlFor={`${uid}-series`} className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">
                Serie Documental
              </label>
              <select
                id={`${uid}-series`}
                className={`${FIELD_CLS} mt-1`}
                value={seriesId}
                onChange={(e) => setSeriesId(e.target.value)}
              >
                <option value="">Automática (Serie por defecto)</option>
                {eligibleSeries.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.prefix ? `${s.prefix} ` : ''}({s.code}){s.is_contingency ? ' — Contingencia Art. 7' : s.is_default ? ' — Predeterminada' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {isContingency && (
            <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2 text-xs text-amber-950 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <p className="font-extrabold">Talonario de Contingencia Art. 7 (SNAT/2026/00093)</p>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">
                    Registra el N° de control físico preimpreso y el motivo.
                    {selectedSeries?.auth_range_from != null && selectedSeries?.auth_range_to != null
                      ? ` Rango autorizado: ${selectedSeries.auth_range_from} – ${selectedSeries.auth_range_to}.`
                      : ''}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor={`${uid}-ctrlCode`} className="text-[11px] font-bold uppercase tracking-wider text-amber-950 dark:text-amber-200">
                    N° de Control Preimpreso *
                  </label>
                  <input
                    id={`${uid}-ctrlCode`}
                    className={`${FIELD_CLS} mt-1 font-mono bg-white dark:bg-zinc-900`}
                    placeholder="Ej. 00000125"
                    value={controlCode}
                    onChange={(e) => setControlCode(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label htmlFor={`${uid}-contReason`} className="text-[11px] font-bold uppercase tracking-wider text-amber-950 dark:text-amber-200">
                    Motivo de Contingencia *
                  </label>
                  <input
                    id={`${uid}-contReason`}
                    className={`${FIELD_CLS} mt-1 bg-white dark:bg-zinc-900`}
                    placeholder="Ej. Falla eléctrica / Caída de internet"
                    value={contingencyReason}
                    onChange={(e) => setContingencyReason(e.target.value)}
                    required
                  />
                </div>
              </div>
            </div>
          )}

          <div>
            <label htmlFor={`${uid}-orderId`} className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Desde Pedido (ID opcional — deja líneas en blanco)</label>
            <input id={`${uid}-orderId`} className={`${FIELD_CLS} mt-1 font-mono`} placeholder="ID del pedido existente..." value={sourceOrderId} onChange={(e) => setSourceOrderId(e.target.value)} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor={`${uid}-partyName`} className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Razón Social / Cliente</label>
              <input id={`${uid}-partyName`} className={`${FIELD_CLS} mt-1`} value={partyName} onChange={(e) => setPartyName(e.target.value)} required={!sourceOrderId.trim()} placeholder="Nombre o empresa..." />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-1.5">
              <div>
                <label htmlFor={`${uid}-taxType`} className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">ID</label>
                <input id={`${uid}-taxType`} className={`${FIELD_CLS} mt-1`} value={taxIdType} onChange={(e) => setTaxIdType(e.target.value)} placeholder="NIT/V" />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor={`${uid}-taxNum`} className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">N° Fiscal</label>
                <input id={`${uid}-taxNum`} inputMode="numeric" className={`${FIELD_CLS} mt-1 font-mono`} value={taxIdNum} onChange={(e) => setTaxIdNum(e.target.value)} required={!sourceOrderId.trim()} placeholder="Solo número" />
              </div>
            </div>
          </div>

          {!sourceOrderId.trim() && (
            <div className="space-y-2.5 border-t border-stone-100 dark:border-zinc-800 pt-3">
              <div className="flex justify-between items-center gap-2">
                <span className="text-xs font-bold text-stone-700 dark:text-zinc-300">Conceptos / Ítems</span>
                <button type="button" onClick={() => setLines([...lines, { description: '', quantity: 1, unit_price_primary: 0, tax_rate_id: defaultTax?.id || '' }])} className="min-h-11 sm:min-h-0 sm:h-8 px-3 sm:px-2.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold inline-flex items-center gap-1 cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> Línea
                </button>
              </div>
              {docType === 'DELIVERY_NOTE' && (
                <div className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  Exento · Las Notas de Entrega no generan IVA (0%) hasta ser convertidas a Factura Fiscal.
                </div>
              )}
              {lines.map((l, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-stretch sm:items-center p-2.5 sm:p-0 rounded-2xl sm:rounded-none border border-stone-200/80 dark:border-zinc-800 sm:border-0 bg-stone-50/60 dark:bg-zinc-900/40 sm:bg-transparent">
                  <input aria-label={`Descripción de línea ${idx + 1}`} className={`${FIELD_CLS} sm:col-span-5`} placeholder="Descripción..." value={l.description} onChange={(e) => { const next = [...lines]; next[idx].description = e.target.value; setLines(next); }} required />
                  <input aria-label={`Cantidad de línea ${idx + 1}`} type="number" inputMode="decimal" step="any" min="0.001" className={`${FIELD_CLS} sm:col-span-2 font-mono`} placeholder="Cant." value={l.quantity} onChange={(e) => { const next = [...lines]; next[idx].quantity = Number(e.target.value); setLines(next); }} />
                  <input aria-label={`Precio unitario de línea ${idx + 1}`} type="number" inputMode="decimal" step="0.01" min="0" className={`${FIELD_CLS} sm:col-span-2 font-mono`} placeholder="Precio" value={l.unit_price_primary} onChange={(e) => { const next = [...lines]; next[idx].unit_price_primary = Number(e.target.value); setLines(next); }} />
                  {docType === 'DELIVERY_NOTE' ? (
                    <div className="sm:col-span-2 min-h-11 sm:min-h-0 sm:h-9 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 flex items-center justify-center text-[11px] font-bold text-amber-700 dark:text-amber-300">0%</div>
                  ) : (
                    <select aria-label={`Alícuota de línea ${idx + 1}`} className={`${FIELD_CLS} sm:col-span-2 px-2 sm:px-1.5`} value={l.tax_rate_id} onChange={(e) => { const next = [...lines]; next[idx].tax_rate_id = e.target.value; setLines(next); }}>
                      {lineTaxes.map((t) => <option key={t.id} value={t.id}>{Number(t.rate_percent)}%</option>)}
                    </select>
                  )}
                  {lines.length > 1 && (
                    <button type="button" aria-label={`Eliminar línea ${idx + 1}`} className="sm:col-span-1 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-rose-500 hover:text-rose-600 rounded-xl hover:bg-rose-500/10 cursor-pointer justify-self-end sm:justify-self-center" onClick={() => setLines(lines.filter((_, i) => i !== idx))}>
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
              <input aria-label="Dirección fiscal" className={FIELD_CLS} placeholder="Dirección fiscal (opcional)" value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800">
            <button type="button" onClick={onClose} className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl border border-stone-300 dark:border-zinc-700 text-xs font-bold cursor-pointer">Cancelar</button>
            <button type="submit" disabled={busy} className="min-h-11 sm:min-h-0 sm:h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50">
              {busy ? 'Emitiendo...' : 'Emitir Documento'}
            </button>
          </div>
        </form>
    </ModalPortal>
  );
}
