'use client';

import { X } from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';

interface OrderProofLightboxModalProps {
  imageUrl: string | null;
  orderNumber: string;
  onClose: () => void;
}

export function OrderProofLightboxModal({
  imageUrl,
  orderNumber,
  onClose,
}: OrderProofLightboxModalProps) {
  if (!imageUrl) return null;

  return (
    <ModalPortal
      isOpen={Boolean(imageUrl)}
      onClose={onClose}
      mobileSheet={false}
      backdropClassName="bg-black/80 backdrop-blur-sm"
    >
      <div className="relative max-w-2xl w-full bg-white dark:bg-zinc-950 rounded-2xl p-3 border border-zinc-800 space-y-2">
        <div className="flex items-center justify-between px-2 py-1">
          <span className="text-sm font-bold text-slate-900 dark:text-white">
            Comprobante de Pago — {orderNumber}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar comprobante de pago"
            className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrl}
          alt="Comprobante ampliado"
          className="w-full max-h-[75dvh] object-contain rounded-xl bg-slate-100 dark:bg-black"
        />
      </div>
    </ModalPortal>
  );
}
