'use client';

import { useState } from 'react';
import { X, Coins } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getCurrencySymbol } from '@/lib/utils';
import { type Employee, formatSecondary } from '../payroll-types';

export function NewAdvanceModal({
  slug,
  employees,
  currentRate,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  onClose,
  onSuccess,
}: {
  slug: string;
  employees: Employee[];
  currentRate: number;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const showSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency && currentRate > 0);
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const secondarySymbol = showSecondary ? getCurrencySymbol(secondaryCurrency) : '';
  const [employeeId, setEmployeeId] = useState(employees[0]?.id || '');
  const [amountPrimary, setAmountPrimary] = useState('50.00');
  const [installments, setInstallments] = useState(1);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/${slug}/payroll/advances`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employee_id: employeeId,
          requested_amount_primary: parseFloat(amountPrimary) || 0,
          approved_amount_primary: parseFloat(amountPrimary) || 0,
          reason,
          installments_total: installments,
          exchange_rate_snapshot: currentRate,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al emitir adelanto');
      }
      onSuccess();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al emitir adelanto');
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
            <Coins className="w-5 h-5 text-amber-600" />
            Emitir Adelanto de Sueldo
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de adelanto"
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

        <form onSubmit={handleSubmit} className="space-y-3.5 text-sm">
          <div>
            <Label htmlFor="adv-employee" className="text-xs">Colaborador *</Label>
            <select
              id="adv-employee"
              required
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="w-full mt-1 h-11 sm:h-10 bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-base sm:text-xs"
            >
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.first_name} {emp.last_name} ({emp.id_document}) — Sueldo: {primarySymbol}{emp.base_salary_primary}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="adv-amount" className="text-xs">
                Monto ({primarySymbol} {primaryCurrency}) *
              </Label>
              <Input
                id="adv-amount"
                required
                type="number"
                step="0.01"
                value={amountPrimary}
                onChange={(e) => setAmountPrimary(e.target.value)}
                className="mt-1 rounded-xl sm:text-xs font-mono font-semibold"
              />
            </div>
            <div>
              <Label htmlFor="adv-installments" className="text-xs">Cuotas de Amortización</Label>
              <Input
                id="adv-installments"
                required
                type="number"
                min="1"
                max="12"
                value={installments}
                onChange={(e) => setInstallments(parseInt(e.target.value, 10) || 1)}
                className="mt-1 rounded-xl sm:text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <Label htmlFor="adv-reason" className="text-xs">Motivo del Adelanto *</Label>
            <Input
              id="adv-reason"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ej: Emergencia médica familiar"
              className="mt-1 rounded-xl sm:text-xs"
            />
          </div>

          <div className="p-3 bg-stone-50 dark:bg-zinc-900 rounded-xl text-xs text-stone-500 space-y-1">
            {showSecondary && (
              <div>
                Equivalente en moneda local:{' '}
                <strong className="font-mono text-stone-700 dark:text-zinc-300">
                  {formatSecondary((parseFloat(amountPrimary) || 0) * currentRate, secondarySymbol)}
                </strong>
              </div>
            )}
            <div>Cuota por período: <strong className="font-mono text-stone-700 dark:text-zinc-300">{primarySymbol}{((parseFloat(amountPrimary) || 0) / (installments || 1)).toFixed(2)}</strong></div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-stone-200 dark:border-zinc-800">
            <Button type="button" variant="outline" onClick={onClose} className="rounded-xl text-xs">
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={loading}
              className="rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-sm transition"
            >
              {loading ? 'Emitiendo...' : 'Aprobar y Emitir'}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
