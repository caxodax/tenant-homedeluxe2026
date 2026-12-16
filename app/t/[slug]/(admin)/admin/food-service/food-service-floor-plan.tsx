'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  UtensilsCrossed,
  Plus,
  Users,
  CheckCircle2,
  DollarSign,
  ArrowRightLeft,
  Trash2,
  ShieldCheck,
  XCircle,
  ShoppingBag,
  FileText,
} from 'lucide-react';
import { toast } from 'sonner';
import { getCurrencySymbol } from '@/lib/utils';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import type { FsZone, FsTable } from '@/lib/plugins/food-service-shared';
import { getTableBadge } from './food-service-types';

interface FoodServiceFloorPlanProps {
  slug: string;
  loading: boolean;
  zones: FsZone[];
  canManageTables: boolean;
  canValidatePayments: boolean;
  staffRole: string;
  exchangeRate: number;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  pendingValidationTables: FsTable[];
  freeTablesList: Array<{ id: string; label: string; zoneName: string; seats: number }>;
  onOpenNewZone: () => void;
  onAddTableToZone: (zone: FsZone) => void;
  onOpenTableModal: (table: FsTable) => void;
  onOpenPreBill: (table: FsTable) => void;
  onOpenPayModal: (table: FsTable) => void;
  onOpenMoveModal: (table: FsTable) => void;
  onRefresh: () => void;
}

