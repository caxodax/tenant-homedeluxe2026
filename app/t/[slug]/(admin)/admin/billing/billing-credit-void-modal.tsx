'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';

interface Props {
  slug: string;
  document: Record<string, unknown>;
  initialMode: 'VOID' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
  onClose: () => void;
  onDone: (result: { updatedOriginId?: string; newDocument?: Record<string, unknown>; voidedDoc?: Record<string, unknown> }) => void;
}

const INPUT_CLS = 'w-full h-9 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-3 text-xs text-stone-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30';

export function BillingCreditVoidModal({ slug, document, initialMode, onClose, onDone }: Props) {
  const isToday = String(document.issue_date || '').slice(0, 10) === new Date().toISOString().slice(0, 10);
  const canVoidDirectly =
    document.edi_status !== 'ACCEPTED' &&
    !document.converted_to_invoice_id &&
    (document.document_type === 'DELIVERY_NOTE' || isToday);

  const [mode, setMode] = useState<'VOID' | 'CREDIT_NOTE' | 'DEBIT_NOTE'>(
    initialMode === 'VOID' && !canVoidDirectly ? 'CREDIT_NOTE' : initialMode
  );
  const [reason, setReason] = useState('');
  const [restockMode, setRestockMode] = useState<'NONE' | 'AVAILABLE' | 'QUARANTINE'>('AVAILABLE');
  const [origLines, setOrigLines] = useState<Array<Record<string, unknown>>>([]);
  const [creditQtys, setCreditQtys] = useState<Record<string, number>>({});
  const [debitDesc, setDebitDesc] = useState('Cargo adicional / diferencial');
  const [debitAmount, setDebitAmount] = useState('');
  const [debitTaxPct, setDebitTaxPct] = useState('0');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode !== 'CREDIT_NOTE') return;
    fetch(`/api/tenant/${slug}/fiscal/documents?id=${document.id}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.success && Array.isArray(d.lines)) {
          setOrigLines(d.lines);
          const init: Record<string, number> = {};
          for (const l of d.lines) init[String(l.id)] = Math.max(0, Number(l.quantity) - Number(l.quantity_credited || 0));
          setCreditQtys(init);
        }
      });
  }, [slug, document.id, mode]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      let body: Record<string, unknown>;
      if (mode === 'VOID') {
        body = { action: 'VOID', document_id: document.id, reason: reason.trim() };
      } else if (mode === 'CREDIT_NOTE') {
        const selected = origLines
          .filter((l) => Number(creditQtys[String(l.id)] || 0) > 0)
          .map((l) => ({
            origin_line_id: l.id,
            product_id: l.product_id || null,
            variant_id: l.variant_id || null,
            description: String(l.description),
            quantity: Number(creditQtys[String(l.id)]),
            unit_price_primary: Number(l.unit_price_primary),
            tax_rate_percent: Number(l.tax_rate_percent || 0),
            tax_category: String(l.tax_category || 'STANDARD'),
          }));
        if (selected.length === 0) throw new Error('Selecciona al menos una cantidad a acreditar');
        body = { action: 'CREDIT_NOTE', idempotency_key: crypto.randomUUID(), origin_document_id: document.id, restock_mode: restockMode, reason_notes: reason.trim(), lines: selected };
      } else {
        body = {
          action: 'DEBIT_NOTE',
          idempotency_key: crypto.randomUUID(),
          origin_document_id: document.id,
          reason_notes: reason.trim(),
          lines: [{ description: debitDesc.trim(), quantity: 1, unit_price_primary: Number(debitAmount), tax_rate_percent: Number(debitTaxPct || 0) }],
        };
      }

      const res = await fetch(`/api/tenant/${slug}/fiscal/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error ejecutando operación');

      toast.success(mode === 'VOID' ? `Anulado ${json.document.document_number}` : `Emitida ${json.document.document_number}`);
      onDone(mode === 'VOID' ? { voidedDoc: json.document } : { updatedOriginId: String(document.id), newDocument: json.document });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalPortal isOpen={true}>
      <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
        <form onSubmit={handleSubmit} className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 rounded-3xl shadow-2xl w-full max-w-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
          <div className="flex items-center justify-between border-b border-stone-100 dark:border-zinc-800 pb-3">
            <h2 className="text-base font-black text-stone-950 dark:text-white">Ajuste / Anulación · {String(document.document_number)}</h2>
            <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer"><X className="w-4 h-4" /></button>
          </div>

          <div className="flex flex-wrap gap-2">
            {canVoidDirectly && (
              <button type="button" onClick={() => setMode('VOID')} className={`h-8 px-3 rounded-xl border text-xs font-bold cursor-pointer ${mode === 'VOID' ? 'bg-rose-600 border-rose-600 text-white' : 'border-stone-200 dark:border-zinc-700 text-stone-700 dark:text-zinc-300'}`}>
                Anular Directo
              </button>
            )}
            {document.document_type !== 'DELIVERY_NOTE' && (
              <>
                <button type="button" onClick={() => setMode('CREDIT_NOTE')} className={`h-8 px-3 rounded-xl border text-xs font-bold cursor-pointer ${mode === 'CREDIT_NOTE' ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-stone-200 dark:border-zinc-700 text-stone-700 dark:text-zinc-300'}`}>
                  Nota de Crédito
                </button>
                <button type="button" onClick={() => setMode('DEBIT_NOTE')} className={`h-8 px-3 rounded-xl border text-xs font-bold cursor-pointer ${mode === 'DEBIT_NOTE' ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-stone-200 dark:border-zinc-700 text-stone-700 dark:text-zinc-300'}`}>
                  Nota de Débito
                </button>
              </>
            )}
          </div>

          {!canVoidDirectly && initialMode === 'VOID' && (
            <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Este documento ya fue certificado por EDI o corresponde a un cierre anterior; legalmente requiere una Nota de Crédito.</span>
            </div>
          )}

          {mode === 'CREDIT_NOTE' && (
            <div className="space-y-3 border-t border-stone-100 dark:border-zinc-800 pt-3">
              <div>
                <label className="text-xs font-bold text-stone-700 dark:text-zinc-300">Reingreso Físico al Inventario (Kardex 3D)</label>
                <select className={`${INPUT_CLS} mt-1`} value={restockMode} onChange={(e) => setRestockMode(e.target.value as 'NONE' | 'AVAILABLE' | 'QUARANTINE')}>
                  <option value="AVAILABLE">Reingresar a Stock Vendible (RETURN_IN)</option>
                  <option value="QUARANTINE">Enviar a Cuarentena por Daño (quarantine_quantity)</option>
                  <option value="NONE">Solo Ajuste Financiero / Sin Movimiento Físico</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-stone-700 dark:text-zinc-300">Líneas a Acreditar</label>
                {origLines.map((l) => {
                  const max = Math.max(0, Number(l.quantity) - Number(l.quantity_credited || 0));
                  return (
                    <div key={String(l.id)} className="flex items-center justify-between gap-2 text-xs border-b border-stone-100 dark:border-zinc-800 py-1.5">
                      <span className="flex-1">{String(l.description)} (Disp: {max})</span>
                      <input type="number" step="0.001" min="0" max={max} className="w-24 h-8 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-2 font-mono text-xs" value={creditQtys[String(l.id)] ?? 0} onChange={(e) => setCreditQtys({ ...creditQtys, [String(l.id)]: Number(e.target.value) })} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {mode === 'DEBIT_NOTE' && (
            <div className="grid grid-cols-3 gap-2 border-t border-stone-100 dark:border-zinc-800 pt-3">
              <div className="col-span-3">
                <label className="text-xs font-bold text-stone-700 dark:text-zinc-300">Concepto de Cargo</label>
                <input className={`${INPUT_CLS} mt-1`} value={debitDesc} onChange={(e) => setDebitDesc(e.target.value)} required />
              </div>
              <div className="col-span-2">
                <label className="text-xs font-bold text-stone-700 dark:text-zinc-300">Monto Base ({String(document.currency)})</label>
                <input type="number" step="0.01" min="0.01" className={`${INPUT_CLS} mt-1 font-mono`} value={debitAmount} onChange={(e) => setDebitAmount(e.target.value)} required />
              </div>
              <div>
                <label className="text-xs font-bold text-stone-700 dark:text-zinc-300">% Impuesto</label>
                <input type="number" step="0.01" min="0" className={`${INPUT_CLS} mt-1 font-mono`} value={debitTaxPct} onChange={(e) => setDebitTaxPct(e.target.value)} />
              </div>
            </div>
          )}

          <div>
            <label className="text-xs font-bold text-stone-700 dark:text-zinc-300">Motivo Legal / Observación</label>
            <input className={`${INPUT_CLS} mt-1`} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} placeholder="Ej. Devolución mercancía / Error de emisión..." />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800">
            <button type="button" onClick={onClose} className="h-9 px-3.5 rounded-xl border border-stone-300 dark:border-zinc-700 text-xs font-bold cursor-pointer">Cancelar</button>
            <button type="submit" disabled={busy} className={`h-9 px-4 rounded-xl text-white text-xs font-bold cursor-pointer disabled:opacity-50 ${mode === 'VOID' ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'}`}>
              {busy ? 'Procesando...' : mode === 'VOID' ? 'Confirmar Anulación' : mode === 'CREDIT_NOTE' ? 'Emitir Nota de Crédito' : 'Emitir Nota de Débito'}
            </button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
