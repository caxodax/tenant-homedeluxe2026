'use client';

import { useState } from 'react';
import { X, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getCurrencySymbol, getRateLabel } from '@/lib/utils';
import { type Run, formatPrimary, formatSecondary } from '../payroll-types';

export function ApproveRunModal({
  slug,
  run,
  defaultRate,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  onClose,
  onSuccess,
}: {
  slug: string;
  run: Run;
  defaultRate: number;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const showSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const secondarySymbol = showSecondary ? getCurrencySymbol(secondaryCurrency) : '';
  const [exchangeRate, setExchangeRate] = useState((defaultRate > 0 ? defaultRate : 1).toString());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleApprove = async () => {
    setLoading(true);
    setError(null);
    try {
      const rate = parseFloat(exchangeRate);
      if (!rate || rate <= 0) {
        throw new Error('Tasa de cambio inválida');
      }

      const res = await fetch(`/api/admin/${slug}/payroll/runs/${run.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exchange_rate: rate }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al aprobar corrida');
      }
      onSuccess();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al aprobar corrida');
    } finally {
      setLoading(false);
    }
  };

  const currentRateNum = parseFloat(exchangeRate) || 1;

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
            <Lock className="w-5 h-5 text-blue-600" />
            Aprobar Corrida y Congelar Tasa
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de aprobación"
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
          <p className="text-stone-600 dark:text-zinc-300 text-xs">
            {secondaryCurrency === 'VES'
              ? <>Al aprobar la corrida, se congelará la tasa de cambio oficial de forma <strong>inmutable</strong> en cada recibo de pago y se calcularán automáticamente las retenciones de ley (IVSS 4% y FAOV 1%).</>
              : <>Al aprobar la corrida, se congelarán los montos y deducciones legales configuradas de forma <strong>inmutable</strong> en cada recibo de pago.</>}
          </p>

          {showSecondary && (
            <div>
              <Label htmlFor="approve-bcv-rate" className="text-xs">
                {getRateLabel(secondaryCurrency === 'VES')} a Congelar ({secondarySymbol}/{primarySymbol})
              </Label>
              <Input
                id="approve-bcv-rate"
                type="number"
                step="0.0001"
                value={exchangeRate}
                onChange={(e) => setExchangeRate(e.target.value)}
                className="mt-1 rounded-xl font-mono font-bold"
              />
            </div>
          )}

          <div className="p-3 bg-blue-50 dark:bg-blue-950/40 rounded-xl space-y-1 text-xs">
            <div className="text-stone-600 dark:text-zinc-300">
              Monto Neto Primario: <strong className="font-mono">{formatPrimary(run.total_net_primary, primarySymbol)}</strong>
            </div>
            {showSecondary && (
              <div className="text-blue-700 dark:text-blue-300 font-bold font-mono">
                Equivalente Neto: {formatSecondary(run.total_net_primary * currentRateNum, secondarySymbol)}
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-stone-200 dark:border-zinc-800">
          <Button type="button" variant="outline" onClick={onClose} className="rounded-xl text-xs">
            Cancelar
          </Button>
          <Button
            onClick={handleApprove}
            disabled={loading}
            className="rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition"
          >
            {loading ? 'Aprobando...' : 'Confirmar & Congelar'}
          </Button>
        </div>
      </div>
    </ModalPortal>
  );
}
