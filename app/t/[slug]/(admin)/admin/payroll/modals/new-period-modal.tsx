'use client';

import { useState } from 'react';
import { Calendar, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import { type PaymentFrequency } from '../payroll-types';

export function NewPeriodModal({
  slug,
  onClose,
  onSuccess,
}: {
  slug: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [periodCode, setPeriodCode] = useState(() => {
    const d = new Date();
    const q = d.getDate() <= 15 ? 'Q1' : 'Q2';
    return `NOM-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}-${q}`;
  });
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    const day = d.getDate() <= 15 ? 1 : 16;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  });
  const [endDate, setEndDate] = useState(() => {
    const d = new Date();
    if (d.getDate() <= 15) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-15`;
    } else {
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${last}`;
    }
  });
  const [frequency, setFrequency] = useState<PaymentFrequency>('BIWEEKLY');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/${slug}/payroll/periods`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period_code: periodCode,
          start_date: startDate,
          end_date: endDate,
          payment_frequency: frequency,
          notes: notes || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al crear período');
      }
      onSuccess();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al crear período');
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
            <Calendar className="w-5 h-5 text-emerald-600" />
            Nuevo Período de Nómina
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de período"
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
            <Label htmlFor="period-code" className="text-xs">Código de Período *</Label>
            <Input
              id="period-code"
              required
              value={periodCode}
              onChange={(e) => setPeriodCode(e.target.value)}
              placeholder="NOM-202611-Q2"
              className="mt-1 rounded-xl sm:text-xs font-mono font-semibold"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="period-start-date" className="text-xs">Fecha Inicio *</Label>
              <Input
                id="period-start-date"
                required
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="mt-1 rounded-xl sm:text-xs"
              />
            </div>
            <div>
              <Label htmlFor="period-end-date" className="text-xs">Fecha Fin *</Label>
              <Input
                id="period-end-date"
                required
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="mt-1 rounded-xl sm:text-xs"
              />
            </div>
          </div>

          <div>
            <Label htmlFor="period-frequency" className="text-xs">Frecuencia</Label>
            <select
              id="period-frequency"
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as PaymentFrequency)}
              className="w-full mt-1 h-11 sm:h-10 bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-base sm:text-xs"
            >
              <option value="BIWEEKLY">Quincenal (15 días)</option>
              <option value="WEEKLY">Semanal (7 días)</option>
              <option value="MONTHLY">Mensual (30 días)</option>
            </select>
          </div>

          <div>
            <Label htmlFor="period-notes" className="text-xs">Notas / Observaciones</Label>
            <Input
              id="period-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej: Segunda quincena regular"
              className="mt-1 rounded-xl sm:text-xs"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-stone-200 dark:border-zinc-800">
            <Button type="button" variant="outline" onClick={onClose} className="rounded-xl text-xs">
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={loading}
              className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm"
            >
              {loading ? 'Creando...' : 'Crear Período'}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
