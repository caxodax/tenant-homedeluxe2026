import type {
  ProductVariant,
  ModifierGroup,
} from '@/components/food-service/food-product-customizer-modal';
import type { AutoEmitDocMode, TenantBillingPolicy } from '@/lib/fiscal/types';
import { getBnplLabel, getCurrencySymbol } from '@/lib/utils';

export interface Product {
  id: string;
  name: string;
  sku: string;
  barcode?: string;
  description?: string;
  price_usd: string;
  current_stock: string;
  min_stock_alert: string;
  category_id: string;
  category_name?: string;
  image_url?: string;
  is_tax_exempt?: boolean;
  variants?: ProductVariant[];
  modifier_groups?: ModifierGroup[];
  batch_settings?: {
    is_batch_tracked: boolean;
    dispatch_strategy: 'FIFO' | 'FEFO';
    require_batch_selection: boolean;
    block_expired_sales: boolean;
  } | null;
}

export interface PosSettings {
  business_name: string;
  primary_currency: string;
  secondary_currency?: string | null;
  exchange_rate?: number | null;
  store_id?: string | null;
  logo_url?: string | null;
  primary_color?: string | null;
  secondary_color?: string | null;
  accent_color?: string | null;
  is_local_venezuela?: boolean;
  tax_enabled?: boolean;
  tax_rate?: number;
  prices_include_tax?: boolean;
  discount_settings?: {
    allow_stacked: boolean;
    presets: Array<{
      id: string;
      name: string;
      type: 'PERCENTAGE' | 'FIXED_AMOUNT';
      value: number;
      is_active: boolean;
    }>;
  };
  billing_policy?: TenantBillingPolicy;
}

export interface TicketItem {
  ticket_item_id?: string;
  product: Product;
  quantity: number;
  variant_id?: string;
  variant_name?: string;
  unit_price?: number;
  selected_modifiers?: Array<{ id: string; name: string; price: number }>;
  prep_notes?: string;
  batch_id?: string;
  batch_number?: string;
}

export interface PosPaymentMethod {
  code: string;
  name: string;
  currency?: string;
  requires_reference?: boolean;
  requires_proof?: boolean;
  instructions?: string;
  details?: Array<{ label: string; value: string }>;
  pago_movil?: {
    bank_code?: string;
    bank_name?: string;
    phone?: string;
    id_doc?: string;
    beneficiary?: string;
  };
}

export interface ActiveShift {
  id: string;
  store_id?: string;
  register_code?: string;
  cashier_name: string;
  status: 'OPEN' | 'CLOSED';
  opened_at: string;
  opening_balance_primary: string;
  opening_balance_secondary?: string;
}

export interface ShiftSummary {
  expectedByMethod: Record<string, number>;
  methods: Array<{ code: string; name: string; currency?: string }>;
  salesCount: number;
  totalCollectedPrimary: number;
  openingPrimary: number;
  openingSecondary?: number;
  primaryCurrency?: string;
  secondaryCurrency?: string;
}

export interface AppliedDiscount {
  id: string;
  name: string;
  type: 'PERCENTAGE' | 'FIXED_AMOUNT';
  value: number;
  amount_primary: number;
}

export interface DeliveryZoneItem {
  id: string;
  name: string;
  rate_primary: number;
  estimated_time?: string;
  description?: string | null;
}

export interface FoodServiceTableItem {
  id: string;
  label: string;
  status: string;
  seats: number;
}

export interface ActiveQuoteDetails {
  customer_name?: string;
  customer_whatsapp?: string;
  customer_id_number?: string;
  sales_rep_name?: string;
  customer_notes?: string;
  internal_notes?: string;
  additional_services_primary?: number;
  additional_services_note?: string;
}

export interface CompletedSale {
  ticketRef: string;
  totalUsd: number;
  totalSecondary?: number;
  itemsCount: number;
  customerName: string;
  paymentMethod: string;
  deliveryType?: 'PICKUP' | 'DELIVERY' | 'DINE_IN';
  deliveryRate?: number;
  deliveryZoneName?: string;
  deliveryAddress?: string;
  tableLabel?: string;
  items: { name: string; quantity: number; unitPrice: number; subtotal: number }[];
  timestamp: string;
  syncStatus: 'synced' | 'pending' | 'error';
  fiscalDocument?: { id: string; document_number: string; document_type: string };
  cxcInfo?: {
    accountType: 'LAYAWAY' | 'BNPL_FINANCING' | 'DIRECT_CREDIT';
    downPaymentUsd: number;
    balanceUsd: number;
    termDays: number;
    externalRef?: string;
  };
}

