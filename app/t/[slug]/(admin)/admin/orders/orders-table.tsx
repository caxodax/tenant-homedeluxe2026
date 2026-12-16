'use client';

import Link from 'next/link';
import {
  CreditCard,
  Eye,
  FileImage,
  MonitorSmartphone,
} from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableSortHeader,
} from '@/components/ui/table';
import type { SortState } from '@/lib/ui/table-helpers';

export interface OrderListItem {
  id: string;
  order_number: string;
  customer_name: string;
  customer_phone: string;
  status: string;
  delivery_type: string;
  total_usd: string;
  total_primary?: string;
  discount_primary?: string | number | null;
  discount_usd?: string | number | null;
  total_secondary?: string | null;
  exchange_rate_applied?: string | null;
  is_offline_sale: boolean;
  offline_ticket_ref: string | null;
  created_at: string;
  updated_at: string;
  payment_method: string | null;
  payment_status: 'PENDING' | 'VERIFIED' | 'REJECTED' | null;
  payment_reference: string | null;
  payment_proof_url: string | null;
  items_count: number;
}

export const ORDER_STATUS_META: Record<string, { label: string; className: string }> = {
  CREATED: {
    label: 'Recibido',
    className:
      'bg-slate-200/80 dark:bg-zinc-800 text-slate-900 dark:text-zinc-200 border-slate-300 dark:border-zinc-700',
  },
  PREORDER_PENDING_REVIEW: {
    label: 'Pre-orden',
    className:
      'bg-violet-500/15 text-violet-800 dark:text-violet-300 border-violet-500/30',
  },
  PENDING_PAYMENT_VERIFICATION: {
    label: 'Pago por verificar',
    className:
      'bg-amber-500/15 text-amber-900 dark:text-amber-300 border-amber-500/30',
  },
  CONFIRMED: {
    label: 'Confirmado',
    className:
      'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30',
  },
  PREPARING: {
    label: 'Preparando',
    className: 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500/30',
  },
  READY_FOR_PICKUP: {
    label: 'Listo para retirar',
    className: 'bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 border-cyan-500/30',
  },
  EN_ROUTE: {
    label: 'En camino',
    className: 'bg-blue-500/15 text-blue-800 dark:text-blue-300 border-blue-500/30',
  },
  DELIVERED: {
    label: 'Entregado',
    className:
      'bg-emerald-600/20 text-emerald-900 dark:text-emerald-200 border-emerald-600/40',
  },
  CANCELLED: {
    label: 'Cancelado',
    className: 'bg-red-500/15 text-red-800 dark:text-red-300 border-red-500/30',
  },
};

export const PAYMENT_STATUS_META: Record<string, { label: string; className: string }> = {
  PENDING: {
    label: 'Pendiente',
    className:
      'bg-amber-500/15 text-amber-900 dark:text-amber-300 border-amber-500/30',
  },
  VERIFIED: {
    label: 'Verificado',
    className:
      'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30',
  },
  REJECTED: {
    label: 'Rechazado',
    className: 'bg-red-500/15 text-red-800 dark:text-red-300 border-red-500/30',
  },
};

