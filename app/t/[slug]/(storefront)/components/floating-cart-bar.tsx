'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useCart } from '@/lib/cart/cart-store';
import { useHasMounted } from '@/lib/cart/use-cart-hydrated';
import { ShoppingCart, ArrowRight, X } from 'lucide-react';
import { getCurrencySymbol } from '@/lib/utils';

interface FloatingCartBarProps {
  slug: string;
  exchangeRate?: number | null;
  primaryCurrency?: string;
  secondaryCurrency?: string | null;
}

export function FloatingCartBar({
  slug,
  exchangeRate,
  primaryCurrency = 'USD',
  secondaryCurrency = null,
}: FloatingCartBarProps) {
  const hasMounted = useHasMounted();
  const rawTotalItems = useCart((state) => state.getTotalItems());
  const rawTotalPrice = useCart((state) => state.getTotalPrice());

  const totalItems = hasMounted ? rawTotalItems : 0;
  const totalPrice = hasMounted ? rawTotalPrice : 0;
  const effectiveRate = Number(exchangeRate || 0);
  const hasSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency && effectiveRate > 0);
  const totalSecondary = hasSecondary ? (totalPrice * effectiveRate).toFixed(2) : null;
  const currencySymbol = getCurrencySymbol(primaryCurrency);
  const secondarySymbol = secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';

  const [dismissedAtCount, setDismissedAtCount] = useState<number | null>(null);
  const isDismissed = dismissedAtCount !== null && totalItems <= dismissedAtCount;

  // Solo se muestra si hay al menos 1 producto y el usuario no la descartó para el conteo actual
  if (totalItems === 0 || isDismissed) return null;

  return (
    <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-4 right-4 z-40 sm:hidden animate-in slide-in-from-bottom-5 duration-300">
      <div
        className="w-full rounded-2xl shadow-2xl flex items-stretch border overflow-hidden"
        style={{
          backgroundColor: 'var(--tenant-primary, #dc2626)',
          color: 'var(--tenant-contrast, #ffffff)',
          borderColor: 'color-mix(in srgb, var(--tenant-contrast, #ffffff) 20%, transparent)',
        }}
      >
        <Link
          href={`/t/${slug}/cart`}
          title={`Ver carrito de compras (${totalItems} ${totalItems === 1 ? 'producto' : 'productos'})`}
          aria-label="Ver carrito de compras"
          className="flex-1 min-w-0 p-3.5 pr-2.5 flex items-center justify-between gap-2 active:scale-[0.99] transition-transform cursor-pointer"
        >
          {/* Lado Izquierdo: Icono + Detalle Bimonetario */}
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center relative shadow-inner shrink-0"
              style={{ backgroundColor: 'color-mix(in srgb, currentColor 14%, transparent)' }}
            >
              <ShoppingCart className="w-5 h-5" />
              <span className="absolute -top-1 -right-1 bg-white text-stone-950 font-black text-[10px] w-4.5 h-4.5 rounded-full flex items-center justify-center shadow-md border border-stone-950/15">
                {totalItems}
              </span>
            </div>
            <div className="text-left font-mono truncate">
              <p className="text-xs font-black leading-tight font-sans truncate">
                {totalItems} {totalItems === 1 ? 'producto' : 'productos'} en carrito
              </p>
              <p className="text-[11px] font-bold opacity-95 truncate">
                {currencySymbol}{totalPrice.toFixed(2)}
                {totalSecondary && (
                  <span className="opacity-80 font-normal">
                    {' '}· {secondarySymbol} {Number(totalSecondary).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                )}
              </p>
            </div>
          </div>

          {/* Lado Derecho: Botón Blanco de Acción con alto contraste */}
          <div className="flex items-center gap-1.5 bg-white text-stone-950 border border-stone-950/15 px-3 py-2 rounded-xl font-black text-xs shadow-md shrink-0">
            <span>Ver Carrito</span>
            <ArrowRight className="w-3.5 h-3.5 stroke-[2.5]" />
          </div>
        </Link>

        {/* Botón [X] >=44px separado a la derecha para descartar sin cubrir Ver Carrito */}
        <button
          type="button"
          onClick={() => setDismissedAtCount(totalItems)}
          title="Ocultar aviso de carrito (puedes continuar arriba en el menú)"
          aria-label="Ocultar aviso de carrito"
          className="min-w-11 min-h-11 w-11 shrink-0 flex items-center justify-center border-l hover:bg-black/10 active:scale-95 transition cursor-pointer"
          style={{ borderColor: 'color-mix(in srgb, currentColor 20%, transparent)' }}
        >
          <X className="w-4 h-4 stroke-[2.5]" />
        </button>
      </div>
    </div>
  );
}
