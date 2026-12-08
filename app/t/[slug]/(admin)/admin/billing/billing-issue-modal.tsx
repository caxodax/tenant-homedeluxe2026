'use client';

import { useState } from 'react';
import { FileCheck2, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';

interface Props {
  slug: string;
  stores: Array<{ id: string; name: string }>;
  taxRates: Array<{ id: string; code: string; name: string; rate_percent: string | number; tax_category: string; tax_scope: string; is_default: boolean }>;
  onClose: () => void;
  onIssued: (doc: Record<string, unknown>) => void;
}

const FIELD_CLS = 'w-full h-9 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-3 text-xs text-stone-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30';

export function BillingIssueModal({ slug, stores, taxRates, onClose, onIssued }: Props) {
  const lineTaxes = taxRates.filter((t) => t.tax_scope === 'LINE_TAX');
  const defaultTax = lineTaxes.find((t) => t.is_default) || lineTaxes[0];

  const [docType, setDocType] = useState<'INVOICE' | 'DELIVERY_NOTE'>('INVOICE');
  const [storeId, setStoreId] = useState(stores[0]?.id || '');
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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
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

  return (
    <ModalPortal isOpen={true}>
      <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 rounded-3xl shadow-2xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
        >
          <div className="flex items-center justify-between border-b border-stone-100 dark:border-zinc-800 pb-3">
            <h2 className="text-base font-black text-stone-950 dark:text-white flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-emerald-600" /> Emitir Documento de Venta
            </h2>
            <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Tipo</label>
              <select className={`${FIELD_CLS} mt-1 font-bold`} value={docType} onChange={(e) => setDocType(e.target.value as 'INVOICE' | 'DELIVERY_NOTE')}>
                <option value="INVOICE">Factura Fiscal</option>
                <option value="DELIVERY_NOTE">Nota de Entrega (0% IVA)</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Sucursal</label>
              <select className={`${FIELD_CLS} mt-1`} value={storeId} onChange={(e) => setStoreId(e.target.value)}>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Condición</label>
              <select className={`${FIELD_CLS} mt-1`} value={paymentCond} onChange={(e) => setPaymentCond(e.target.value as 'IMMEDIATE' | 'CREDIT')}>
                <option value="IMMEDIATE">Contado</option>
                <option value="CREDIT">Crédito</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Desde Pedido (UUID opcional — deja líneas en blanco)</label>
            <input className={`${FIELD_CLS} mt-1 font-mono`} placeholder="UUID del pedido existente..." value={sourceOrderId} onChange={(e) => setSourceOrderId(e.target.value)} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Razón Social / Cliente</label>
              <input className={`${FIELD_CLS} mt-1`} value={partyName} onChange={(e) => setPartyName(e.target.value)} required={!sourceOrderId.trim()} placeholder="Nombre o empresa..." />
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">ID</label>
                <input className={`${FIELD_CLS} mt-1`} value={taxIdType} onChange={(e) => setTaxIdType(e.target.value)} placeholder="NIT/V" />
              </div>
              <div className="col-span-2">
                <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">N° Fiscal</label>
                <input className={`${FIELD_CLS} mt-1 font-mono`} value={taxIdNum} onChange={(e) => setTaxIdNum(e.target.value)} required={!sourceOrderId.trim()} placeholder="Solo número" />
              </div>
            </div>
          </div>

          {!sourceOrderId.trim() && (
            <div className="space-y-2.5 border-t border-stone-100 dark:border-zinc-800 pt-3">
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold text-stone-700 dark:text-zinc-300">Conceptos / Ítems</span>
                <button type="button" onClick={() => setLines([...lines, { description: '', quantity: 1, unit_price_primary: 0, tax_rate_id: defaultTax?.id || '' }])} className="h-8 px-2.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold inline-flex items-center gap-1 cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> Línea
                </button>
              </div>
              {docType === 'DELIVERY_NOTE' && (
                <div className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  Exento · Las Notas de Entrega no generan IVA (0%) hasta ser convertidas a Factura Fiscal.
                </div>
              )}
              {lines.map((l, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input className={`${FIELD_CLS} col-span-5`} placeholder="Descripción..." value={l.description} onChange={(e) => { const next = [...lines]; next[idx].description = e.target.value; setLines(next); }} required />
                  <input type="number" step="any" min="0.001" className={`${FIELD_CLS} col-span-2 font-mono`} value={l.quantity} onChange={(e) => { const next = [...lines]; next[idx].quantity = Number(e.target.value); setLines(next); }} />
                  <input type="number" step="0.01" min="0" className={`${FIELD_CLS} col-span-2 font-mono`} value={l.unit_price_primary} onChange={(e) => { const next = [...lines]; next[idx].unit_price_primary = Number(e.target.value); setLines(next); }} />
                  {docType === 'DELIVERY_NOTE' ? (
                    <div className="col-span-2 h-9 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 flex items-center justify-center text-[11px] font-bold text-amber-700 dark:text-amber-300">0%</div>
                  ) : (
                    <select className={`${FIELD_CLS} col-span-2 px-1.5`} value={l.tax_rate_id} onChange={(e) => { const next = [...lines]; next[idx].tax_rate_id = e.target.value; setLines(next); }}>
                      {lineTaxes.map((t) => <option key={t.id} value={t.id}>{Number(t.rate_percent)}%</option>)}
                    </select>
                  )}
                  {lines.length > 1 && (
                    <button type="button" className="col-span-1 text-rose-500 hover:text-rose-600 cursor-pointer" onClick={() => setLines(lines.filter((_, i) => i !== idx))}>
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
              <input className={FIELD_CLS} placeholder="Dirección fiscal (opcional)" value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800">
            <button type="button" onClick={onClose} className="h-9 px-3.5 rounded-xl border border-stone-300 dark:border-zinc-700 text-xs font-bold cursor-pointer">Cancelar</button>
            <button type="submit" disabled={busy} className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50">
              {busy ? 'Emitiendo...' : 'Emitir Documento'}
            </button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
