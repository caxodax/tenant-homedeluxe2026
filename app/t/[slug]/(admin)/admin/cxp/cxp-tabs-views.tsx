'use client';

import { memo, useCallback, useEffect, useState } from 'react';
import {
  Receipt,
  Search,
  ArrowRightLeft,
  MessageCircle,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
  pruneSelectedIds,
  toggleAllRowIds,
  toggleRowId,
  type SortState,
} from '@/lib/ui/table-helpers';
import {
  CXP_BILL_SORT_OPTIONS,
  type AdvanceRow,
  type BillRow,
  type CompensationRow,
  type CxpAgingData,
  type CxpBillFilter,
  type CxpBillSortKey,
  type CxpTab,
  type GoodsReceiptRow,
  type SupplierItem,
} from './cxp-types';
import { CxpAgingTab } from './cxp-aging-tab';

export type { CxpBillSortKey };

const CxpBillDesktopRow = memo(function CxpBillDesktopRow({
  bill,
  selected,
  onToggleSelect,
  formatPrimary,
  formatSecondary,
  onPayBill,
}: {
  bill: BillRow;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  formatPrimary: (val: number | string) => string;
  formatSecondary: (val: number | string) => string;
  onPayBill: (bill: BillRow) => void;
}) {
  const isOverdue = bill.days_remaining < 0 && bill.status !== 'PAID';
  const isPaid = bill.status === 'PAID';

  return (
    <TableRow className="hover:bg-slate-50/50 dark:hover:bg-zinc-800/40">
      <td className="w-10 px-3 py-3.5">
        <input
          type="checkbox"
          aria-label={`Seleccionar factura ${bill.internal_number}`}
          checked={selected}
          onChange={() => onToggleSelect(bill.id)}
          className="h-4 w-4 rounded border-slate-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
        />
      </td>
      <td className="px-4 py-3.5">
        <span className="font-mono font-bold text-slate-900 dark:text-white block">
          {bill.internal_number}
        </span>
        {bill.supplier_bill_number && (
          <span className="text-[10px] text-slate-400 block">
            Doc Proveedor: {bill.supplier_bill_number}
          </span>
        )}
      </td>

      <td className="px-4 py-3.5">
        <span className="font-bold text-slate-800 dark:text-zinc-200 block">
          {bill.supplier_name}
        </span>
        <Badge variant="outline" className="text-[9px] font-mono mt-0.5">
          {bill.supplier_category}
        </Badge>
      </td>

      <td className="px-4 py-3.5">
        <span className="text-slate-600 dark:text-zinc-400 block font-mono text-[11px]">
          {bill.due_date}
        </span>
        {isPaid ? (
          <span className="text-emerald-600 text-[10px] font-bold">Liquidada</span>
        ) : isOverdue ? (
          <span className="text-rose-600 font-bold font-mono text-[10px]">
            {Math.abs(bill.days_remaining)}d vencida
          </span>
        ) : (
          <span className="text-slate-400 font-mono text-[10px]">
            {bill.days_remaining}d restantes
          </span>
        )}
      </td>

      <td className="px-4 py-3.5 text-right font-mono font-bold text-slate-700 dark:text-zinc-300">
        {formatPrimary(bill.total_primary ?? bill.total_usd)}
      </td>

      <td className="px-4 py-3.5 text-right">
        <span className={`font-mono font-black text-sm block ${isPaid ? 'text-emerald-600' : 'text-slate-900 dark:text-white'}`}>
          {formatPrimary(bill.balance_primary ?? bill.balance_usd)}
        </span>
        {!isPaid && formatSecondary(bill.balance_primary ?? bill.balance_usd) && (
          <span className="font-mono text-[10px] text-slate-400 block">
            ≈ {formatSecondary(bill.balance_primary ?? bill.balance_usd)}
          </span>
        )}
      </td>

      <td className="px-4 py-3.5 text-center">
        {isPaid ? (
          <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 text-[10px] font-bold">
            Liquidada
          </Badge>
        ) : isOverdue ? (
          <Badge className="bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 text-[10px] font-bold animate-pulse">
            Vencida
          </Badge>
        ) : (
          <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[10px] font-bold">
            Por Pagar
          </Badge>
        )}
      </td>

      <td className="px-4 py-3.5 text-right">
        {!isPaid && (
          <Button
            size="sm"
            onClick={() => onPayBill(bill)}
            className="h-8 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs"
          >
            + Abonar
          </Button>
        )}
      </td>
    </TableRow>
  );
});

