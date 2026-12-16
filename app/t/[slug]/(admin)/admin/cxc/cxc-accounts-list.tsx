'use client';

import { memo, useCallback, useEffect, useState } from 'react';
import {
  Phone,
  MessageCircle,
  Lock,
  Unlock,
  CheckCircle2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { getCurrencySymbol } from '@/lib/utils';
import type { CxcAccountRow } from './cxc-types';

export type CxcSortKey = 'account' | 'customer' | 'type' | 'original' | 'paid' | 'balance' | 'progress' | 'due';

interface CxcAccountItemProps {
  account: CxcAccountRow;
  businessName: string;
  bnplLabel?: string;
  formatUSD: (val: number | string) => string;
  formatBs: (val: number | string) => string;
  onOpenDetail: (accountId: string) => void;
  onOpenPayment: (account: CxcAccountRow) => void;
}

const CxcAccountCard = memo(function CxcAccountCard({
  account: acc,
  businessName,
  bnplLabel = 'Financiamiento / Cuotas',
  formatUSD,
  onOpenDetail,
  onOpenPayment,
}: Omit<CxcAccountItemProps, 'formatBs'>) {
  const orig = Number(acc.original_amount_usd);
  const bal = Number(acc.balance_usd);
  const paid = Number(acc.total_paid_usd);
  const pctPaid = orig > 0 ? Math.min(100, Math.round((paid / orig) * 100)) : 100;
  const isOverdue = acc.status === 'OVERDUE';
  const isSettled = acc.status === 'SETTLED';

  return (
    <div
      className={`bg-white dark:bg-zinc-900 p-4 rounded-2xl border transition-all shadow-xs ${
        isOverdue
          ? 'border-rose-300 dark:border-rose-900/60 bg-rose-50/20'
          : isSettled
            ? 'border-emerald-200 dark:border-emerald-900/40 bg-emerald-50/10'
            : 'border-slate-200/90 dark:border-zinc-800'
      }`}
    >
      {/* Fila superior: Tipo de cuenta y estatus */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-mono font-bold text-slate-500 dark:text-zinc-400">
            {acc.account_number}
          </span>
          {acc.account_type === 'LAYAWAY' && (
            <Badge className="bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 text-[10px] font-bold">
              Apartado
            </Badge>
          )}
          {acc.account_type === 'BNPL_FINANCING' && (
            <Badge className="bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 text-[10px] font-bold">
              {bnplLabel}
            </Badge>
          )}
          {acc.account_type === 'DIRECT_CREDIT' && (
            <Badge variant="outline" className="text-[10px] font-bold text-slate-600">
              Crédito Directo
            </Badge>
          )}
        </div>

        {isSettled ? (
          <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 text-[10px] font-bold">
            ✓ Liquidado
          </Badge>
        ) : isOverdue ? (
          <Badge className="bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 text-[10px] font-bold animate-pulse">
            ⚠ Vencido
          </Badge>
        ) : (
          <Badge className="bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 text-[10px] font-bold">
            Al día
          </Badge>
        )}
      </div>

      {/* Nombre del cliente y WhatsApp */}
      <div className="mt-3 flex items-start justify-between gap-2">
        <div>
          <h4 className="text-sm font-extrabold text-stone-950 dark:text-white leading-tight">
            {acc.customer_name}
          </h4>
          <div className="flex items-center gap-2 mt-1 text-xs text-stone-700 dark:text-zinc-300 font-semibold">
            <Phone className="w-3.5 h-3.5 text-stone-600 dark:text-zinc-400" />
            <span>{acc.customer_phone}</span>
            {acc.customer_id_number && (
              <span className="font-mono text-[11px] text-stone-600 dark:text-zinc-400">
                • {acc.customer_id_number}
              </span>
            )}
          </div>
        </div>

        <a
          href={`https://wa.me/${acc.customer_phone.replace(/\D/g, '')}?text=${encodeURIComponent(
            `Hola ${acc.customer_name}, le escribimos de ${businessName} para saludarle. Su cuenta ${acc.account_number} presenta un saldo pendiente de ${formatUSD(bal)}. Estamos a su orden para recibir su abono.`
          )}`}
          target="_blank"
          rel="noopener noreferrer"
          className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0"
          title="Enviar mensaje WhatsApp"
        >
          <MessageCircle className="w-5 h-5" />
        </a>
      </div>

      {/* Custodia de Apartado */}
      {acc.account_type === 'LAYAWAY' && (
        <div className="mt-2.5 px-3 py-1.5 rounded-xl bg-purple-50/60 dark:bg-purple-950/40 border border-purple-200/60 dark:border-purple-900/40 flex items-center justify-between text-xs">
          <span className="text-purple-700 dark:text-purple-300 font-semibold flex items-center gap-1.5">
            {acc.custody_status === 'IN_CUSTODY' ? (
              <>
                <Lock className="w-3.5 h-3.5 text-purple-600" />
                En Custodia en Tienda
              </>
            ) : acc.custody_status === 'RELEASED_FOR_DELIVERY' ? (
              <>
                <Unlock className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                  Listo para Despacho
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-slate-500" />
                Entregado
              </>
            )}
          </span>
          <span className="font-mono font-bold text-purple-800 dark:text-purple-300 text-[11px]">
            {acc.days_remaining > 0
              ? `${acc.days_remaining}d restantes`
              : isSettled
                ? '0.00 saldo'
                : `${Math.abs(acc.days_remaining)}d vencido`}
          </span>
        </div>
      )}

      {/* Barra de Progreso de Pago */}
      <div className="mt-3 pt-3 border-t border-slate-100 dark:border-zinc-800">
        <div className="flex items-center justify-between text-xs font-mono mb-1">
          <span className="text-slate-500 dark:text-zinc-400">
            Abonado: <strong className="text-slate-900 dark:text-white">{formatUSD(paid)}</strong>
          </span>
          <span className="font-bold text-slate-900 dark:text-white">
            {pctPaid}%
          </span>
        </div>
        <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-zinc-800 overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              isSettled
                ? 'bg-emerald-500'
                : isOverdue
                  ? 'bg-rose-500'
                  : 'bg-blue-600'
            }`}
            style={{ width: `${pctPaid}%` }}
          />
        </div>
      </div>

      {/* Fila de Saldo y Botones de Acción (min touch 44px) */}
      <div className="mt-4 flex items-center justify-between gap-2">
        <div>
          <span className="text-[10px] uppercase font-bold text-slate-400 block">
            Saldo Restante
          </span>
          <span className="text-lg font-black font-mono text-slate-900 dark:text-white">
            {formatUSD(bal)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenDetail(acc.id)}
            className="h-11 px-3 text-xs font-bold border-slate-200 dark:border-zinc-800"
          >
            Expediente
          </Button>

          {!isSettled && (
            <Button
              size="sm"
              onClick={() => onOpenPayment(acc)}
              className="h-11 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs"
            >
              + Abonar
            </Button>
          )}
        </div>
      </div>
    </div>
  );
});

const CxcAccountTableRow = memo(function CxcAccountTableRow({
  account: acc,
  businessName,
  bnplLabel = 'Financiamiento / Cuotas',
  selected,
  onToggleSelect,
  formatUSD,
  formatBs,
  onOpenDetail,
  onOpenPayment,
}: CxcAccountItemProps & {
  selected: boolean;
  onToggleSelect: (id: string) => void;
}) {
  const orig = Number(acc.original_amount_usd);
  const bal = Number(acc.balance_usd);
  const paid = Number(acc.total_paid_usd);
  const pctPaid = orig > 0 ? Math.min(100, Math.round((paid / orig) * 100)) : 100;
  const isOverdue = acc.status === 'OVERDUE';
  const isSettled = acc.status === 'SETTLED';

  return (
    <TableRow
      className={`hover:bg-slate-50/50 dark:hover:bg-zinc-800/30 transition-colors ${
        isOverdue ? 'bg-rose-50/20 dark:bg-rose-950/10' : ''
      }`}
    >
      <td className="w-10 px-3 py-3.5">
        <input
          type="checkbox"
          aria-label={`Seleccionar cuenta ${acc.account_number}`}
          checked={selected}
          onChange={() => onToggleSelect(acc.id)}
          className="h-4 w-4 rounded border-slate-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
        />
      </td>
      {/* Cuenta / Fecha */}
      <td className="px-4 py-3.5">
        <div className="font-mono font-bold text-slate-900 dark:text-white">
          {acc.account_number}
        </div>
        <div className="text-[10px] text-slate-400 mt-0.5">
          {new Date(acc.created_at).toLocaleDateString('es-ES')}
        </div>
      </td>

      {/* Cliente */}
      <td className="px-4 py-3.5">
        <div className="font-extrabold text-slate-900 dark:text-white">
          {acc.customer_name}
        </div>
        <div className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1.5 mt-0.5">
          <span>{acc.customer_phone}</span>
          <a
            href={`https://wa.me/${acc.customer_phone.replace(/\D/g, '')}?text=${encodeURIComponent(
              `Hola ${acc.customer_name}, le escribimos de ${businessName} para saludarle. Su cuenta ${acc.account_number} presenta un saldo de ${formatUSD(bal)}.`
            )}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-emerald-600 hover:text-emerald-700"
            title="WhatsApp"
          >
            <MessageCircle className="w-3.5 h-3.5 inline" />
          </a>
        </div>
      </td>

      {/* Tipo & Custodia */}
      <td className="px-4 py-3.5">
        <div className="flex items-center gap-1.5">
          {acc.account_type === 'LAYAWAY' ? (
            <Badge className="bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 text-[10px] font-bold">
              Apartado
            </Badge>
          ) : acc.account_type === 'BNPL_FINANCING' ? (
            <Badge className="bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 text-[10px] font-bold">
              {bnplLabel}
            </Badge>
          ) : (
            <Badge variant="outline" className="text-[10px] font-semibold text-slate-600">
              Crédito Directo
            </Badge>
          )}
        </div>

        {acc.account_type === 'LAYAWAY' && (
          <div className="text-[10px] font-semibold mt-1 flex items-center gap-1">
            {acc.custody_status === 'IN_CUSTODY' ? (
              <span className="text-purple-600 dark:text-purple-400 flex items-center gap-1">
                <Lock className="w-3 h-3" /> En Custodia
              </span>
            ) : acc.custody_status === 'RELEASED_FOR_DELIVERY' ? (
              <span className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                <Unlock className="w-3 h-3" /> Listo Despacho
              </span>
            ) : (
              <span className="text-slate-400">Entregado</span>
            )}
          </div>
        )}
      </td>

      {/* Total $ */}
      <td className="px-4 py-3.5 text-right font-mono font-bold text-slate-700 dark:text-zinc-300">
        {formatUSD(orig)}
      </td>

      {/* Abonado $ */}
      <td className="px-4 py-3.5 text-right font-mono text-emerald-600 dark:text-emerald-400 font-bold">
        {formatUSD(paid)}
      </td>

      {/* Saldo Restante */}
      <td className="px-4 py-3.5 text-right">
        <div className="font-mono font-black text-sm text-slate-900 dark:text-white">
          {formatUSD(bal)}
        </div>
        {formatBs(bal) ? (
          <div className="text-[10px] font-mono text-slate-400">
            {formatBs(bal)}
          </div>
        ) : null}
      </td>

      {/* Barra Progreso */}
      <td className="px-4 py-3.5 text-center">
        <div className="w-24 mx-auto">
          <div className="flex justify-between text-[10px] font-mono mb-1 text-slate-500">
            <span>{pctPaid}%</span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-zinc-800 overflow-hidden">
            <div
              className={`h-full ${
                isSettled ? 'bg-emerald-500' : isOverdue ? 'bg-rose-500' : 'bg-blue-600'
              }`}
              style={{ width: `${pctPaid}%` }}
            />
          </div>
        </div>
      </td>

      {/* Vencimiento */}
      <td className="px-4 py-3.5 text-center">
        {isSettled ? (
          <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 text-[10px] font-bold">
            Liquidado
          </Badge>
        ) : isOverdue ? (
          <div className="text-rose-600 dark:text-rose-400 font-bold font-mono text-[11px]">
            {Math.abs(acc.days_remaining)}d vencido
          </div>
        ) : (
          <div className="text-slate-600 dark:text-zinc-400 font-mono text-[11px]">
            {acc.days_remaining}d restantes
          </div>
        )}
      </td>

      {/* Acciones */}
      <td className="px-4 py-3.5 text-right">
        <div className="flex items-center justify-end gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onOpenDetail(acc.id)}
            className="h-8 px-2.5 text-xs text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white"
          >
            Expediente
          </Button>

          {!isSettled && (
            <Button
              size="sm"
              onClick={() => onOpenPayment(acc)}
              className="h-8 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs"
            >
              + Abonar
            </Button>
          )}
        </div>
      </td>
    </TableRow>
  );
});

