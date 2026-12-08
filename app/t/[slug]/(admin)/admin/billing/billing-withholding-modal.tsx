'use client';

import { useState } from 'react';
import { Receipt, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';
import { uploadTenantMedia } from '@/lib/media-client';

interface Props {
  slug: string;
  documents: Array<Record<string, unknown>>;
  concepts: Array<{ id: string; code: string; name: string; tax_category: string; rate_percent: string | number }>;
  onClose: () => void;
  onRecorded: () => void;
}

const INPUT_CLS = 'w-full h-9 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-3 text-xs text-stone-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30';

export function BillingWithholdingModal({ slug, documents, concepts, onClose, onRecorded }: Props) {
  const issuedInvoices = documents.filter((d) => d.status === 'ISSUED' && d.document_type === 'INVOICE');
  const [direction, setDirection] = useState<'INBOUND_SALE' | 'OUTBOUND_PURCHASE'>('INBOUND_SALE');
  const [documentId, setDocumentId] = useState(String(issuedInvoices[0]?.id || ''));
  const [conceptId, setConceptId] = useState(concepts[0]?.id || '');
  const [certNumber, setCertNumber] = useState('');
  const [controlCode, setControlCode] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedDoc = issuedInvoices.find((d) => String(d.id) === documentId);
  const selectedConcept = concepts.find((c) => c.id === conceptId);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!documentId) return toast.error('Selecciona una factura afectada');
    setBusy(true);
    try {
      let proofUrl: string | undefined;
      if (proofFile) {
        const up = await uploadTenantMedia(proofFile, slug, 'fiscal');
        proofUrl = up.url;
      }

      const res = await fetch(`/api/tenant/${slug}/fiscal/withholdings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: crypto.randomUUID(),
          direction,
          tax_category: selectedConcept?.tax_category || 'INDIRECT_TAX',
          certificate_number: direction === 'INBOUND_SALE' ? certNumber.trim() : certNumber.trim() || undefined,
          proof_r2_key: proofUrl,
          lines: [{ document_id: documentId, concept_id: conceptId || null, referenced_doc_control_code: controlCode.trim() || undefined }],
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error registrando retención');
      toast.success(`Comprobante ${json.voucher.certificate_number} registrado`);
      onRecorded();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalPortal isOpen={true}>
      <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
        <form onSubmit={handleSubmit} className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 rounded-3xl shadow-2xl w-full max-w-lg p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-stone-100 dark:border-zinc-800 pb-3">
            <h2 className="text-base font-black text-stone-950 dark:text-white flex items-center gap-2">
              <Receipt className="w-4 h-4 text-emerald-600" /> Registrar Comprobante de Retención
            </h2>
            <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer"><X className="w-4 h-4" /></button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setDirection('INBOUND_SALE')} className={`h-9 rounded-xl border text-xs font-bold cursor-pointer ${direction === 'INBOUND_SALE' ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-stone-200 dark:border-zinc-700 text-stone-700 dark:text-zinc-300'}`}>
              Recibida en Venta
            </button>
            <button type="button" onClick={() => setDirection('OUTBOUND_PURCHASE')} className={`h-9 rounded-xl border text-xs font-bold cursor-pointer ${direction === 'OUTBOUND_PURCHASE' ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-stone-200 dark:border-zinc-700 text-stone-700 dark:text-zinc-300'}`}>
              Emitida en Compra
            </button>
          </div>

          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Factura Afectada</label>
            <select className={`${INPUT_CLS} mt-1`} value={documentId} onChange={(e) => setDocumentId(e.target.value)}>
              {issuedInvoices.map((d) => (
                <option key={String(d.id)} value={String(d.id)}>
                  {String(d.document_number)} · {String(d.party_name)} ({String(d.currency)} {Number(d.total_primary).toFixed(2)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Concepto / Alícuota</label>
            <select className={`${INPUT_CLS} mt-1`} value={conceptId} onChange={(e) => setConceptId(e.target.value)}>
              {concepts.map((c) => <option key={c.id} value={c.id}>{c.name} ({Number(c.rate_percent)}%)</option>)}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">
                N° Comprobante {direction === 'INBOUND_SALE' ? '*' : '(auto si vacío)'}
              </label>
              <input className={`${INPUT_CLS} mt-1 font-mono`} value={certNumber} onChange={(e) => setCertNumber(e.target.value)} required={direction === 'INBOUND_SALE'} placeholder="202612000001" />
            </div>
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">N° Control Doc. Afectado</label>
              <input className={`${INPUT_CLS} mt-1 font-mono`} value={controlCode} onChange={(e) => setControlCode(e.target.value)} placeholder={String(selectedDoc?.control_code || 'Opcional')} />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400 flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5" /> Respaldo PDF o Imagen (R2 Privado)
            </label>
            <input type="file" accept="application/pdf,image/*" className="mt-1.5 text-xs w-full text-stone-600 dark:text-zinc-400" onChange={(e) => setProofFile(e.target.files?.[0] || null)} />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800">
            <button type="button" onClick={onClose} className="h-9 px-3.5 rounded-xl border border-stone-300 dark:border-zinc-700 text-xs font-bold cursor-pointer">Cancelar</button>
            <button type="submit" disabled={busy} className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50">
              {busy ? 'Registrando...' : 'Guardar Retención'}
            </button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