const CxpBillMobileCard = memo(function CxpBillMobileCard({
  bill,
  formatPrimary,
  onPayBill,
}: {
  bill: BillRow;
  formatPrimary: (val: number | string) => string;
  onPayBill: (bill: BillRow) => void;
}) {
  const isOverdue = bill.days_remaining < 0 && bill.status !== 'PAID';
  const isPaid = bill.status === 'PAID';

  return (
    <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950/40 p-3.5 space-y-2.5 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="font-mono font-bold text-slate-900 dark:text-white block">{bill.internal_number}</span>
          {bill.supplier_bill_number && (
            <span className="text-[11px] text-slate-400 block">Doc Proveedor: {bill.supplier_bill_number}</span>
          )}
          <p className="font-bold text-slate-800 dark:text-zinc-200 mt-1 truncate">{bill.supplier_name}</p>
        </div>
        {isPaid ? (
          <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 text-[10px] font-bold shrink-0">
            Liquidada
          </Badge>
        ) : isOverdue ? (
          <Badge className="bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 text-[10px] font-bold shrink-0">
            Vencida
          </Badge>
        ) : (
          <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[10px] font-bold shrink-0">
            Por Pagar
          </Badge>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/70 dark:border-zinc-800">
        <div>
          <p className="text-[10px] uppercase text-slate-500 font-bold">Vencimiento</p>
          <p className="font-mono text-slate-700 dark:text-zinc-300">{bill.due_date}</p>
          {!isPaid && (
            <p className={`text-[10px] font-mono font-bold ${isOverdue ? 'text-rose-600' : 'text-slate-400'}`}>
              {isOverdue ? `${Math.abs(bill.days_remaining)}d vencida` : `${bill.days_remaining}d restantes`}
            </p>
          )}
        </div>
        <div className="text-right font-mono">
          <p className="font-sans text-[10px] uppercase text-slate-500 font-bold">Saldo Restante</p>
          <p className={`font-black text-sm ${isPaid ? 'text-emerald-600' : 'text-slate-900 dark:text-white'}`}>
            {formatPrimary(bill.balance_primary ?? bill.balance_usd)}
          </p>
          {!isPaid && (
            <p className="text-[10px] text-slate-400">
              Total: {formatPrimary(bill.total_primary ?? bill.total_usd)}
            </p>
          )}
        </div>
      </div>
      {!isPaid && (
        <Button
          size="sm"
          onClick={() => onPayBill(bill)}
          className="w-full min-h-11 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl"
        >
          + Abonar factura
        </Button>
      )}
    </div>
  );
});

const CxpSupplierCard = memo(function CxpSupplierCard({ supplier: s }: { supplier: SupplierItem }) {
  return (
    <Card className="border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900">
      <CardContent className="p-4">
        <div className="flex items-start justify-between">
          <div>
            <h4 className="text-sm font-black text-slate-900 dark:text-white">
              {s.name}
            </h4>
            <Badge variant="outline" className="text-[10px] mt-1 font-mono">
              {s.category}
            </Badge>
          </div>

          {s.whatsapp && (
            <a
              href={`https://wa.me/${s.whatsapp.replace(/\D/g, '')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="w-8 h-8 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 flex items-center justify-center text-emerald-600"
              title="Contactar por WhatsApp"
            >
              <MessageCircle className="w-4 h-4" />
            </a>
          )}
        </div>

        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-zinc-800 text-xs flex items-center justify-between">
          <span className="text-slate-500">Término de pago:</span>
          <strong className="font-mono text-slate-800 dark:text-zinc-200">{s.payment_terms_days} días</strong>
        </div>
      </CardContent>
    </Card>
  );
});

interface CxpTabsViewsProps {
  activeTab: CxpTab;
  bills: BillRow[];
  receipts: GoodsReceiptRow[];
  advances: AdvanceRow[];
  compensations: CompensationRow[];
  suppliersList: SupplierItem[];
  agingData: CxpAgingData | null;
  billFilter: CxpBillFilter;
  supplierFilter: string;
  search: string;
  page: number;
  pageSize: number;
  totalPages: number;
  totalCount: number;
  isLoading: boolean;
  sort: SortState<CxpBillSortKey>;
  onSort: (key: CxpBillSortKey) => void;
  currencySymbol: string;
  formatPrimary: (val: number | string) => string;
  formatSecondary: (val: number | string) => string;
  onBillFilterChange: (next: CxpBillFilter) => void;
  onSupplierFilterChange: (next: string) => void;
  onSearchChange: (next: string) => void;
  onPageChange: (next: number) => void;
  onPageSizeChange: (next: number) => void;
  onPayBill: (bill: BillRow) => void;
  onOpenReceiptModal: () => void;
  onOpenAdvanceModal: () => void;
  onOpenCompModal: () => void;
  onOpenSupplierModal: () => void;
}

export function CxpTabsViews({
  activeTab,
  bills,
  receipts,
  advances,
  compensations,
  suppliersList,
  agingData,
  billFilter,
  supplierFilter,
  search,
  page,
  pageSize,
  totalPages,
  totalCount,
  isLoading,
  sort,
  onSort,
  currencySymbol,
  formatPrimary,
  formatSecondary,
  onBillFilterChange,
  onSupplierFilterChange,
  onSearchChange,
  onPageChange,
  onPageSizeChange,
  onPayBill,
  onOpenReceiptModal,
  onOpenAdvanceModal,
  onOpenCompModal,
  onOpenSupplierModal,
}: CxpTabsViewsProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const id = window.setTimeout(() => {
      setSelectedIds((prev) => pruneSelectedIds(prev, bills.map((b) => b.id)));
    }, 0);
    return () => window.clearTimeout(id);
  }, [bills, activeTab]);

  const handleToggleBillRow = useCallback((id: string) => {
    setSelectedIds((prev) => toggleRowId(prev, id));
  }, []);

  if (activeTab === 'BILLS') {
    const sortedBills = bills;
    const allSelected =
      sortedBills.length > 0 && sortedBills.every((b) => selectedIds.has(b.id));

    const handleExportBillsCsv = () => {
      const selected = sortedBills.filter((b) => selectedIds.has(b.id));
      if (selected.length === 0) return;
      downloadRowsCsv(
        'cxp-facturas.csv',
        [
          'Factura',
          'Doc Proveedor',
          'Proveedor',
          'Vencimiento',
          `Total (${currencySymbol})`,
          `Saldo (${currencySymbol})`,
          'Estado',
        ],
        selected.map((b) => [
          b.internal_number,
          b.supplier_bill_number || '',
          b.supplier_name,
          b.due_date,
          Number(b.total_primary ?? b.total_usd ?? 0).toFixed(2),
          Number(b.balance_primary ?? b.balance_usd ?? 0).toFixed(2),
          b.status === 'PAID'
            ? 'Liquidada'
            : b.days_remaining < 0
              ? 'Vencida'
              : 'Por Pagar',
        ])
      );
    };

    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white dark:bg-zinc-900 p-3 rounded-2xl border border-slate-200/80 dark:border-zinc-800 shadow-xs">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
            <Button
              variant={billFilter === 'PENDING' ? 'default' : 'outline'}
              size="sm"
              onClick={() => onBillFilterChange('PENDING')}
              className="min-h-11 sm:min-h-9 sm:h-9 shrink-0 text-xs font-bold"
            >
              Pendientes
            </Button>
            <Button
              variant={billFilter === 'OVERDUE' ? 'destructive' : 'outline'}
              size="sm"
              onClick={() => onBillFilterChange('OVERDUE')}
              className="min-h-11 sm:min-h-9 sm:h-9 shrink-0 text-xs font-bold"
            >
              Vencidas
            </Button>
            <Button
              variant={billFilter === 'PAID' ? 'default' : 'outline'}
              size="sm"
              onClick={() => onBillFilterChange('PAID')}
              className="min-h-11 sm:min-h-9 sm:h-9 shrink-0 text-xs font-bold"
            >
              Liquidadas
            </Button>
            <Button
              variant={billFilter === 'ALL' ? 'default' : 'outline'}
              size="sm"
              onClick={() => onBillFilterChange('ALL')}
              className="min-h-11 sm:min-h-9 sm:h-9 shrink-0 text-xs font-bold"
            >
              Todas
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={supplierFilter}
              onChange={(e) => onSupplierFilterChange(e.target.value)}
              aria-label="Filtrar por proveedor"
              className="min-h-11 sm:min-h-10 sm:h-10 w-full sm:w-auto px-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-base sm:text-xs font-semibold"
            >
              <option value="">Todos los proveedores</option>
              {suppliersList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            <div className="relative w-full sm:w-60">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Buscar factura o proveedor..."
                className="pl-9 h-10 sm:text-xs"
              />
            </div>
          </div>
        </div>

        {sortedBills.length === 0 ? (
          <div className="text-center py-16 bg-white dark:bg-zinc-900 rounded-3xl border border-dashed border-slate-200 dark:border-zinc-800 p-6">
            <Receipt className="w-12 h-12 text-slate-300 dark:text-zinc-700 mx-auto mb-3" />
            <h3 className="text-sm font-bold text-slate-700 dark:text-zinc-300">
              No hay cuentas por pagar registradas
            </h3>
            <p className="text-xs text-slate-400 dark:text-zinc-500 mt-1 max-w-sm mx-auto">
              Las deudas se generan automáticamente al confirmar la recepción física de mercancía desde tus proveedores o registrando una nota manual.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <TableSelectionBar
              selectedCount={selectedIds.size}
              onClear={() => setSelectedIds(new Set())}
              onExportCsv={handleExportBillsCsv}
            />
            <TableMobileSortBar options={CXP_BILL_SORT_OPTIONS} sort={sort} onSort={(k) => onSort(k)} />

            <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200/80 dark:border-zinc-800 overflow-hidden shadow-xs">
              <ResponsiveDataView
                items={sortedBills}
                getKey={(bill) => bill.id}
                mobileClassName="p-3 space-y-3"
                renderDesktop={() => (
                  <Table wrapperClassName="max-h-[70dvh]" className="text-xs">
                    <TableHeader sticky>
                      <TableRow className="hover:bg-transparent text-[10px]">
                        <TableHead className="w-10 px-3">
                          <input
                            type="checkbox"
                            aria-label="Seleccionar todas las facturas visibles"
                            checked={allSelected}
                            onChange={() =>
                              setSelectedIds((prev) =>
                                toggleAllRowIds(
                                  prev,
                                  sortedBills.map((b) => b.id)
                                )
                              )
                            }
                            className="h-4 w-4 rounded border-slate-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
                          />
                        </TableHead>
                        <TableSortHeader sortKey="number" sort={sort} onSort={(k) => onSort(k as CxpBillSortKey)}>
                          Número / Factura
                        </TableSortHeader>
                        <TableSortHeader sortKey="supplier" sort={sort} onSort={(k) => onSort(k as CxpBillSortKey)}>
                          Proveedor
                        </TableSortHeader>
                        <TableSortHeader sortKey="due" sort={sort} onSort={(k) => onSort(k as CxpBillSortKey)}>
                          Vencimiento
                        </TableSortHeader>
                        <TableSortHeader sortKey="total" sort={sort} onSort={(k) => onSort(k as CxpBillSortKey)} align="right">
                          Total ({currencySymbol})
                        </TableSortHeader>
                        <TableSortHeader sortKey="balance" sort={sort} onSort={(k) => onSort(k as CxpBillSortKey)} align="right">
                          Saldo Restante
                        </TableSortHeader>
                        <TableSortHeader sortKey="status" sort={sort} onSort={(k) => onSort(k as CxpBillSortKey)} align="center">
                          Estado
                        </TableSortHeader>
                        <TableHead className="px-4 py-3 text-right text-[10px] font-bold uppercase tracking-wider">
                          Acción
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody className="divide-y divide-slate-100 dark:divide-zinc-800">
                      {sortedBills.map((bill) => (
                        <CxpBillDesktopRow
                          key={bill.id}
                          bill={bill}
                          selected={selectedIds.has(bill.id)}
                          onToggleSelect={handleToggleBillRow}
                          formatPrimary={formatPrimary}
                          formatSecondary={formatSecondary}
                          onPayBill={onPayBill}
                        />
                      ))}
                    </TableBody>
                  </Table>
                )}
                renderMobileCard={(bill) => (
                  <CxpBillMobileCard
                    bill={bill}
                    formatPrimary={formatPrimary}
                    onPayBill={onPayBill}
                  />
                )}
              />
            </div>

            {totalCount > 0 && (
              <TablePaginationBar
                page={page}
                totalPages={totalPages}
                totalItems={totalCount}
                pageSize={pageSize}
                onPageChange={onPageChange}
                onPageSizeChange={(next) => {
                  onPageSizeChange(next);
                  onPageChange(1);
                }}
                pageSizeOptions={[15, 25, 50, 100]}
                itemLabel="facturas"
                isLoading={isLoading}
              />
            )}
          </div>
        )}
      </div>
    );
  }

  if (activeTab === 'RECEIPTS') {
    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-white dark:bg-zinc-900 p-4 rounded-2xl border border-slate-200/80 dark:border-zinc-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Recepciones de Mercancía Físicas (Entrada a Kardex)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Al confirmar una recepción, el stock ingresa automáticamente al Kardex y se genera la cuenta por pagar al proveedor.
            </p>
          </div>
          <Button
            onClick={onOpenReceiptModal}
            className="min-h-11 sm:min-h-10 sm:h-10 w-full sm:w-auto bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shrink-0"
          >
            + Nueva Recepción
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {receipts.map((r) => (
            <Card key={r.id} className="border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900">
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-mono font-bold text-xs text-slate-900 dark:text-white block">
                      {r.receipt_number}
                    </span>
                    <span className="text-xs font-bold text-indigo-600 block mt-0.5">
                      {r.supplier_name}
                    </span>
                  </div>
                  <Badge className={r.status === 'CONFIRMED' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}>
                    {r.status === 'CONFIRMED' ? '✓ Ingresado al Kardex' : 'Borrador'}
                  </Badge>
                </div>

                <div className="mt-3 pt-3 border-t border-slate-100 dark:border-zinc-800 flex items-center justify-between text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400 block">Total Compra:</span>
                    <span className="font-mono font-black text-sm text-slate-900 dark:text-white">
                      {formatPrimary(r.total_primary ?? r.total_usd)}
                    </span>
                  </div>

                  {r.bill_number && (
                    <div className="text-right">
                      <span className="text-[10px] text-slate-400 block">Deuda Generada:</span>
                      <span className="font-mono font-bold text-indigo-600 text-xs">
                        {r.bill_number}
                      </span>
                    </div>
                  )}
                </div>

                {r.items && r.items.length > 0 && (
                  <div className="mt-3 pt-2 border-t border-slate-50 dark:border-zinc-800/60 text-[11px] text-slate-500">
                    <strong>Ítems recibidos:</strong>
                    <ul className="list-disc list-inside mt-1 space-y-0.5">
                      {r.items.map((it) => (
                        <li key={it.id}>
                          {it.quantity}x {it.product_name} ({formatPrimary(it.unit_cost_primary ?? it.unit_cost_usd ?? 0)} c/u)
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (activeTab === 'ADVANCES') {
    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-white dark:bg-zinc-900 p-4 rounded-2xl border border-slate-200/80 dark:border-zinc-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Anticipos Directos a Proveedores
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Entregas de dinero previas a la entrega de mercancía o insumos que quedan como saldo a favor del comercio.
            </p>
          </div>
          <Button
            onClick={onOpenAdvanceModal}
            className="min-h-11 sm:min-h-10 sm:h-10 w-full sm:w-auto bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shrink-0"
          >
            + Registrar Anticipo
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {advances.map((adv) => (
            <Card key={adv.id} className="border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900">
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-xs text-slate-900 dark:text-white">
                    {adv.advance_number}
                  </span>
                  <Badge className={adv.status === 'APPLIED' ? 'bg-slate-100 text-slate-600' : 'bg-emerald-100 text-emerald-800'}>
                    {adv.status === 'APPLIED' ? 'Aplicado Total' : 'Disponible'}
                  </Badge>
                </div>

                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white mt-1">
                  {adv.supplier_name}
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">{adv.purpose}</p>

                <div className="mt-3 pt-3 border-t border-slate-100 dark:border-zinc-800 flex items-center justify-between text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400 block">Monto Entregado:</span>
                    <span className="font-mono font-bold text-slate-700 dark:text-zinc-300">
                      {formatPrimary(adv.amount_primary ?? adv.amount_usd)}
                    </span>
                  </div>

                  <div className="text-right">
                    <span className="text-[10px] text-emerald-600 font-bold block">Saldo a Favor:</span>
                    <span className="font-mono font-black text-sm text-emerald-600">
                      {formatPrimary(adv.remaining_primary ?? adv.remaining_usd)}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (activeTab === 'COMPENSATIONS') {
    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-white dark:bg-zinc-900 p-4 rounded-2xl border border-slate-200/80 dark:border-zinc-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Compensaciones y Cruces entre Proveedores
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Doble asiento contable auditado: cuando un proveedor retira mercancía o insumos de otro proveedor (ej. Proveedor A → Proveedor B).
            </p>
          </div>
          <Button
            onClick={onOpenCompModal}
            className="min-h-11 sm:min-h-10 sm:h-10 w-full sm:w-auto bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shrink-0"
          >
            + Registrar Cruce
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {compensations.map((c) => (
            <Card key={c.id} className="border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900">
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-xs text-slate-900 dark:text-white">
                    {c.compensation_number}
                  </span>
                  <span className="font-mono font-black text-sm text-indigo-600">
                    {formatPrimary(c.amount_primary ?? c.amount_usd)}
                  </span>
                </div>

                <div className="mt-3 flex items-center justify-between text-xs bg-slate-50 dark:bg-zinc-950 p-2.5 rounded-xl border border-slate-100 dark:border-zinc-800">
                  <div>
                    <span className="text-[10px] text-slate-400 block">Entrega material:</span>
                    <strong className="text-slate-800 dark:text-zinc-200">{c.from_supplier_name}</strong>
                  </div>
                  <ArrowRightLeft className="w-4 h-4 text-indigo-500" />
                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 block">Retira material:</span>
                    <strong className="text-slate-800 dark:text-zinc-200">{c.to_supplier_name}</strong>
                  </div>
                </div>

                <p className="text-xs text-slate-500 mt-2.5 italic">
                  &quot;{c.reason}&quot;
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (activeTab === 'AGING') {
    return (
      <CxpAgingTab
        agingData={agingData}
        currencySymbol={currencySymbol}
        formatPrimary={formatPrimary}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-white dark:bg-zinc-900 p-4 rounded-2xl border border-slate-200/80 dark:border-zinc-800">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Directorio de Proveedores & Aliados Comerciales
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Proveedores de mercancía terminada, distribuidores y prestadores de servicios.
          </p>
        </div>
        <Button
          onClick={onOpenSupplierModal}
          className="min-h-11 sm:min-h-10 sm:h-10 w-full sm:w-auto bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shrink-0"
        >
          + Nuevo Proveedor
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {suppliersList.map((s) => (
          <CxpSupplierCard key={s.id} supplier={s} />
        ))}
      </div>
    </div>
  );
}
