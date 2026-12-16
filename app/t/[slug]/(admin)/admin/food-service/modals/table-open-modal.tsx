'use client';

import React, { useState } from 'react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';
import type { FsTable } from '@/lib/plugins/food-service-shared';

interface TableOpenModalProps {
  slug: string;
  table: FsTable;
  onClose: () => void;
  onSuccess: () => void;
}

export function TableOpenModal({ slug, table, onClose, onSuccess }: TableOpenModalProps) {
  const [coversCount, setCoversCount] = useState<number>(table.seats || 2);
  const [openingNotes, setOpeningNotes] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleConfirmOpenTable = async () => {
    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/food-service/tables/${table.id}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'OPEN',
          covers: coversCount,
          notes: openingNotes.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo abrir la mesa');
      toast.success(`Mesa ${table.label} abierta`);
      onSuccess();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al abrir mesa');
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
      <div className="bg-white dark:bg-zinc-900 w-full max-w-md rounded-3xl p-6 border border-stone-200 dark:border-zinc-800 shadow-2xl space-y-4">
        <h3 className="text-lg font-black text-stone-950 dark:text-white">
          Abrir Mesa {table.label}
        </h3>
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-bold text-stone-700 dark:text-zinc-300 mb-1">
              Cantidad de Comensales
            </label>
            <input
              type="number"
              min={1}
              max={24}
              value={coversCount}
              onChange={(e) => setCoversCount(Number(e.target.value))}
              className="w-full p-2.5 rounded-xl text-base sm:text-xs bg-stone-50 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 text-stone-900 dark:text-white font-bold"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-stone-700 dark:text-zinc-300 mb-1">
              Notas de Comanda (Opcional)
            </label>
            <input
              type="text"
              placeholder="Ej. Cumpleaños, mesa cerca de ventana..."
              value={openingNotes}
              onChange={(e) => setOpeningNotes(e.target.value)}
              className="w-full p-2.5 rounded-xl text-base sm:text-xs bg-stone-50 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 text-stone-900 dark:text-white"
            />
          </div>
        </div>
        <div className="flex gap-2 pt-2">
          <button
            onClick={onClose}
            className="flex-1 min-h-11 sm:min-h-10 py-2.5 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold text-stone-600 dark:text-zinc-300 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            disabled={isSubmitting}
            onClick={handleConfirmOpenTable}
            className="flex-1 min-h-11 sm:min-h-10 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-black disabled:opacity-50 cursor-pointer"
          >
            {isSubmitting ? 'Abriendo...' : 'Confirmar Apertura'}
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
