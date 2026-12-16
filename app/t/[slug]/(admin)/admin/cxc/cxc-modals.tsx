'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  X,
  RefreshCw,
  Lock,
  Unlock,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getBnplLabel, getCurrencySymbol } from '@/lib/utils';
import { sanitizeIntegerInput } from '@/lib/utils/input-sanitizers';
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
  const isFormDirty =
    (showExtend && extendDays !== '15') ||
    (showCancel && (cancelPenalty !== '15' || cancelReason !== 'Incumplimiento de plazo acordado'));

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !actionLoading && onClose()}
      closeOnBackdropClick={!actionLoading}
      closeOnEscape={!actionLoading}
      isDirty={isFormDirty && !actionLoading}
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
