'use client';

import { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, ShieldAlert, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';
import { uploadTenantMedia } from '@/lib/media-client';
import { enqueueOfflineShiftMovement } from '@/lib/pos/sync-queue';
import { refreshPosPendingCount } from '@/lib/pos/heartbeat';

export type ShiftMovementType = 'CASH_IN' | 'CASH_OUT_EXPENSE' | 'SAFE_DROP';

export interface ShiftMovementRow {
  id: string;
  movement_type: ShiftMovementType | 'PLUGIN_DISBURSEMENT';
  direction: 'IN' | 'OUT';
  method: string;
  currency: string;
  amount_original: string | number;
  amount_primary: string | number;
  reason_category: string;
  notes: string;
  is_post_close_reconcile?: boolean;
  created_at: string;
}

interface Props {
  slug: string;
  isOpen: boolean;
  initialType?: ShiftMovementType;
  shiftId: string;
  storeId: string;
  primaryCurrency: string;
  secondaryCurrency?: string | null;
  exchangeRate: number;
  maxNoApprovalPrimary?: number;
  movements: ShiftMovementRow[];
  onClose: () => void;
  onRecorded: (payload: { active_summary?: Record<string, unknown>; shift_movements?: ShiftMovementRow[] }) => void;
}

const CATEGORIES: Record<ShiftMovementType, { label: string; defaultCat: string; hint: string }> = {
  CASH_IN: { label: 'Ingreso / Sencillo', defaultCat: 'CHANGE_FLOAT', hint: 'Reposición de sencillo o cambio recibido' },
  CASH_OUT_EXPENSE: { label: 'Gasto Menor', defaultCat: 'PETTY_EXPENSE', hint: 'Hielo, botellón, flete u otros gastos menores' },
  SAFE_DROP: { label: 'Sangría a Bóveda', defaultCat: 'SECURITY_DROP', hint: 'Retiro parcial hacia Bóveda de Sede (En Tránsito)' },
};

export function PosShiftMovementsModal({
  slug, isOpen, initialType = 'SAFE_DROP', shiftId, storeId,
  primaryCurrency, secondaryCurrency, exchangeRate,
  maxNoApprovalPrimary = 50, movements, onClose, onRecorded,
}: Props) {
  const [movType, setMovType] = useState<ShiftMovementType>(initialType);
  const [useSecondary, setUseSecondary] = useState(false);
  const [amount, setAmount] = useState('');
  const [reasonCategory, setReasonCategory] = useState(CATEGORIES[initialType].defaultCat);
  const [notes, setNotes] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const secCur = secondaryCurrency && secondaryCurrency !== primaryCurrency ? secondaryCurrency : null;
  const activeCurrency = useSecondary && secCur ? secCur : primaryCurrency;
  const safeRate = Math.max(exchangeRate || 1, 0.0001);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setMovType(initialType);
      setReasonCategory(CATEGORIES[initialType].defaultCat);
      setUseSecondary(false);
    });
    return () => {
      active = false;
    };
  }, [isOpen, initialType]);

  const numAmount = Number(parseFloat(amount || '0').toFixed(2));
  const amountPrimary = useSecondary && secCur ? Number((numAmount / safeRate).toFixed(2)) : numAmount;
  const amountSecondary = useSecondary && secCur ? numAmount : Number((numAmount * safeRate).toFixed(2));

  const resetForm = (closeAfter = false) => {
    setAmount('');
    setNotes('');
    setProofFile(null);
    if (closeAfter) onClose();
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !numAmount || numAmount <= 0 || notes.trim().length < 2) return;
    setBusy(true);

    const offlinePayload = {
      tenant_slug: slug,
      client_movement_id: crypto.randomUUID(),
      shift_id: shiftId,
      store_id: storeId,
      movement_type: movType,
      method: useSecondary && secCur ? 'CASH_LOCAL' : 'CASH_USD',
      currency: activeCurrency,
      amount_original: numAmount,
      amount_primary: amountPrimary,
      amount_secondary: amountSecondary,
      exchange_rate_applied: safeRate,
      reason_category: reasonCategory,
      notes: notes.trim(),
      created_at_ms: Date.now(),
    };

    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await enqueueOfflineShiftMovement(offlinePayload);
        await refreshPosPendingCount(slug);
        toast.success('Sin conexión: movimiento guardado en cola offline');
        return resetForm(true);
      }

      const proofImageUrl = proofFile && movType === 'CASH_OUT_EXPENSE'
        ? (await uploadTenantMedia(proofFile, slug, 'treasury')).url
        : null;

      const res = await fetch(`/api/tenant/${slug}/pos/shift/movements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...offlinePayload, proof_image_url: proofImageUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo registrar el movimiento');

      toast.success(movType === 'SAFE_DROP' ? 'Sangría enviada a Bóveda (en tránsito)' : 'Movimiento de caja registrado');
      resetForm(false);
      onRecorded({ active_summary: data.active_summary, shift_movements: data.shift_movements });
    } catch (err) {
      if (err instanceof TypeError) {
        await enqueueOfflineShiftMovement(offlinePayload);
        await refreshPosPendingCount(slug);
        toast.success('Red caída: movimiento encolado offline para sincronizar');
        resetForm(true);
      } else {
        toast.error(err instanceof Error ? err.message : 'Error registrando movimiento');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalPortal isOpen={isOpen} onClose={() => !busy && onClose()} closeOnBackdropClick={!busy}>
      <div className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-3xl bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-black text-slate-950 dark:text-white">Movimientos de Gaveta POS</h3>
          <button type="button" disabled={busy} onClick={onClose} aria-label="Cerrar movimientos de gaveta" className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-zinc-900 p-1 rounded-xl">
          {(Object.keys(CATEGORIES) as ShiftMovementType[]).map((t) => (
            <button key={t} type="button" onClick={() => { setMovType(t); setReasonCategory(CATEGORIES[t].defaultCat); }}
              className={`py-2 px-2 rounded-lg text-xs font-bold transition cursor-pointer ${movType === t ? 'bg-white dark:bg-zinc-800 text-slate-950 dark:text-white shadow-xs' : 'text-slate-600 dark:text-zinc-400'}`}>
              {CATEGORIES[t].label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <p className="text-[11px] text-slate-600 dark:text-zinc-400">{CATEGORIES[movType].hint}</p>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] font-bold uppercase text-slate-600 dark:text-zinc-400 block mb-1">Moneda ({activeCurrency})</label>
              {secCur ? (
                <div className="grid grid-cols-2 gap-1 bg-slate-100 dark:bg-zinc-900 p-1 rounded-xl">
                  {[{ sec: false, label: primaryCurrency }, { sec: true, label: secCur }].map((opt) => (
                    <button key={opt.label} type="button" onClick={() => setUseSecondary(opt.sec)}
                      className={`py-1.5 rounded-lg text-xs font-mono font-bold ${useSecondary === opt.sec ? 'bg-white dark:bg-zinc-800 text-slate-950 dark:text-white' : 'text-slate-500'}`}>
                      {opt.label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="h-9 px-3 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 flex items-center text-xs font-mono font-bold">
                  {primaryCurrency} (CASH_USD)
                </div>
              )}
            </div>
            <div>
              <label className="text-[11px] font-bold uppercase text-slate-600 dark:text-zinc-400 block mb-1">Monto ({activeCurrency})</label>
              <input type="number" step="0.01" min="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)}
                className="w-full h-9 px-3 rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-base sm:text-sm font-mono font-bold text-slate-950 dark:text-white" />
            </div>
          </div>

          {movType === 'CASH_OUT_EXPENSE' && numAmount > 0 && amountPrimary > maxNoApprovalPrimary && (
            <div className="flex items-center gap-2 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 rounded-xl px-3 py-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Supera el límite sin aprobación ({maxNoApprovalPrimary} {primaryCurrency}); requiere Gerente/Owner.</span>
            </div>
          )}

          <div>
            <label className="text-[11px] font-bold uppercase text-slate-600 dark:text-zinc-400 block mb-1">Motivo / Descripción</label>
            <input type="text" required minLength={2} value={notes} onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej: Pago botellones / Retiro parcial turno"
              className="w-full h-9 px-3 rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-base sm:text-sm text-slate-950 dark:text-white" />
          </div>

          {movType === 'CASH_OUT_EXPENSE' && (
            <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-dashed border-slate-300 dark:border-zinc-700 text-xs text-slate-700 dark:text-zinc-300 cursor-pointer">
              <span className="flex items-center gap-2 truncate"><Upload className="w-3.5 h-3.5" />{proofFile ? proofFile.name : 'Adjuntar foto de recibo (opcional)'}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => setProofFile(e.target.files?.[0] || null)} />
            </label>
          )}

          <button type="submit" disabled={busy} style={{ backgroundColor: 'var(--tenant-primary)', color: 'var(--tenant-primary-fg)' }}
            className="w-full h-10 rounded-xl font-bold text-sm cursor-pointer disabled:opacity-50">
            {busy ? 'Procesando...' : `Registrar ${CATEGORIES[movType].label}`}
          </button>
        </form>

        {movements.length > 0 && (
          <div className="pt-2 border-t border-slate-200 dark:border-zinc-800 space-y-1.5 max-h-40 overflow-y-auto">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Últimos del turno</p>
            {movements.slice(0, 8).map((m) => (
              <div key={m.id} className="flex items-center justify-between text-xs py-1 px-2 rounded-lg bg-slate-50 dark:bg-zinc-900">
                <div className="flex items-center gap-1.5 min-w-0">
                  {m.direction === 'IN' ? <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <ArrowUpRight className="w-3.5 h-3.5 text-rose-600 shrink-0" />}
                  <span className="truncate font-medium text-slate-800 dark:text-zinc-200">{m.notes}</span>
                  {m.is_post_close_reconcile && <span className="px-1 py-0.5 text-[9px] font-bold rounded bg-amber-100 text-amber-800">POST-CIERRE</span>}
                </div>
                <span className={`font-mono font-bold shrink-0 ml-2 ${m.direction === 'IN' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                  {m.direction === 'IN' ? '+' : '-'}{Number(m.amount_original).toFixed(2)} {m.currency}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </ModalPortal>
  );
}
