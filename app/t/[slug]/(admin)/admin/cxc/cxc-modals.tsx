'use client';

<<<<<<< ours
import { useState, useEffect, useCallback } from 'react';
=======
import { useState, useEffect, useCallback, useRef } from 'react';
>>>>>>> theirs
import {
  AlertCircle,
  CheckCircle2,
  X,
  RefreshCw,
  Lock,
  Unlock,
<<<<<<< ours
=======
  Layers,
>>>>>>> theirs
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
<<<<<<< ours
import { ModalPortal } from '@/components/ui/modal-portal';
import { getBnplLabel, getCurrencySymbol } from '@/lib/utils';
import { sanitizeIntegerInput } from '@/lib/utils/input-sanitizers';
=======
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import { generateIdempotencyKey } from '@/lib/idempotency';
import { getBnplLabel, getCurrencySymbol } from '@/lib/utils';
import {
  parseDecimalForDb,
  sanitizeDecimalInput,
  sanitizeIntegerInput,
} from '@/lib/utils/input-sanitizers';
>>>>>>> theirs
import type {
  CxcAccountRow,
  CxcPaymentRow,
  CxcTrancheRow,
} from './cxc-types';

// -----------------------------------------------------------------------------
// MODAL DE EXPEDIENTE / DETALLE
// -----------------------------------------------------------------------------
const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  LAYAWAY: 'Apartado',
  BNPL_FINANCING: 'Financiamiento',
  DIRECT_CREDIT: 'Crédito directo',
};

export function AccountDetailModal({
  slug,
  accountId,
  primaryCurrency = 'USD',
  isLocalVenezuela = false,
  staffRole,
  onClose,
  onUpdated,
}: {
  slug: string;
  accountId: string;
  primaryCurrency?: string;
  exchangeRate: number;
  isLocalVenezuela?: boolean;
  staffRole: string;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const [data, setData] = useState<{
    account: CxcAccountRow;
    tranches: CxcTrancheRow[];
    payments: CxcPaymentRow[];
  } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  const [showExtend, setShowExtend] = useState(false);
  const [extendDays, setExtendDays] = useState('15');

  const [showCancel, setShowCancel] = useState(false);
  const [cancelPenalty, setCancelPenalty] = useState('15');
  const [cancelReason, setCancelReason] = useState('Incumplimiento de plazo acordado');

<<<<<<< ours
=======
  const [settlingTrancheId, setSettlingTrancheId] = useState<string | null>(null);
  const [trancheSettledAmount, setTrancheSettledAmount] = useState('');
  const [trancheFeeAmount, setTrancheFeeAmount] = useState('0');
  const [trancheReference, setTrancheReference] = useState('');
  const [trancheNotes, setTrancheNotes] = useState('');
  const [settlingBusy, setSettlingBusy] = useState(false);
  const trancheIdempKeyRef = useRef<string | null>(null);

>>>>>>> theirs
  const loadDetail = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/admin/${slug}/cxc/accounts/${accountId}`);
      const resData = await res.json().catch(() => ({}));
      if (!res.ok || !resData.success) {
        throw new Error(resData.error || 'No se pudo cargar el expediente');
      }
      setData(resData);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de conexión al cargar expediente';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [slug, accountId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDetail();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadDetail]);

  const handleAction = async (action: string, payload: Record<string, unknown> = {}) => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/admin/${slug}/cxc/accounts/${accountId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
      });
      const resData = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(resData.error || 'No se pudo completar la acción');
        return;
      }
      await loadDetail();
      onUpdated();
      setShowExtend(false);
      setShowCancel(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error de conexión al ejecutar la acción');
    } finally {
      setActionLoading(false);
    }
  };

<<<<<<< ours
=======
  const openSettleTranche = (t: CxcTrancheRow) => {
    const expected = Number(t.expected_amount_primary ?? t.expected_amount_usd ?? 0);
    const settled = Number(t.settled_amount_primary ?? t.settled_amount_usd ?? 0);
    const remaining = Math.max(0, Number((expected - settled).toFixed(2)));
    trancheIdempKeyRef.current = null;
    setSettlingTrancheId(t.id);
    setTrancheSettledAmount(remaining.toFixed(2));
    setTrancheFeeAmount('0.00');
    setTrancheReference('');
    setTrancheNotes('');
  };

  const handleSettleTranche = async (e: React.FormEvent, t: CxcTrancheRow) => {
    e.preventDefault();
    const settledAmount = parseDecimalForDb(trancheSettledAmount);
    const feeAmount = parseDecimalForDb(trancheFeeAmount);
    const refTrimmed = trancheReference.trim();

    if (settledAmount <= 0) {
      toast.error('El monto liquidado debe ser mayor a 0');
      return;
    }
    if (feeAmount < 0) {
      toast.error('La comisión no puede ser negativa');
      return;
    }
    if (refTrimmed.length < 2) {
      toast.error('Ingresa una referencia de liquidación válida (mínimo 2 caracteres)');
      return;
    }

    setSettlingBusy(true);
    try {
      const idempKey =
        trancheIdempKeyRef.current ?? (trancheIdempKeyRef.current = generateIdempotencyKey());
      const res = await fetch(`/api/admin/${slug}/cxc/tranches/${t.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          settled_amount_primary: settledAmount,
          fee_amount_primary: feeAmount,
          settlement_reference: refTrimmed,
          notes: trancheNotes.trim() || undefined,
          idempotency_key: idempKey,
        }),
      });
      if (res.ok || res.status < 500) {
        trancheIdempKeyRef.current = null;
      }
      const resData = await res.json().catch(() => ({}));
      if (!res.ok || !resData.success) {
        throw new Error(resData.error || 'No se pudo liquidar la cuota');
      }

      toast.success(
        resData.receipt_number
          ? `Cuota liquidada (${resData.receipt_number})`
          : 'Cuota liquidada exitosamente'
      );
      setSettlingTrancheId(null);
      await loadDetail();
      onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al liquidar cuota');
    } finally {
      setSettlingBusy(false);
    }
  };

