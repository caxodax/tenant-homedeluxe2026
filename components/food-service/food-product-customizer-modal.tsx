'use client';

import React, { useState, useMemo } from 'react';
import { X, Check, Plus, Minus, Utensils, ChefHat } from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getCurrencySymbol } from '@/lib/utils';

export interface ProductVariant {
  id: string;
  name: string;
  sku: string;
  attributes: {
    size?: string;
    size_label?: string;
    protein?: string;
    protein_label?: string;
    is_default?: boolean;
    [key: string]: unknown;
  };
  price_adjustment_primary: number | string;
  current_stock?: number | string;
}

export interface ModifierOption {
  product_id: string;
  name: string;
  price_primary: number | string;
}

export interface ModifierGroup {
  group_id: string;
  group_name: string;
  min_select: number;
  max_select: number;
  required: boolean;
  options: ModifierOption[];
}

export interface CustomizableProduct {
  id: string;
  name: string;
  slug?: string;
  description?: string;
  price_usd: number | string;
  price_primary?: number | string;
  image_url?: string;
  variants?: ProductVariant[];
  modifier_groups?: ModifierGroup[];
}

export interface CustomizerResult {
  product_id: string;
  product_name: string;
  variant_id?: string;
  variant_name?: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  selected_modifiers: Array<{ id: string; name: string; price: number }>;
  prep_notes?: string;
}

interface FoodProductCustomizerModalProps {
  product: CustomizableProduct;
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (result: CustomizerResult) => void;
  primaryCurrency?: string;
  secondaryCurrency?: string | null;
  exchangeRate?: number | null;
}

export function FoodProductCustomizerModal(props: FoodProductCustomizerModalProps) {
  if (!props.isOpen) return null;
  return <FoodProductCustomizerModalInner key={props.product.id} {...props} />;
}

