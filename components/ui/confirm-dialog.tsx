'use client';

import React, { useId } from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';
import { Button } from '@/components/ui/button';

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  variant = 'primary',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();

  return (
    <ModalPortal
      isOpen={isOpen}
      onClose={!busy ? onCancel : undefined}
      closeOnBackdropClick={!busy}
      closeOnEscape={!busy}
      ariaLabelledBy={titleId}
    >
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 p-5 sm:p-6 shadow-2xl space-y-4">
        <div className="flex items-start gap-3.5">
          <div
            className={
              variant === 'danger'
                ? 'w-11 h-11 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0'
                : 'w-11 h-11 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0'
            }
          >
            {variant === 'danger' ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <HelpCircle className="w-5 h-5" />
            )}
          </div>
          <div className="space-y-1.5 min-w-0">
            <h3 id={titleId} className="text-base font-black text-stone-950 dark:text-white leading-snug">
              {title}
            </h3>
            <p className="text-sm text-stone-600 dark:text-zinc-300 leading-relaxed">
              {description}
            </p>
          </div>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={variant === 'danger' ? 'destructive' : 'primary'}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'Procesando...' : confirmLabel}
          </Button>
        </div>
      </div>
    </ModalPortal>
  );
}
