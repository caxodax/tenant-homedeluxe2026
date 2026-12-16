'use client';

import React, { useState } from 'react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';
import type { FsTable } from '@/lib/plugins/food-service-shared';

interface TableMoveModalProps {
  slug: string;
  table: FsTable;
  freeTablesList: Array<{ id: string; label: string; zoneName: string; seats: number }>;
  onClose: () => void;
  onSuccess: () => void;
}

export function TableMoveModal({
  slug,
  table,
  freeTablesList,
  onClose,
  onSuccess,
}: TableMoveModalProps) {
  const [targetMoveTableId, setTargetMoveTableId] = useState<string>(
    freeTablesList[0]?.id || ''
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleConfirmMoveTable = async () => {
    if (!targetMoveTableId) return;
    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/food-service/tables/${table.id}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'MOVE_TABLE', to_table_id: targetMoveTableId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al trasladar mesa');
      toast.success('Comanda trasladada exitosamente');
      onSuccess();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al trasladar mesa');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalPortal
      isOpen
      onClose={() => !isSubmitting && onClose()}
      closeOnBackdropClick={!isSubmitting}
      closeOnEscape={!isSubmitting}
    >
      <div className="bg-white dark:bg-zinc-900 w-full max-w-sm rounded-3xl p-6 border border-stone-200 dark:border-zinc-800 shadow-2xl space-y-4">
        <h3 className="text-lg font-black text-stone-950 dark:text-white">
          Trasladar Mesa {table.label}
        </h3>
        <div>
          <label className="block text-xs font-bold text-stone-700 dark:text-zinc-300 mb-1.5">
            Selecciona la Mesa Destino (Libre)
          </label>
          <select
            value={targetMoveTableId}
            onChange={(e) => setTargetMoveTableId(e.target.value)}
            className="w-full p-2.5 rounded-xl text-base sm:text-xs bg-stone-50 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 text-stone-900 dark:text-white font-bold"
          >
            {freeTablesList.map((ft) => (
              <option key={ft.id} value={ft.id}>
                {ft.zoneName} · {ft.label} ({ft.seats} puestos)
              </option>
            ))}
          </select>
        </div>
        <div className="flex gap-2 pt-2">
          <button
            onClick={onClose}
            className="flex-1 min-h-11 sm:min-h-10 py-2.5 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold cursor-pointer"
          >
            Cancelar
          </button>
          <button
            disabled={isSubmitting || !targetMoveTableId}
            onClick={handleConfirmMoveTable}
            className="flex-1 min-h-11 sm:min-h-10 py-2.5 rounded-xl bg-stone-900 dark:bg-white text-white dark:text-stone-950 text-xs font-black cursor-pointer"
          >
            {isSubmitting ? 'Moviendo...' : 'Confirmar Traslado'}
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
