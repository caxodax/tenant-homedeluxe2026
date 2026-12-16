'use client';

import { useEffect, useState } from 'react';
import { FileCheck2, Printer, X } from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';

interface Props {
  slug: string;
  target: { kind: 'DOCUMENT' | 'WITHHOLDING' | 'WAYBILL'; id: string } | null;
  onClose: () => void;
}

const DOC_TITLES: Record<string, string> = {
  DELIVERY_NOTE: 'NOTA DE ENTREGA (SIN IVA)',
  INVOICE: 'FACTURA COMERCIAL / FISCAL',
  CREDIT_NOTE: 'NOTA DE CRÉDITO',
  DEBIT_NOTE: 'NOTA DE DÉBITO',
};

export function BillingPrintDrawer({ slug, target, onClose }: Props) {
  const [paperMode, setPaperMode] = useState<'A4' | 'THERMAL_80MM'>('A4');
  const [loading, setLoading] = useState(false);
  const [payload, setPayload] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!target) return;
    let active = true;
    const url =
      target.kind === 'DOCUMENT'
        ? `/api/tenant/${slug}/fiscal/documents?id=${target.id}`
        : target.kind === 'WITHHOLDING'
          ? `/api/tenant/${slug}/fiscal/withholdings?id=${target.id}`
          : `/api/tenant/${slug}/fiscal/waybills?id=${target.id}`;
    (async () => {
      await Promise.resolve();
      if (!active) return;
      setLoading(true);
      try {
        const r = await fetch(url);
        const d = await r.json();
        if (active && d.success) setPayload(d);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [slug, target]);

  if (!target) return null;

  const doc = (payload?.document || payload?.voucher || payload?.waybill) as Record<string, unknown> | undefined;
  const lines = (payload?.lines as Array<Record<string, unknown>>) || [];
  const edi = payload?.edi_dispatch as Record<string, unknown> | null | undefined;
  const settings = payload?.settings as Record<string, unknown> | null | undefined;
  const isThermal = paperMode === 'THERMAL_80MM';

  return (
    <ModalPortal
      isOpen={Boolean(target)}
      onClose={onClose}
      backdropClassName="bg-black/70 backdrop-blur-xs print:hidden"
      dialogClassName="print:static print:overflow-visible print:bg-white"
      containerClassName="p-0 sm:p-4 print:p-0"
    >
        <div className="bg-white text-black border border-stone-200 rounded-3xl w-full max-w-3xl shadow-2xl overflow-hidden print:border-0 print:shadow-none print:rounded-none print:max-w-none">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-stone-200 bg-stone-50 print:hidden">
            <div className="flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-emerald-600" />
              <span className="text-xs font-extrabold text-stone-900">Vista de Impresión Nativa</span>
              <div className="flex rounded-xl border border-stone-200 bg-white p-0.5 ml-2 text-xs font-bold">
                <button type="button" onClick={() => setPaperMode('A4')} className={`min-h-11 sm:min-h-0 px-2.5 py-1 rounded-lg cursor-pointer ${!isThermal ? 'bg-stone-900 text-white' : 'text-stone-600'}`}>
                  Carta / A4
                </button>
                <button type="button" onClick={() => setPaperMode('THERMAL_80MM')} className={`min-h-11 sm:min-h-0 px-2.5 py-1 rounded-lg cursor-pointer ${isThermal ? 'bg-stone-900 text-white' : 'text-stone-600'}`}>
                  Ticket 80mm
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => window.print()} disabled={loading || !doc} className="min-h-11 sm:min-h-0 sm:h-8 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                <Printer className="w-3.5 h-3.5" /> Imprimir / PDF
              </button>
              <button type="button" onClick={onClose} aria-label="Cerrar vista de impresión" className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 p-1.5 inline-flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-200 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
          </div>

          <div className={`p-6 mx-auto font-sans ${isThermal ? 'max-w-[320px] text-[11px] font-mono p-3' : 'text-xs sm:text-sm'}`}>
            {loading || !doc ? (
              <p className="py-12 text-center text-stone-500">Cargando documento...</p>
            ) : (
              <div className="space-y-4">
                <div className={`flex ${isThermal ? 'flex-col text-center' : 'justify-between items-start'} border-b border-stone-200 pb-3 gap-2`}>
                  <div>
                    <h2 className="text-base font-bold uppercase">{String(doc.emitter_fiscal_name || settings?.business_name || doc.store_name || doc.origin_store_name || slug)}</h2>
                    {Boolean(doc.emitter_tax_id_number) && (
                      <p className="text-xs text-stone-600">ID Fiscal: {doc.emitter_tax_id_type ? `${String(doc.emitter_tax_id_type)}-` : ''}{String(doc.emitter_tax_id_number)}</p>
                    )}
                    {Boolean(doc.emitter_fiscal_address) && <p className="text-xs text-stone-600 max-w-sm">{String(doc.emitter_fiscal_address)}</p>}
                  </div>
                  <div className={isThermal ? 'border-t border-stone-200 pt-2' : 'text-right'}>
                    <p className="font-bold text-sm uppercase">
                      {target.kind === 'DOCUMENT' ? DOC_TITLES[String(doc.document_type)] || String(doc.document_type) : target.kind === 'WITHHOLDING' ? `COMPROBANTE RETENCIÓN (${String(doc.tax_category)})` : 'GUÍA DE DESPACHO'}
                    </p>
                    <p className="font-mono font-bold text-base">N° {String(doc.document_number || doc.certificate_number || doc.waybill_number)}</p>
                    {Boolean(doc.control_code) && <p className="font-mono text-xs font-semibold">Control: {String(doc.control_code)}</p>}
                    <p className="text-xs text-stone-600">Fecha: {String(doc.issue_date || doc.issued_at || doc.departure_at || '').slice(0, 10)} · Estado: {String(doc.status)}</p>
                  </div>
                </div>

                <div className="border-b border-stone-200 pb-3 grid grid-cols-1 sm:grid-cols-2 gap-1 text-xs">
                  <div><span className="font-semibold">Tercero: </span>{String(doc.party_name || doc.recipient_name)}</div>
                  <div><span className="font-semibold">ID Fiscal: </span>{doc.party_tax_id_type || doc.recipient_tax_id_type ? `${String(doc.party_tax_id_type || doc.recipient_tax_id_type)}-` : ''}{String(doc.party_tax_id_number || doc.recipient_tax_id_number || 'S/N')}</div>
                  {Boolean(doc.party_fiscal_address || doc.destination_address) && <div className="sm:col-span-2"><span className="font-semibold">Dirección: </span>{String(doc.party_fiscal_address || doc.destination_address)}</div>}
                  {target.kind === 'DOCUMENT' && Boolean(doc.origin_document_number) && (
                    <div className="sm:col-span-2 bg-amber-50 border border-amber-200 px-2 py-1 rounded">
                      <span className="font-semibold">Documento Afectado: </span>{String(doc.origin_document_number)} · {String(doc.origin_issue_date || '').slice(0, 10)} · Orig: {String(doc.currency)} {Number(doc.origin_total_primary || 0).toFixed(2)}
                    </div>
                  )}
                  {target.kind === 'WAYBILL' && (
                    <div className="sm:col-span-2"><span className="font-semibold">Transporte: </span>{String(doc.driver_name)} · Placa {String(doc.vehicle_plate)} ({String(doc.vehicle_type || 'Transporte')}) · Bultos: {String(doc.packages_count)} · Peso: {String(doc.gross_weight_or_volume)} {String(doc.weight_unit)}</div>
                  )}
                </div>

                <div className="w-full overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 text-stone-600">
                      <th className="py-1.5">Descripción</th>
                      <th className="py-1.5 text-right">{target.kind === 'WITHHOLDING' ? 'Base' : 'Cant.'}</th>
                      <th className="py-1.5 text-right">{target.kind === 'WITHHOLDING' ? '% Ret' : 'Unit.'}</th>
                      <th className="py-1.5 text-right">{target.kind === 'WITHHOLDING' ? 'Retenido' : 'Total'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l, idx) => (
                      <tr key={String(l.id || idx)} className="border-b border-stone-100">
                        <td className="py-1.5 pr-2">
                          {target.kind === 'WITHHOLDING' ? `${String(l.referenced_doc_sequence)} ${l.referenced_doc_control_code ? `(Ctrl: ${String(l.referenced_doc_control_code)})` : ''}` : String(l.description)}
                          {target.kind !== 'WITHHOLDING' && Number(l.tax_rate_percent || 0) > 0 && <span className="text-[10px] text-stone-500 ml-1">({Number(l.tax_rate_percent)}%)</span>}
                        </td>
                        <td className="py-1.5 text-right font-mono">{target.kind === 'WITHHOLDING' ? Number(l.taxable_base_primary || 0).toFixed(2) : Number(l.quantity || 1)}</td>
                        <td className="py-1.5 text-right font-mono">{target.kind === 'WITHHOLDING' ? `${Number(l.withholding_rate_percent || 0)}%` : Number(l.unit_price_primary || 0).toFixed(2)}</td>
                        <td className="py-1.5 text-right font-mono font-medium">{Number(l.withheld_amount_primary ?? l.line_total_primary ?? 0).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>

                <div className="flex flex-col items-end gap-1 pt-2 border-t border-stone-200 text-xs font-mono">
                  {target.kind === 'DOCUMENT' && (
                    <>
                      <div>Exento: {String(doc.currency)} {Number(doc.subtotal_exempt_primary || 0).toFixed(2)}</div>
                      <div>Base Gravada: {String(doc.currency)} {Number(doc.subtotal_taxable_primary || 0).toFixed(2)}</div>
                      <div>Impuestos: {String(doc.currency)} {(Number(doc.line_tax_total_primary || 0) + Number(doc.payment_surcharge_tax_primary || 0)).toFixed(2)}</div>
                    </>
                  )}
                  <div className="text-sm font-bold pt-1">TOTAL ({String(doc.currency)}): {Number(doc.total_primary ?? doc.total_withheld_primary ?? 0).toFixed(2)}</div>
                  {Number(doc.exchange_rate_applied || 1) > 1.001 && (
                    <div className="text-xs text-stone-600">
                      Equivalente ({String(settings?.secondary_currency || 'SEC')} @ {Number(doc.exchange_rate_applied).toFixed(4)}): {Number(doc.total_secondary ?? doc.total_withheld_secondary ?? 0).toFixed(2)}
                    </div>
                  )}
                </div>

                <div className="border-t border-stone-200 pt-2 text-[10px] text-stone-500 space-y-0.5 break-all">
                  {Boolean(doc.content_sha256) && <div>SHA-256: {String(doc.content_sha256)}</div>}
                  {Boolean(edi?.qr_verification_url) && <div>Verificación EDI: {String(edi?.qr_verification_url)}</div>}
                </div>
              </div>
            )}
          </div>
        </div>
    </ModalPortal>
  );
}