interface CxcAccountsListProps {
  accounts: CxcAccountRow[];
  businessName: string;
  primaryCurrency?: string;
  bnplLabel?: string;
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  isLoading: boolean;
  sort: SortState<CxcSortKey>;
  onSort: (key: CxcSortKey) => void;
  formatUSD: (val: number | string) => string;
  formatBs: (val: number | string) => string;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onOpenDetail: (accountId: string) => void;
  onOpenPayment: (account: CxcAccountRow) => void;
}

export function CxcAccountsList({
  accounts,
  businessName,
  primaryCurrency = 'USD',
  bnplLabel = 'Financiamiento / Cuotas',
  page,
  pageSize,
  totalCount,
  totalPages,
  isLoading,
  sort,
  onSort,
  formatUSD,
  formatBs,
  onPageChange,
  onPageSizeChange,
  onOpenDetail,
  onOpenPayment,
}: CxcAccountsListProps) {
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const id = window.setTimeout(() => {
      setSelectedIds((prev) => pruneSelectedIds(prev, accounts.map((acc) => acc.id)));
    }, 0);
    return () => window.clearTimeout(id);
  }, [accounts]);

  const handleToggleRow = useCallback((id: string) => {
    setSelectedIds((prev) => toggleRowId(prev, id));
  }, []);

  const sortedAccounts = accounts;

  const allSelected =
    sortedAccounts.length > 0 && sortedAccounts.every((acc) => selectedIds.has(acc.id));

  const handleExportCsv = () => {
    const selected = sortedAccounts.filter((a) => selectedIds.has(a.id));
    if (selected.length === 0) return;
    downloadRowsCsv(
      'cxc-cuentas.csv',
      [
        'Cuenta',
        'Fecha',
        'Cliente',
        'Teléfono',
        'Tipo',
        `Total (${primaryCurrency})`,
        `Abonado (${primaryCurrency})`,
        `Saldo (${primaryCurrency})`,
        'Estado',
        'Días',
      ],
      selected.map((a) => [
        a.account_number,
        new Date(a.created_at).toLocaleDateString('es-ES'),
        a.customer_name,
        a.customer_phone,
        a.account_type,
        Number(a.original_amount_usd).toFixed(2),
        Number(a.total_paid_usd).toFixed(2),
        Number(a.balance_usd).toFixed(2),
        a.status,
        a.days_remaining,
      ])
    );
  };

  return (
    <div className="space-y-3">
      <TableSelectionBar
        selectedCount={selectedIds.size}
        onClear={() => setSelectedIds(new Set())}
        onExportCsv={handleExportCsv}
      />

      <TableMobileSortBar
        options={[
          { value: 'due' as CxcSortKey, label: 'Vencimiento' },
          { value: 'balance' as CxcSortKey, label: 'Saldo pendiente' },
          { value: 'progress' as CxcSortKey, label: 'Avance de pago' },
          { value: 'original' as CxcSortKey, label: 'Monto total' },
          { value: 'customer' as CxcSortKey, label: 'Cliente' },
          { value: 'account' as CxcSortKey, label: 'N° cuenta' },
        ]}
        sort={sort}
        onSort={(k) => onSort(k)}
      />

      {/* VISTA MÓVIL: Tarjetas de Alta Densidad (Touch Target >= 44px) */}
      <div className="grid grid-cols-1 lg:hidden gap-3">
        {sortedAccounts.map((acc) => (
          <CxcAccountCard
            key={acc.id}
            account={acc}
            businessName={businessName}
            bnplLabel={bnplLabel}
            formatUSD={formatUSD}
            onOpenDetail={onOpenDetail}
            onOpenPayment={onOpenPayment}
          />
        ))}
      </div>

      {/* VISTA DESKTOP: Tabla Profesional Interactiva */}
      <div className="hidden lg:block bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200/80 dark:border-zinc-800 overflow-hidden shadow-xs">
        <Table wrapperClassName="max-h-[70dvh]" className="text-xs">
          <TableHeader sticky>
            <TableRow className="hover:bg-transparent text-[10px]">
              <TableHead className="w-10 px-3">
                <input
                  type="checkbox"
                  aria-label="Seleccionar todas las cuentas visibles"
                  checked={allSelected}
                  onChange={() =>
                    setSelectedIds((prev) =>
                      toggleAllRowIds(
                        prev,
                        sortedAccounts.map((acc) => acc.id)
                      )
                    )
                  }
                  className="h-4 w-4 rounded border-slate-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
                />
              </TableHead>
              <TableSortHeader sortKey="account" sort={sort} onSort={(k) => onSort(k as CxcSortKey)}>
                Cuenta / Fecha
              </TableSortHeader>
              <TableSortHeader sortKey="customer" sort={sort} onSort={(k) => onSort(k as CxcSortKey)}>
                Cliente
              </TableSortHeader>
              <TableSortHeader sortKey="type" sort={sort} onSort={(k) => onSort(k as CxcSortKey)}>
                Tipo & Custodia
              </TableSortHeader>
              <TableSortHeader sortKey="original" sort={sort} onSort={(k) => onSort(k as CxcSortKey)} align="right">
                Total {primarySymbol}
              </TableSortHeader>
              <TableSortHeader sortKey="paid" sort={sort} onSort={(k) => onSort(k as CxcSortKey)} align="right">
                Abonado {primarySymbol}
              </TableSortHeader>
              <TableSortHeader sortKey="balance" sort={sort} onSort={(k) => onSort(k as CxcSortKey)} align="right">
                Saldo Restante
              </TableSortHeader>
              <TableSortHeader sortKey="progress" sort={sort} onSort={(k) => onSort(k as CxcSortKey)} align="center">
                Progreso
              </TableSortHeader>
              <TableSortHeader sortKey="due" sort={sort} onSort={(k) => onSort(k as CxcSortKey)} align="center">
                Vencimiento
              </TableSortHeader>
              <TableHead className="px-4 py-3 text-right text-[10px] font-bold uppercase tracking-wider">
                Acciones
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="divide-y divide-slate-100 dark:divide-zinc-800/60">
            {sortedAccounts.map((acc) => (
              <CxcAccountTableRow
                key={acc.id}
                account={acc}
                businessName={businessName}
                bnplLabel={bnplLabel}
                selected={selectedIds.has(acc.id)}
                onToggleSelect={handleToggleRow}
                formatUSD={formatUSD}
                formatBs={formatBs}
                onOpenDetail={onOpenDetail}
                onOpenPayment={onOpenPayment}
              />
            ))}
          </TableBody>
        </Table>
      </div>

      {/* CONTROLES DE PAGINACIÓN */}
      {totalCount > 0 && (
        <TablePaginationBar
          page={page}
          totalPages={totalPages}
          totalItems={totalCount}
          pageSize={pageSize}
          onPageChange={onPageChange}
          onPageSizeChange={(nextSize) => {
            onPageSizeChange(nextSize);
            onPageChange(1);
          }}
          pageSizeOptions={[15, 25, 50, 100]}
          itemLabel="cuentas"
          isLoading={isLoading}
        />
      )}
    </div>
  );
}