export function formatOrderDate(iso: string) {
  return new Date(iso).toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export type OrderSortKey = 'order' | 'customer' | 'total' | 'status' | 'date';

interface OrdersDesktopTableProps {
  slug: string;
  orders: OrderListItem[];
  primarySymbol: string;
  secondarySymbol: string;
  sort: SortState<OrderSortKey>;
  onSort: (key: string) => void;
  selectedIds: ReadonlySet<string>;
  onToggleRow: (id: string) => void;
  onToggleAll: () => void;
  onRowClick: (orderId: string) => void;
}

export function OrdersDesktopTable({
  slug,
  orders,
  primarySymbol,
  secondarySymbol,
  sort,
  onSort,
  selectedIds,
  onToggleRow,
  onToggleAll,
  onRowClick,
}: OrdersDesktopTableProps) {
  const allSelected = orders.length > 0 && orders.every((o) => selectedIds.has(o.id));

  return (
    <div className="hidden lg:block rounded-xl border border-slate-200 dark:border-zinc-800 overflow-hidden">
      <Table wrapperClassName="max-h-[70dvh]">
        <TableHeader sticky>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-10">
              <input
                type="checkbox"
                aria-label="Seleccionar todos los pedidos visibles"
                checked={allSelected}
                onChange={onToggleAll}
                className="h-4 w-4 rounded border-slate-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
              />
            </TableHead>
            <TableSortHeader sortKey="order" sort={sort} onSort={onSort}>
              Orden
            </TableSortHeader>
            <TableSortHeader sortKey="customer" sort={sort} onSort={onSort}>
              Cliente
            </TableSortHeader>
            <TableHead className="text-xs font-extrabold uppercase tracking-wider">
              Canal / Pago
            </TableHead>
            <TableSortHeader sortKey="total" sort={sort} onSort={onSort} align="right">
              Total
            </TableSortHeader>
            <TableSortHeader sortKey="status" sort={sort} onSort={onSort}>
              Estado Pedido
            </TableSortHeader>
            <TableSortHeader sortKey="date" sort={sort} onSort={onSort}>
              Fecha
            </TableSortHeader>
            <TableHead className="text-right text-xs font-extrabold uppercase tracking-wider">
              Acciones
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="divide-y divide-slate-200 dark:divide-zinc-800/80 text-sm">
          {orders.map((order) => {
            const st = ORDER_STATUS_META[order.status] || {
              label: order.status,
              className: 'bg-slate-100 text-slate-800 border-slate-300',
            };
            const paySt = order.payment_status
              ? PAYMENT_STATUS_META[order.payment_status]
              : null;

            return (
              <TableRow
                key={order.id}
                onClick={() => onRowClick(order.id)}
                className="cursor-pointer hover:bg-slate-50 dark:hover:bg-zinc-900/50 transition-colors"
              >
                <TableCell className="w-10" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    aria-label={`Seleccionar orden ${order.order_number}`}
                    checked={selectedIds.has(order.id)}
                    onChange={() => onToggleRow(order.id)}
                    className="h-4 w-4 rounded border-slate-300 dark:border-zinc-700 accent-amber-600 cursor-pointer"
                  />
                </TableCell>

                <TableCell className="py-3.5 px-4">
                  <div className="font-mono font-extrabold text-[var(--tenant-primary)]">
                    {order.order_number}
                  </div>
                  <div className="text-xs font-semibold text-stone-700 dark:text-zinc-300">
                    {order.items_count}{' '}
                    {order.items_count === 1 ? 'producto' : 'productos'}
                  </div>
                </TableCell>

                <TableCell className="py-3.5 px-4">
                  <div className="font-extrabold text-stone-950 dark:text-white">
                    {order.customer_name}
                  </div>
                  <div className="text-xs font-mono font-semibold text-stone-700 dark:text-zinc-300">
                    {order.customer_phone}
                  </div>
                </TableCell>

                <TableCell className="py-3.5 px-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-800 dark:text-zinc-200">
                      {order.delivery_type === 'POS' ? (
                        <MonitorSmartphone className="w-3.5 h-3.5 text-slate-500" />
                      ) : (
                        <CreditCard className="w-3.5 h-3.5 text-slate-500" />
                      )}
                      {order.payment_method || order.delivery_type}
                    </span>

                    {paySt && (
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${paySt.className}`}
                      >
                        {paySt.label}
                      </span>
                    )}

                    {order.payment_proof_url && (
                      <span
                        title="Incluye comprobante adjunto"
                        className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20"
                      >
                        <FileImage className="w-3 h-3" />
                        Comprobante
                      </span>
                    )}
                  </div>
                  {order.payment_reference && (
                    <div className="text-xs font-mono text-slate-600 dark:text-zinc-400 mt-0.5">
                      Ref: {order.payment_reference}
                    </div>
                  )}
                </TableCell>

                <TableCell className="py-3.5 px-4 text-right">
                  <div className="font-mono font-black text-slate-950 dark:text-white">
                    {primarySymbol}
                    {parseFloat(order.total_usd).toFixed(2)}
                  </div>
                  {order.discount_primary &&
                    parseFloat(String(order.discount_primary)) > 0 && (
                      <div className="text-[10px] font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                        Desc: -{primarySymbol}
                        {parseFloat(String(order.discount_primary)).toFixed(2)}
                      </div>
                    )}
                  {secondarySymbol && order.total_secondary && parseFloat(order.total_secondary) > 0 && (
                    <div className="text-[11px] font-mono font-bold text-slate-500 dark:text-zinc-400">
                      {secondarySymbol}{' '}
                      {parseFloat(order.total_secondary).toLocaleString('es-ES', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  )}
                </TableCell>

                <TableCell className="py-3.5 px-4">
                  <span
                    className={`inline-flex text-xs font-bold px-2.5 py-1 rounded-full border ${st.className}`}
                  >
                    {st.label}
                  </span>
                </TableCell>

                <TableCell className="py-3.5 px-4 text-xs font-medium text-slate-700 dark:text-zinc-300 whitespace-nowrap">
                  {formatOrderDate(order.created_at)}
                </TableCell>

                <TableCell
                  className="py-3.5 px-4 text-right"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Link
                    href={`/t/${slug}/admin/orders/${order.id}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-white hover:border-[var(--tenant-primary)] hover:text-[var(--tenant-primary)] transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Detalle y Auditoría
                  </Link>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
