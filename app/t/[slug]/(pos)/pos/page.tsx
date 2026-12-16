'use client';

import { use, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { toast } from 'sonner';
import { usePosBrand } from '../components/pos-brand-provider';
import { removePosTicketItem } from '@/lib/pos/ticket-items';
import { TenantThemeInjector } from '@/components/tenant-theme-injector';
import { getCurrencySymbol } from '@/lib/utils';
import type { AutoEmitDocMode } from '@/lib/fiscal/types';
import type { PosPickedBatch } from './pos-batch-picker-modal';
import type { ShiftMovementRow, ShiftMovementType } from './pos-shift-movements-modal';
import type { CustomizerResult } from '@/components/food-service/food-product-customizer-modal';
import { PosHeader, PosPrintableReceiptBody } from './pos-header';
import { PosCatalogGrid } from './pos-catalog-grid';
import { PosDesktopTicketPanel, PosMobileTicketDrawer } from './pos-ticket-panel';
import {
  addProductToTicketList,
  applyCustomizerToTicketList,
  buildTicketQtyMap,
  buildValidatedDiscountEntry,
  changeTicketItemQty,
  deriveAvailableCategories,
  dispatchPosTableOrder,
  enqueueAndSyncPosSale,
  filterPosProducts,
  findPosEnterMatch,
  persistPosShiftSnapshot,
  setExactTicketItemQty,
  usePosShiftAndCatalog,
  validateCheckoutCreditPayload,
} from './pos-actions';
import {
  calculatePosTaxTotals,
  mapQuoteToPosTicket,
  type ActiveQuoteDetails,
  type AppliedDiscount,
  type CompletedSale,
  type PosCheckoutPayload,
  type Product,
  type ShiftSummary,
  type TicketItem,
} from './pos-types';

const PosCheckoutModal = dynamic(
  () => import('./pos-checkout-modal').then((m) => m.PosCheckoutModal),
  { ssr: false }
);
const PosProductDetailModal = dynamic(
  () => import('./pos-secondary-modals').then((m) => m.PosProductDetailModal),
  { ssr: false }
);
const PosDiscountModal = dynamic(
  () => import('./pos-secondary-modals').then((m) => m.PosDiscountModal),
  { ssr: false }
);
const PosCompletedSaleModal = dynamic(
  () => import('./pos-completed-sale-modal').then((m) => m.PosCompletedSaleModal),
  { ssr: false }
);
const PosShiftModal = dynamic(
  () => import('./pos-shift-modal').then((m) => m.PosShiftModal),
  { ssr: false }
);
const PosBatchPickerModal = dynamic(
  () => import('./pos-batch-picker-modal').then((m) => m.PosBatchPickerModal),
  { ssr: false }
);
const PosPreordersModal = dynamic(
  () => import('./pos-preorders-modal').then((m) => m.PosPreordersModal),
  { ssr: false }
);
const PosShiftMovementsModal = dynamic(
  () => import('./pos-shift-movements-modal').then((m) => m.PosShiftMovementsModal),
  { ssr: false }
);
const FoodProductCustomizerModal = dynamic(
  () =>
    import('@/components/food-service/food-product-customizer-modal').then(
      (m) => m.FoodProductCustomizerModal
    ),
  { ssr: false }
);

export default function PosPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const brandContext = usePosBrand();
  const tableOrderIdempotencyKeyRef = useRef<string | null>(null);

  const [delivery, setDelivery] = useState<{
    type: 'PICKUP' | 'DELIVERY' | 'DINE_IN';
    tableId: string;
    zoneId: string;
    address: string;
  }>({ type: 'PICKUP', tableId: '', zoneId: '', address: '' });

  const handleCatalogDefaults = useCallback(
    ({ tableId, zoneId }: { tableId?: string; zoneId?: string }) => {
      setDelivery((prev) => ({
        ...prev,
        tableId: prev.tableId || tableId || '',
        zoneId: prev.zoneId || zoneId || '',
      }));
    },
    []
  );

  const {
    products,
    meta,
    settings,
    loading,
    activeShift,
    setActiveShift,
    shiftSummary,
    setShiftSummary,
    shiftMovements,
    setShiftMovements,
    drawerAlertThreshold,
    maxNoApprovalPrimary,
    loadShift,
    loadProducts,
  } = usePosShiftAndCatalog(slug, brandContext, handleCatalogDefaults);

  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [shiftModalMode, setShiftModalMode] = useState<'open' | 'close' | null>(null);
  const [movementModal, setMovementModal] = useState<{ open: boolean; initialType: ShiftMovementType }>({
    open: false,
    initialType: 'SAFE_DROP',
  });

  const [ticket, setTicket] = useState<TicketItem[]>([]);
  const [customerName, setCustomerName] = useState('Cliente Mostrador');
  const [customerPhone, setCustomerPhone] = useState('');
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [checkoutKey, setCheckoutKey] = useState(0);
  const [appliedDiscounts, setAppliedDiscounts] = useState<AppliedDiscount[]>([]);
  const [isDiscountModalOpen, setIsDiscountModalOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [selectedProductDetail, setSelectedProductDetail] = useState<Product | null>(null);
  const [customizerProduct, setCustomizerProduct] = useState<Product | null>(null);
  const [detailQuantity, setDetailQuantity] = useState(1);
  const [isMobileTicketOpen, setIsMobileTicketOpen] = useState(false);
  const [batchPickerTarget, setBatchPickerTarget] = useState<{
    product: Product;
    customizer?: CustomizerResult;
  } | null>(null);
  const [quote, setQuote] = useState<{
    id: string | null;
    number: string | null;
    details: ActiveQuoteDetails | null;
    salesRepId: string;
  }>({ id: null, number: null, details: null, salesRepId: '' });
  const [posNotes, setPosNotes] = useState('');
  const [isPreordersModalOpen, setIsPreordersModalOpen] = useState(false);
  const [isSendingToTable, setIsSendingToTable] = useState(false);
  const [completedSale, setCompletedSale] = useState<CompletedSale | null>(null);

  useEffect(() => {
    tableOrderIdempotencyKeyRef.current = null;
  }, [delivery.tableId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const tableIdParam = new URLSearchParams(window.location.search).get('tableId');
    if (!tableIdParam) return;
    const timer = window.setTimeout(() => {
      setDelivery((prev) => ({ ...prev, type: 'DINE_IN', tableId: tableIdParam }));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const baseCurrency = settings.primary_currency || 'USD';
  const currencySymbol = getCurrencySymbol(baseCurrency);
  const effectiveRate = Number(settings.exchange_rate || 0);
  const secCurrency =
    settings.secondary_currency && settings.secondary_currency !== baseCurrency
      ? settings.secondary_currency
      : null;

  const drawerCashPrimary = useMemo(() => {
    const exp = shiftSummary?.expectedByMethod;
    if (!exp) return 0;
    return Number(exp.CASH_USD || 0) + (effectiveRate > 0 ? Number(exp.CASH_LOCAL || 0) / effectiveRate : 0);
  }, [shiftSummary, effectiveRate]);

  const showDrawerCashAlert = Boolean(
    activeShift && drawerAlertThreshold && drawerAlertThreshold > 0 && drawerCashPrimary >= drawerAlertThreshold
  );

  const selectedPosZone =
    meta.deliveryZones.find((z) => z.id === delivery.zoneId) || meta.deliveryZones[0] || null;
  const selectedTable =
    meta.foodServiceTables.find((t) => t.id === delivery.tableId) || meta.foodServiceTables[0] || null;
  const posDeliveryRate =
    delivery.type === 'DELIVERY' ? Number(selectedPosZone?.rate_primary || 0) : 0;

  const availableCategories = useMemo(
    () => deriveAvailableCategories(meta.categories, products),
    [meta.categories, products]
  );
  const filteredProducts = useMemo(
    () => filterPosProducts(products, deferredSearch, selectedCategory),
    [products, deferredSearch, selectedCategory]
  );
  const ticketQtyByProductId = useMemo(() => buildTicketQtyMap(ticket), [ticket]);
  const ticketCount = useMemo(() => ticket.reduce((s, i) => s + i.quantity, 0), [ticket]);
  const daily86Set = useMemo(() => new Set(meta.daily86Ids), [meta.daily86Ids]);

  const defaultPosDocType: AutoEmitDocMode =
    settings.billing_policy?.pos_default_document || 'DELIVERY_NOTE';
  const defaultCxcDocumentType: 'COMMERCIAL_NOTE' | 'FISCAL_INVOICE' =
    settings.billing_policy?.credit_sale_document === 'INVOICE' ? 'FISCAL_INVOICE' : 'COMMERCIAL_NOTE';

  const taxCalculations = useMemo(
    () =>
      calculatePosTaxTotals({
        ticket,
        settings,
        paymentMethod: meta.defaultPaymentMethod,
        posDeliveryRate,
        appliedDiscounts,
        saleCategory: 'IMMEDIATE',
        cxcDocumentType: defaultCxcDocumentType,
        posDocType: defaultPosDocType,
      }),
    [ticket, settings, meta.defaultPaymentMethod, posDeliveryRate, appliedDiscounts, defaultCxcDocumentType, defaultPosDocType]
  );

  const insertTicketWithOptionalBatch = useCallback((product: Product, pickedBatch?: PosPickedBatch) => {
    const stock = Math.max(0, parseFloat(product.current_stock || '0'));
    const batchMax = pickedBatch ? Math.min(stock, Number(pickedBatch.current_quantity || 0)) : stock;
    if (batchMax <= 0) {
      toast.error(`"${product.name}" no tiene existencias disponibles en inventario.`, { icon: '🚫' });
      return;
    }
    setTicket((prev) => addProductToTicketList(prev, product, batchMax, pickedBatch));
  }, []);

  const addToTicket = useCallback(
    (product: Product) => {
      if (daily86Set.has(product.id)) {
        toast.error(`"${product.name}" está marcado como AGOTADO (86) hoy en cocina`, { icon: '🚫' });
        return;
      }
      const stock = Math.max(0, parseFloat(product.current_stock || '0'));
      if (stock <= 0) {
        toast.error(`"${product.name}" no tiene existencias disponibles en inventario.`, { icon: '🚫' });
        return;
      }
      if (
        meta.isInventoryBatchesActive &&
        product.batch_settings?.is_batch_tracked &&
        product.batch_settings?.require_batch_selection &&
        (typeof navigator === 'undefined' || navigator.onLine)
      ) {
        setBatchPickerTarget({ product });
        return;
      }
      insertTicketWithOptionalBatch(product);
    },
    [daily86Set, meta.isInventoryBatchesActive, insertTicketWithOptionalBatch]
  );

  const applyCustomizerWithBatch = useCallback(
    (res: CustomizerResult, pickedBatch?: PosPickedBatch) => {
      const p = products.find((prod) => prod.id === res.product_id);
      if (!p) return;
      const stock = Math.max(0, parseFloat(p.current_stock || '0'));
      const maxCap = pickedBatch ? Math.min(stock, Number(pickedBatch.current_quantity || 0)) : stock;
      if (maxCap <= 0) {
        toast.error(`"${p.name}" está agotado en inventario.`);
        return;
      }
      setTicket((prev) => applyCustomizerToTicketList(prev, p, res, maxCap, pickedBatch));
      toast.success(`${res.quantity} × ${p.name} en el ticket`, {
        description: [res.variant_name, pickedBatch ? `Lote ${pickedBatch.batch_number}` : null]
          .filter(Boolean)
          .join(' · ') || undefined,
      });
    },
    [products]
  );

  const handleCustomizerConfirm = useCallback(
    (res: CustomizerResult) => {
      const p = products.find((prod) => prod.id === res.product_id);
      if (!p) return;
      if (
        meta.isInventoryBatchesActive &&
        p.batch_settings?.is_batch_tracked &&
        p.batch_settings?.require_batch_selection &&
        (typeof navigator === 'undefined' || navigator.onLine)
      ) {
        setBatchPickerTarget({ product: p, customizer: res });
        return;
      }
      applyCustomizerWithBatch(res);
    },
    [products, meta.isInventoryBatchesActive, applyCustomizerWithBatch]
  );

  const updateQuantity = useCallback((itemKeyOrId: string, delta: number) => {
    setTicket((prev) => changeTicketItemQty(prev, itemKeyOrId, delta));
  }, []);

  const setExactQuantity = useCallback(
    (itemKeyOrId: string, newQty: number) => {
      setTicket((prev) => setExactTicketItemQty(prev, products, itemKeyOrId, newQty));
    },
    [products]
  );

  const removeFromTicket = useCallback((itemKeyOrId: string) => {
    setTicket((prev) => removePosTicketItem(prev, itemKeyOrId));
  }, []);

  const clearTicket = useCallback(() => {
    setTicket([]);
    setAppliedDiscounts([]);
    setQuote({ id: null, number: null, details: null, salesRepId: '' });
    setCustomerName('Cliente Mostrador');
    setCustomerPhone('');
    setPosNotes('');
  }, []);

  const handleUnlinkQuote = useCallback(() => {
    clearTicket();
    toast.info('Ticket limpiado y preorden desvinculada exitosamente');
  }, [clearTicket]);

  const handleRemoveDiscount = useCallback((id: string) => {
    setAppliedDiscounts((prev) => prev.filter((d) => d.id !== id));
    toast.info('Descuento eliminado');
  }, []);

  const handleSelectProduct = useCallback(
    (product: Product, stock: number) => {
      if (stock <= 0) {
        toast.error(`"${product.name}" no tiene existencias.`);
        return;
      }
      if (
        meta.isFoodServiceActive &&
        ((product.variants && product.variants.length > 0) ||
          (product.modifier_groups && product.modifier_groups.length > 0))
      ) {
        setCustomizerProduct(product);
      } else {
        setSelectedProductDetail(product);
        const currentQty = ticketQtyByProductId.get(product.id) || 0;
        setDetailQuantity(currentQty > 0 ? currentQty : Math.min(1, stock));
      }
    },
    [meta.isFoodServiceActive, ticketQtyByProductId]
  );

  const handleSearchEnter = useCallback(() => {
    const match = findPosEnterMatch(products, searchQuery, selectedCategory);
    if (match) {
      addToTicket(match);
      setSearchQuery('');
    }
  }, [searchQuery, products, selectedCategory, addToTicket]);

  const handleOpenShiftModal = useCallback(
    (mode: 'open' | 'close') => {
      if (mode === 'close') void loadShift();
      setShiftModalMode(mode);
    },
    [loadShift]
  );

  const handleOpenCheckout = useCallback(() => {
    setCheckoutKey((k) => k + 1);
    setIsCheckoutOpen(true);
  }, []);

  function commitDiscount(entry: AppliedDiscount, replaceId?: string) {
    if (settings.discount_settings?.allow_stacked) {
      setAppliedDiscounts((prev) =>
        replaceId ? [...prev.filter((d) => d.id !== replaceId), entry] : [...prev, entry]
      );
    } else {
      setAppliedDiscounts([entry]);
    }
    setIsDiscountModalOpen(false);
    toast.success(`Descuento "${entry.name}" aplicado`);
  }

  async function handleCompleteSale(payload: PosCheckoutPayload) {
    if (ticket.length === 0 || isProcessing) return;
    if (!activeShift || activeShift.status !== 'OPEN') {
      toast.error('Caja Cerrada', {
        description: 'Debes abrir un turno de caja antes de registrar cobros en mostrador.',
      });
      setIsCheckoutOpen(false);
      setShiftModalMode('open');
      return;
    }
    if (!validateCheckoutCreditPayload(payload, Boolean(settings.is_local_venezuela))) return;

    try {
      setIsProcessing(true);
      const res = await enqueueAndSyncPosSale({
        slug,
        ticket,
        payload,
        settings,
        effectiveRate,
        appliedDiscounts,
        posDeliveryType: delivery.type,
        posDeliveryRate,
        selectedPosZone,
        posDeliveryAddress: delivery.address,
        selectedTable,
        posNotes,
        selectedSalesRepId: quote.salesRepId,
        activeQuoteId: quote.id,
        activeShift,
      });
      if (res.shouldRefreshAfterSync) await Promise.all([loadProducts(true), loadShift()]);
      setCompletedSale(res.completedSale);
      clearTicket();
      setIsCheckoutOpen(false);
    } catch (err) {
      console.error('Error completing sale:', err);
      toast.error(err instanceof Error ? err.message : 'Error al registrar la venta en la terminal');
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleSendToTableKitchen() {
    if (ticket.length === 0 || !delivery.tableId) {
      toast.error('Selecciona una mesa y agrega al menos un producto.');
      return;
    }
    setIsSendingToTable(true);
    try {
      await dispatchPosTableOrder({
        slug,
        selectedTableId: delivery.tableId,
        ticket,
        customerName,
        posNotes,
        keyRef: tableOrderIdempotencyKeyRef,
      });
      setTicket([]);
      setPosNotes('');
      setIsMobileTicketOpen(false);
      await loadProducts(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error enviando comanda');
    } finally {
      setIsSendingToTable(false);
    }
  }

  const sharedTicketProps = {
    ticket,
    ticketCount,
    currencySymbol,
    secondaryCurrency: secCurrency,
    effectiveRate,
    totalUsd: taxCalculations.finalTotal,
    taxCalculations,
    appliedDiscounts,
    activeShift,
    activeQuoteNumber: quote.number,
    activeQuoteDetails: quote.details,
    isInventoryBatchesActive: meta.isInventoryBatchesActive,
    isDeliveryActive: meta.isDeliveryActive,
    isFoodServiceActive: meta.isFoodServiceActive,
    tablesEnabled: meta.tablesEnabled,
    posDeliveryType: delivery.type,
    selectedTableId: delivery.tableId,
    foodServiceTables: meta.foodServiceTables,
    selectedPosZoneId: delivery.zoneId,
    selectedPosZone,
    deliveryZones: meta.deliveryZones,
    posDeliveryRate,
    posDeliveryAddress: delivery.address,
    posNotes,
    isSendingToTable,
    updateQuantity,
    setExactQuantity,
    removeFromTicket,
    onClearTicket: clearTicket,
    onUnlinkQuote: handleUnlinkQuote,
    onOpenDiscountModal: () => setIsDiscountModalOpen(true),
    onRemoveDiscount: handleRemoveDiscount,
    onDeliveryTypeChange: (type: 'PICKUP' | 'DELIVERY' | 'DINE_IN') =>
      setDelivery((d) => ({ ...d, type })),
    onTableChange: (tableId: string) => setDelivery((d) => ({ ...d, tableId })),
    onZoneChange: (zoneId: string) => setDelivery((d) => ({ ...d, zoneId })),
    onAddressChange: (address: string) => setDelivery((d) => ({ ...d, address })),
    onNotesChange: setPosNotes,
    onSendToTableKitchen: () => void handleSendToTableKitchen(),
    onOpenShiftModal: () => handleOpenShiftModal('open'),
    onOpenCheckout: handleOpenCheckout,
  };

  return (
    <div className="min-h-screen bg-slate-100/80 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 flex flex-col font-sans select-none transition-colors duration-200">
      <TenantThemeInjector
        primaryColor={settings.primary_color}
        secondaryColor={settings.secondary_color}
        accentColor={settings.accent_color}
      />

      <PosHeader
        slug={slug}
        settings={settings}
        baseCurrency={baseCurrency}
        currencySymbol={currencySymbol}
        staff={brandContext?.staff}
        activeShift={activeShift}
        isSalesTeamActive={meta.isSalesTeamActive}
        showDrawerCashAlert={showDrawerCashAlert}
        drawerCashPrimary={drawerCashPrimary}
        drawerAlertThreshold={drawerAlertThreshold}
        onOpenPreorders={() => setIsPreordersModalOpen(true)}
        onOpenShiftModal={handleOpenShiftModal}
        onOpenSafeDrop={() => setMovementModal({ open: true, initialType: 'SAFE_DROP' })}
      />

      <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-6 grid grid-cols-1 lg:grid-cols-12 gap-6 max-w-7xl w-full mx-auto print:hidden">
        <PosCatalogGrid
          loading={loading}
          businessName={settings.business_name}
          products={products}
          filteredProducts={filteredProducts}
          availableCategories={availableCategories}
          searchQuery={searchQuery}
          selectedCategory={selectedCategory}
          ticketQtyByProductId={ticketQtyByProductId}
          daily86Set={daily86Set}
          currencySymbol={currencySymbol}
          secondaryCurrency={secCurrency}
          effectiveRate={effectiveRate}
          taxEnabled={Boolean(settings.tax_enabled)}
          taxRatePercent={Number(settings.tax_rate ?? 16)}
          pricesIncludeTax={Boolean(settings.prices_include_tax)}
          onSearchChange={setSearchQuery}
          onSearchEnter={handleSearchEnter}
          onCategoryChange={setSelectedCategory}
          onSelectProduct={handleSelectProduct}
          onQuickAdd={addToTicket}
        />

        <PosDesktopTicketPanel {...sharedTicketProps} settings={settings} baseCurrency={baseCurrency} />
      </main>

      <PosMobileTicketDrawer
        {...sharedTicketProps}
        isOpen={isMobileTicketOpen}
        onOpen={() => setIsMobileTicketOpen(true)}
        onClose={() => setIsMobileTicketOpen(false)}
      />

      {selectedProductDetail && (
        <PosProductDetailModal
          key={selectedProductDetail.id}
          product={selectedProductDetail}
          initialQuantity={detailQuantity}
          inTicket={ticketQtyByProductId.has(selectedProductDetail.id)}
          settings={settings}
          currencySymbol={currencySymbol}
          secondaryCurrency={secCurrency}
          effectiveRate={effectiveRate}
          onClose={() => setSelectedProductDetail(null)}
          onConfirm={(prodId, finalQty, prodName) => {
            setExactQuantity(prodId, finalQty);
            toast.success(`${finalQty} × ${prodName} en el ticket`);
            setSelectedProductDetail(null);
          }}
        />
      )}

      {isDiscountModalOpen && (
        <PosDiscountModal
          isOpen={isDiscountModalOpen}
          onClose={() => setIsDiscountModalOpen(false)}
          rawSubtotal={taxCalculations.rawSubtotal}
          currencySymbol={currencySymbol}
          appliedDiscounts={appliedDiscounts}
          presets={settings.discount_settings?.presets || []}
          onClearAll={() => setAppliedDiscounts([])}
          onRemoveDiscount={handleRemoveDiscount}
          onApplyPreset={(preset) => {
            const entry = buildValidatedDiscountEntry(
              taxCalculations.rawSubtotal,
              preset.name,
              preset.type,
              preset.value,
              preset.id || `disc_${Date.now()}`
            );
            if (entry) commitDiscount(entry, entry.id);
          }}
          onApplyCustom={(rawName, type, val) => {
            const label =
              rawName.trim() || (type === 'PERCENTAGE' ? `Descuento ${val}%` : `Descuento -${currencySymbol}${val.toFixed(2)}`);
            const entry = buildValidatedDiscountEntry(taxCalculations.rawSubtotal, label, type, val);
            if (!entry) return false;
            commitDiscount(entry);
            return true;
          }}
        />
      )}

      {isCheckoutOpen && (
        <PosCheckoutModal
          key={checkoutKey}
          isOpen={isCheckoutOpen}
          isProcessing={isProcessing}
          onClose={() => setIsCheckoutOpen(false)}
          onConfirmSale={(p) => void handleCompleteSale(p)}
          ticket={ticket}
          settings={settings}
          baseCurrency={baseCurrency}
          currencySymbol={currencySymbol}
          effectiveRate={effectiveRate}
          posPaymentMethods={meta.paymentMethods}
          defaultPaymentMethod={meta.defaultPaymentMethod}
          appliedDiscounts={appliedDiscounts}
          posDeliveryRate={posDeliveryRate}
          isCreditCxcActive={meta.isCreditCxcActive}
          defaultPosDocType={defaultPosDocType}
          defaultCxcDocumentType={defaultCxcDocumentType}
          customerName={customerName}
          customerPhone={customerPhone}
          onCustomerNameChange={setCustomerName}
          onCustomerPhoneChange={setCustomerPhone}
        />
      )}

      {completedSale && (
        <PosCompletedSaleModal
          slug={slug}
          completedSale={completedSale}
          settings={settings}
          posPaymentMethods={meta.paymentMethods}
          activeShiftId={activeShift?.id}
          onClose={() => setCompletedSale(null)}
        />
      )}

      {/* Ticket imprimible para impresora térmica o estándar (Solo visible al imprimir) */}
      {completedSale && (
        <div className="hidden print:block fixed inset-0 bg-white text-black p-4 font-mono text-xs z-[9999]">
          <PosPrintableReceiptBody
            completedSale={completedSale}
            settings={settings}
            posPaymentMethods={meta.paymentMethods}
            effectiveRate={effectiveRate}
          />
        </div>
      )}

      {shiftModalMode && (
        <PosShiftModal
          key={`${shiftModalMode}-${activeShift?.id || 'none'}`}
          slug={slug}
          mode={shiftModalMode}
          baseCurrency={baseCurrency}
          secCurrency={secCurrency}
          settings={settings}
          activeShift={activeShift}
          shiftSummary={shiftSummary}
          posPaymentMethods={meta.paymentMethods}
          onClose={() => setShiftModalMode(null)}
          onShiftOpened={(data) => {
            const nextMoves = (data.shift_movements as ShiftMovementRow[]) || [];
            setActiveShift(data.active_shift);
            setShiftSummary(data.active_summary);
            setShiftMovements(nextMoves);
            void persistPosShiftSnapshot(slug, {
              activeShift: data.active_shift,
              shiftSummary: data.active_summary,
              shiftMovements: nextMoves,
              drawerAlertThreshold,
              maxNoApprovalPrimary,
            });
            setShiftModalMode(null);
          }}
          onShiftClosed={() => {
            setActiveShift(null);
            setShiftSummary(null);
            setShiftMovements([]);
            void persistPosShiftSnapshot(slug, null);
            setShiftModalMode(null);
          }}
        />
      )}

      {customizerProduct && (
        <FoodProductCustomizerModal
          product={{
            id: customizerProduct.id,
            name: customizerProduct.name,
            price_usd: parseFloat(customizerProduct.price_usd),
            image_url: customizerProduct.image_url,
            variants: customizerProduct.variants,
            modifier_groups: customizerProduct.modifier_groups,
          }}
          isOpen={Boolean(customizerProduct)}
          onClose={() => setCustomizerProduct(null)}
          onConfirm={handleCustomizerConfirm}
          primaryCurrency={settings.primary_currency || 'USD'}
          secondaryCurrency={secCurrency}
          exchangeRate={effectiveRate}
        />
      )}

      {isPreordersModalOpen && (
        <PosPreordersModal
          slug={slug}
          isOpen={isPreordersModalOpen}
          onClose={() => setIsPreordersModalOpen(false)}
          onLoadQuote={(quoteData, quoteItems) => {
            const mapped = mapQuoteToPosTicket(quoteData, quoteItems, products, meta.salesReps);
            setCustomerName(mapped.customerName);
            setCustomerPhone(mapped.customerPhone);
            setQuote((prev) => ({
              id: mapped.activeQuoteId,
              number: mapped.activeQuoteNumber,
              details: mapped.activeQuoteDetails,
              salesRepId: mapped.selectedSalesRepId || prev.salesRepId,
            }));
            setPosNotes(mapped.posNotes);
            setTicket(mapped.newTicketItems);
            setAppliedDiscounts(mapped.initialDiscounts);
            toast.success(
              `Preorden ${quoteData.quote_number} cargada con ${mapped.newTicketItems.length} ítem(s)`
            );
          }}
          primaryCurrency={baseCurrency}
        />
      )}

      {batchPickerTarget && (
        <PosBatchPickerModal
          slug={slug}
          storeId={settings.store_id || null}
          product={{
            id: batchPickerTarget.product.id,
            name: batchPickerTarget.product.name,
            variant_id: batchPickerTarget.customizer?.variant_id,
          }}
          onClose={() => setBatchPickerTarget(null)}
          onSelect={(batch) => {
            if (batchPickerTarget.customizer) {
              applyCustomizerWithBatch(batchPickerTarget.customizer, batch);
            } else {
              insertTicketWithOptionalBatch(batchPickerTarget.product, batch);
              toast.success(`+1 ${batchPickerTarget.product.name} · Lote ${batch.batch_number}`, {
                duration: 1200,
              });
            }
            setBatchPickerTarget(null);
          }}
        />
      )}

      {activeShift && movementModal.open && (
        <PosShiftMovementsModal
          slug={slug}
          isOpen={movementModal.open}
          initialType={movementModal.initialType}
          shiftId={activeShift.id}
          storeId={activeShift.store_id || settings.store_id || 'default'}
          primaryCurrency={baseCurrency}
          secondaryCurrency={secCurrency}
          exchangeRate={effectiveRate > 0 ? effectiveRate : 1}
          maxNoApprovalPrimary={maxNoApprovalPrimary}
          movements={shiftMovements}
          onClose={() => setMovementModal((prev) => ({ ...prev, open: false }))}
          onRecorded={(data) => {
            if (data.active_summary) setShiftSummary(data.active_summary as unknown as ShiftSummary);
            if (data.shift_movements) setShiftMovements(data.shift_movements);
          }}
        />
      )}
    </div>
  );
}