export interface TaxCalculations {
  subtotalExempt: number;
  subtotalTaxable: number;
  rawSubtotal: number;
  subtotal: number;
  netSubtotal: number;
  discountAmount: number;
  vatAmount: number;
  igtfAmount: number;
  deliveryRate: number;
  finalTotal: number;
  taxRatePercent: number;
  pricesIncludeTax: boolean;
  isTaxActive: boolean;
}

export interface PosCheckoutPayload {
  saleCategory: 'IMMEDIATE' | 'CREDIT_CARTERA';
  paymentMethod: string;
  paymentRef: string;
  posDocType: AutoEmitDocMode;
  posTaxIdType: string;
  posTaxIdNumber: string;
  cxcAccountType: 'LAYAWAY' | 'BNPL_FINANCING' | 'DIRECT_CREDIT';
  cxcDocumentType: 'COMMERCIAL_NOTE' | 'FISCAL_INVOICE';
  cxcDownPaymentUsd: string;
  cxcDownPaymentMethod: string;
  cxcTermDays: string;
  cxcExternalRef: string;
  cxcDocType: 'V' | 'J' | 'G' | 'E' | '';
  cxcDocNumber: string;
  cxcNotes: string;
  customerName: string;
  customerPhone: string;
  taxCalculations: TaxCalculations;
}

export const DEFAULT_POS_METHODS: PosPaymentMethod[] = [
  { code: 'CASH_USD', name: 'Efectivo USD ($)', requires_reference: false },
  { code: 'CARD', name: 'Punto / Tarjeta', requires_reference: false },
];

export function calculatePosTaxTotals(params: {
  ticket: TicketItem[];
  settings: Pick<PosSettings, 'tax_enabled' | 'tax_rate' | 'prices_include_tax'>;
  paymentMethod: string;
  posDeliveryRate: number;
  appliedDiscounts: AppliedDiscount[];
  saleCategory: 'IMMEDIATE' | 'CREDIT_CARTERA';
  cxcDocumentType: 'COMMERCIAL_NOTE' | 'FISCAL_INVOICE';
  posDocType: AutoEmitDocMode;
}): TaxCalculations {
  const {
    ticket,
    settings,
    paymentMethod,
    posDeliveryRate,
    appliedDiscounts,
    saleCategory,
    cxcDocumentType,
    posDocType,
  } = params;

  const effectiveDocType: AutoEmitDocMode =
    saleCategory === 'CREDIT_CARTERA'
      ? cxcDocumentType === 'FISCAL_INVOICE'
        ? 'INVOICE'
        : 'DELIVERY_NOTE'
      : posDocType;
  const isTaxActive = effectiveDocType === 'INVOICE' && Boolean(settings.tax_enabled ?? true);
  const taxRatePercent = Number(settings.tax_rate ?? 16);
  const taxRate = taxRatePercent / 100;
  const pricesIncludeTax = Boolean(settings.prices_include_tax);

  let subtotalExempt = 0;
  let subtotalTaxable = 0;

  for (const item of ticket) {
    const itemPrice = item.unit_price ?? parseFloat(item.product.price_usd);
    const line = itemPrice * item.quantity;
    if (item.product.is_tax_exempt) {
      subtotalExempt += line;
    } else {
      subtotalTaxable += line;
    }
  }

  const subtotal = subtotalExempt + subtotalTaxable;

  let totalDiscountAmount = 0;
  for (const d of appliedDiscounts) {
    if (d.type === 'PERCENTAGE') {
      totalDiscountAmount += Number(((subtotal * d.value) / 100).toFixed(2));
    } else {
      totalDiscountAmount += Number(d.value);
    }
  }
  const discountAmount = Number(Math.min(totalDiscountAmount, subtotal).toFixed(2));
  const netSubtotal = Math.max(0, subtotal - discountAmount);

  const taxableRatio = subtotal > 0 ? subtotalTaxable / subtotal : 0;
  const netTaxable = Math.max(0, subtotalTaxable - discountAmount * taxableRatio);
  const netExempt = Math.max(0, subtotalExempt - discountAmount * (1 - taxableRatio));

  let vatAmount = 0;
  if (isTaxActive && taxRate > 0) {
    if (pricesIncludeTax) {
      vatAmount = Number((netTaxable - netTaxable / (1 + taxRate)).toFixed(2));
    } else {
      vatAmount = Number((netTaxable * taxRate).toFixed(2));
    }
  }

  const isCashDivisas = paymentMethod === 'CASH_USD' || paymentMethod === 'CASH_EUR';
  const baseForIgtf = pricesIncludeTax ? netSubtotal : netSubtotal + vatAmount;
  const igtfAmount = isTaxActive && isCashDivisas ? Number((baseForIgtf * 0.03).toFixed(2)) : 0;

  const finalTotal = !isTaxActive
    ? Number((netSubtotal + posDeliveryRate).toFixed(2))
    : pricesIncludeTax
      ? Number((netSubtotal + posDeliveryRate + igtfAmount).toFixed(2))
      : Number((netSubtotal + vatAmount + igtfAmount + posDeliveryRate).toFixed(2));

  return {
    subtotalExempt: Number(netExempt.toFixed(2)),
    subtotalTaxable: Number(netTaxable.toFixed(2)),
    rawSubtotal: Number(subtotal.toFixed(2)),
    subtotal: Number(subtotal.toFixed(2)),
    netSubtotal: Number(netSubtotal.toFixed(2)),
    discountAmount,
    vatAmount: Number(vatAmount.toFixed(2)),
    igtfAmount: Number(igtfAmount.toFixed(2)),
    deliveryRate: posDeliveryRate,
    finalTotal,
    taxRatePercent,
    pricesIncludeTax,
    isTaxActive,
  };
}

