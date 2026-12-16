'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Package,
  X,
  Image as ImageIcon,
  Loader2,
  UploadCloud,
  AlertTriangle,
  Barcode as BarcodeIcon,
  Check,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ModalPortal } from '@/components/ui/modal-portal';
import { CategoryCombobox } from '@/components/admin/category-combobox';
import { FoodServiceProductSection } from '@/components/admin/food-service-product-section';
import { uploadTenantMedia } from '@/lib/media-client';
import type {
  AdminVariantItem,
  BranchStoreItem,
  FoodServiceInventoryData,
  Product,
  ProductVariantRecord,
  StockControlMode,
} from './inventory-types';

interface InventoryProductFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingProduct: Product | null;
  initialSku: string;
  slug: string;
  stores: BranchStoreItem[];
  selectedStoreId: string;
  primaryCurrency: string;
  currencySymbol: string;
  foodServiceData: FoodServiceInventoryData;
  onSaved: () => void;
}

function buildInitialVariants(prod: Product | null): AdminVariantItem[] {
  if (!prod?.variants || prod.variants.length === 0) return [];
  const priceNum =
    typeof prod.price_usd === 'number' ? prod.price_usd : parseFloat(prod.price_usd || '0');

  return prod.variants.map((v: ProductVariantRecord) => {
    const adj =
      typeof v.price_adjustment_primary === 'number'
        ? v.price_adjustment_primary
        : parseFloat(String(v.price_adjustment_primary || '0'));
    const attrs = (v.attributes || {}) as Record<string, unknown>;
    return {
      id: v.id,
      name: v.name,
      size: typeof attrs.size === 'string' ? attrs.size : '',
      protein: typeof attrs.protein === 'string' ? attrs.protein : '',
      price: (priceNum + adj).toFixed(2),
      stock: String(v.current_stock ?? 0),
      is_default: Boolean(attrs.is_default),
    };
  });
}

function resolveInitialStockMode(
  prod: Product | null,
  foodServiceData: FoodServiceInventoryData
): StockControlMode {
  const firstAttr = (prod?.variants?.[0]?.attributes || {}) as Record<string, unknown>;
  const mode = firstAttr.stock_control_mode ?? foodServiceData.config?.stock_control_mode;
  if (mode === 'UNLIMITED' || mode === 'RAW_MATERIAL') return mode;
  return 'SIMPLE';
}