>>>>>>> theirs
  if (isLoading && !data) {
    return (
      <ModalPortal isOpen={true} onClose={onClose}>
        <div className="bg-white dark:bg-zinc-900 p-8 rounded-3xl border border-slate-200 dark:border-zinc-800 text-center text-xs space-y-3">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-blue-500" />
          <p>Cargando expediente...</p>
        </div>
      </ModalPortal>
    );
  }

  if (loadError || !data) {
    return (
      <ModalPortal isOpen={true} onClose={onClose}>
        <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-6 max-w-md w-full text-center space-y-4">
          <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
          <div className="space-y-1">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              No se pudo cargar el expediente
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {loadError || 'Error inesperado al consultar la cuenta.'}
            </p>
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-center gap-2">
            <Button type="button" variant="outline" onClick={onClose} className="min-h-11 sm:min-h-9">
              Cerrar
            </Button>
            <Button
              type="button"
              onClick={() => void loadDetail()}
              className="min-h-11 sm:min-h-9 bg-blue-600 hover:bg-blue-700 text-white font-bold"
            >
              Reintentar
            </Button>
          </div>
        </div>
      </ModalPortal>
    );
  }

  const { account, tranches, payments } = data;
  const isSettled = account.status === 'SETTLED' || Number(account.balance_usd) <= 0;
<<<<<<< ours
  const isFormDirty =
=======
  const isBusy = actionLoading || settlingBusy;
  const isFormDirty =
    Boolean(settlingTrancheId) ||