export function mapQuoteToPosTicket(
  quoteData: {
    id: string;
    quote_number: string;
    customer_name?: string | null;
    customer_whatsapp?: string | null;
    sales_rep_id?: string | null;
    sales_rep_name?: string | null;
    customer_id_number?: string | null;
    customer_notes?: string | null;
    internal_notes?: string | null;
    additional_services_primary?: number | string | null;
    additional_services_note?: string | null;
    discount_primary?: number | string | null;
  },
  quoteItems: Array<{
    product_id: string;
    product_name: string;
    sku?: string | null;
    unit_price_primary?: number | string | null;
    quantity?: number | string | null;
    notes?: string | null;
  }>,
  products: Product[],
  salesReps: Array<{ id: string; full_name: string }>
) {
  const cName = quoteData.customer_name || 'Cliente Mostrador';
  const cPhone = quoteData.customer_whatsapp || '';
  const repName =
    quoteData.sales_rep_name ||
    salesReps.find((r) => r.id === quoteData.sales_rep_id)?.full_name ||
    'Asesor Asignado';

  const newTicketItems: TicketItem[] = quoteItems.map((qi) => {
    const prodMatch = products.find((p) => p.id === qi.product_id);
    const fallbackProd: Product = {
      id: qi.product_id,
      name: qi.product_name,
      sku: qi.sku || '',
      price_usd: String(qi.unit_price_primary || 0),
      current_stock: '999',
      min_stock_alert: '0',
      category_id: '',
      is_tax_exempt: false,
    };
    return {
      product: prodMatch || fallbackProd,
      quantity: parseFloat(String(qi.quantity)) || 1,
      unit_price: parseFloat(String(qi.unit_price_primary)) || 0,
      prep_notes: qi.notes || undefined,
    };
  });

  const additionalAmt = parseFloat(String(quoteData.additional_services_primary || 0));
  if (additionalAmt > 0) {
    newTicketItems.push({
      product: {
        id: 'servicios-adicionales-st',
        name: quoteData.additional_services_note || 'Servicios Adicionales (Transporte / Instalación)',
        sku: 'SERV-ST',
        price_usd: String(additionalAmt),
        current_stock: '999',
        min_stock_alert: '0',
        category_id: '',
        is_tax_exempt: false,
      },
      quantity: 1,
      unit_price: additionalAmt,
      prep_notes: quoteData.additional_services_note || 'Servicio cotizado',
    });
  }

  const discPrimary = parseFloat(String(quoteData.discount_primary || 0));
  const initialDiscounts: AppliedDiscount[] =
    discPrimary > 0
      ? [
          {
            id: `quote-disc-${quoteData.id}`,
            name: `Descuento Cotización ${quoteData.quote_number}`,
            type: 'FIXED_AMOUNT',
            value: discPrimary,
            amount_primary: discPrimary,
          },
        ]
      : [];

  return {
    customerName: cName,
    customerPhone: cPhone,
    activeQuoteId: quoteData.id,
    activeQuoteNumber: quoteData.quote_number,
    selectedSalesRepId: quoteData.sales_rep_id || '',
    activeQuoteDetails: {
      customer_name: cName,
      customer_whatsapp: cPhone,
      customer_id_number: quoteData.customer_id_number || '',
      sales_rep_name: repName,
      customer_notes: quoteData.customer_notes || '',
      internal_notes: quoteData.internal_notes || '',
      additional_services_primary: additionalAmt,
      additional_services_note: quoteData.additional_services_note || '',
    } satisfies ActiveQuoteDetails,
    posNotes: [quoteData.customer_notes, quoteData.internal_notes].filter(Boolean).join(' · '),
    newTicketItems,
    initialDiscounts,
  };
}

