'use client';

import { ArrowRightLeft, FileText, Printer } from 'lucide-react';

interface Props {
  tab: 'DOCUMENTS' | 'WITHHOLDINGS' | 'WAYBILLS';
  docs: Array<Record<string, unknown>>;
  vouchers: Array<Record<string, unknown>>;
  waybills: Array<Record<string, unknown>>;
  onPrint: (target: { kind: 'DOCUMENT' | 'WITHHOLDING' | 'WAYBILL'; id: string }) => void;
  onConvertDeliveryNote: (dn: Record<string, unknown>) => void;
  onAdjust: (target: { doc: Record<string, unknown>; mode: 'VOID' | 'CREDIT_NOTE' | 'DEBIT_NOTE' }) => void;
}

const DOC_LABELS: Record<string, { text: string; badge: string }> = {
  DELIVERY_NOTE: { text: 'Nota de Entrega · 0% IVA', badge: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300' },
  INVOICE: { text: 'Factura Fiscal', badge: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300' },
  CREDIT_NOTE: { text: 'Nota de Crédito', badge: 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300' },
  DEBIT_NOTE: { text: 'Nota de Débito', badge: 'bg-purple-100 text-purple-800 dark:bg-purple-950/50 dark:text-purple-300' },
};

const WRAP_CLS = 'rounded-2xl border border-stone-200 dark:border-zinc-800 overflow-x-auto bg-white dark:bg-[#141416] shadow-xs';
const HEAD_CLS = 'bg-stone-50/80 dark:bg-zinc-900/60 border-b border-stone-200 dark:border-zinc-800 text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400';

export function BillingTables({ tab, docs, vouchers, waybills, onPrint, onConvertDeliveryNote, onAdjust }: Props) {
  if (tab === 'WITHHOLDINGS') {
    return (
      <div className={WRAP_CLS}>
        <table className="w-full text-xs">
          <thead className={HEAD_CLS}>
            <tr>
              <th className="p-3 text-left">Comprobante</th>
              <th className="p-3 text-left">Sujeto / Tercero</th>
              <th className="p-3 text-left">Período</th>
              <th className="p-3 text-right">Retenido</th>
              <th className="p-3 text-right">Imprimir</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/80">
            {vouchers.length === 0 ? (
              <tr><td colSpan={5} className="p-10 text-center text-stone-500 dark:text-zinc-400">Sin comprobantes de retención registrados.</td></tr>
            ) : vouchers.map((v) => (
              <tr key={String(v.id)} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/40">
                <td className="p-3 font-mono font-bold text-stone-900 dark:text-white">
                  {String(v.certificate_number)}{' '}
                  <span className="text-[10px] font-sans font-semibold text-stone-500 dark:text-zinc-400">
                    ({v.direction === 'INBOUND_SALE' ? 'Recibida' : 'Emitida'})
                  </span>
                </td>
                <td className="p-3 font-medium text-stone-800 dark:text-zinc-200">{String(v.party_name)}</td>
                <td className="p-3 font-mono text-stone-600 dark:text-zinc-400">{String(v.tax_period)}</td>
                <td className="p-3 text-right font-mono font-bold text-stone-950 dark:text-white">{String(v.currency)} {Number(v.total_withheld_primary).toFixed(2)}</td>
                <td className="p-3 text-right">
                  <button type="button" onClick={() => onPrint({ kind: 'WITHHOLDING', id: String(v.id) })} className="p-1.5 rounded-lg border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer" title="Imprimir">
                    <Printer className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (tab === 'WAYBILLS') {
    return (
      <div className={WRAP_CLS}>
        <table className="w-full text-xs">
          <thead className={HEAD_CLS}>
            <tr>
              <th className="p-3 text-left">Guía</th>
              <th className="p-3 text-left">Ruta / Destinatario</th>
              <th className="p-3 text-left">Conductor / Placa</th>
              <th className="p-3 text-right">Valor Carga</th>
              <th className="p-3 text-right">Imprimir</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/80">
            {waybills.length === 0 ? (
              <tr><td colSpan={5} className="p-10 text-center text-stone-500 dark:text-zinc-400">Sin guías de despacho emitidas aún.</td></tr>
            ) : waybills.map((w) => (
              <tr key={String(w.id)} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/40">
                <td className="p-3 font-mono font-bold text-stone-900 dark:text-white">{String(w.waybill_number)}</td>
                <td className="p-3 font-medium text-stone-800 dark:text-zinc-200">{String(w.origin_store_name)} → {String(w.recipient_name)}</td>
                <td className="p-3 text-stone-600 dark:text-zinc-400">{String(w.driver_name)} · {String(w.vehicle_plate)}</td>
                <td className="p-3 text-right font-mono font-bold text-stone-950 dark:text-white">{String(w.currency)} {Number(w.total_primary).toFixed(2)}</td>
                <td className="p-3 text-right">
                  <button type="button" onClick={() => onPrint({ kind: 'WAYBILL', id: String(w.id) })} className="p-1.5 rounded-lg border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer" title="Imprimir">
                    <Printer className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className={WRAP_CLS}>
      <table className="w-full text-xs">
        <thead className={HEAD_CLS}>
          <tr>
            <th className="p-3 text-left">Documento</th>
            <th className="p-3 text-left">Cliente / Tercero</th>
            <th className="p-3 text-left">Fecha</th>
            <th className="p-3 text-right">Total</th>
            <th className="p-3 text-center">Estado / EDI</th>
            <th className="p-3 text-right">Acciones</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/80">
          {docs.length === 0 ? (
            <tr>
              <td colSpan={6} className="p-10 text-center text-stone-500 dark:text-zinc-400">
                <FileText className="w-6 h-6 mx-auto mb-1.5 opacity-40" />
                No hay documentos fiscales emitidos para este filtro.
              </td>
            </tr>
          ) : docs.map((d) => {
            const meta = DOC_LABELS[String(d.document_type)] || { text: String(d.document_type), badge: 'bg-stone-100 text-stone-700' };
            return (
              <tr key={String(d.id)} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/40">
                <td className="p-3">
                  <div className="font-mono font-bold text-stone-950 dark:text-white">{String(d.document_number)}</div>
                  <span className={`inline-block mt-0.5 text-[10px] font-bold px-2 py-0.5 rounded-full ${meta.badge}`}>
                    {d.direction === 'PURCHASE' ? 'Compra · ' : ''}{meta.text}
                  </span>
                </td>
                <td className="p-3">
                  <div className="font-semibold text-stone-900 dark:text-zinc-100">{String(d.party_name)}</div>
                  <div className="text-[11px] font-mono text-stone-500 dark:text-zinc-400">
                    {d.party_tax_id_type ? `${String(d.party_tax_id_type)}-` : ''}{String(d.party_tax_id_number)}
                  </div>
                </td>
                <td className="p-3 font-mono text-stone-600 dark:text-zinc-400">{String(d.issue_date).slice(0, 10)}</td>
                <td className="p-3 text-right font-mono font-black text-stone-950 dark:text-white">
                  {String(d.currency)} {Number(d.total_primary).toFixed(2)}
                </td>
                <td className="p-3 text-center">
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    d.status === 'VOIDED'
                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                  }`}>
                    {d.status === 'VOIDED' ? 'Anulado' : 'Emitido'}
                  </span>
                  {d.edi_status !== 'NOT_APPLICABLE' && (
                    <div className="text-[10px] font-mono text-stone-500 dark:text-zinc-400 mt-0.5">EDI: {String(d.edi_status)}</div>
                  )}
                </td>
                <td className="p-3 text-right">
                  <div className="inline-flex items-center gap-1.5">
                    <button type="button" onClick={() => onPrint({ kind: 'DOCUMENT', id: String(d.id) })} className="p-1.5 rounded-lg border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer" title="Imprimir">
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                    {/* # ponytail: conversión 1:1 en UI; habilitar N:1 solo cuando un comercio B2B lo solicite */}
                    {d.document_type === 'DELIVERY_NOTE' && d.status === 'ISSUED' && !d.converted_to_invoice_id && (
                      <button type="button" onClick={() => onConvertDeliveryNote(d)} className="h-7 px-2.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold inline-flex items-center gap-1 hover:bg-emerald-100 cursor-pointer">
                        <ArrowRightLeft className="w-3 h-3" /> Facturar
                      </button>
                    )}
                    {Boolean(d.converted_to_invoice_id) && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-stone-100 dark:bg-zinc-800 text-stone-600 dark:text-zinc-400">Convertida</span>
                    )}
                    {d.status === 'ISSUED' && (
                      <button type="button" onClick={() => onAdjust({ doc: d, mode: d.edi_status === 'ACCEPTED' ? 'CREDIT_NOTE' : 'VOID' })} className="h-7 px-2.5 rounded-lg border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 text-[11px] font-semibold text-stone-700 dark:text-zinc-300 cursor-pointer">
                        Ajustar / Anular
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
