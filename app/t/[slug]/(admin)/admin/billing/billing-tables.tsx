'use client';

import { useEffect, useState } from 'react';
import { ArrowRightLeft, FileText, Printer } from 'lucide-react';
import { ResponsiveDataView } from '@/components/ui/responsive-data-view';
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableMobileSortBar,
  TablePaginationBar,
  TableRow,
  TableSelectionBar,
  TableSortHeader,
} from '@/components/ui/table';
import {
  downloadRowsCsv,
  paginateRows,
  pruneSelectedIds,
  sortRows,
  toggleAllRowIds,
  toggleRowId,
  toggleSort,
  type SortState,
} from '@/lib/ui/table-helpers';
import { EDI_STATUS_LABELS, formatAdminEnum } from '@/lib/admin/enum-labels';

export type DocSortKey = 'document' | 'party' | 'date' | 'total' | 'status';

interface Props {
  tab: 'DOCUMENTS' | 'WITHHOLDINGS' | 'WAYBILLS';
  docs: Array<Record<string, unknown>>;
  vouchers: Array<Record<string, unknown>>;
  waybills: Array<Record<string, unknown>>;
  page?: number;
  totalPages?: number;
  totalItems?: number;
  pageSize?: number;
  isLoading?: boolean;
  docSort?: SortState<DocSortKey>;
  onDocSort?: (key: DocSortKey) => void;
  onPageChange?: (next: number) => void;
  onPageSizeChange?: (next: number) => void;
  onPrint: (target: { kind: 'DOCUMENT' | 'WITHHOLDING' | 'WAYBILL'; id: string }) => void;
  onConvertDeliveryNote: (dn: Record<string, unknown>) => void;
  onAdjust: (target: { doc: Record<string, unknown>; mode: 'VOID' | 'CREDIT_NOTE' | 'DEBIT_NOTE' }) => void;
  readOnly?: boolean;
  embedded?: boolean;
  onIssue?: () => void;
}

