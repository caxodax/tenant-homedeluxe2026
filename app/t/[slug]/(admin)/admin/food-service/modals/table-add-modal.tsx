'use client';

import React, { useState } from 'react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';
import type { FsZone } from '@/lib/plugins/food-service-shared';

interface TableAddModalProps {
  slug: string;
  zone: FsZone;
  onClose: () => void;
  onSuccess: () => void;
}

export function TableAddModal({ slug, zone, onClose, onSuccess }: TableAddModalProps) {
  const [newTableLabel, setNewTableLabel] = useState(`M-${(zone.tables?.length || 0) + 1}`);
  const [newTableSeats, setNewTableSeats] = useState(4);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleCreateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTableLabel.trim()) return;
    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/food-service/tables`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'table',
          data: {
            zone_id: zone.id === 'unassigned' ? null : zone.id,
            label: newTableLabel.trim(),
            seats: newTableSeats,
            status: 'FREE',
            is_active: true,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al crear mesa');
      toast.success(`Mesa "${newTableLabel.trim()}" agregada a ${zone.name}`);
      onSuccess();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al crear mesa');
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
      <form
        onSubmit={handleCreateTable}
        className="bg-white dark:bg-zinc-900 w-full max-w-sm rounded-3xl p-6 border border-stone-200 dark:border-zinc-800 shadow-2xl space-y-4"
      >
        <div>
          <h3 className="text-lg font-black text-stone-950 dark:text-white">Agregar Mesa</h3>
          <p className="text-xs text-stone-500">Zona: {zone.name}</p>
        </div>
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-bold text-stone-700 dark:text-zinc-300 mb-1">
              Identificador / Nombre de Mesa
            </label>
            <input
              type="text"
              required
              placeholder="Ej. M-01, Terraza 3, Barra 2..."
              value={newTableLabel}
              onChange={(e) => setNewTableLabel(e.target.value)}
              className="w-full p-2.5 rounded-xl text-base sm:text-xs bg-stone-50 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 text-stone-900 dark:text-white font-bold"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-stone-700 dark:text-zinc-300 mb-1">
              Capacidad (Puestos)
            </label>
            <input
              type="number"
              min={1}
              max={24}
              value={newTableSeats}
              onChange={(e) => setNewTableSeats(Number(e.target.value))}
              className="w-full p-2.5 rounded-xl text-base sm:text-xs bg-stone-50 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 text-stone-900 dark:text-white font-bold"
            />
          </div>
        </div>
        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 min-h-11 sm:min-h-10 py-2.5 rounded-xl border border-stone-200 dark:border-zinc-700 text-xs font-bold text-stone-600 dark:text-zinc-300 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="flex-1 min-h-11 sm:min-h-10 py-2.5 rounded-xl bg-stone-900 dark:bg-white text-white dark:text-stone-950 text-xs font-black disabled:opacity-50 cursor-pointer"
          >
            {isSubmitting ? 'Guardando...' : 'Agregar Mesa'}
          </button>
        </div>
      </form>
    </ModalPortal>
  );
}