export function InventoryProductFormModal({
  isOpen,
  onClose,
  editingProduct,
  initialSku,
  slug,
  stores,
  selectedStoreId,
  primaryCurrency,
  currencySymbol,
  foodServiceData,
  onSaved,
}: InventoryProductFormModalProps) {
  const initialPriceNum = editingProduct
    ? typeof editingProduct.price_usd === 'number'
      ? editingProduct.price_usd
      : parseFloat(editingProduct.price_usd || '0')
    : null;

  const initialName = editingProduct?.name || '';
  const initialCategoryId = editingProduct?.category_id || '';
  const initialPriceStr = initialPriceNum !== null ? initialPriceNum.toFixed(2) : '';
  const initialCostStr = editingProduct?.cost_price ? String(editingProduct.cost_price) : '';
  const initialStockStr = editingProduct ? String(editingProduct.current_stock ?? 0) : '20';
  const initialMinAlertStr = editingProduct ? String(editingProduct.min_stock_alert ?? 5) : '5';
  const initialSkuVal = editingProduct ? editingProduct.sku || '' : initialSku;
  const initialBarcodeVal = editingProduct?.barcode || '';
  const initialDescriptionVal = editingProduct?.description || '';
  const initialIsTaxExempt = Boolean(editingProduct?.is_tax_exempt);
  const initialImageUrlVal = editingProduct?.image_url || '';
  const initialPriceOverrideStr =
    editingProduct &&
    editingProduct.price_override !== null &&
    editingProduct.price_override !== undefined
      ? Number(editingProduct.price_override).toFixed(2)
      : '';
  const initialStoreIsAvailable = editingProduct ? editingProduct.store_is_available !== false : true;
  const initialDishMode = Boolean(editingProduct?.variants && editingProduct.variants.length > 0);
  const initialStockMode = resolveInitialStockMode(editingProduct, foodServiceData);
  const initialVariants = useMemo(() => buildInitialVariants(editingProduct), [editingProduct]);
  const initialVariantsJson = useMemo(() => JSON.stringify(initialVariants), [initialVariants]);
  const initialModifiersJson = useMemo(
    () => JSON.stringify(editingProduct?.modifier_group_ids || []),
    [editingProduct]
  );

  const [formName, setFormName] = useState(initialName);
  const [formCategoryId, setFormCategoryId] = useState(initialCategoryId);
  const [formPriceUsd, setFormPriceUsd] = useState(initialPriceStr);
  const [formCostPrice, setFormCostPrice] = useState(initialCostStr);
  const [formCurrentStock, setFormCurrentStock] = useState(initialStockStr);
  const [formMinStockAlert, setFormMinStockAlert] = useState(initialMinAlertStr);
  const [formSku, setFormSku] = useState(initialSkuVal);
  const [formBarcode, setFormBarcode] = useState(initialBarcodeVal);
  const [formDescription, setFormDescription] = useState(initialDescriptionVal);
  const [formIsTaxExempt, setFormIsTaxExempt] = useState(initialIsTaxExempt);
  const [formImageUrl, setFormImageUrl] = useState(initialImageUrlVal);
  const [formPriceOverride, setFormPriceOverride] = useState(initialPriceOverrideStr);
  const [formStoreIsAvailable, setFormStoreIsAvailable] = useState(initialStoreIsAvailable);
  const [isDishMode, setIsDishMode] = useState(initialDishMode);
  const [formStockControlMode, setFormStockControlMode] = useState<StockControlMode>(initialStockMode);
  const [formVariants, setFormVariants] = useState<AdminVariantItem[]>(initialVariants);
  const [formModifierGroupIds, setFormModifierGroupIds] = useState<string[]>(
    editingProduct?.modifier_group_ids || []
  );
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isSavingProduct, setIsSavingProduct] = useState(false);

  const isDirty =
    !isSavingProduct &&
    (formName !== initialName ||
      formCategoryId !== initialCategoryId ||
      formPriceUsd !== initialPriceStr ||
      formCostPrice !== initialCostStr ||
      formCurrentStock !== initialStockStr ||
      formMinStockAlert !== initialMinAlertStr ||
      formSku !== initialSkuVal ||
      formBarcode !== initialBarcodeVal ||
      formDescription !== initialDescriptionVal ||
      formIsTaxExempt !== initialIsTaxExempt ||
      formImageUrl !== initialImageUrlVal ||
      formPriceOverride !== initialPriceOverrideStr ||
      formStoreIsAvailable !== initialStoreIsAvailable ||
      isDishMode !== initialDishMode ||
      formStockControlMode !== initialStockMode ||
      JSON.stringify(formModifierGroupIds) !== initialModifiersJson ||
      JSON.stringify(formVariants) !== initialVariantsJson);

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsUploadingImage(true);
      const res = await uploadTenantMedia(file, slug, 'products');
      setFormImageUrl(res.url);
      toast.success('Fotografía comprimida en WebP y cargada con éxito');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al subir la imagen';
      toast.error(msg);
    } finally {
      setIsUploadingImage(false);
    }
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = formName.trim();
    if (!trimmedName) {
      toast.error('El nombre del producto es obligatorio');
      return;
    }

    let price = parseFloat(formPriceUsd.replace(',', '.'));
    let stock = parseInt(formCurrentStock, 10);

    if (isDishMode) {
      if (formVariants.length === 0) {
        toast.error('Agrega al menos una variante (ej: Pequeño o Grande) con su precio');
        return;
      }
      for (const v of formVariants) {
        const vPrice = parseFloat(v.price.replace(',', '.'));
        if (isNaN(vPrice) || vPrice <= 0) {
          toast.error(`Ingresa un precio válido para la variante "${v.name || 'Sin nombre'}"`);
          return;
        }
      }
      price = Math.min(...formVariants.map((v) => parseFloat(v.price.replace(',', '.'))));
      stock =
        formStockControlMode === 'SIMPLE'
          ? formVariants.reduce((sum, v) => sum + (parseInt(v.stock, 10) || 0), 0)
          : 500;
    } else {
      if (isNaN(price) || price < 0) {
        toast.error(`Ingresa un precio válido en ${primaryCurrency}`);
        return;
      }
      if (isNaN(stock) || stock < 0) {
        toast.error('Ingresa un stock válido');
        return;
      }
    }

    try {
      setIsSavingProduct(true);
      const cost = formCostPrice ? parseFloat(formCostPrice.replace(',', '.')) : null;
      const minStock = parseFloat(formMinStockAlert) || 5;

      const payload: Record<string, unknown> = {
        name: trimmedName,
        category_id: formCategoryId || null,
        price_primary: price,
        price_usd: price,
        cost_price: isNaN(cost as number) ? null : cost,
        current_stock: stock,
        min_stock_alert: minStock,
        sku: formSku.trim() || null,
        barcode: formBarcode.trim() || null,
        description: formDescription.trim() || null,
        is_tax_exempt: formIsTaxExempt,
        image_url: formImageUrl || null,
        store_id: selectedStoreId || null,
      };

      if (editingProduct && stores.length > 1 && selectedStoreId) {
        const parsedOverride = formPriceOverride.trim()
          ? parseFloat(formPriceOverride.replace(',', '.'))
          : null;
        payload.price_override =
          parsedOverride !== null && !isNaN(parsedOverride) ? parsedOverride : null;
        payload.store_is_available = formStoreIsAvailable;
      }

      if (isDishMode) {
        payload.is_dish = true;
        payload.stock_control_mode = formStockControlMode;
        payload.variants = formVariants.map((v, idx) => ({
          id: v.id,
          name: v.name.trim() || `Variante ${idx + 1}`,
          size: v.size?.trim() || undefined,
          protein: v.protein?.trim() || undefined,
          price: parseFloat(v.price.replace(',', '.')),
          stock: formStockControlMode === 'SIMPLE' ? parseInt(v.stock, 10) || 0 : 500,
          is_default: Boolean(v.is_default || idx === 0),
        }));
        payload.modifier_group_ids = formModifierGroupIds;
      }

      if (editingProduct) {
        const res = await fetch(`/api/admin/${slug}/products/${editingProduct.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error al actualizar producto');
        toast.success(`Producto "${trimmedName}" actualizado`);
      } else {
        const res = await fetch(`/api/admin/${slug}/products`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error al registrar producto');
        toast.success(`Producto "${trimmedName}" registrado con éxito`);
      }

      onClose();
      onSaved();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al guardar el producto';
      toast.error(msg);
    } finally {
      setIsSavingProduct(false);
    }
  }

  return (
    <ModalPortal
      isOpen={isOpen}
      onClose={() => !isSavingProduct && onClose()}
      isDirty={isDirty}
      ariaLabel={editingProduct ? 'Editar Producto' : 'Nuevo Producto'}
    >
      <div className="bg-white dark:bg-[#121214] border border-stone-200 dark:border-zinc-800 rounded-3xl max-w-xl w-full shadow-2xl flex flex-col max-h-[calc(100dvh-2rem)] overflow-hidden animate-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between p-5 sm:p-6 pb-3.5 border-b border-stone-200/80 dark:border-zinc-800 shrink-0 bg-white dark:bg-[#121214] z-10">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <Package className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold text-base text-stone-900 dark:text-white leading-tight">
                {editingProduct ? 'Editar Producto' : 'Nuevo Producto'}
              </h2>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Información, precios, categoría y disponibilidad en catálogo
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSavingProduct}
            aria-label="Cerrar formulario de producto"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full bg-stone-100 dark:bg-zinc-800 text-stone-500 hover:text-stone-900 dark:hover:text-white flex items-center justify-center cursor-pointer transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSaveProduct} className="flex flex-col flex-1 overflow-hidden min-h-0">
          <div className="p-5 sm:p-6 overflow-y-auto overscroll-contain space-y-4 flex-1">
            {/* Fotografía del Producto */}
            <div className="p-4 rounded-2xl bg-stone-50 dark:bg-zinc-900/60 border border-stone-200/80 dark:border-zinc-800 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-extrabold text-stone-800 dark:text-zinc-200">
                  Fotografía del Producto
                </label>
                <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200/60 dark:border-emerald-800/40">
                  Compresor WebP optimizado
                </span>
              </div>

              <div className="flex items-center gap-4">
                <div className="w-20 h-20 rounded-2xl bg-white dark:bg-zinc-800 border-2 border-dashed border-stone-300 dark:border-zinc-700 flex items-center justify-center overflow-hidden shrink-0 relative group">
                  {formImageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={formImageUrl} alt="Preview" className="w-full h-full object-cover" />
                  ) : (
                    <ImageIcon className="w-7 h-7 text-stone-400" />
                  )}
                </div>

                <div className="flex-1 space-y-1.5">
                  <label
                    htmlFor="prod_image_file"
                    className="inline-flex items-center gap-1.5 min-h-11 sm:min-h-0 px-3 py-2 rounded-xl bg-white dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 text-xs font-bold text-stone-700 dark:text-zinc-200 hover:bg-stone-50 cursor-pointer shadow-2xs transition"
                  >
                    {isUploadingImage ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                        <span>Optimizando WebP...</span>
                      </>
                    ) : (
                      <>
                        <UploadCloud className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Subir Fotografía</span>
                      </>
                    )}
                    <input
                      id="prod_image_file"
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleImageUpload}
                      disabled={isUploadingImage}
                    />
                  </label>
                  <p className="text-[11px] text-stone-400 dark:text-zinc-500">
                    Se comprime automáticamente en el navegador a formato WebP HD sin perder nitidez.
                  </p>
                </div>
              </div>
            </div>

            {foodServiceData.isActive && (
              <FoodServiceProductSection
                isDishMode={isDishMode}
                setIsDishMode={setIsDishMode}
                stockControlMode={formStockControlMode}
                setStockControlMode={setFormStockControlMode}
                variants={formVariants}
                setVariants={setFormVariants}
                selectedModifierGroupIds={formModifierGroupIds}
                setSelectedModifierGroupIds={setFormModifierGroupIds}
                modifierGroups={foodServiceData.modifierGroups}
                rawMaterials={foodServiceData.rawMaterials}
                currencySymbol={currencySymbol}
                primaryCurrency={primaryCurrency}
              />
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="prod_name" className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1">
                  {isDishMode ? 'Nombre del Platillo *' : 'Nombre del Producto *'}
                </label>
                <Input
                  id="prod_name"
                  required
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder={isDishMode ? 'Ej. Bowl Proteico, Pizza Margarita...' : 'Ej. Aceite de Oliva 1L'}
                  className="min-h-11 sm:min-h-0 sm:h-10 text-base sm:text-sm rounded-xl font-medium"
                  disabled={isSavingProduct}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold text-stone-700 dark:text-zinc-300">
                    Categoría *
                  </span>
                  <Link
                    href={`/t/${slug}/admin/categories`}
                    target="_blank"
                    className="min-h-11 sm:min-h-0 inline-flex items-center text-[11px] font-bold text-emerald-600 hover:underline"
                  >
                    + Nueva Categoría
                  </Link>
                </div>
                <CategoryCombobox
                  slug={slug}
                  value={formCategoryId}
                  onChange={(val) => setFormCategoryId(val || '')}
                  className="min-h-11 sm:min-h-0 sm:h-10 text-base sm:text-xs rounded-xl"
                  disabled={isSavingProduct}
                />
              </div>

              {!isDishMode && (
                <>
                  <div>
                    <label htmlFor="prod_price" className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1">
                      Precio {primaryCurrency} ({currencySymbol}) *
                    </label>
                    <div className="relative">
                      <span className="text-xs font-bold text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 font-mono">
                        {currencySymbol}
                      </span>
                      <Input
                        id="prod_price"
                        required
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min="0"
                        value={formPriceUsd}
                        onChange={(e) => setFormPriceUsd(e.target.value)}
                        placeholder="1.25"
                        className="pl-8 min-h-11 sm:min-h-0 sm:h-10 text-base sm:text-sm rounded-xl font-mono font-bold"
                        disabled={isSavingProduct}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor="prod_cost" className="text-xs font-bold text-stone-700 dark:text-zinc-300">
                        Costo {primaryCurrency} (opcional)
                      </label>
                      {(() => {
                        const cp = parseFloat(formPriceUsd.replace(',', '.')) || 0;
                        const cc = parseFloat(formCostPrice.replace(',', '.')) || 0;
                        if (cc > 0 && cp > 0) {
                          const prof = cp - cc;
                          const pct = ((prof / cc) * 100).toFixed(1);
                          return (
                            <span
                              className={cn(
                                'text-[10px] font-mono font-bold px-1.5 py-0.5 rounded',
                                prof >= 0
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200/60'
                                  : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 border border-rose-200/60'
                              )}
                            >
                              Margen: {prof >= 0 ? `+${pct}%` : `${pct}%`} ({currencySymbol}
                              {prof.toFixed(2)})
                            </span>
                          );
                        }
                        return null;
                      })()}
                    </div>
                    <div className="relative">
                      <span className="text-xs font-bold text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 font-mono">
                        {currencySymbol}
                      </span>
                      <Input
                        id="prod_cost"
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min="0"
                        value={formCostPrice}
                        onChange={(e) => setFormCostPrice(e.target.value)}
                        placeholder="0.85"
                        className="pl-8 min-h-11 sm:min-h-0 sm:h-10 text-base sm:text-sm rounded-xl font-mono font-medium"
                        disabled={isSavingProduct}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="prod_stock" className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1">
                      Stock en Tienda *
                    </label>
                    <div className="relative">
                      <Package className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <Input
                        id="prod_stock"
                        required
                        type="number"
                        inputMode="numeric"
                        min="0"
                        value={formCurrentStock}
                        onChange={(e) => setFormCurrentStock(e.target.value)}
                        placeholder="20"
                        className="pl-9 min-h-11 sm:min-h-0 sm:h-10 text-base sm:text-sm rounded-xl font-mono"
                        disabled={isSavingProduct}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="prod_min_stock" className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1">
                      Stock Mínimo (Alerta)
                    </label>
                    <div className="relative">
                      <AlertTriangle className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <Input
                        id="prod_min_stock"
                        type="number"
                        inputMode="numeric"
                        min="0"
                        value={formMinStockAlert}
                        onChange={(e) => setFormMinStockAlert(e.target.value)}
                        placeholder="5"
                        className="pl-9 min-h-11 sm:min-h-0 sm:h-10 text-base sm:text-sm rounded-xl font-mono"
                        disabled={isSavingProduct}
                      />
                    </div>
                  </div>

                  {editingProduct && stores.length > 1 && selectedStoreId && (
                    <div className="sm:col-span-2 p-3.5 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-800/40 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="prod_price_override" className="text-xs font-bold text-stone-700 dark:text-zinc-200 block mb-1">
                          Precio local en {stores.find((s) => s.id === selectedStoreId)?.name || 'esta sede'} (opcional)
                        </label>
                        <Input
                          id="prod_price_override"
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0"
                          value={formPriceOverride}
                          onChange={(e) => setFormPriceOverride(e.target.value)}
                          placeholder="Vacío = usar precio base"
                          className="min-h-11 sm:min-h-0 sm:h-9 text-base sm:text-xs rounded-xl font-mono"
                          disabled={isSavingProduct}
                        />
                      </div>
                      <label htmlFor="prod_store_available" className="flex items-center gap-2.5 self-end min-h-11 sm:min-h-0 sm:pb-2 cursor-pointer text-xs font-bold text-stone-700 dark:text-zinc-200">
                        <input
                          id="prod_store_available"
                          type="checkbox"
                          checked={formStoreIsAvailable}
                          onChange={(e) => setFormStoreIsAvailable(e.target.checked)}
                          disabled={isSavingProduct}
                          className="w-4 h-4 rounded border-stone-300 accent-emerald-600"
                        />
                        <span>Disponible en esta sede</span>
                      </label>
                    </div>
                  )}
                </>
              )}

              <div>
                <label htmlFor="prod_sku" className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1">
                  Código / SKU (opcional)
                </label>
                <Input
                  id="prod_sku"
                  type="text"
                  value={formSku}
                  onChange={(e) => setFormSku(e.target.value)}
                  placeholder="PROD-001"
                  className="min-h-11 sm:min-h-0 sm:h-10 text-base sm:text-xs rounded-xl font-mono"
                  disabled={isSavingProduct}
                />
              </div>

              <div>
                <label htmlFor="prod_barcode" className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1">
                  Código de Barra (opcional)
                </label>
                <div className="relative">
                  <BarcodeIcon className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    id="prod_barcode"
                    type="text"
                    inputMode="numeric"
                    value={formBarcode}
                    onChange={(e) => setFormBarcode(e.target.value)}
                    placeholder="7501011000012"
                    className="pl-9 min-h-11 sm:min-h-0 sm:h-10 text-base sm:text-xs rounded-xl font-mono"
                    disabled={isSavingProduct}
                  />
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="prod_description" className="text-xs font-bold text-stone-700 dark:text-zinc-300 block mb-1">
                Descripción breve (opcional)
              </label>
              <Input
                id="prod_description"
                type="text"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="Detalles sobre el producto, peso, presentación..."
                className="min-h-11 sm:min-h-0 sm:h-10 text-base sm:text-xs rounded-xl"
                disabled={isSavingProduct}
              />
            </div>

            <div className="p-3 rounded-xl bg-stone-50 dark:bg-zinc-900/60 border border-stone-200/80 dark:border-zinc-800 flex items-start gap-2.5">
              <input
                type="checkbox"
                id="prod_tax_exempt"
                checked={formIsTaxExempt}
                onChange={(e) => setFormIsTaxExempt(e.target.checked)}
                className="w-4 h-4 rounded border-stone-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer mt-0.5"
                disabled={isSavingProduct}
              />
              <label htmlFor="prod_tax_exempt" className="text-xs text-stone-700 dark:text-zinc-300 cursor-pointer">
                <span className="font-bold">Producto Exento de Impuestos</span>{' '}
                <span className="text-[10px] font-mono font-bold text-emerald-600 bg-emerald-50 px-1 py-0.2 rounded">
                  Tasa 0%
                </span>
                <span className="block text-[11px] text-stone-400 dark:text-zinc-500 mt-0.5">
                  Aplica tasa cero / exención fiscal según la configuración tributaria de la tienda.
                </span>
              </label>
            </div>
          </div>

          <div className="p-4 sm:p-5 pt-3 border-t border-stone-200/80 dark:border-zinc-800 flex items-center justify-end gap-2 bg-stone-50/80 dark:bg-zinc-900/80 shrink-0">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={isSavingProduct}
              className="min-h-11 sm:min-h-0 sm:h-10 text-xs px-4 rounded-xl cursor-pointer"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={isSavingProduct || !formName.trim() || (!isDishMode && !formPriceUsd)}
              className="min-h-11 sm:min-h-0 sm:h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-xs cursor-pointer flex items-center gap-1.5"
            >
              {isSavingProduct ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin mr-1" />
                  Guardando...
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>{editingProduct ? 'Guardar Cambios' : 'Crear Producto'}</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
