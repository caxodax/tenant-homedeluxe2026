'use client';

import { useState, useMemo, memo } from 'react';
import Image from 'next/image';
import { selectProductCartQuantity, useCart } from '@/lib/cart/cart-store';
import { toggleFavoriteProduct, useIsFavorite } from '@/lib/favorites/favorites-store';
import { toast } from 'sonner';
import { Plus, Minus, Package, ShoppingBag, X, Heart, SlidersHorizontal, GlassWater, UtensilsCrossed } from 'lucide-react';
import { getCurrencySymbol } from '@/lib/utils';
import { ModalPortal } from '@/components/ui/modal-portal';
import { FormattedDescription } from '@/components/ui/formatted-description';
import {
  FoodProductCustomizerModal,
  type ProductVariant,
  type ModifierGroup,
  type CustomizerResult,
} from '@/components/food-service/food-product-customizer-modal';

export interface StorefrontProduct {
  id: string;
  name: string;
  slug?: string;
  description?: string;
  barcode?: string;
  sku: string;
  price_usd: string;
  current_stock: string;
  min_stock_alert: string;
  category_name?: string;
  image_url?: string;
  is_tax_exempt?: boolean;
  variants?: ProductVariant[];
  modifier_groups?: ModifierGroup[];
}

function ProductCardComponent({
  product,
  priority = false,
  exchangeRate,
  primaryCurrency = 'USD',
  secondaryCurrency = null,
  viewMode = 'grid',
}: {
  product: StorefrontProduct;
  priority?: boolean;
  exchangeRate?: number | null;
  primaryCurrency?: string;
  secondaryCurrency?: string | null;
  viewMode?: 'grid' | 'list';
}) {
  const [isAdded, setIsAdded] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCustomizerOpen, setIsCustomizerOpen] = useState(false);
  const [modalQuantity, setModalQuantity] = useState(1);
  // PERF-05: Selectores primitivos por producto para preservar React.memo en todo el catálogo
  const inCartCount = useCart(selectProductCartQuantity(product.id));
  const favorited = useIsFavorite(product.id);

  const price = Math.max(0, parseFloat(product.price_usd || '0'));
  const stock = Math.max(0, parseFloat(product.current_stock || '0'));
  const minAlert = Math.max(0, parseFloat(product.min_stock_alert || '5'));
  const isOutOfStock = stock <= 0;
  const isLowStock = !isOutOfStock && stock <= minAlert;
  const effectiveRate = Number(exchangeRate || 0);
  const hasSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency && effectiveRate > 0);
  const priceBs = hasSecondary ? (price * effectiveRate) : null;
  const currencySymbol = getCurrencySymbol(primaryCurrency);
  const secondarySymbol = secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const availableToAdd = Math.max(0, stock - inCartCount);
  const isMaxInCart = !isOutOfStock && inCartCount >= stock;

  const hasCustomization = Boolean(
    (product.variants && product.variants.length > 0) ||
    (product.modifier_groups && product.modifier_groups.length > 0)
  );

  const isBeverage = useMemo(() => {
    const text = `${product.category_name || ''} ${product.name || ''}`.toLowerCase();
    return /bebida|agua|refresco|jugo|soda|drink|liquido|malta|cerveza|tea|cafe|café/.test(text);
  }, [product.category_name, product.name]);

  function handleCardClick() {
    if (isOutOfStock) return;
    if (hasCustomization) {
      setIsCustomizerOpen(true);
    } else {
      setModalQuantity(Math.min(1, Math.max(1, availableToAdd)));
      setIsModalOpen(true);
    }
  }

  function handleDecrement(e: React.MouseEvent) {
    e.stopPropagation();
    const { items, removeItem, updateQuantity } = useCart.getState();
    const matchingCartItems = items.filter((i) => i.product_id === product.id);
    const targetItem = matchingCartItems[matchingCartItems.length - 1];
    if (!targetItem) return;
    const key = targetItem.item_key || targetItem.product_id;
    if (targetItem.quantity <= 1) {
      removeItem(key);
    } else {
      updateQuantity(key, targetItem.quantity - 1);
    }
  }

  function handleQuickAdd(e: React.MouseEvent) {
    e.stopPropagation();
    if (isOutOfStock) return;

    if (hasCustomization) {
      setIsCustomizerOpen(true);
      return;
    }

    if (availableToAdd <= 0) {
      toast.warning(`Tope alcanzado: Solo hay ${stock} uds disponibles de "${product.name}".`, {
        duration: 2500,
      });
      return;
    }

    useCart.getState().addItem({
      product_id: product.id,
      product_name: product.name,
      product_slug: product.slug || product.sku || product.id,
      price_usd: price,
      quantity: 1,
      max_stock: stock,
      image_url: product.image_url,
      is_tax_exempt: Boolean(product.is_tax_exempt),
    });

    setIsAdded(true);
    toast.success(`${product.name} agregado`, {
      description: `${currencySymbol}${price.toFixed(2)} ${primaryCurrency} · Retiro en mostrador`,
      duration: 2000,
    });

    setTimeout(() => setIsAdded(false), 1200);
  }

  function handleCustomizerConfirm(res: CustomizerResult) {
    const qtyToAdd = Math.min(Math.max(1, res.quantity), Math.max(1, availableToAdd));
    if (availableToAdd <= 0) {
      toast.warning(`Tope alcanzado: Solo hay ${stock} unidades disponibles.`);
      return;
    }

    useCart.getState().addItem({
      product_id: product.id,
      product_name: product.name,
      product_slug: product.slug || product.sku || product.id,
      price_usd: Math.max(0, res.unit_price),
      quantity: qtyToAdd,
      max_stock: stock,
      image_url: product.image_url,
      is_tax_exempt: Boolean(product.is_tax_exempt),
      variant_id: res.variant_id,
      variant_name: res.variant_name,
      selected_modifiers: res.selected_modifiers,
      prep_notes: res.prep_notes,
    });

    toast.success(`${qtyToAdd}x ${product.name} agregado`, {
      description: res.variant_name
        ? `${res.variant_name} · Total: ${currencySymbol}${(res.unit_price * qtyToAdd).toFixed(2)}`
        : `Total: ${currencySymbol}${(res.unit_price * qtyToAdd).toFixed(2)}`,
      duration: 2500,
    });
  }

  function handleModalAdd() {
    if (isOutOfStock || availableToAdd <= 0) {
      toast.warning(`No puedes agregar más unidades que las disponibles (${stock}).`);
      return;
    }

    const finalAddQty = Math.min(modalQuantity, availableToAdd);

    useCart.getState().addItem({
      product_id: product.id,
      product_name: product.name,
      product_slug: product.slug || product.sku || product.id,
      price_usd: price,
      quantity: finalAddQty,
      max_stock: stock,
      image_url: product.image_url,
      is_tax_exempt: Boolean(product.is_tax_exempt),
    });

    toast.success(`${finalAddQty}x ${product.name} agregados`, {
      description: `Total: ${currencySymbol}${(price * finalAddQty).toFixed(2)} ${primaryCurrency}`,
      duration: 2000,
    });

    setIsModalOpen(false);
    setModalQuantity(1);
  }

  const quickActionControl = isOutOfStock ? null : inCartCount > 0 ? (
    <div
      onClick={(e) => e.stopPropagation()}
      className="min-h-11 sm:min-h-0 sm:h-9 rounded-full bg-white/95 dark:bg-zinc-900/95 border border-stone-200 dark:border-zinc-700 shadow-md backdrop-blur-md flex items-center gap-0.5 px-1 transition-all"
    >
      <button
        type="button"
        onClick={handleDecrement}
        aria-label={`Restar una unidad de ${product.name}`}
        className="min-w-11 min-h-11 sm:min-w-7 sm:min-h-7 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-stone-700 dark:text-zinc-200 hover:bg-stone-100 dark:hover:bg-zinc-800 active:scale-90 transition cursor-pointer"
      >
        <Minus className="w-3.5 h-3.5 stroke-[2.5]" />
      </button>
      <span className="min-w-[1.25rem] text-center text-xs font-mono font-black text-stone-950 dark:text-white">
        {inCartCount}
      </span>
      <button
        type="button"
        onClick={handleQuickAdd}
        disabled={isMaxInCart}
        aria-label={`Sumar una unidad de ${product.name}`}
        className="min-w-11 min-h-11 sm:min-w-7 sm:min-h-7 sm:w-7 sm:h-7 rounded-full tenant-primary-bg text-white flex items-center justify-center hover:brightness-110 active:scale-90 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
      >
        <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
      </button>
    </div>
  ) : (
    <button
      type="button"
      onClick={handleQuickAdd}
      aria-label={hasCustomization ? `Personalizar ${product.name}` : `Agregar ${product.name} al carrito`}
      title={hasCustomization ? 'Elegir opciones' : 'Agregar al carrito'}
      className={`min-w-11 min-h-11 sm:min-w-9 sm:min-h-9 sm:w-9 sm:h-9 rounded-full flex items-center justify-center shadow-md transition-all cursor-pointer active:scale-90 border ${
        isAdded
          ? 'bg-emerald-500 border-emerald-500 text-white scale-105'
          : 'bg-white/95 dark:bg-zinc-900/95 hover:tenant-primary-bg text-stone-900 dark:text-white hover:text-white border-stone-200/90 dark:border-zinc-700 hover:border-transparent'
      }`}
    >
      {hasCustomization ? (
        <SlidersHorizontal className="w-4 h-4 stroke-[2.2]" />
      ) : (
        <Plus className="w-4 h-4 stroke-[2.6]" />
      )}
    </button>
  );

  const imageVisual = product.image_url ? (
    <Image
      src={product.image_url}
      alt={product.name}
      fill
      sizes={viewMode === 'list' ? '96px' : '(max-width: 640px) 46vw, (max-width: 1024px) 30vw, 240px'}
      quality={72}
      priority={priority}
      className="object-cover group-hover:scale-105 transition-transform duration-500 ease-out"
    />
  ) : isBeverage ? (
    <div className="w-full h-full flex flex-col items-center justify-center p-2 bg-gradient-to-br from-sky-500/10 via-stone-50 to-indigo-500/10 dark:from-sky-950/20 dark:via-zinc-900 dark:to-indigo-950/30 text-sky-700 dark:text-sky-300">
      <GlassWater className="w-6 h-6 text-sky-600 dark:text-sky-400 stroke-[1.75]" />
    </div>
  ) : (
    <div className="w-full h-full flex flex-col items-center justify-center p-2 bg-gradient-to-br from-amber-500/10 via-stone-50 to-orange-500/10 dark:from-amber-950/20 dark:via-zinc-900 dark:to-orange-950/30 text-amber-800 dark:text-amber-300">
      <UtensilsCrossed className="w-6 h-6 text-amber-600 dark:text-amber-400 stroke-[1.75]" />
    </div>
  );

  return (
    <>
      {viewMode === 'list' ? (
        <div
          onClick={handleCardClick}
          className={`group rounded-2xl border p-3 flex items-center gap-3.5 transition-all duration-200 relative text-left select-none ${
            isOutOfStock
              ? 'bg-stone-50/80 dark:bg-zinc-900/40 border-stone-200/50 dark:border-zinc-800/40 opacity-60 grayscale-[35%] cursor-not-allowed'
              : 'bg-white dark:bg-[#15110e] border-stone-200/80 dark:border-zinc-800/80 hover:border-[var(--tenant-primary)]/40 shadow-2xs hover:shadow-md cursor-pointer'
          }`}
        >
          {/* Miniatura cuadrada izquierda */}
          <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl bg-stone-100 dark:bg-zinc-900 border border-stone-200/60 dark:border-zinc-800 shrink-0 relative overflow-hidden">
            {imageVisual}
            {isOutOfStock ? (
              <span className="absolute top-1.5 left-1.5 text-[9px] font-black px-1.5 py-0.5 rounded-full bg-rose-500 text-white">
                Agotado
              </span>
            ) : isLowStock ? (
              <span className="absolute top-1.5 left-1.5 text-[9px] font-extrabold px-1.5 py-0.5 rounded-full bg-amber-500 text-white">
                {stock} uds
              </span>
            ) : null}
          </div>

          {/* Info central limpia */}
          <div className="flex-1 min-w-0 space-y-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              {hasCustomization && !isOutOfStock && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-stone-100 dark:bg-zinc-800 text-stone-700 dark:text-zinc-300">
                  Opciones
                </span>
              )}
              {product.category_name && (
                <span className="text-[10px] font-semibold text-stone-400 dark:text-zinc-500 truncate">
                  {product.category_name}
                </span>
              )}
            </div>
            <h3 className="text-sm font-bold text-stone-900 dark:text-white group-hover:tenant-primary-text line-clamp-2 leading-snug transition-colors">
              {product.name}
            </h3>
            <div className="flex items-baseline gap-2 flex-wrap pt-0.5">
              <span
                className="text-base font-black font-mono tracking-tight"
                style={{ color: 'var(--tenant-primary, #dc2626)' }}
              >
                {hasCustomization ? 'Desde ' : ''}
                {currencySymbol}{price.toFixed(2)}
              </span>
              {priceBs !== null && (
                <span className="text-[11px] font-mono font-semibold text-stone-500 dark:text-zinc-400">
                  {secondarySymbol} {priceBs.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              )}
            </div>
          </div>

          {/* Acciones derecha: Favorito + Mini Stepper */}
          <div className="flex flex-col items-end justify-between self-stretch shrink-0 gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleFavoriteProduct(product.id);
              }}
              className={`min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded-full flex items-center justify-center transition cursor-pointer active:scale-90 ${
                favorited
                  ? 'bg-rose-500/15 text-rose-500'
                  : 'text-stone-400 dark:text-zinc-500 hover:text-rose-500 hover:bg-stone-100 dark:hover:bg-zinc-800'
              }`}
              aria-label={favorited ? 'Quitar de favoritos' : 'Añadir a favoritos'}
            >
              <Heart className={`w-4 h-4 ${favorited ? 'fill-rose-500 text-rose-500' : ''}`} />
            </button>
            {quickActionControl}
          </div>
        </div>
      ) : (
        <div
          onClick={handleCardClick}
          className={`group rounded-2xl sm:rounded-3xl border p-2.5 sm:p-3 flex flex-col transition-all duration-200 relative text-left select-none ${
            isOutOfStock
              ? 'bg-stone-50/80 dark:bg-zinc-900/40 border-stone-200/50 dark:border-zinc-800/40 opacity-60 grayscale-[35%] cursor-not-allowed'
              : 'bg-white dark:bg-[#15110e] border-stone-200/80 dark:border-zinc-800/80 hover:border-[var(--tenant-primary)]/40 shadow-2xs hover:shadow-lg hover:-translate-y-0.5 cursor-pointer'
          }`}
        >
          {/* Imagen protagonista con botón + / Mini Stepper flotante (Img 2 After) */}
          <div className="aspect-square w-full rounded-xl sm:rounded-2xl bg-stone-100/90 dark:bg-zinc-900 flex items-center justify-center mb-2.5 relative overflow-hidden">
            {imageVisual}

            {/* Badge de stock (solo si está agotado o queda poco stock) */}
            {isOutOfStock ? (
              <span className="absolute top-2 left-2 text-[10px] font-black px-2.5 py-0.5 rounded-full bg-rose-500 text-white shadow-xs">
                Agotado
              </span>
            ) : isLowStock ? (
              <span className="absolute top-2 left-2 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-500 text-white shadow-xs">
                Últimas {stock}
              </span>
            ) : null}

            {/* Indicador compacto de personalización */}
            {hasCustomization && !isOutOfStock && (
              <span className="absolute bottom-2 left-2 text-[10px] font-bold px-2 py-0.5 rounded-full bg-stone-900/80 text-white backdrop-blur-md shadow-xs">
                Opciones
              </span>
            )}

            {/* Botón Favorito (esquina superior derecha) */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleFavoriteProduct(product.id);
              }}
              className={`absolute top-2 right-2 z-10 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded-full flex items-center justify-center transition-all cursor-pointer backdrop-blur-md shadow-xs active:scale-90 ${
                favorited
                  ? 'bg-rose-500/15 border border-rose-500/40 text-rose-500'
                  : 'bg-white/85 dark:bg-zinc-900/80 hover:bg-white border border-stone-200/60 dark:border-zinc-700/60 text-stone-500 dark:text-zinc-400 hover:text-rose-500'
              }`}
              aria-label={favorited ? 'Quitar de favoritos' : 'Añadir a favoritos'}
            >
              <Heart
                className={`w-4 h-4 transition-transform ${
                  favorited ? 'fill-rose-500 text-rose-500 scale-110' : ''
                }`}
              />
            </button>

            {/* Botón circular + / Mini Stepper - 1 + flotante (esquina inferior derecha) */}
            {quickActionControl && (
              <div className="absolute bottom-2 right-2 z-10">
                {quickActionControl}
              </div>
            )}
          </div>

          {/* Info minimalista debajo de la foto (sin SKU ni botón pesado) */}
          <div className="px-0.5 space-y-1 flex-1 flex flex-col justify-between">
            <h3 className="text-xs sm:text-sm font-bold text-stone-900 dark:text-white group-hover:tenant-primary-text line-clamp-2 leading-snug transition-colors">
              {product.name}
            </h3>

            <div className="pt-0.5">
              <div className="flex items-baseline gap-1 font-mono">
                {hasCustomization && (
                  <span className="text-[10px] font-semibold text-stone-500 dark:text-zinc-400 font-sans">
                    Desde
                  </span>
                )}
                <span
                  className="text-sm sm:text-base font-black tracking-tight"
                  style={{ color: 'var(--tenant-primary, #dc2626)' }}
                >
                  {currencySymbol}{price.toFixed(2)}
                </span>
              </div>
              {priceBs !== null && (
                <p className="text-[11px] font-mono font-medium text-stone-500 dark:text-zinc-400 leading-tight">
                  {secondarySymbol} {priceBs.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Rápido de Detalle y Cantidad */}
      <ModalPortal
        isOpen={isModalOpen && !isOutOfStock}
        onClose={() => setIsModalOpen(false)}
        backdropClassName="bg-black/60 backdrop-blur-xs"
        containerClassName="p-4 items-center"
      >
        <div 
          onClick={(e) => e.stopPropagation()}
          className="bg-white dark:bg-[#121214] border border-stone-200 dark:border-zinc-800 rounded-3xl max-w-sm w-full p-5 space-y-4 shadow-2xl animate-in zoom-in-95 duration-200"
        >
          <div className="flex items-center justify-between pb-2 border-b border-stone-100 dark:border-zinc-800">
            <span className="text-xs font-bold text-stone-500 uppercase tracking-wider">
              {product.category_name || 'Producto'}
            </span>
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              aria-label="Cerrar detalle del producto"
              className="min-w-11 min-h-11 sm:min-w-7 sm:min-h-7 sm:w-7 sm:h-7 rounded-full bg-stone-100 dark:bg-zinc-800 text-stone-500 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="relative aspect-square w-full rounded-2xl bg-stone-50 dark:bg-zinc-900 border border-stone-100 dark:border-zinc-800 flex items-center justify-center overflow-hidden">
            {product.image_url ? (
              <Image
                src={product.image_url}
                alt={product.name}
                fill
                sizes="(max-width: 640px) 90vw, 384px"
                quality={80}
                className="object-contain p-4"
              />
            ) : (
              <Package className="w-16 h-16 text-stone-300 dark:text-zinc-600" />
            )}
          </div>

          <div className="space-y-1.5">
            <h4 className="font-extrabold text-base text-stone-900 dark:text-white leading-snug">
              {product.name}
            </h4>

            {inCartCount > 0 && (
              <p className="text-[11px] font-mono font-bold text-amber-600 dark:text-amber-400">
                Ya tienes {inCartCount} de {stock} uds en el carrito
              </p>
            )}

            {product.description && (
              <div className="pt-2 border-t border-stone-100 dark:border-zinc-800/80 max-h-44 overflow-y-auto overscroll-contain pr-1">
                <FormattedDescription description={product.description} />
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-1">
            <div>
              <p className="text-lg font-black font-mono tenant-primary-text">
                {currencySymbol}{price.toFixed(2)}
              </p>
              {priceBs !== null && (
                <p className="text-xs font-mono font-bold text-stone-500">
                  {secondarySymbol} {priceBs.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              )}
            </div>

            {/* Stepper de cantidad acotado al stock disponible */}
            <div className="flex items-center gap-2 border border-stone-200 dark:border-zinc-800 rounded-xl p-1 bg-stone-50 dark:bg-zinc-900 font-mono">
              <button
                type="button"
                onClick={() => setModalQuantity((q) => Math.max(1, q - 1))}
                disabled={modalQuantity <= 1}
                aria-label="Disminuir cantidad"
                className="min-w-11 min-h-11 sm:min-w-7 sm:min-h-7 sm:w-7 sm:h-7 rounded-lg bg-white dark:bg-zinc-800 text-stone-700 dark:text-zinc-200 font-bold text-sm flex items-center justify-center shadow-2xs cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="w-8 text-center font-extrabold text-sm text-stone-900 dark:text-white">
                {modalQuantity}
              </span>
              <button
                type="button"
                onClick={() => setModalQuantity((q) => Math.min(availableToAdd, q + 1))}
                disabled={modalQuantity >= availableToAdd || availableToAdd <= 0}
                aria-label="Aumentar cantidad"
                className="min-w-11 min-h-11 sm:min-w-7 sm:min-h-7 sm:w-7 sm:h-7 rounded-lg bg-white dark:bg-zinc-800 text-stone-700 dark:text-zinc-200 font-bold text-sm flex items-center justify-center shadow-2xs cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {availableToAdd <= 0 ? (
            <button
              type="button"
              disabled
              className="w-full min-h-11 py-3 rounded-xl bg-stone-100 dark:bg-zinc-800 text-stone-400 dark:text-zinc-500 font-extrabold text-xs cursor-not-allowed text-center select-none"
            >
              Tope de Stock en Carrito ({stock} uds)
            </button>
          ) : (
            <button
              type="button"
              onClick={handleModalAdd}
              className="w-full min-h-11 py-3 rounded-xl tenant-primary-bg text-white font-extrabold text-sm shadow-md hover:brightness-105 active:scale-[0.99] transition cursor-pointer flex items-center justify-center gap-2"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>
                Agregar al Carrito · {currencySymbol}{(price * modalQuantity).toFixed(2)}
              </span>
            </button>
          )}
        </div>
      </ModalPortal>

      {/* Modal Gastronómico Avanzado para Restaurantes (Tamaños, Proteína y Extras) */}
      {hasCustomization && (
        <FoodProductCustomizerModal
          product={product}
          isOpen={isCustomizerOpen}
          onClose={() => setIsCustomizerOpen(false)}
          onConfirm={handleCustomizerConfirm}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          exchangeRate={exchangeRate}
        />
      )}
    </>
  );
}

export const ProductCard = memo(ProductCardComponent);
