'use client';

import { useState } from 'react';
import { X, Sliders } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getCurrencySymbol } from '@/lib/utils';
import { type RunLine, formatPrimary } from '../payroll-types';

export function EditRunLineModal({
  slug,
  runId,
  line,
  primaryCurrency = 'USD',
  onClose,
  onSuccess,
}: {
  slug: string;
  runId: string;
  line: RunLine;
  primaryCurrency?: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const [daysWorked, setDaysWorked] = useState(line.days_worked);
  const [baseSalary, setBaseSalary] = useState(line.base_salary_primary.toString());
  const [allowances, setAllowances] = useState(line.allowances_primary.toString());
  const [commissions, setCommissions] = useState(line.commissions_primary.toString());
  const [deductions, setDeductions] = useState(line.deductions_primary.toString());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedBase = parseFloat(baseSalary) || 0;
  const parsedAllow = parseFloat(allowances) || 0;
  const parsedComm = parseFloat(commissions) || 0;
  const parsedDed = parseFloat(deductions) || 0;
  const calculatedNet = Math.max(0, (parsedBase + parsedAllow + parsedComm) - parsedDed);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/${slug}/payroll/runs/${runId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          line_id: line.id,
          days_worked: daysWorked,
          base_salary_primary: parsedBase,
          allowances_primary: parsedAllow,
          commissions_primary: parsedComm,
          deductions_primary: parsedDed,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al actualizar línea');
      }
      onSuccess();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al actualizar línea');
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
          <div>
            <h3 className="font-bold text-base text-stone-900 dark:text-white flex items-center gap-2">
              <Sliders className="w-4 h-4 text-rose-600" />
              Ajustar Novedades de Corrida
            </h3>
            <p className="text-xs text-stone-500 mt-0.5">{line.first_name} {line.last_name} ({line.id_document})</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ajustes de línea"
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

        <form onSubmit={handleSave} className="space-y-3.5 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="run-line-days" className="text-xs">Días Laborados</Label>
              <Input
                id="run-line-days"
                type="number"
                min="0"
                max="31"
                value={daysWorked}
                onChange={(e) => setDaysWorked(parseInt(e.target.value, 10) || 0)}
                className="mt-1 rounded-xl sm:text-xs font-mono"
              />
            </div>
            <div>
              <Label htmlFor="run-line-base" className="text-xs">Sueldo Base ({primarySymbol})</Label>
              <Input
                id="run-line-base"
                type="number"
                step="0.01"
                value={baseSalary}
                onChange={(e) => setBaseSalary(e.target.value)}
                className="mt-1 rounded-xl sm:text-xs font-mono font-semibold"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <Label htmlFor="run-line-allowances" className="text-xs">Bonos / Asign. ({primarySymbol})</Label>
              <Input
                id="run-line-allowances"
                type="number"
                step="0.01"
                value={allowances}
                onChange={(e) => setAllowances(e.target.value)}
                className="mt-1 rounded-xl sm:text-xs font-mono text-emerald-600"
              />
            </div>
            <div>
              <Label htmlFor="run-line-commissions" className="text-xs">Comisiones ({primarySymbol})</Label>
              <Input
                id="run-line-commissions"
                type="number"
                step="0.01"
                value={commissions}
                onChange={(e) => setCommissions(e.target.value)}
                className="mt-1 rounded-xl sm:text-xs font-mono text-purple-600"
              />
            </div>
            <div>
              <Label htmlFor="run-line-deductions" className="text-xs">Deducciones ({primarySymbol})</Label>
              <Input
                id="run-line-deductions"
                type="number"
                step="0.01"
                value={deductions}
                onChange={(e) => setDeductions(e.target.value)}
                className="mt-1 rounded-xl sm:text-xs font-mono text-rose-600"
              />
            </div>
          </div>

          <div className="p-3 bg-stone-50 dark:bg-zinc-900 rounded-xl flex justify-between items-center text-xs">
            <span className="font-semibold text-stone-600 dark:text-zinc-300">Nuevo Neto Proyectado:</span>
            <span className="font-mono font-extrabold text-emerald-600 text-sm">
              {formatPrimary(calculatedNet, primarySymbol)}
            </span>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-stone-200 dark:border-zinc-800">
            <Button type="button" variant="outline" onClick={onClose} className="rounded-xl text-xs">
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={loading}
              className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm"
            >
              {loading ? 'Guardando...' : 'Aplicar Ajustes'}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
