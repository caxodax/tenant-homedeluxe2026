'use client';

import { useEffect, useMemo, useState } from 'react';
import { Download, FileCheck2, Printer, X } from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';
import { generateQrSvgData } from '@/lib/fiscal/qr-svg';

interface Props {
  slug: string;
  target: { kind: 'DOCUMENT' | 'WITHHOLDING' | 'WAYBILL'; id: string } | null;
  onClose: () => void;
}

interface TaxBreakdownItem {
  code?: string;
  tax_category?: string;
  rate_percent?: number;
  base_primary?: number;
  base_secondary?: number;
  tax_primary?: number;
  tax_secondary?: number;
}

const DOC_TITLES: Record<string, string> = {
  DELIVERY_NOTE: 'NOTA DE ENTREGA (SIN IVA)',
  INVOICE: 'FACTURA COMERCIAL / FISCAL',
  CREDIT_NOTE: 'NOTA DE CRÉDITO',
  DEBIT_NOTE: 'NOTA DE DÉBITO',
};

function resolveMediaDownloadUrl(r2Key: string | null | undefined): string | null {
  const trimmed = String(r2Key || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/api/media/')) return trimmed;
  return `/api/media/${trimmed.replace(/^\/+/, '')}`;
}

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

  const doc = (payload?.document || payload?.voucher || payload?.waybill) as Record<string, unknown> | undefined;
  const lines = (payload?.lines as Array<Record<string, unknown>>) || [];
  const edi = payload?.edi_dispatch as Record<string, unknown> | null | undefined;
  const settings = payload?.settings as Record<string, unknown> | null | undefined;
  const isThermal = paperMode === 'THERMAL_80MM';

  const qrUrl = String(edi?.qr_verification_url || '').trim();
  const qrData = useMemo(() => {
    if (!qrUrl) return null;
    try {
      return generateQrSvgData(qrUrl, { pxSize: isThermal ? 96 : 112 });
    } catch {
      return null;
    }
  }, [qrUrl, isThermal]);

  if (!target) return null;

  const pdfDownloadUrl = resolveMediaDownloadUrl(
    (edi?.signed_pdf_r2_key as string | undefined) || (doc?.pdf_r2_key as string | undefined)
  );

  const primaryCur = String(doc?.currency || settings?.primary_currency || 'USD');
  const exchangeRate = Number(doc?.exchange_rate_applied || 1);
  const secondaryCurRaw = String(settings?.secondary_currency || '').trim();
  const hasSecondary = Boolean(
    doc &&
      ((secondaryCurRaw && secondaryCurRaw !== primaryCur) ||
        exchangeRate > 1.001 ||
        Number(doc.total_secondary ?? doc.total_withheld_secondary ?? 0) > 0)
  );
  const secondaryCur = secondaryCurRaw && secondaryCurRaw !== primaryCur ? secondaryCurRaw : 'VES';

  const exemptPri = Number(doc?.subtotal_exempt_primary || 0);
  const exemptSec =
    doc?.subtotal_exempt_secondary != null
      ? Number(doc.subtotal_exempt_secondary)
      : Number((exemptPri * exchangeRate).toFixed(2));
  const taxablePri = Number(doc?.subtotal_taxable_primary || 0);
  const taxableSec =
    doc?.subtotal_taxable_secondary != null
      ? Number(doc.subtotal_taxable_secondary)
      : Number((taxablePri * exchangeRate).toFixed(2));
  const ivaPri = Number(doc?.line_tax_total_primary || 0);
  const ivaSec =
    doc?.line_tax_total_secondary != null
      ? Number(doc.line_tax_total_secondary)
      : Number((ivaPri * exchangeRate).toFixed(2));

  const breakdown = Array.isArray(doc?.tax_breakdown) ? (doc.tax_breakdown as TaxBreakdownItem[]) : [];
  const ivaBuckets = breakdown.filter(
    (b) => Number(b.rate_percent || 0) > 0 && b.tax_category !== 'SURCHARGE'
  );
  const surchargeBucket = breakdown.find((b) => b.tax_category === 'SURCHARGE');
  const igtfBasePri = Number(doc?.payment_surcharge_base_primary ?? surchargeBucket?.base_primary ?? 0);
  const igtfTaxPri = Number(doc?.payment_surcharge_tax_primary ?? surchargeBucket?.tax_primary ?? 0);
  const igtfTaxSec =
    surchargeBucket?.tax_secondary != null
      ? Number(surchargeBucket.tax_secondary)
      : Number((igtfTaxPri * exchangeRate).toFixed(2));
  const showIgtfRow = igtfTaxPri > 0 || secondaryCur === 'VES';

  const totalPri = Number(doc?.total_primary ?? doc?.total_withheld_primary ?? 0);
  const totalSec = Number(
    doc?.total_secondary ?? doc?.total_withheld_secondary ?? Number((totalPri * exchangeRate).toFixed(2))
  );
  const controlCode = String(doc?.control_code || edi?.assigned_control_code || '').trim();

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
<<<<<<< ours
            <div className="flex items-center gap-2">
=======
            <div className="flex flex-wrap items-center gap-2">
              {pdfDownloadUrl && (
                <a
                  href={pdfDownloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                  className="min-h-11 sm:min-h-0 sm:h-8 px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 text-stone-900 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-700" /> Descargar PDF Fiscal
                </a>
              )}
>>>>>>> theirs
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
                    {target.kind === 'DOCUMENT' && Boolean(doc.is_contingency) && (
                      <span className="inline-block mt-1 px-2 py-0.5 rounded border border-amber-500 bg-amber-100 text-amber-950 font-mono text-[10px] font-black tracking-wide uppercase">
                        CONTINGENCIA ART. 7
                      </span>
                    )}
                    <p className="font-mono font-bold text-base mt-0.5">N° {String(doc.document_number || doc.certificate_number || doc.waybill_number)}</p>
                    {Boolean(controlCode) && <p className="font-mono text-xs font-semibold">Control: {controlCode}</p>}
                    <p className="text-xs text-stone-600">Fecha: {String(doc.issue_date || doc.issued_at || doc.departure_at || '').slice(0, 10)} · Estado: {String(doc.status)}</p>
                  </div>
                </div>

                <div className="border-b border-stone-200 pb-3 grid grid-cols-1 sm:grid-cols-2 gap-1 text-xs">
                  <div><span className="font-semibold">Tercero: </span>{String(doc.party_name || doc.recipient_name)}</div>
                  <div><span className="font-semibold">ID Fiscal: </span>{doc.party_tax_id_type || doc.recipient_tax_id_type ? `${String(doc.party_tax_id_type || doc.recipient_tax_id_type)}-` : ''}{String(doc.party_tax_id_number || doc.recipient_tax_id_number || 'S/N')}</div>
                  {Boolean(doc.party_fiscal_address || doc.destination_address) && <div className="sm:col-span-2"><span className="font-semibold">Dirección: </span>{String(doc.party_fiscal_address || doc.destination_address)}</div>}
                  {target.kind === 'DOCUMENT' && Boolean(doc.is_contingency) && Boolean(doc.contingency_reason) && (
                    <div className="sm:col-span-2 text-amber-900 bg-amber-50 border border-amber-200 px-2 py-1 rounded">
                      <span className="font-semibold">Motivo Contingencia Art. 7: </span>{String(doc.contingency_reason)}
                    </div>
                  )}
                  {target.kind === 'DOCUMENT' && Boolean(doc.origin_document_number) && (
                    <div className="sm:col-span-2 bg-amber-50 border border-amber-200 px-2 py-1 rounded">
                      <span className="font-semibold">Documento Afectado: </span>{String(doc.origin_document_number)} · {String(doc.origin_issue_date || '').slice(0, 10)} · Orig: {primaryCur} {Number(doc.origin_total_primary || 0).toFixed(2)}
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

                <div className="pt-2 border-t border-stone-200 text-xs font-mono space-y-1.5">
                  {target.kind === 'DOCUMENT' ? (
                    <div className="w-full overflow-x-auto">
                      <table className={`ml-auto border-collapse ${isThermal ? 'w-full' : 'min-w-[320px] sm:min-w-[400px]'}`}>
                        <thead>
                          <tr className="border-b border-stone-200 text-[10px] text-stone-500 uppercase">
                            <th className="py-1 text-left font-semibold">Concepto</th>
                            <th className="py-1 text-right font-semibold">{primaryCur}</th>
                            {hasSecondary && <th className="py-1 text-right font-semibold">{secondaryCur}</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          <tr>
                            <td className="py-1 pr-3 text-stone-700">Exento / No Sujeto</td>
                            <td className="py-1 text-right">{exemptPri.toFixed(2)}</td>
                            {hasSecondary && <td className="py-1 text-right">{exemptSec.toFixed(2)}</td>}
                          </tr>
                          <tr>
                            <td className="py-1 pr-3 text-stone-700">Base Imponible</td>
                            <td className="py-1 text-right">{taxablePri.toFixed(2)}</td>
                            {hasSecondary && <td className="py-1 text-right">{taxableSec.toFixed(2)}</td>}
                          </tr>
                          {ivaBuckets.length > 0 ? (
                            ivaBuckets.map((b, i) => {
                              const tPri = Number(b.tax_primary || 0);
                              const tSec =
                                b.tax_secondary != null
                                  ? Number(b.tax_secondary)
                                  : Number((tPri * exchangeRate).toFixed(2));
                              return (
                                <tr key={`${String(b.code || 'IVA')}-${i}`}>
                                  <td className="py-1 pr-3 text-stone-700">
                                    IVA ({Number(b.rate_percent || 0)}%)
                                  </td>
                                  <td className="py-1 text-right">{tPri.toFixed(2)}</td>
                                  {hasSecondary && <td className="py-1 text-right">{tSec.toFixed(2)}</td>}
                                </tr>
                              );
                            })
                          ) : (
                            <tr>
                              <td className="py-1 pr-3 text-stone-700">IVA</td>
                              <td className="py-1 text-right">{ivaPri.toFixed(2)}</td>
                              {hasSecondary && <td className="py-1 text-right">{ivaSec.toFixed(2)}</td>}
                            </tr>
                          )}
                          {showIgtfRow && (
                            <tr>
                              <td className="py-1 pr-3 text-stone-700">
                                IGTF 3%{igtfBasePri > 0 ? ` (s/ ${igtfBasePri.toFixed(2)})` : ''}
                              </td>
                              <td className="py-1 text-right">{igtfTaxPri.toFixed(2)}</td>
                              {hasSecondary && <td className="py-1 text-right">{igtfTaxSec.toFixed(2)}</td>}
                            </tr>
                          )}
                          <tr className="border-t-2 border-stone-300 font-bold text-sm">
                            <td className="py-1.5 pr-3">TOTAL</td>
                            <td className="py-1.5 text-right">{primaryCur} {totalPri.toFixed(2)}</td>
                            {hasSecondary && <td className="py-1.5 text-right">{secondaryCur} {totalSec.toFixed(2)}</td>}
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="flex flex-col items-end gap-1">
                      <div className="text-sm font-bold pt-1">TOTAL ({primaryCur}): {totalPri.toFixed(2)}</div>
                      {hasSecondary && (
                        <div className="text-xs text-stone-700">
                          Equivalente ({secondaryCur}): {totalSec.toFixed(2)}
                        </div>
                      )}
                    </div>
                  )}
                  {hasSecondary && (
                    <div className="text-[11px] text-stone-600 text-right">
                      Tasa BCV aplicada: 1 {primaryCur} = {exchangeRate.toFixed(4)} {secondaryCur}
                    </div>
                  )}
                </div>

                {(Boolean(doc.content_sha256) || Boolean(qrUrl)) && (
                  <div className={`border-t border-stone-200 pt-3 flex ${isThermal ? 'flex-col items-center text-center' : 'items-center justify-between'} gap-3`}>
                    <div className="text-[10px] text-stone-600 space-y-0.5 break-all flex-1">
                      {Boolean(doc.content_sha256) && <div>SHA-256: {String(doc.content_sha256)}</div>}
                      {Boolean(qrUrl) && <div>Verificación EDI: {qrUrl}</div>}
                    </div>
                    {qrData && (
                      <div className="shrink-0 p-1 border border-stone-200 rounded-lg bg-white">
                        <svg
                          viewBox={qrData.viewBox}
                          width={isThermal ? 96 : 112}
                          height={isThermal ? 96 : 112}
                          shapeRendering="crispEdges"
                          role="img"
                          aria-label="Código QR de verificación fiscal"
                        >
                          <rect width={qrData.size} height={qrData.size} fill="#ffffff" />
                          <path d={qrData.pathD} fill="#000000" />
                        </svg>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
    </ModalPortal>
  );
}