export function buildPosSaleRecord(params: {
  ticketRef: string;
  ticket: TicketItem[];
  payload: PosCheckoutPayload;
  settings: PosSettings;
  effectiveRate: number;
  appliedDiscounts: AppliedDiscount[];
  posDeliveryType: 'PICKUP' | 'DELIVERY' | 'DINE_IN';
  posDeliveryRate: number;
  selectedPosZone: DeliveryZoneItem | null;
  posDeliveryAddress: string;
  selectedTable: FoodServiceTableItem | null;
  posNotes: string;
  selectedSalesRepId: string;
  activeQuoteId: string | null;
  shiftId: string;
  timestamp: string;
}) {
  const {
    ticketRef,
    ticket,
    payload,
    settings,
    effectiveRate,
    appliedDiscounts,
    posDeliveryType,
    posDeliveryRate,
    selectedPosZone,
    posDeliveryAddress,
    selectedTable,
    posNotes,
    selectedSalesRepId,
    activeQuoteId,
    shiftId,
    timestamp,
  } = params;

  const { taxCalculations } = payload;
  const totalUsd = taxCalculations.finalTotal;
  const priCur = settings.primary_currency || 'USD';
  const priSym = getCurrencySymbol(priCur);
  const isVe = Boolean(settings.is_local_venezuela);
  const hasSecondary = Boolean(
    settings.secondary_currency && settings.secondary_currency !== priCur && effectiveRate > 0
  );
  const safePhone =
    payload.customerPhone.trim().length >= 7 ? payload.customerPhone.trim() : '0000000000';
  const discNote =
    appliedDiscounts.length > 0
      ? ` · Desc: ${appliedDiscounts.map((d) => `${d.name} (-${priSym}${d.amount_primary.toFixed(2)})`).join(', ')}`
      : '';

  const isCredit = payload.saleCategory === 'CREDIT_CARTERA';
  const downPaymentUsd = isCredit
    ? Math.min(totalUsd, Math.max(0, parseFloat(payload.cxcDownPaymentUsd) || 0))
    : totalUsd;
  const actualPaymentMethod = isCredit
    ? downPaymentUsd > 0
      ? payload.cxcDownPaymentMethod
      : payload.cxcAccountType === 'BNPL_FINANCING'
        ? 'CASHEA'
        : 'CREDITO'
    : payload.paymentMethod;

  const isLocalCurrencyPayment =
    actualPaymentMethod === 'PAGO_MOVIL' ||
    actualPaymentMethod === 'CASH_LOCAL' ||
    ((actualPaymentMethod === 'BANK_TRANSFER' || actualPaymentMethod === 'CARD') && effectiveRate > 1);
  const paymentAmount = isLocalCurrencyPayment
    ? Number((downPaymentUsd * (effectiveRate > 0 ? effectiveRate : 1.0)).toFixed(2))
    : Number(downPaymentUsd.toFixed(2));
  const paymentCurrency = isLocalCurrencyPayment
    ? settings.secondary_currency || settings.primary_currency || 'USD'
    : settings.primary_currency || 'USD';

  const cxcData = isCredit
    ? {
        account_type: payload.cxcAccountType,
        document_type: payload.cxcDocumentType,
        financing_provider: payload.cxcAccountType === 'BNPL_FINANCING' ? 'CASHEA' : null,
        external_reference: payload.cxcExternalRef.trim() || null,
        down_payment_primary: Number(downPaymentUsd.toFixed(2)),
        down_payment_usd: Number(downPaymentUsd.toFixed(2)),
        down_payment_method: actualPaymentMethod,
        term_days:
          parseInt(payload.cxcTermDays, 10) ||
          (payload.cxcAccountType === 'LAYAWAY' ? 30 : 15),
        notes: payload.cxcNotes.trim() || null,
        customer_id_number: payload.cxcDocNumber.trim()
          ? payload.cxcDocType
            ? `${payload.cxcDocType}-${payload.cxcDocNumber.trim()}`
            : payload.cxcDocNumber.trim()
          : null,
      }
    : null;

  const cxcNoteTag = isCredit
    ? payload.cxcAccountType === 'LAYAWAY'
      ? '🔒 SISTEMA DE APARTADO (EN CUSTODIA)'
      : payload.cxcAccountType === 'BNPL_FINANCING'
        ? `⚡ ${getBnplLabel(isVe).toUpperCase()} BNPL (REF: ${payload.cxcExternalRef.trim() || 'N/A'})`
        : `💳 CRÉDITO DIRECTO (PLAZO: ${payload.cxcTermDays}d)`
    : null;

  const effectiveDocType: AutoEmitDocMode = isCredit
    ? payload.cxcDocumentType === 'FISCAL_INVOICE'
      ? 'INVOICE'
      : 'DELIVERY_NOTE'
    : payload.posDocType;

  const taxAmt = !taxCalculations.isTaxActive
    ? 0
    : taxCalculations.pricesIncludeTax
      ? taxCalculations.igtfAmount
      : Number((taxCalculations.vatAmount + taxCalculations.igtfAmount).toFixed(2));

  const saleRecord = {
    offline_ticket_ref: ticketRef,
    offline_timestamp: Date.now(),
    store_id: settings.store_id || 'default',
    customer_name: payload.customerName.trim() || 'Cliente Mostrador',
    customer_phone: safePhone,
    fiscal_document_type: effectiveDocType,
    customer_tax_id_type:
      effectiveDocType === 'INVOICE'
        ? isCredit
          ? payload.cxcDocType || 'TAX'
          : payload.posTaxIdType.trim() || null
        : null,
    customer_tax_id_number:
      effectiveDocType === 'INVOICE'
        ? (isCredit ? payload.cxcDocNumber : payload.posTaxIdNumber).trim() || null
        : null,
    items: ticket.map((i) => {
      const itemPrice = i.unit_price ?? parseFloat(i.product.price_usd);
      return {
        product_id: i.product.id,
        product_name: i.variant_name ? `${i.product.name} (${i.variant_name})` : i.product.name,
        quantity: i.quantity,
        variant_id: i.variant_id,
        unit_price_usd: itemPrice,
        total_price_usd: Number((itemPrice * i.quantity).toFixed(2)),
        unit_price_primary: itemPrice,
        total_price_primary: Number((itemPrice * i.quantity).toFixed(2)),
        metadata: {
          variant_id: i.variant_id,
          variant_name: i.variant_name,
          batch_id: i.batch_id,
          modifiers: i.selected_modifiers,
          prep_notes: i.prep_notes,
          is_custom_quote: Boolean(i.selected_modifiers && i.selected_modifiers.length > 0),
        },
      };
    }),
    subtotal_usd: taxCalculations.subtotal,
    subtotal_primary: taxCalculations.subtotal,
    discount_usd: taxCalculations.discountAmount,
    discount_primary: taxCalculations.discountAmount,
    tax_usd: taxAmt,
    tax_primary: taxAmt,
    shipping_usd: posDeliveryRate,
    shipping_primary: posDeliveryRate,
    total_usd: Number(totalUsd.toFixed(2)),
    total_primary: Number(totalUsd.toFixed(2)),
    total_secondary: hasSecondary ? Number((totalUsd * effectiveRate).toFixed(2)) : null,
    exchange_rate_applied: effectiveRate > 0 ? effectiveRate : 1.0,
    discounts_applied: appliedDiscounts,
    payment: {
      method: actualPaymentMethod,
      amount: paymentAmount,
      currency: paymentCurrency,
      reference_number:
        payload.paymentRef || (isCredit && payload.cxcExternalRef ? payload.cxcExternalRef : undefined),
    },
    cxc_data: cxcData,
    notes: [
      cxcNoteTag,
      posDeliveryType === 'DELIVERY'
        ? `Delivery: ${selectedPosZone?.name || 'Zona'} · Dirección: ${posDeliveryAddress || payload.customerName} · Cobrado en Mostrador POS-01`
        : `Cobrado en Mostrador POS-01 · ${settings.business_name}${effectiveRate > 0 ? ` (Tasa: ${effectiveRate.toFixed(2)})` : ''}`,
      discNote ? discNote.replace(/^ · /, '') : null,
      posNotes.trim() ? `Observaciones: ${posNotes.trim()}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    sales_rep_id: selectedSalesRepId || null,
    quote_id: activeQuoteId || null,
    shift_id: shiftId,
  };

  const completedSaleBase: Omit<CompletedSale, 'syncStatus' | 'fiscalDocument'> = {
    ticketRef,
    totalUsd,
    totalSecondary: hasSecondary ? Number((totalUsd * effectiveRate).toFixed(2)) : undefined,
    itemsCount: ticket.reduce((s, i) => s + i.quantity, 0),
    customerName: payload.customerName.trim() || 'Cliente Mostrador',
    paymentMethod: actualPaymentMethod,
    cxcInfo: isCredit
      ? {
          accountType: payload.cxcAccountType,
          downPaymentUsd,
          balanceUsd: Math.max(0, Number((totalUsd - downPaymentUsd).toFixed(2))),
          termDays: parseInt(payload.cxcTermDays, 10) || 30,
          externalRef: payload.cxcExternalRef.trim(),
        }
      : undefined,
    deliveryType: posDeliveryType,
    deliveryRate: posDeliveryRate,
    deliveryZoneName: selectedPosZone?.name,
    deliveryAddress: posDeliveryAddress,
    tableLabel: selectedTable?.label,
    items: ticket.map((i) => ({
      name: i.product.name,
      quantity: i.quantity,
      unitPrice: parseFloat(i.product.price_usd),
      subtotal: parseFloat(i.product.price_usd) * i.quantity,
    })),
    timestamp,
  };

  return { saleRecord, completedSaleBase };
}

export function deriveAvailableCategories(
  apiCategories: Array<{ id: string; name: string }>,
  products: Product[]
): Array<{ id: string; name: string }> {
  if (apiCategories.length > 0) return apiCategories;
  const map = new Map<string, string>();
  for (const p of products) {
    if (p.category_id) map.set(p.category_id, p.category_name || 'Categoría');
  }
  return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
}

export function filterPosProducts(
  products: Product[],
  rawQuery: string,
  selectedCategory: string
): Product[] {
  const query = rawQuery.toLowerCase().trim();
  return products.filter((p) => {
    if (selectedCategory !== 'ALL' && p.category_id !== selectedCategory) return false;
    if (!query) return true;
    return (
      p.name.toLowerCase().includes(query) ||
      Boolean(p.sku && p.sku.toLowerCase().includes(query)) ||
      Boolean(p.barcode && p.barcode.toLowerCase().includes(query)) ||
      Boolean(p.category_name && p.category_name.toLowerCase().includes(query))
    );
  });
}

export function findPosEnterMatch(
  products: Product[],
  rawQuery: string,
  selectedCategory: string
): Product | null {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return null;
  const exact = products.find(
    (p) => (p.barcode && p.barcode.toLowerCase() === q) || (p.sku && p.sku.toLowerCase() === q)
  );
  if (exact) return exact;
  const matches = filterPosProducts(products, rawQuery, selectedCategory);
  return matches.length === 1 ? matches[0] : null;
}

export function buildTicketQtyMap(ticket: TicketItem[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of ticket) {
    map.set(item.product.id, (map.get(item.product.id) || 0) + item.quantity);
  }
  return map;
}