const DOC_LABELS: Record<string, { text: string; badge: string }> = {
  DELIVERY_NOTE: { text: 'Nota de Entrega · 0% IVA', badge: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300' },
  INVOICE: { text: 'Factura Fiscal', badge: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300' },
  CREDIT_NOTE: { text: 'Nota de Crédito', badge: 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300' },
  DEBIT_NOTE: { text: 'Nota de Débito', badge: 'bg-purple-100 text-purple-800 dark:bg-purple-950/50 dark:text-purple-300' },
};

type WhtSortKey = 'certificate' | 'party' | 'period' | 'total';
type WbSortKey = 'waybill' | 'route' | 'driver' | 'total';

export function BillingTables({
  tab,
  docs,
  vouchers,
  waybills,
  page = 1,
  totalPages = 1,
  totalItems,
  pageSize = 25,
  isLoading = false,
  docSort = null,
  onDocSort,
  onPageChange,
  onPageSizeChange,
  onPrint,
  onConvertDeliveryNote,
  onAdjust,
<<<<<<< ours
=======
  readOnly = false,
  embedded = false,
  onIssue,
>>>>>>> theirs
}: Props) {
  const [selectedDocIds, setSelectedDocIds] = useState<Set<string>>(() => new Set());
  const [whtSort, setWhtSort] = useState<SortState<WhtSortKey>>(null);
  const [whtPage, setWhtPage] = useState(1);
  const [whtPageSize, setWhtPageSize] = useState(15);
  const [wbSort, setWbSort] = useState<SortState<WbSortKey>>(null);
  const [wbPage, setWbPage] = useState(1);
  const [wbPageSize, setWbPageSize] = useState(15);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setSelectedDocIds((prev) => pruneSelectedIds(prev, docs.map((d) => String(d.id))));
    }, 0);
    return () => window.clearTimeout(id);
  }, [docs]);

  if (tab === 'WITHHOLDINGS') {
    const sortedVouchers = sortRows(vouchers, whtSort, {
      certificate: (v) => String(v.certificate_number || ''),
      party: (v) => String(v.party_name || ''),
      period: (v) => String(v.tax_period || ''),
      total: (v) => Number(v.total_withheld_primary || 0),
    });
    const pagedVouchers = paginateRows(sortedVouchers, whtPage, whtPageSize);

    return (
      <div className="space-y-3">
        <TableMobileSortBar
          options={[
            { value: 'certificate' as WhtSortKey, label: 'Comprobante' },
            { value: 'party' as WhtSortKey, label: 'Sujeto / Tercero' },
            { value: 'period' as WhtSortKey, label: 'Período' },
            { value: 'total' as WhtSortKey, label: 'Retenido' },
          ]}
          sort={whtSort}
          onSort={(k) => setWhtSort((p) => toggleSort(p, k))}
        />
        <ResponsiveDataView
          items={pagedVouchers.items}
          getKey={(v) => String(v.id)}
          emptyState={
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs p-10 text-center text-xs text-stone-500 dark:text-zinc-400">
              Sin comprobantes de retención registrados.
            </div>
          }
          renderDesktop={() => (
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 overflow-hidden bg-white dark:bg-[#141416] shadow-xs">
              <Table wrapperClassName="max-h-[70dvh]" className="text-xs">
                <TableHeader sticky>
                  <TableRow className="hover:bg-transparent text-[11px]">
                    <TableSortHeader sortKey="certificate" sort={whtSort} onSort={(k) => setWhtSort((p) => toggleSort(p, k as WhtSortKey))}>
                      Comprobante
                    </TableSortHeader>
                    <TableSortHeader sortKey="party" sort={whtSort} onSort={(k) => setWhtSort((p) => toggleSort(p, k as WhtSortKey))}>
                      Sujeto / Tercero
                    </TableSortHeader>
                    <TableSortHeader sortKey="period" sort={whtSort} onSort={(k) => setWhtSort((p) => toggleSort(p, k as WhtSortKey))}>
                      Período
                    </TableSortHeader>
                    <TableSortHeader sortKey="total" sort={whtSort} onSort={(k) => setWhtSort((p) => toggleSort(p, k as WhtSortKey))} align="right">
                      Retenido
                    </TableSortHeader>
                    <TableHead className="p-3 text-right text-[11px] font-bold uppercase tracking-wider">
                      Imprimir
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="divide-y divide-stone-100 dark:divide-zinc-800/80">
                  {pagedVouchers.items.map((v) => (
                    <TableRow key={String(v.id)} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/40">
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
                        <button type="button" onClick={() => onPrint({ kind: 'WITHHOLDING', id: String(v.id) })} className="p-1.5 rounded-lg border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer" title="Imprimir" aria-label="Imprimir comprobante de retención">
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          renderMobileCard={(v) => (
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-mono font-bold text-stone-900 dark:text-white">{String(v.certificate_number)}</p>
                  <p className="text-[11px] font-semibold text-stone-500 dark:text-zinc-400">
                    {v.direction === 'INBOUND_SALE' ? 'Recibida' : 'Emitida'} · Período {String(v.tax_period)}
                  </p>
                </div>
                <span className="font-mono font-black text-stone-950 dark:text-white shrink-0">
                  {String(v.currency)} {Number(v.total_withheld_primary).toFixed(2)}
                </span>
              </div>
              <p className="font-medium text-stone-800 dark:text-zinc-200">{String(v.party_name)}</p>
              <button
                type="button"
                onClick={() => onPrint({ kind: 'WITHHOLDING', id: String(v.id) })}
                className="w-full min-h-11 rounded-xl border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Printer className="w-4 h-4" /> Imprimir comprobante
              </button>
            </div>
          )}
        />
        {sortedVouchers.length > 0 && (
          <TablePaginationBar
            page={pagedVouchers.safePage}
            totalPages={pagedVouchers.totalPages}
            totalItems={sortedVouchers.length}
            pageSize={whtPageSize}
            onPageChange={setWhtPage}
            onPageSizeChange={(next) => {
              setWhtPageSize(next);
              setWhtPage(1);
            }}
            itemLabel="comprobantes"
          />
        )}
      </div>
    );
  }

  if (tab === 'WAYBILLS') {
    const sortedWaybills = sortRows(waybills, wbSort, {
      waybill: (w) => String(w.waybill_number || ''),
      route: (w) => `${String(w.origin_store_name || '')} ${String(w.recipient_name || '')}`,
      driver: (w) => String(w.driver_name || ''),
      total: (w) => Number(w.total_primary || 0),
    });
    const pagedWaybills = paginateRows(sortedWaybills, wbPage, wbPageSize);

    return (
      <div className="space-y-3">
        <TableMobileSortBar
          options={[
            { value: 'waybill' as WbSortKey, label: 'N° Guía' },
            { value: 'route' as WbSortKey, label: 'Ruta / Destinatario' },
            { value: 'driver' as WbSortKey, label: 'Conductor' },
            { value: 'total' as WbSortKey, label: 'Valor carga' },
          ]}
          sort={wbSort}
          onSort={(k) => setWbSort((p) => toggleSort(p, k))}
        />
        <ResponsiveDataView
          items={pagedWaybills.items}
          getKey={(w) => String(w.id)}
          emptyState={
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs p-10 text-center text-xs text-stone-500 dark:text-zinc-400">
              Sin guías de despacho emitidas aún.
            </div>
          }
          renderDesktop={() => (
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 overflow-hidden bg-white dark:bg-[#141416] shadow-xs">
              <Table wrapperClassName="max-h-[70dvh]" className="text-xs">
                <TableHeader sticky>
                  <TableRow className="hover:bg-transparent text-[11px]">
                    <TableSortHeader sortKey="waybill" sort={wbSort} onSort={(k) => setWbSort((p) => toggleSort(p, k as WbSortKey))}>
                      Guía
                    </TableSortHeader>
                    <TableSortHeader sortKey="route" sort={wbSort} onSort={(k) => setWbSort((p) => toggleSort(p, k as WbSortKey))}>
                      Ruta / Destinatario
                    </TableSortHeader>
                    <TableSortHeader sortKey="driver" sort={wbSort} onSort={(k) => setWbSort((p) => toggleSort(p, k as WbSortKey))}>
                      Conductor / Placa
                    </TableSortHeader>
                    <TableSortHeader sortKey="total" sort={wbSort} onSort={(k) => setWbSort((p) => toggleSort(p, k as WbSortKey))} align="right">
                      Valor Carga
                    </TableSortHeader>
                    <TableHead className="p-3 text-right text-[11px] font-bold uppercase tracking-wider">
                      Imprimir
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="divide-y divide-stone-100 dark:divide-zinc-800/80">
                  {pagedWaybills.items.map((w) => (
                    <TableRow key={String(w.id)} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/40">
                      <td className="p-3 font-mono font-bold text-stone-900 dark:text-white">{String(w.waybill_number)}</td>
                      <td className="p-3 font-medium text-stone-800 dark:text-zinc-200">{String(w.origin_store_name)} → {String(w.recipient_name)}</td>
                      <td className="p-3 text-stone-600 dark:text-zinc-400">{String(w.driver_name)} · {String(w.vehicle_plate)}</td>
                      <td className="p-3 text-right font-mono font-bold text-stone-950 dark:text-white">{String(w.currency)} {Number(w.total_primary).toFixed(2)}</td>
                      <td className="p-3 text-right">
                        <button type="button" onClick={() => onPrint({ kind: 'WAYBILL', id: String(w.id) })} className="p-1.5 rounded-lg border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer" title="Imprimir" aria-label="Imprimir guía de despacho">
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          renderMobileCard={(w) => (
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <p className="font-mono font-bold text-stone-900 dark:text-white">{String(w.waybill_number)}</p>
                <span className="font-mono font-black text-stone-950 dark:text-white shrink-0">
                  {String(w.currency)} {Number(w.total_primary).toFixed(2)}
                </span>
              </div>
              <p className="font-medium text-stone-800 dark:text-zinc-200">{String(w.origin_store_name)} → {String(w.recipient_name)}</p>
              <p className="text-[11px] text-stone-500 dark:text-zinc-400">{String(w.driver_name)} · {String(w.vehicle_plate)}</p>
              <button
                type="button"
                onClick={() => onPrint({ kind: 'WAYBILL', id: String(w.id) })}
                className="w-full min-h-11 rounded-xl border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Printer className="w-4 h-4" /> Imprimir guía
              </button>
            </div>
          )}
        />
        {sortedWaybills.length > 0 && (
          <TablePaginationBar
            page={pagedWaybills.safePage}
            totalPages={pagedWaybills.totalPages}
            totalItems={sortedWaybills.length}
            pageSize={wbPageSize}
            onPageChange={setWbPage}
            onPageSizeChange={(next) => {
              setWbPageSize(next);
              setWbPage(1);
            }}
            itemLabel="guías"
          />
        )}
      </div>
    );
  }

  const sortedDocs = docs;
  const effectiveTotalItems = totalItems ?? sortedDocs.length;
  const docIds = sortedDocs.map((d) => String(d.id));
  const allDocsSelected = docIds.length > 0 && docIds.every((id) => selectedDocIds.has(id));

  const handleExportDocsCsv = () => {
    const selected = sortedDocs.filter((d) => selectedDocIds.has(String(d.id)));
    if (selected.length === 0) return;
    downloadRowsCsv(
      'documentos-fiscales.csv',
      ['Documento', 'Tipo', 'Cliente', 'ID Fiscal', 'Fecha', 'Moneda', 'Total', 'Estado'],
      selected.map((d) => [
        String(d.document_number || ''),
        DOC_LABELS[String(d.document_type)]?.text ?? String(d.document_type || ''),
        String(d.party_name || ''),
        `${d.party_tax_id_type ? `${String(d.party_tax_id_type)}-` : ''}${String(d.party_tax_id_number || '')}`,
        String(d.issue_date || '').slice(0, 10),
        String(d.currency || ''),
        Number(d.total_primary || 0).toFixed(2),
        d.status === 'VOIDED' ? 'Anulado' : 'Emitido',
      ])
    );
  };

  return (
    <div className="space-y-3">
      <TableSelectionBar
        selectedCount={selectedDocIds.size}
        onClear={() => setSelectedDocIds(new Set())}
        onExportCsv={handleExportDocsCsv}
      />

      {onDocSort && (
        <TableMobileSortBar
          options={[
            { value: 'date' as DocSortKey, label: 'Fecha' },
            { value: 'total' as DocSortKey, label: 'Total' },
            { value: 'document' as DocSortKey, label: 'N° documento' },
            { value: 'party' as DocSortKey, label: 'Cliente' },
            { value: 'status' as DocSortKey, label: 'Estado' },
          ]}
          sort={docSort}
          onSort={(k) => onDocSort(k)}
        />
      )}

      <ResponsiveDataView
        items={sortedDocs}
        getKey={(d) => String(d.id)}
        emptyState={
<<<<<<< ours
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs p-10 text-center text-xs text-stone-500 dark:text-zinc-400">
            <FileText className="w-6 h-6 mx-auto mb-1.5 opacity-40" />
            No hay documentos fiscales emitidos para este filtro.
          </div>
        }
        renderDesktop={() => (
          <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 overflow-hidden bg-white dark:bg-[#141416] shadow-xs">
=======
          <div
            className={
              embedded
                ? 'px-6 py-12 text-center space-y-3'
                : 'rounded-xl border border-stone-200/80 dark:border-zinc-800 bg-white dark:bg-[#141416] p-10 text-center space-y-3'
            }
          >
            <FileText className="w-5 h-5 mx-auto text-stone-400 dark:text-zinc-500" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-stone-800 dark:text-zinc-200">
                Sin documentos para este filtro
              </p>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Ajusta el tipo o la búsqueda, o emite el primer documento del período
              </p>
            </div>
            {!readOnly && onIssue && (
              <button
                type="button"
                onClick={onIssue}
                className="min-h-11 sm:min-h-0 sm:h-8 px-3.5 rounded-lg border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800 text-xs font-medium text-stone-800 dark:text-zinc-200 cursor-pointer transition-colors"
              >
                Emitir documento
              </button>
            )}
          </div>
        }
        renderDesktop={() => (
          <div
            className={
              embedded
                ? 'overflow-hidden'
                : 'rounded-xl border border-stone-200/80 dark:border-zinc-800 overflow-hidden bg-white dark:bg-[#141416]'
            }
          >
>>>>>>> theirs
            <Table wrapperClassName="max-h-[70dvh]" className="text-xs">
              <TableHeader sticky>
                <TableRow className="hover:bg-transparent text-[11px]">
                  <TableHead className="w-10 px-3">
                    <input
                      type="checkbox"
                      aria-label="Seleccionar todos los documentos fiscales"
                      checked={allDocsSelected}
                      onChange={() =>
                        setSelectedDocIds((prev) => toggleAllRowIds(prev, docIds))
                      }
                      className="h-4 w-4 rounded border-stone-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
                    />
                  </TableHead>
                  <TableSortHeader sortKey="document" sort={docSort} onSort={(k) => onDocSort?.(k as DocSortKey)}>
                    Documento
                  </TableSortHeader>
                  <TableSortHeader sortKey="party" sort={docSort} onSort={(k) => onDocSort?.(k as DocSortKey)}>
                    Cliente / Tercero
                  </TableSortHeader>
                  <TableSortHeader sortKey="date" sort={docSort} onSort={(k) => onDocSort?.(k as DocSortKey)}>
                    Fecha
                  </TableSortHeader>
                  <TableSortHeader sortKey="total" sort={docSort} onSort={(k) => onDocSort?.(k as DocSortKey)} align="right">
                    Total
                  </TableSortHeader>
                  <TableSortHeader sortKey="status" sort={docSort} onSort={(k) => onDocSort?.(k as DocSortKey)} align="center">
                    Estado / EDI
                  </TableSortHeader>
                  <TableHead className="p-3 text-right text-[11px] font-bold uppercase tracking-wider">
                    Acciones
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="divide-y divide-stone-100 dark:divide-zinc-800/80">
                {sortedDocs.map((d) => {
                  const rowId = String(d.id);
                  const meta = DOC_LABELS[String(d.document_type)] || { text: String(d.document_type), badge: 'bg-stone-100 text-stone-700' };
                  return (
                    <TableRow key={rowId} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/40">
                      <td className="w-10 px-3 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Seleccionar documento ${String(d.document_number)}`}
                          checked={selectedDocIds.has(rowId)}
                          onChange={() =>
                            setSelectedDocIds((prev) => toggleRowId(prev, rowId))
                          }
                          className="h-4 w-4 rounded border-stone-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
                        />
                      </td>
                      <td className="p-3">
                        <div className="font-mono font-bold text-stone-950 dark:text-white">{String(d.document_number)}</div>
<<<<<<< ours
                        <span className={`inline-block mt-0.5 text-[10px] font-bold px-2 py-0.5 rounded-full ${meta.badge}`}>
                          {d.direction === 'PURCHASE' ? 'Compra · ' : ''}{meta.text}
                        </span>
=======
                        <div className="mt-0.5 flex flex-wrap items-center gap-1">
                          <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full ${meta.badge}`}>
                            {d.direction === 'PURCHASE' ? 'Compra · ' : ''}{meta.text}
                          </span>
                          {Boolean(d.is_contingency) && (
                            <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300">
                              Contingencia Art. 7
                            </span>
                          )}
                        </div>
>>>>>>> theirs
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
                          <div className="text-[10px] text-stone-500 dark:text-zinc-400 mt-0.5">EDI: {formatAdminEnum(EDI_STATUS_LABELS, d.edi_status)}</div>
                        )}
                      </td>
                      <td className="p-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button type="button" onClick={() => onPrint({ kind: 'DOCUMENT', id: rowId })} className="p-1.5 rounded-lg border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer" title="Imprimir" aria-label="Imprimir documento fiscal">
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {/* # ponytail: conversión 1:1 en UI; habilitar N:1 solo cuando un comercio B2B lo solicite */}
<<<<<<< ours
                          {d.document_type === 'DELIVERY_NOTE' && d.status === 'ISSUED' && !d.converted_to_invoice_id && (
=======
                          {!readOnly && d.document_type === 'DELIVERY_NOTE' && d.status === 'ISSUED' && !d.converted_to_invoice_id && (
>>>>>>> theirs
                            <button type="button" onClick={() => onConvertDeliveryNote(d)} className="h-7 px-2.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold inline-flex items-center gap-1 hover:bg-emerald-100 cursor-pointer">
                              <ArrowRightLeft className="w-3 h-3" /> Facturar
                            </button>
                          )}
                          {Boolean(d.converted_to_invoice_id) && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-stone-100 dark:bg-zinc-800 text-stone-600 dark:text-zinc-400">Convertida</span>
                          )}
<<<<<<< ours
                          {d.status === 'ISSUED' && (
=======
                          {!readOnly && d.status === 'ISSUED' && (
>>>>>>> theirs
                            <button type="button" onClick={() => onAdjust({ doc: d, mode: d.edi_status === 'ACCEPTED' ? 'CREDIT_NOTE' : 'VOID' })} className="h-7 px-2.5 rounded-lg border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 text-[11px] font-semibold text-stone-700 dark:text-zinc-300 cursor-pointer">
                              Ajustar / Anular
                            </button>
                          )}
                        </div>
                      </td>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
        renderMobileCard={(d) => {
          const meta = DOC_LABELS[String(d.document_type)] || { text: String(d.document_type), badge: 'bg-stone-100 text-stone-700' };
          return (
            <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] shadow-xs p-4 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono font-bold text-stone-950 dark:text-white">{String(d.document_number)}</div>
<<<<<<< ours
                  <span className={`inline-block mt-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${meta.badge}`}>
                    {d.direction === 'PURCHASE' ? 'Compra · ' : ''}{meta.text}
                  </span>
=======
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full ${meta.badge}`}>
                      {d.direction === 'PURCHASE' ? 'Compra · ' : ''}{meta.text}
                    </span>
                    {Boolean(d.is_contingency) && (
                      <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300">
                        Contingencia Art. 7
                      </span>
                    )}
                  </div>
>>>>>>> theirs
                </div>
                <div className="text-right shrink-0">
                  <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    d.status === 'VOIDED'
                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                  }`}>
                    {d.status === 'VOIDED' ? 'Anulado' : 'Emitido'}
                  </span>
                  {d.edi_status !== 'NOT_APPLICABLE' && (
                    <p className="text-[10px] text-stone-500 dark:text-zinc-400 mt-1">
                      EDI: {formatAdminEnum(EDI_STATUS_LABELS, d.edi_status)}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-end justify-between gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800">
                <div className="min-w-0">
                  <p className="font-semibold text-stone-900 dark:text-zinc-100 truncate">{String(d.party_name)}</p>
                  <p className="text-[11px] font-mono text-stone-500 dark:text-zinc-400">
                    {d.party_tax_id_type ? `${String(d.party_tax_id_type)}-` : ''}{String(d.party_tax_id_number)} · {String(d.issue_date).slice(0, 10)}
                  </p>
                </div>
                <span className="font-mono font-black text-sm text-stone-950 dark:text-white shrink-0">
                  {String(d.currency)} {Number(d.total_primary).toFixed(2)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onPrint({ kind: 'DOCUMENT', id: String(d.id) })}
                  className="min-h-11 px-3 rounded-xl border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" /> Imprimir
                </button>
<<<<<<< ours
                {d.document_type === 'DELIVERY_NOTE' && d.status === 'ISSUED' && !d.converted_to_invoice_id && (
=======
                {!readOnly && d.document_type === 'DELIVERY_NOTE' && d.status === 'ISSUED' && !d.converted_to_invoice_id && (
>>>>>>> theirs
                  <button
                    type="button"
                    onClick={() => onConvertDeliveryNote(d)}
                    className="min-h-11 px-3 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-bold inline-flex items-center justify-center gap-1.5 hover:bg-emerald-100 cursor-pointer"
                  >
                    <ArrowRightLeft className="w-4 h-4" /> Facturar
                  </button>
                )}
                {Boolean(d.converted_to_invoice_id) && (
                  <span className="text-[11px] font-bold px-2.5 py-1.5 rounded-xl bg-stone-100 dark:bg-zinc-800 text-stone-600 dark:text-zinc-400">
                    Convertida
                  </span>
                )}
<<<<<<< ours
                {d.status === 'ISSUED' && (
=======
                {!readOnly && d.status === 'ISSUED' && (
>>>>>>> theirs
                  <button
                    type="button"
                    onClick={() => onAdjust({ doc: d, mode: d.edi_status === 'ACCEPTED' ? 'CREDIT_NOTE' : 'VOID' })}
                    className="flex-1 min-h-11 px-3 rounded-xl border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 font-semibold text-stone-700 dark:text-zinc-300 cursor-pointer"
                  >
                    Ajustar / Anular
                  </button>
                )}
              </div>
            </div>
          );
        }}
      />

      {effectiveTotalItems > 0 && (
        <TablePaginationBar
          page={page}
          totalPages={totalPages}
          totalItems={effectiveTotalItems}
          pageSize={pageSize}
          onPageChange={(next) => onPageChange?.(next)}
          onPageSizeChange={onPageSizeChange}
          pageSizeOptions={[15, 25, 50, 100]}
          itemLabel="documentos"
          isLoading={isLoading}
        />
      )}
    </div>
  );
}