>>>>>>> theirs
    (showExtend && extendDays !== '15') ||
    (showCancel && (cancelPenalty !== '15' || cancelReason !== 'Incumplimiento de plazo acordado'));

  return (
    <ModalPortal
      isOpen={true}
<<<<<<< ours
      onClose={() => !actionLoading && onClose()}
      closeOnBackdropClick={!actionLoading}
      closeOnEscape={!actionLoading}
      isDirty={isFormDirty && !actionLoading}
=======
      onClose={() => !isBusy && onClose()}
      closeOnBackdropClick={!isBusy}
      closeOnEscape={!isBusy}
      isDirty={isFormDirty && !isBusy}
>>>>>>> theirs
    >
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl w-full max-w-2xl overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-150 my-0 sm:my-6">
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Expediente: {account.account_number}
              </h3>
              <Badge variant="outline" className="text-[10px] font-bold">
                {ACCOUNT_TYPE_LABELS[account.account_type] || account.account_type}
              </Badge>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Cliente: <strong>{account.customer_name}</strong> • Creado el {new Date(account.created_at).toLocaleDateString('es-ES')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar expediente"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-zinc-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-6 max-h-[75dvh] overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-zinc-950 border text-center font-mono">
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Venta</span>
              <span className="text-base font-black text-slate-900 dark:text-white">
                {primarySymbol}{Number(account.original_amount_usd).toFixed(2)}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Abonado</span>
              <span className="text-base font-black text-emerald-600">
                {primarySymbol}{Number(account.total_paid_usd).toFixed(2)}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Saldo Restante</span>
              <span className={`text-base font-black ${isSettled ? 'text-emerald-600' : 'text-blue-600'}`}>
                {primarySymbol}{Number(account.balance_usd).toFixed(2)}
              </span>
            </div>
          </div>

          {account.account_type === 'LAYAWAY' && (
            <div className="p-4 rounded-2xl bg-purple-50/50 dark:bg-purple-950/30 border border-purple-200/80 dark:border-purple-900/40 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h4 className="text-xs font-extrabold text-purple-900 dark:text-purple-300 flex items-center gap-1.5">
                    <Lock className="w-4 h-4 text-purple-600" />
                    Custodia Física del Producto
                  </h4>
                  <p className="text-[11px] text-purple-700/80 dark:text-purple-400">
                    Estado actual:{' '}
                    <strong>
                      {account.custody_status === 'IN_CUSTODY'
                        ? 'En Custodia en Tienda/Depósito'
                        : account.custody_status === 'RELEASED_FOR_DELIVERY'
                          ? 'Liberado para Despacho'
                          : 'Entregado al Cliente'}
                    </strong>
                  </p>
                </div>

                {account.custody_status === 'IN_CUSTODY' && (
                  <Button
                    size="sm"
                    disabled={actionLoading || (!isSettled && !['OWNER', 'MANAGER'].includes(staffRole))}
                    onClick={() => handleAction('RELEASE_CUSTODY')}
                    className="min-h-11 sm:min-h-0 sm:h-8 px-3 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs w-full sm:w-auto"
                  >
                    <Unlock className="w-3.5 h-3.5 mr-1" />
                    Autorizar Entrega
                  </Button>
                )}

                {account.custody_status === 'RELEASED_FOR_DELIVERY' && (
                  <Button
                    size="sm"
                    disabled={actionLoading}
                    onClick={() => handleAction('MARK_DELIVERED')}
                    className="min-h-11 sm:min-h-0 sm:h-8 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs w-full sm:w-auto"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                    Marcar Entregado
                  </Button>
                )}
              </div>

              {account.status !== 'CANCELLED' && !isSettled && (
                <div className="pt-2 border-t border-purple-200/60 flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowExtend(!showExtend)}
                    className="min-h-11 sm:min-h-0 sm:h-8 text-[11px] font-bold border-purple-300 text-purple-800"
                  >
                    + Prórroga de Plazo
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowCancel(!showCancel)}
                    className="min-h-11 sm:min-h-0 sm:h-8 text-[11px] font-bold border-rose-300 text-rose-700"
                  >
                    Cancelar & Aplicar Penalidad
                  </Button>
                </div>
              )}

              {showExtend && (
                <div className="p-3 bg-white dark:bg-zinc-900 rounded-xl border border-purple-200 text-xs flex flex-col sm:flex-row sm:items-center gap-2">
                  <span className="font-semibold">Días adicionales:</span>
                  <Input
                    aria-label="Días adicionales de prórroga"
                    type="text"
                    inputMode="numeric"
                    value={extendDays}
                    onChange={(e) => setExtendDays(sanitizeIntegerInput(e.target.value))}
                    className="w-full sm:w-20 min-h-11 sm:min-h-0 sm:h-8 font-mono"
                  />
                  <Button
                    size="sm"
                    disabled={actionLoading}
                    onClick={() => handleAction('EXTEND_TERM', { additional_days: Number(extendDays) || 15 })}
                    className="min-h-11 sm:min-h-0 sm:h-8 bg-purple-600 text-white font-bold"
                  >
                    Aplicar Prórroga
                  </Button>
                </div>
              )}

              {showCancel && (
                <div className="p-3 bg-white dark:bg-zinc-900 rounded-xl border border-rose-200 text-xs space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-rose-700">% Penalidad por custodia:</span>
                    <Input
                      aria-label="Porcentaje de penalidad por custodia"
                      type="text"
                      inputMode="numeric"
                      value={cancelPenalty}
                      onChange={(e) => setCancelPenalty(sanitizeIntegerInput(e.target.value))}
                      className="w-20 min-h-11 sm:min-h-0 sm:h-8 font-mono"
                    />
                    <span>%</span>
                  </div>
                  <Input
                    aria-label="Motivo de cancelación del apartado"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Motivo de cancelación"
                    className="min-h-11 sm:min-h-0 sm:h-8 sm:text-xs"
                  />
                  <Button
                    size="sm"
                    disabled={actionLoading}
                    onClick={() =>
                      handleAction('CANCEL_APARTADO', {
                        penalty_percent: Number(cancelPenalty) || 15,
                        cancellation_reason: cancelReason,
                      })
                    }
                    className="min-h-11 sm:min-h-0 sm:h-8 bg-rose-600 text-white font-bold w-full sm:w-auto"
                  >
                    Confirmar Cancelación y Devolver Stock
                  </Button>
                </div>
              )}
            </div>
          )}

          {tranches && tranches.length > 0 && (
            <div>
              <h4 className="text-xs font-black uppercase text-slate-500 mb-2">
                Bloques de Desembolso {getBnplLabel(isLocalVenezuela)}
              </h4>
              <div className="space-y-2">
<<<<<<< ours
                {tranches.map((t) => (
                  <div
                    key={t.id}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">
                        {t.tranche_name}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        Vencimiento: {new Date(t.expected_date).toLocaleDateString('es-ES')}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-slate-900 dark:text-white">
                        {primarySymbol}{Number(t.expected_amount_usd).toFixed(2)}
                      </div>
                      <Badge
                        className={`text-[9px] font-bold ${
                          t.status === 'SETTLED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {t.status === 'SETTLED' ? 'Liquidado' : 'Pendiente Banco'}
                      </Badge>
                    </div>
                  </div>
                ))}
=======
                {tranches.map((t) => {
                  const expected = Number(t.expected_amount_primary ?? t.expected_amount_usd ?? 0);
                  const settled = Number(t.settled_amount_primary ?? t.settled_amount_usd ?? 0);
                  const fee = Number(t.fee_amount_primary ?? t.fee_amount_usd ?? 0);
                  const remaining = Math.max(0, Number((expected - settled).toFixed(2)));
                  const canSettle =
                    t.status !== 'SETTLED' &&
                    t.status !== 'CANCELLED' &&
                    account.status !== 'CANCELLED' &&
                    remaining > 0;
                  const isEditingThisTranche = settlingTrancheId === t.id;

                  return (
                    <div
                      key={t.id}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200/80 dark:border-zinc-800 space-y-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900 dark:text-white">
                            {t.tranche_name}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            Vencimiento: {new Date(t.expected_date).toLocaleDateString('es-ES')}
                            {settled > 0 && ` • Abonado: ${primarySymbol}${settled.toFixed(2)}`}
                            {fee > 0 && ` • Fee: ${primarySymbol}${fee.toFixed(2)}`}
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <div className="text-right">
                            <div className="font-mono font-bold text-slate-900 dark:text-white">
                              {primarySymbol}{expected.toFixed(2)}
                            </div>
                            <Badge
                              className={`text-[9px] font-bold ${
                                t.status === 'SETTLED'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : t.status === 'PARTIAL'
                                    ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              }`}
                            >
                              {t.status === 'SETTLED'
                                ? 'Liquidado'
                                : t.status === 'PARTIAL'
                                  ? `Parcial (${primarySymbol}${remaining.toFixed(2)})`
                                  : 'Pendiente Banco'}
                            </Badge>
                          </div>

                          {canSettle && (
                            <Button
                              type="button"
                              size="sm"
                              variant={isEditingThisTranche ? 'outline' : 'default'}
                              disabled={isBusy}
                              onClick={() =>
                                isEditingThisTranche ? setSettlingTrancheId(null) : openSettleTranche(t)
                              }
                              className={`min-h-11 sm:min-h-8 px-3 text-[11px] font-bold gap-1 ${
                                isEditingThisTranche
                                  ? ''
                                  : 'bg-sky-600 hover:bg-sky-700 text-white'
                              }`}
                            >
                              <Layers className="w-3.5 h-3.5" />
                              <span>{isEditingThisTranche ? 'Cancelar' : 'Liquidar cuota'}</span>
                            </Button>
                          )}
                        </div>
                      </div>

                      {isEditingThisTranche && (
                        <form
                          onSubmit={(e) => void handleSettleTranche(e, t)}
                          className="p-3 rounded-xl bg-white dark:bg-zinc-900 border border-sky-200 dark:border-sky-900/50 space-y-2.5"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <Label className="text-[11px] font-bold text-slate-700 dark:text-zinc-300">
                                Monto Liquidado ({primarySymbol} {primaryCurrency})
                              </Label>
                              <Input
                                type="text"
                                inputMode="decimal"
                                value={trancheSettledAmount}
                                onChange={(e) =>
                                  setTrancheSettledAmount(sanitizeDecimalInput(e.target.value, 2))
                                }
                                className="mt-1 min-h-11 sm:min-h-8 sm:h-8 font-mono font-bold text-xs"
                                required
                              />
                            </div>
                            <div>
                              <Label className="text-[11px] font-bold text-slate-700 dark:text-zinc-300">
                                Comisión / Fee ({primarySymbol} {primaryCurrency})
                              </Label>
                              <Input
                                type="text"
                                inputMode="decimal"
                                value={trancheFeeAmount}
                                onChange={(e) =>
                                  setTrancheFeeAmount(sanitizeDecimalInput(e.target.value, 2))
                                }
                                className="mt-1 min-h-11 sm:min-h-8 sm:h-8 font-mono font-bold text-xs"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <Label className="text-[11px] font-bold text-slate-700 dark:text-zinc-300">
                                Referencia de Liquidación
                              </Label>
                              <Input
                                value={trancheReference}
                                onChange={(e) => setTrancheReference(e.target.value)}
                                placeholder="Ej. Lote Cashea #9812"
                                className="mt-1 min-h-11 sm:min-h-8 sm:h-8 text-xs"
                                required
                              />
                            </div>
                            <div>
                              <Label className="text-[11px] font-bold text-slate-700 dark:text-zinc-300">
                                Notas (Opcional)
                              </Label>
                              <Input
                                value={trancheNotes}
                                onChange={(e) => setTrancheNotes(e.target.value)}
                                placeholder="Observaciones del desembolso"
                                className="mt-1 min-h-11 sm:min-h-8 sm:h-8 text-xs"
                              />
                            </div>
                          </div>

                          <div className="flex justify-end">
                            <Button
                              type="submit"
                              size="sm"
                              disabled={settlingBusy}
                              className="min-h-11 sm:min-h-8 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs w-full sm:w-auto gap-1.5"
                            >
                              {settlingBusy ? (
                                <>
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                  Liquidando...
                                </>
                              ) : (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Confirmar Liquidación
                                </>
                              )}
                            </Button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
>>>>>>> theirs
              </div>
            </div>
          )}

          <div>
            <h4 className="text-xs font-black uppercase text-slate-500 mb-2">
              Historial de Recibos y Abonos ({payments.length})
            </h4>
            {payments.length === 0 ? (
              <p className="text-xs text-slate-400 italic">No hay abonos registrados.</p>
            ) : (
              <div className="space-y-2">
                {payments.map((p) => (
                  <div
                    key={p.id}
                    className="p-3 rounded-xl border border-slate-100 dark:border-zinc-800 bg-white dark:bg-zinc-950 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-mono font-bold text-blue-600">
                        {p.receipt_number}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {new Date(p.created_at).toLocaleString('es-ES')} • {p.payment_method}
                        {p.reference && ` (#${p.reference})`}
                      </div>
                    </div>

                    <div className="text-right font-mono">
                      <div className="font-black text-emerald-600 text-sm">
                        +{primarySymbol}{Number(p.amount_usd).toFixed(2)}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Saldo: {primarySymbol}{Number(p.balance_after_usd).toFixed(2)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
