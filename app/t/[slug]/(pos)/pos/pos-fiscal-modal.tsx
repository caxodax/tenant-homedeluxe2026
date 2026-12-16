'use client';

import { useEffect, useState } from 'react';
import { FileCheck2, Receipt, X } from 'lucide-react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';

interface Props {
  slug: string;
  offlineTicketRef: string;
  storeId?: string;
  shiftId?: string;
  customerName: string;
  onClose: () => void;
}

const INPUT_CLS = 'w-full min-h-11 sm:min-h-0 sm:h-9 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-3 text-base sm:text-xs text-stone-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30';

export function PosFiscalModal({
  slug,
  offlineTicketRef,
  storeId,
  shiftId,
  customerName,
  onClose,
}: Props) {
  const [docType, setDocType] = useState<'INVOICE' | 'DELIVERY_NOTE'>('INVOICE');
  const [partyName, setPartyName] = useState(customerName || 'Cliente Mostrador');
  const [taxIdType, setTaxIdType] = useState('V');
  const [taxIdNumber, setTaxIdNumber] = useState('');
  const [issuedDoc, setIssuedDoc] = useState<Record<string, unknown> | null>(null);
  const [withholdMode, setWithholdMode] = useState(false);
  const [concepts, setConcepts] = useState<Array<{ id: string; name: string; rate_percent: string | number; tax_category: string }>>([]);
  const [conceptId, setConceptId] = useState('');
  const [certNumber, setCertNumber] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`/api/tenant/${slug}/fiscal/taxes`)
      .then((r) => r.json())
      .then((d) => {
        if (d.success && Array.isArray(d.withholding_concepts)) {
          setConcepts(d.withholding_concepts);
          if (d.withholding_concepts[0]) setConceptId(d.withholding_concepts[0].id);
        }
      })
      .catch(() => {});
  }, [slug]);

  async function handleEmitDoc(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/fiscal/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ISSUE',
          idempotency_key: crypto.randomUUID(),
          direction: 'SALE',
          document_type: docType,
          channel: 'POS',
          store_id: storeId || undefined,
          offline_ticket_ref: offlineTicketRef,
          party_name: partyName.trim() || undefined,
          party_tax_id_type: taxIdType.trim() || null,
          party_tax_id_number: taxIdNumber.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error emitiendo documento');
      setIssuedDoc(json.document);
      toast.success(`${docType === 'INVOICE' ? 'Factura' : 'Nota de Entrega'} ${json.document.document_number} emitida`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordWithholding(e: React.FormEvent) {
    e.preventDefault();
    if (!issuedDoc?.id) return;
    setBusy(true);
    try {
      const c = concepts.find((x) => x.id === conceptId);
      const res = await fetch(`/api/tenant/${slug}/fiscal/withholdings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: crypto.randomUUID(),
          direction: 'INBOUND_SALE',
          tax_category: c?.tax_category || 'INDIRECT_TAX',
          certificate_number: certNumber.trim(),
          shift_id: shiftId || null,
          lines: [{ document_id: issuedDoc.id, concept_id: conceptId || null }],
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error');
      toast.success(`Retención ${json.voucher.certificate_number} registrada sin alterar gaveta`);
      setWithholdMode(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !busy && onClose()}
      closeOnBackdropClick={!busy}
      closeOnEscape={!busy}
    >
        <div className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 rounded-3xl shadow-2xl w-full max-w-md p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-stone-100 dark:border-zinc-800 pb-3">
            <h3 className="font-black text-base text-stone-950 dark:text-white flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-emerald-600" /> Emisión Fiscal POS
            </h3>
            <button type="button" onClick={onClose} aria-label="Cerrar emisión fiscal" className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer"><X className="w-4 h-4" /></button>
          </div>

          {!issuedDoc ? (
            <form onSubmit={handleEmitDoc} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button type="button" onClick={() => setDocType('INVOICE')} className={`min-h-11 sm:min-h-0 sm:h-9 rounded-xl border text-xs font-bold cursor-pointer ${docType === 'INVOICE' ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-stone-200 dark:border-zinc-700 text-stone-700 dark:text-zinc-300'}`}>
                  Factura Fiscal
                </button>
                <button type="button" onClick={() => setDocType('DELIVERY_NOTE')} className={`min-h-11 sm:min-h-0 sm:h-9 rounded-xl border text-xs font-bold cursor-pointer ${docType === 'DELIVERY_NOTE' ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-stone-200 dark:border-zinc-700 text-stone-700 dark:text-zinc-300'}`}>
                  Nota de Entrega (0%)
                </button>
              </div>
              <input aria-label="Nombre o razón social" className={INPUT_CLS} placeholder="Nombre o Razón Social" value={partyName} onChange={(e) => setPartyName(e.target.value)} />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input aria-label="Tipo de documento fiscal" className={INPUT_CLS} placeholder="Tipo ID" value={taxIdType} onChange={(e) => setTaxIdType(e.target.value)} />
                <input aria-label="Número de identificación fiscal" inputMode="numeric" className={`${INPUT_CLS} sm:col-span-2 font-mono`} placeholder="N° ID Fiscal (opcional)" value={taxIdNumber} onChange={(e) => setTaxIdNumber(e.target.value)} />
              </div>
              <button type="submit" disabled={busy} className="w-full min-h-11 sm:min-h-0 sm:h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50">
                {busy ? 'Sellando...' : `Emitir ${docType === 'INVOICE' ? 'Factura' : 'Nota de Entrega'}`}
              </button>
            </form>
          ) : (
            <div className="space-y-3">
              <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-xs space-y-1">
                <div className="font-mono font-bold text-sm text-emerald-700 dark:text-emerald-300">{String(issuedDoc.document_number)}</div>
                <div>Total: {String(issuedDoc.currency)} {Number(issuedDoc.total_primary).toFixed(2)}</div>
                {Boolean(issuedDoc.control_code) && <div className="font-mono">Control: {String(issuedDoc.control_code)}</div>}
              </div>
              {docType === 'INVOICE' && concepts.length > 0 && !withholdMode && (
                <button type="button" onClick={() => setWithholdMode(true)} className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-xl border border-stone-300 dark:border-zinc-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer">
                  <Receipt className="w-3.5 h-3.5" /> Registrar Retención del Cliente
                </button>
              )}
              {withholdMode && (
                <form onSubmit={handleRecordWithholding} className="space-y-2 border-t border-stone-100 dark:border-zinc-800 pt-2">
                  <select aria-label="Concepto de retención" className={INPUT_CLS} value={conceptId} onChange={(e) => setConceptId(e.target.value)}>
                    {concepts.map((c) => <option key={c.id} value={c.id}>{c.name} ({Number(c.rate_percent)}%)</option>)}
                  </select>
                  <input aria-label="Número de comprobante de retención" inputMode="numeric" className={INPUT_CLS} placeholder="N° Comprobante del Cliente *" value={certNumber} onChange={(e) => setCertNumber(e.target.value)} required />
                  <button type="submit" disabled={busy} className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer">Guardar Retención</button>
                </form>
              )}
              <button type="button" onClick={onClose} className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-xl border border-stone-300 dark:border-zinc-700 text-xs font-bold cursor-pointer">Listo</button>
            </div>
          )}
        </div>
    </ModalPortal>
  );
}
