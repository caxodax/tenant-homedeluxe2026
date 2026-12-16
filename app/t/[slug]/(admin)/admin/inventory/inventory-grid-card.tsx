'use client';

import { memo } from 'react';
import { Edit2, Image as ImageIcon, RotateCcw, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { buildResponsiveMediaSrcSet } from '@/lib/media/responsive-image';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { Product } from './inventory-types';

export interface InventoryGridCardProps {
  prod: Product;
  exchangeRate: number;
  currencySymbol: string;
  secondarySymbol?: string;
  showSecondary?: boolean;
  openEditModal: (prod: Product) => void;
  handleRestoreProduct: (prod: Product) => void;
  onDelete: (prod: Product) => void;
}

export const InventoryGridCard = memo(function InventoryGridCard({
  prod,
  exchangeRate,
  currencySymbol,
  secondarySymbol = '',
  showSecondary = false,
  openEditModal,
  handleRestoreProduct,
  onDelete,
}: InventoryGridCardProps) {
  const priceNum =
    typeof prod.price_usd === 'number' ? prod.price_usd : parseFloat(prod.price_usd || '0');
  const priceVes = exchangeRate > 0 ? priceNum * exchangeRate : 0;
  const stockNum = Number(prod.current_stock || 0);
  const isArchived = !!prod.deleted_at;

  return (
    <Card
      className={cn(
        'border-stone-200 dark:border-zinc-800 overflow-hidden shadow-2xs flex flex-col justify-between transition-all hover:shadow-md',
        isArchived ? 'opacity-70 bg-rose-50/20' : !prod.is_active ? 'opacity-80' : ''
      )}
    >
      <div className="p-4 space-y-3">
        <div className="relative aspect-video w-full rounded-xl bg-stone-100 dark:bg-zinc-800 border border-stone-200/80 dark:border-zinc-700/80 overflow-hidden flex items-center justify-center">
          {prod.image_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={prod.image_url} alt={prod.name} loading="lazy" decoding="async" srcSet={buildResponsiveMediaSrcSet(prod.image_url, [256, 384, 640])} sizes="80px" className="w-full h-full object-cover" />
          ) : (
            <ImageIcon className="w-8 h-8 text-stone-300 dark:text-zinc-600" />
          )}

          <div className="absolute top-2 right-2">
            {isArchived ? (
              <Badge variant="outline" className="text-[10px] bg-rose-600 text-white font-bold">
                Papelera
              </Badge>
            ) : prod.is_active ? (
              <Badge variant="outline" className="text-[10px] bg-emerald-600 text-white font-bold">
                Activo
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[10px] bg-amber-500 text-white font-bold">
                Pausado
              </Badge>
            )}
          </div>
        </div>

        <div>
          <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400">
            {prod.category_name || 'Sin categoría'}
          </span>
          <h3 className="font-bold text-sm text-stone-900 dark:text-white line-clamp-2">
            {prod.name}
          </h3>
          <p className="text-[11px] text-stone-400 font-mono mt-0.5">
            {prod.sku ? `SKU: ${prod.sku}` : ''} {prod.barcode ? `· Barra: ${prod.barcode}` : ''}
          </p>
        </div>

        <div className="pt-2 border-t border-stone-100 dark:border-zinc-800 flex items-baseline justify-between">
          <div>
            <div className="text-base font-black font-mono text-stone-900 dark:text-white">
              {currencySymbol}
              {priceNum.toFixed(2)}
            </div>
            {showSecondary && priceVes > 0 && (
              <div className="text-[11px] font-bold font-mono text-stone-500">
                {secondarySymbol} {priceVes.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            )}
          </div>

          <span
            className={cn(
              'px-2 py-0.5 rounded-md font-mono font-bold text-xs',
              stockNum === 0
                ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/40'
                : stockNum <= prod.min_stock_alert
                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-900/40'
                : 'bg-stone-100 dark:bg-zinc-800 text-stone-800 dark:text-zinc-200 border border-stone-200/60 dark:border-zinc-700/60'
            )}
          >
            {stockNum} uds.
          </span>
        </div>
      </div>

      <div className="p-3 bg-stone-50 dark:bg-zinc-900/60 border-t border-stone-100 dark:border-zinc-800 flex items-center justify-between">
        {isArchived ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => handleRestoreProduct(prod)}
            className="w-full text-xs font-bold text-emerald-600 border-emerald-300"
          >
            <RotateCcw className="w-3.5 h-3.5 mr-1" />
            Restaurar Producto
          </Button>
        ) : (
          <>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => openEditModal(prod)}
              className="text-xs font-medium"
            >
              <Edit2 className="w-3 h-3 mr-1" />
              Editar
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onDelete(prod)}
              className="text-xs text-rose-600"
            >
              <Trash2 className="w-3 h-3 mr-1" />
              Papelera
            </Button>
          </>
        )}
      </div>
    </Card>
  );
});