function FoodProductCustomizerModalInner({
  product,
  isOpen,
  onClose,
  onConfirm,
  primaryCurrency = 'USD',
  secondaryCurrency = null,
  exchangeRate,
}: FoodProductCustomizerModalProps) {
  const currencySymbol = getCurrencySymbol(primaryCurrency);
  const effectiveRate = Number(exchangeRate || 0);
  const hasSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency && effectiveRate > 0);
  const secondarySymbol = secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const basePrice = Number(product.price_usd || product.price_primary || 0);

  const variants = useMemo(() => product.variants || [], [product.variants]);
  const modifierGroups = useMemo(() => product.modifier_groups || [], [product.modifier_groups]);

  // 1. Detectar si las variantes forman una matriz 2D (Tamaño + Proteína)
  const realSizes = useMemo(() => {
    const map = new Map<string, { key: string; label: string; isDefault: boolean }>();
    variants.forEach((v) => {
      const sizeVal = (v.attributes?.size as string | undefined)?.trim();
      if (sizeVal) {
        const key = sizeVal;
        const label = (v.attributes?.size_label as string | undefined)?.trim() || key;
        if (!map.has(key)) {
          map.set(key, { key, label, isDefault: Boolean(v.attributes?.is_default) });
        }
      }
    });
    return Array.from(map.values());
  }, [variants]);

  const realProteins = useMemo(() => {
    const map = new Map<string, { key: string; label: string }>();
    variants.forEach((v) => {
      const proteinVal = (v.attributes?.protein as string | undefined)?.trim();
      if (proteinVal) {
        const key = proteinVal;
        const label = (v.attributes?.protein_label as string | undefined)?.trim() || key;
        if (!map.has(key)) {
          map.set(key, { key, label });
        }
      }
    });
    return Array.from(map.values());
  }, [variants]);

  const is2DMatrix = realSizes.length > 0 && realProteins.length > 0;

  // Selección de tamaño por defecto para matriz 2D
  const defaultSizeKey = useMemo(() => {
    const marked = realSizes.find((s) => s.isDefault);
    if (marked) return marked.key;
    return realSizes[0]?.key || '';
  }, [realSizes]);

  const defaultProteinKey = useMemo(() => {
    return realProteins[0]?.key || '';
  }, [realProteins]);

  // Selección por defecto para variantes 1D
  const defaultVariantId = useMemo(() => {
    if (variants.length === 0) return '';
    const marked = variants.find((v) => Boolean(v.attributes?.is_default));
    return marked ? marked.id : variants[0].id;
  }, [variants]);

  const [selectedSize, setSelectedSize] = useState<string>(defaultSizeKey);
  const [selectedProtein, setSelectedProtein] = useState<string>(defaultProteinKey);
  const [selectedVariantId, setSelectedVariantId] = useState<string>(defaultVariantId);
  const [selectedModifiers, setSelectedModifiers] = useState<Record<string, ModifierOption>>({});
  const [prepNotes, setPrepNotes] = useState<string>('');
  const [quantity, setQuantity] = useState<number>(1);

  // Encontrar la variante activa seleccionada
  const activeVariant = useMemo(() => {
    if (variants.length === 0) return null;
    if (is2DMatrix) {
      return (
        variants.find(
          (v) =>
            ((v.attributes?.size as string | undefined)?.trim() || '') === selectedSize &&
            (!selectedProtein || ((v.attributes?.protein as string | undefined)?.trim() || '') === selectedProtein)
        ) || variants[0]
      );
    }
    // 1D: buscar por ID
    return variants.find((v) => v.id === selectedVariantId) || variants[0];
  }, [variants, is2DMatrix, selectedSize, selectedProtein, selectedVariantId]);

  // Calcular precio de cada proteína dado el tamaño actualmente seleccionado (para 2D)
  const getProteinPrice = (proteinKey: string) => {
    const match = variants.find(
      (v) =>
        ((v.attributes?.size as string | undefined)?.trim() || '') === selectedSize &&
        ((v.attributes?.protein as string | undefined)?.trim() || '') === proteinKey
    );
    if (match) {
      return basePrice + Number(match.price_adjustment_primary || 0);
    }
    return basePrice;
  };

  // Precio unitario final = Variante base seleccionada + Adicionales seleccionados
  const unitPrice = useMemo(() => {
    const variantAdj = activeVariant ? Number(activeVariant.price_adjustment_primary || 0) : 0;
    const modsTotal = Object.values(selectedModifiers).reduce(
      (sum, m) => sum + Number(m.price_primary || 0),
      0
    );
    return Math.round((basePrice + variantAdj + modsTotal) * 100) / 100;
  }, [basePrice, activeVariant, selectedModifiers]);

  const totalPrice = Math.round(unitPrice * quantity * 100) / 100;
  const totalSecondary = hasSecondary ? (totalPrice * effectiveRate).toFixed(2) : null;

  const toggleModifier = (group: ModifierGroup, option: ModifierOption) => {
    setSelectedModifiers((prev) => {
      const next = { ...prev };
      if (next[option.product_id]) {
        delete next[option.product_id];
      } else {
        // Si max_select === 1 (ej. Tipo de Pan o Proteína), desmarcar otras del mismo grupo
        if (group.max_select === 1) {
          group.options.forEach((opt) => {
            delete next[opt.product_id];
          });
          next[option.product_id] = option;
        } else {
          // Contar cuántos modificadores de este grupo ya están seleccionados
          const currentCountInGroup = group.options.filter(
            (opt) => Boolean(prev[opt.product_id])
          ).length;
          if (group.max_select > 0 && currentCountInGroup >= group.max_select) {
            // Ya alcanzó el límite máximo (ej. 3 contornos); no permitir agregar más
            return prev;
          }
          next[option.product_id] = option;
        }
      }
      return next;
    });
  };

  // Grupos obligatorios que aún no cumplen con el mínimo requerido
  const pendingRequiredGroups = useMemo(() => {
    return modifierGroups.filter((g) => {
      if (!g.required) return false;
      const count = g.options.filter((opt) => Boolean(selectedModifiers[opt.product_id])).length;
      return count < (g.min_select || 1);
    });
  }, [modifierGroups, selectedModifiers]);

  const canSubmit = pendingRequiredGroups.length === 0;

  const handleAdd = () => {
    if (!canSubmit) return;
    const modifierList = Object.values(selectedModifiers).map((m) => ({
      id: m.product_id,
      name: m.name,
      price: Number(m.price_primary || 0),
    }));

    onConfirm({
      product_id: product.id,
      product_name: product.name,
      variant_id: activeVariant?.id,
      variant_name: activeVariant?.name,
      quantity,
      unit_price: unitPrice,
      total_price: totalPrice,
      selected_modifiers: modifierList,
      prep_notes: prepNotes.trim() || undefined,
    });
    onClose();
  };

  // Título contextual para variantes 1D configurado en attributes si existe
  const singleVariantTitle =
    (variants[0]?.attributes?.option_group_label as string | undefined)?.trim() || 'Escoge tu Opción';

  return (
    <ModalPortal
      isOpen={isOpen}
      onClose={onClose}
      mobileSheet
      ariaLabel={`Personalizar ${product.name}`}
    >
      <div className="relative w-full sm:max-w-xl bg-white dark:bg-[#121214] sm:rounded-3xl rounded-t-3xl rounded-b-none border border-slate-200 dark:border-zinc-800 shadow-2xl flex flex-col max-h-[90dvh] max-sm:!pb-0 overflow-hidden">
        {/* Header */}
        <div className="relative px-6 pt-6 pb-4 pr-16 border-b border-slate-100 dark:border-zinc-800/80 shrink-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar personalizador"
            className="absolute top-4 right-4 w-11 h-11 sm:w-9 sm:h-9 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-white flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-orange-500/10 text-orange-600 dark:text-orange-400">
              Personalizar Producto
            </span>
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white mt-1">
            {product.name}
          </h2>
          {product.description && (
            <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 mt-1 line-clamp-2">
              {product.description}
            </p>
          )}
        </div>

        {/* Cuerpo Scrolleable */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Matriz 2D (Tamaño x Proteína) */}
          {is2DMatrix && (
            <>
              {/* 1. Selector de Tamaño (Porción) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                    <Utensils className="w-3.5 h-3.5 text-orange-500" />
                    1. Tamaño de la Porción
                  </label>
                  <span className="text-[11px] font-medium text-slate-400">Requerido</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {realSizes.map((s) => {
                    const isSelected = selectedSize === s.key;
                    return (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => setSelectedSize(s.key)}
                        className={`relative p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                          isSelected
                            ? 'border-orange-500 bg-orange-50/50 dark:bg-orange-950/20 shadow-xs ring-2 ring-orange-500/20'
                            : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-center justify-between w-full">
                          <span className="font-bold text-sm text-slate-900 dark:text-white">
                            {s.label}
                          </span>
                          <div
                            className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                              isSelected
                                ? 'border-orange-500 bg-orange-500 text-white'
                                : 'border-slate-300 dark:border-zinc-700'
                            }`}
                          >
                            {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
                          {s.isDefault ? 'Opción sugerida' : 'Tamaño disponible'}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Selector de Proteína con precio final calculado según el tamaño */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                    <ChefHat className="w-3.5 h-3.5 text-orange-500" />
                    2. Escoge tu Proteína
                  </label>
                  <span className="text-[11px] font-medium text-slate-400">Precio según tamaño</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {realProteins.map((p) => {
                    const isSelected = selectedProtein === p.key;
                    const finalPrice = getProteinPrice(p.key);
                    return (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => setSelectedProtein(p.key)}
                        className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                          isSelected
                            ? 'border-orange-500 bg-orange-50/50 dark:bg-orange-950/20 shadow-xs ring-2 ring-orange-500/20'
                            : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-xs text-slate-900 dark:text-white">
                            {p.label}
                          </span>
                          <div
                            className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center ${
                              isSelected
                                ? 'border-orange-500 bg-orange-500 text-white'
                                : 'border-slate-300 dark:border-zinc-700'
                            }`}
                          >
                            {isSelected && <Check className="w-2 h-2 stroke-[3]" />}
                          </div>
                        </div>
                        <p className="font-mono font-bold text-sm text-slate-900 dark:text-white mt-1.5">
                          {currencySymbol}{finalPrice.toFixed(2)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* Variantes 1D configuradas en el producto */}
          {!is2DMatrix && variants.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                  <Utensils className="w-3.5 h-3.5 text-orange-500" />
                  {singleVariantTitle}
                </label>
                <span className="text-[11px] font-medium text-slate-400">Requerido</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {variants.map((v) => {
                  const isSelected = activeVariant?.id === v.id;
                  const finalVariantPrice = basePrice + Number(v.price_adjustment_primary || 0);
                  const isDefault = Boolean(v.attributes?.is_default);

                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setSelectedVariantId(v.id)}
                      className={`relative p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                        isSelected
                          ? 'border-orange-500 bg-orange-50/50 dark:bg-orange-950/20 shadow-xs ring-2 ring-orange-500/20'
                          : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className="font-bold text-sm text-slate-900 dark:text-white">
                          {v.name}
                        </span>
                        <div
                          className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ml-2 ${
                            isSelected
                              ? 'border-orange-500 bg-orange-500 text-white'
                              : 'border-slate-300 dark:border-zinc-700'
                          }`}
                        >
                          {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                        </div>
                      </div>

                      <div className="flex items-baseline justify-between mt-3 pt-2 border-t border-slate-100 dark:border-zinc-800/60">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                          {isDefault ? 'Opción sugerida' : 'Opción especial'}
                        </span>
                        <span className="font-mono font-black text-sm text-slate-900 dark:text-white">
                          {currencySymbol}{finalVariantPrice.toFixed(2)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Modificadores y Extras configurados en BD */}
          {modifierGroups.map((group) => {
            const currentCount = group.options.filter((opt) => Boolean(selectedModifiers[opt.product_id])).length;
            const isGroupMaxReached = group.max_select > 0 && currentCount >= group.max_select;

            return (
              <div key={group.group_id} className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-zinc-200">
                      {group.group_name}
                    </label>
                    {group.required && (
                      <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/20">
                        Obligatorio
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                    {group.max_select === 1 ? (
                      group.required ? 'Elige 1' : 'Opcional (máx 1)'
                    ) : group.min_select === group.max_select ? (
                      <>
                        Elige {group.max_select}{' '}
                        <span className={`font-mono font-bold ${currentCount === group.max_select ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}`}>
                          ({currentCount}/{group.max_select})
                        </span>
                      </>
                    ) : (
                      <>
                        {group.required ? `Mínimo ${group.min_select}` : `Opcional (máx ${group.max_select})`}{' '}
                        <span className="font-mono">({currentCount}/{group.max_select})</span>
                      </>
                    )}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {group.options.map((opt) => {
                    const isSelected = Boolean(selectedModifiers[opt.product_id]);
                    const isBlocked = !isSelected && group.max_select > 1 && isGroupMaxReached;
                    const price = Number(opt.price_primary || 0);

                    return (
                      <button
                        key={opt.product_id}
                        type="button"
                        disabled={isBlocked}
                        onClick={() => toggleModifier(group, opt)}
                        className={`w-full p-3 rounded-xl border text-left transition flex items-center justify-between cursor-pointer ${
                          isSelected
                            ? 'border-orange-500 bg-orange-50/40 dark:bg-orange-950/20 ring-1 ring-orange-500/30'
                            : isBlocked
                            ? 'opacity-40 border-slate-200/50 dark:border-zinc-800/50 bg-slate-50/50 dark:bg-zinc-900/30 cursor-not-allowed'
                            : 'border-slate-200/80 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 bg-white dark:bg-zinc-900'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-4 h-4 rounded-md border flex items-center justify-center transition ${
                              isSelected
                                ? 'border-orange-500 bg-orange-500 text-white'
                                : 'border-slate-300 dark:border-zinc-700'
                            }`}
                          >
                            {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </div>
                          <span className="text-xs sm:text-sm font-medium text-slate-800 dark:text-zinc-200">
                            {opt.name}
                          </span>
                        </div>
                        {price > 0 && (
                          <span className="font-mono font-bold text-xs text-slate-700 dark:text-zinc-300">
                            +{currencySymbol}{price.toFixed(2)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Notas especiales de preparación */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300">
              Notas especiales
            </label>
            <input
              type="text"
              placeholder="Ej. Sin cebolla o instrucciones especiales..."
              value={prepNotes}
              onChange={(e) => setPrepNotes(e.target.value)}
              maxLength={140}
              className="w-full min-h-11 sm:min-h-0 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900 text-base sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
            />
          </div>
        </div>

        {/* Footer de Acción con Precio Dinámico */}
        <div className="px-6 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-4 border-t border-slate-100 dark:border-zinc-800/80 bg-slate-50/80 dark:bg-zinc-900/80 shrink-0 flex items-center justify-between gap-4">
          {/* Selector de cantidad */}
          <div className="flex items-center gap-1.5 bg-white dark:bg-zinc-800 p-1 rounded-xl border border-slate-200 dark:border-zinc-700 shrink-0">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              aria-label="Disminuir cantidad"
              className="w-11 h-11 sm:w-9 sm:h-9 rounded-lg bg-slate-100 dark:bg-zinc-700 text-slate-700 dark:text-zinc-200 flex items-center justify-center hover:bg-slate-200 transition cursor-pointer"
            >
              <Minus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
            <span className="w-8 text-center font-mono font-bold text-sm text-slate-900 dark:text-white">
              {quantity}
            </span>
            <button
              type="button"
              onClick={() => setQuantity((q) => q + 1)}
              aria-label="Aumentar cantidad"
              className="w-11 h-11 sm:w-9 sm:h-9 rounded-lg bg-slate-100 dark:bg-zinc-700 text-slate-700 dark:text-zinc-200 flex items-center justify-center hover:bg-slate-200 transition cursor-pointer"
            >
              <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          </div>

          {/* Botón de Agregar con Precio Final Neto */}
          <button
            type="button"
            disabled={!canSubmit}
            onClick={handleAdd}
            className={`flex-1 py-3 px-4 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-between transition cursor-pointer ${
              canSubmit
                ? 'shadow-lg shadow-orange-600/20'
                : 'bg-slate-200 dark:bg-zinc-800 text-slate-400 dark:text-zinc-500 cursor-not-allowed shadow-none'
            }`}
            style={
              canSubmit
                ? {
                    backgroundColor: 'var(--tenant-primary, #ea580c)',
                    color: 'var(--tenant-contrast, #ffffff)',
                  }
                : undefined
            }
          >
            <span>
              {!canSubmit
                ? `Falta: ${pendingRequiredGroups[0].group_name}`
                : 'Agregar al Pedido'}
            </span>
            <div className="text-right font-mono">
              <span>{currencySymbol}{totalPrice.toFixed(2)}</span>
              {totalSecondary && (
                <span className="block text-[10px] font-normal opacity-80">
                  {secondarySymbol} {totalSecondary}
                </span>
              )}
            </div>
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
