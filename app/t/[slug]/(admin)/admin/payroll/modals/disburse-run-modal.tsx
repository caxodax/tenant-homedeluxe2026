'use client';

import { useState } from 'react';
import { X, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getCurrencySymbol } from '@/lib/utils';
import {
  type PaymentAccount,
  type Run,
  formatPrimary,
  formatSecondary,
} from '../payroll-types';

type DisbursementMethod = 'TRANSFER' | 'PAGO_MOVIL' | 'ZELLE' | 'CASH' | 'BINANCE' | 'OTHER';

export function DisburseRunModal({
  slug,
  run,
  paymentAccounts,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  onClose,
  onSuccess,
}: {
  slug: string;
  run: Run;
  paymentAccounts: PaymentAccount[];
  primaryCurrency?: string;
  secondaryCurrency?: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const showSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const secondarySymbol = showSecondary ? getCurrencySymbol(secondaryCurrency) : '';
  const [accountId, setAccountId] = useState(paymentAccounts[0]?.id || '');
  const [method, setMethod] = useState<DisbursementMethod>('TRANSFER');
  const [reference, setReference] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDisburse = async () => {
    setLoading(true);
    setError(null);
    try {
      if (!accountId) {
        throw new Error('Debe seleccionar una cuenta de tesorería para el egreso');
      }

      const res = await fetch(`/api/admin/${slug}/payroll/runs/${run.id}/disburse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          account_id: accountId,
          disbursement_method: method,
          reference: reference || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al liquidar corrida');
      }
      onSuccess();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al liquidar corrida');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !loading && onClose()}
      closeOnBackdropClick={!loading}
      closeOnEscape={!loading}
      backdropClassName="bg-black/50 backdrop-blur-sm"
    >
      <div className="bg-white dark:bg-[#18181b] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-stone-200 dark:border-zinc-800 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-stone-200 dark:border-zinc-800">
          <h3 className="font-bold text-lg text-stone-900 dark:text-white flex items-center gap-2">
            <Wallet className="w-5 h-5 text-emerald-600" />
            Liquidar Nómina (Dispersión de Fondos)
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de liquidación"
            className="text-stone-400 hover:text-stone-700 dark:hover:text-zinc-200 min-w-11 min-h-11 -mr-2 flex items-center justify-center rounded-xl shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs">
            {error}
          </div>
        )}

        <div className="space-y-3 text-sm">
          <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl space-y-1 text-xs">
            <div>Total a Liquidar: <strong className="font-mono">{formatPrimary(run.total_net_primary, primarySymbol)}</strong></div>
            {showSecondary && (
              <div>En Moneda Local: <strong className="font-mono">{formatSecondary(run.total_net_secondary, secondarySymbol)}</strong></div>
            )}
          </div>

          <div>
            <Label htmlFor="disburse-account" className="text-xs">Cuenta de Origen de Fondos (Tesorería) *</Label>
            <select
              id="disburse-account"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full mt-1 h-11 sm:h-10 bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-base sm:text-xs"
            >
              {paymentAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.type}) {acc.is_default ? '— Predeterminada' : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="disburse-method" className="text-xs">Método de Dispersión</Label>
              <select
                id="disburse-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as DisbursementMethod)}
                className="w-full mt-1 h-11 sm:h-10 bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-base sm:text-xs"
              >
                <option value="TRANSFER">Transferencia Bancaria</option>
                <option value="PAGO_MOVIL">Pago Móvil</option>
                <option value="ZELLE">Zelle</option>
                <option value="CASH">Efectivo de Caja</option>
                <option value="BINANCE">Binance USDT</option>
                <option value="OTHER">Otro</option>
              </select>
            </div>
            <div>
              <Label htmlFor="disburse-reference" className="text-xs">Nº Referencia Lote</Label>
              <Input
                id="disburse-reference"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="REF-987654"
                className="mt-1 rounded-xl sm:text-xs font-mono"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-stone-200 dark:border-zinc-800">
          <Button type="button" variant="outline" onClick={onClose} className="rounded-xl text-xs">
            Cancelar
          </Button>
          <Button
            onClick={handleDisburse}
            disabled={loading}
            className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition"
          >
            {loading ? 'Dispersando...' : 'Confirmar Pago'}
          </Button>
        </div>
      </div>
    </ModalPortal>
  );
}