export function FoodServiceFloorPlan({
  slug,
  loading,
  zones,
  canManageTables,
  canValidatePayments,
  staffRole,
  exchangeRate,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  pendingValidationTables,
  freeTablesList,
  onOpenNewZone,
  onAddTableToZone,
  onOpenTableModal,
  onOpenPreBill,
  onOpenPayModal,
  onOpenMoveModal,
  onRefresh,
}: FoodServiceFloorPlanProps) {
  const router = useRouter();
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const showSecondaryCurrency = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const secondarySymbol = showSecondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const [isValidating, setIsValidating] = useState(false);
  const [confirmDeleteTable, setConfirmDeleteTable] = useState<FsTable | null>(null);
  const [busyTableId, setBusyTableId] = useState<string | null>(null);

  const handleDeleteTable = (table: FsTable) => {
    if (table.status !== 'FREE') {
      toast.error('Solo puedes eliminar mesas que estén LIBRES.');
      return;
    }
    setConfirmDeleteTable(table);
  };

  const confirmTableDeletion = async () => {
    const table = confirmDeleteTable;
    if (!table || busyTableId === table.id) return;
    setBusyTableId(table.id);
    try {
      const res = await fetch(`/api/tenant/${slug}/food-service/tables?type=table&id=${table.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo eliminar la mesa');
      toast.success(`Mesa ${table.label} eliminada`);
      setConfirmDeleteTable(null);
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al eliminar mesa');
    } finally {
      setBusyTableId(null);
    }
  };

  const handleRequestBill = async (table: FsTable) => {
    if (busyTableId === table.id) return;
    setBusyTableId(table.id);
    try {
      const res = await fetch(`/api/tenant/${slug}/food-service/tables/${table.id}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'REQUEST_BILL' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo solicitar la cuenta');
      }
      toast.info(`Mesa ${table.label} marcada como Cuenta Pedida`);
      onOpenPreBill(table);
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al solicitar cuenta');
    } finally {
      setBusyTableId(null);
    }
  };

  const handleReleaseEmptyTable = async (table: FsTable) => {
    try {
      const res = await fetch(`/api/tenant/${slug}/food-service/tables/${table.id}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'RELEASE_EMPTY' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo liberar la mesa');
      toast.success(`Mesa ${table.label} liberada`);
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al liberar mesa');
    }
  };

  const handleValidatePayment = async (
    tableId: string,
    ticketId: string,
    paymentId: string,
    approve: boolean
  ) => {
    setIsValidating(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/food-service/tables/${tableId}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'VALIDATE_PAYMENT',
          ticket_id: ticketId,
          payment_id: paymentId,
          approve,
          rejection_reason: approve ? null : 'Pago no verificado en cuenta bancaria',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al validar pago');
      toast.success(
        approve ? 'Pago confirmado y mesa actualizada' : 'Pago rechazado; saldo restaurado en mesa'
      );
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al validar pago');
    } finally {
      setIsValidating(false);
    }
  };

  return (
    <>
      {pendingValidationTables.length > 0 && (
        <div className="p-4 rounded-2xl bg-violet-50 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-800/60 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-violet-600 dark:text-violet-400" />
              <h3 className="text-sm font-black text-violet-950 dark:text-violet-100">
                Pagos Reportados por Mesero — Pendientes de Validar en Caja (
                {pendingValidationTables.length})
              </h3>
            </div>
            {!canValidatePayments && (
              <span className="text-[11px] font-bold text-violet-700 dark:text-violet-300">
                Esperando confirmación de Caja
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {pendingValidationTables.map((t) =>
              t.current_ticket?.pending_payments?.map((pp) => (
                <div
                  key={pp.payment_id}
                  className="p-3 rounded-xl bg-white dark:bg-zinc-900 border border-violet-200/80 dark:border-violet-800/50 flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-black text-xs text-stone-950 dark:text-white">
                        Mesa {t.label}
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-violet-100 dark:bg-violet-900/50 text-violet-700 dark:text-violet-300">
                        {pp.method}
                      </span>
                    </div>
                    <p className="text-xs text-stone-600 dark:text-zinc-400 font-mono mt-0.5">
                      Monto: <strong>{primarySymbol}{pp.amount_primary.toFixed(2)}</strong>
                      {showSecondaryCurrency && exchangeRate > 0 && ` (${secondarySymbol} ${(pp.amount_primary * exchangeRate).toFixed(2)})`} ·
                      Ref:{' '}
                      <strong className="text-stone-950 dark:text-white">
                        {pp.reference_number || 'N/A'}
                      </strong>
                    </p>
                  </div>
                  {canValidatePayments && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        disabled={isValidating}
                        onClick={() =>
                          handleValidatePayment(t.id, t.current_ticket!.id, pp.payment_id, true)
                        }
                        className="min-h-11 sm:min-h-9 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Confirmar
                      </button>
                      <button
                        disabled={isValidating}
                        onClick={() =>
                          handleValidatePayment(t.id, t.current_ticket!.id, pp.payment_id, false)
                        }
                        className="min-h-11 sm:min-h-9 px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Rechazar
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      <div className="space-y-8">
        {loading ? (
          <div className="py-20 text-center">
            <div className="w-8 h-8 border-3 border-orange-500/20 border-t-orange-500 rounded-full animate-spin mx-auto mb-2" />
            <p className="text-xs text-stone-500 font-bold">Cargando salones y mesas...</p>
          </div>
        ) : zones.length === 0 ? (
          <div className="p-8 text-center bg-white dark:bg-zinc-900 rounded-2xl border border-stone-200 dark:border-zinc-800 space-y-3">
            <UtensilsCrossed className="w-10 h-10 text-stone-400 mx-auto" />
            <div>
              <h3 className="font-extrabold text-sm text-stone-900 dark:text-white">
                Sin zonas configuradas
              </h3>
              <p className="text-xs text-stone-500 max-w-sm mx-auto mt-1">
                {canManageTables
                  ? 'Añade zonas como Terraza, Barra o Salón Principal para comenzar a despachar mesas.'
                  : 'El administrador o gerente debe configurar las zonas y mesas del salón.'}
              </p>
            </div>
            {canManageTables && (
              <button
                onClick={onOpenNewZone}
                className="inline-flex items-center gap-1.5 min-h-11 sm:min-h-9 px-4 py-2 rounded-xl bg-stone-900 dark:bg-white text-white dark:text-stone-950 text-xs font-extrabold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Crear Primera Zona
              </button>
            )}
          </div>
        ) : (
          zones.map((zone) => (
            <div key={zone.id} className="space-y-3">
              <div className="flex items-center justify-between border-b border-stone-200/80 dark:border-zinc-800/80 pb-2">
                <div className="flex items-center gap-3">
                  <h2 className="text-sm font-black uppercase tracking-wider text-stone-700 dark:text-zinc-300">
                    {zone.name}
                  </h2>
                  <span className="text-xs font-mono font-bold text-stone-400">
                    {zone.tables?.length || 0} mesas
                  </span>
                </div>
                {canManageTables && (
                  <button
                    onClick={() => onAddTableToZone(zone)}
                    className="min-h-11 sm:min-h-8 px-3 py-1.5 rounded-lg bg-stone-100 dark:bg-zinc-800 hover:bg-stone-200 dark:hover:bg-zinc-700 text-stone-800 dark:text-zinc-200 text-xs sm:text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Agregar Mesa
                  </button>
                )}
              </div>

              {!zone.tables || zone.tables.length === 0 ? (
                <div className="p-5 rounded-2xl border border-dashed border-stone-200 dark:border-zinc-800 text-center text-xs text-stone-400">
                  Esta zona aún no tiene mesas.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
                  {zone.tables.map((table) => {
                    const ticket = table.current_ticket;
                    const isOccupied = table.status !== 'FREE';
                    const badge = getTableBadge(table.status);
                    const total = ticket?.total_primary || 0;
                    const remaining = ticket?.remaining_primary ?? total;
                    const paid =
                      (ticket?.paid_verified_primary || 0) + (ticket?.paid_pending_primary || 0);

                    return (
                      <div
                        key={table.id}
                        className={`p-3.5 rounded-2xl border flex flex-col justify-between transition-all duration-150 ${
                          table.status === 'PENDING_VALIDATION'
                            ? 'bg-violet-50/70 dark:bg-violet-950/20 border-violet-400/60'
                            : table.status === 'BILL_REQUESTED'
                              ? 'bg-blue-50/70 dark:bg-blue-950/20 border-blue-400/60'
                              : isOccupied
                                ? 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-500/40 shadow-xs'
                                : 'bg-white dark:bg-zinc-900 border-stone-200 dark:border-zinc-800 hover:border-stone-300'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between mb-2 gap-1">
                            <span className="font-black text-sm text-stone-900 dark:text-white truncate">
                              {table.label}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              <span
                                className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                              {canManageTables && table.status === 'FREE' && (
                                <button
                                  type="button"
                                  disabled={busyTableId === table.id}
                                  onClick={() => handleDeleteTable(table)}
                                  title="Eliminar mesa"
                                  aria-label={`Eliminar mesa ${table.label}`}
                                  className="min-w-11 min-h-11 sm:min-w-7 sm:min-h-7 inline-flex items-center justify-center p-1 rounded-md text-stone-400 hover:text-rose-600 transition cursor-pointer disabled:opacity-50"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 text-xs text-stone-500 dark:text-zinc-400 font-medium mb-3">
                            <Users className="w-3.5 h-3.5" />
                            <span>
                              {ticket
                                ? `${ticket.covers} comensales · ${ticket.orders_count || 0} rondas`
                                : `${table.seats} puestos`}
                            </span>
                          </div>

                          {isOccupied && ticket && (
                            <div className="mb-3 p-2.5 rounded-xl bg-white/85 dark:bg-zinc-950/60 border border-stone-200/70 dark:border-zinc-800 space-y-1">
                              <div className="flex justify-between text-[11px] text-stone-500">
                                <span>Consumo:</span>
                                <span className="font-mono font-bold text-stone-900 dark:text-white">
                                  {primarySymbol}{total.toFixed(2)}
                                </span>
                              </div>
                              {paid > 0 && (
                                <div className="flex justify-between text-[11px] text-emerald-600 dark:text-emerald-400">
                                  <span>Abonado / Reportado:</span>
                                  <span className="font-mono font-bold">-{primarySymbol}{paid.toFixed(2)}</span>
                                </div>
                              )}
                              <div className="flex justify-between text-xs font-black text-stone-950 dark:text-white pt-1 border-t border-stone-200/60 dark:border-zinc-800">
                                <span>Saldo:</span>
                                <span className="font-mono text-orange-600 dark:text-orange-400">
                                  {primarySymbol}{remaining.toFixed(2)}
                                </span>
                              </div>
                              {showSecondaryCurrency && exchangeRate > 0 && remaining > 0 && (
                                <p className="text-[10px] font-mono text-stone-400 text-right">
                                  {secondarySymbol}{' '}
                                  {(remaining * exchangeRate).toLocaleString('es-ES', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="space-y-1.5 pt-1">
                          {!isOccupied ? (
                            <div className="flex gap-1.5">
                              <button
                                onClick={() => router.push(`/t/${slug}/pos?tableId=${table.id}`)}
                                className="flex-1 min-h-11 sm:min-h-9 py-2 px-2.5 rounded-xl bg-stone-900 dark:bg-white text-white dark:text-stone-950 text-xs sm:text-[11px] font-bold flex items-center justify-center gap-1 transition hover:opacity-90 cursor-pointer"
                              >
                                <ShoppingBag className="w-3.5 h-3.5" />
                                Tomar Pedido
                              </button>
                              <button
                                onClick={() => onOpenTableModal(table)}
                                title="Solo abrir mesa sin pedido"
                                aria-label={`Solo abrir mesa ${table.label} sin pedido`}
                                className="min-w-11 min-h-11 sm:min-w-9 sm:min-h-9 inline-flex items-center justify-center p-2 rounded-xl border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 text-stone-600 dark:text-zinc-300 cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <>
                              {table.status !== 'PENDING_VALIDATION' && (
                                <div className="grid grid-cols-2 gap-1.5">
                                  <button
                                    onClick={() =>
                                      router.push(`/t/${slug}/pos?tableId=${table.id}`)
                                    }
                                    className="min-h-11 sm:min-h-9 py-1.5 px-2 rounded-xl bg-stone-900 dark:bg-zinc-800 text-white text-xs sm:text-[11px] font-bold flex items-center justify-center gap-1 hover:opacity-90 cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                    Pedido
                                  </button>
                                  <button
                                    onClick={() => handleRequestBill(table)}
                                    className="min-h-11 sm:min-h-9 py-1.5 px-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                                  >
                                    <FileText className="w-3 h-3" />
                                    Cuenta
                                  </button>
                                </div>
                              )}

                              {remaining > 0 && (
                                <button
                                  onClick={() => onOpenPayModal(table)}
                                  className="w-full min-h-11 sm:min-h-9 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-xs transition cursor-pointer"
                                >
                                  <DollarSign className="w-3.5 h-3.5" />
                                  {staffRole === 'WAITER'
                                    ? 'Cobrar / Reportar Pago'
                                    : 'Cobrar / Split Bill'}
                                </button>
                              )}

                              <div className="flex gap-1.5">
                                {table.status !== 'PENDING_VALIDATION' &&
                                  freeTablesList.length > 0 && (
                                    <button
                                      onClick={() => onOpenMoveModal(table)}
                                      className="flex-1 min-h-11 sm:min-h-8 py-1.5 px-2 rounded-xl border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800 text-stone-600 dark:text-zinc-300 text-xs sm:text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                                    >
                                      <ArrowRightLeft className="w-3 h-3" />
                                      Trasladar
                                    </button>
                                  )}
                                {ticket && (ticket.orders_count || 0) === 0 && (
                                  <button
                                    onClick={() => handleReleaseEmptyTable(table)}
                                    className="flex-1 min-h-11 sm:min-h-8 py-1.5 px-2 rounded-xl border border-rose-200 dark:border-rose-800/50 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs sm:text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    Liberar Vacía
                                  </button>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <ConfirmDialog
        isOpen={Boolean(confirmDeleteTable)}
        title="Eliminar mesa"
        description={
          confirmDeleteTable
            ? `¿Seguro que deseas eliminar permanentemente la mesa "${confirmDeleteTable.label}"?`
            : ''
        }
        confirmLabel="Eliminar mesa"
        variant="danger"
        busy={Boolean(confirmDeleteTable && busyTableId === confirmDeleteTable.id)}
        onConfirm={() => {
          void confirmTableDeletion();
        }}
        onCancel={() => {
          if (!busyTableId) setConfirmDeleteTable(null);
        }}
      />
    </>
  );
}
