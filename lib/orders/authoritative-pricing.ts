import type { PoolClient } from 'pg';
import { TenantAuthError } from '@/lib/auth/tenant-guard';
import { convertCurrencyAmount, resolveTenantSecondaryCurrency } from '@/lib/currency';
import type { AutoEmitDocMode, TenantBillingPolicy } from '@/lib/fiscal/types';

export interface PricedOrderLineInput {
  product_id: string;
  product_name?: string;
  quantity: number;
  variant_id?: string | null;
  modifiers?: Array<{ id?: string | null; name?: string; price?: number }>;
  metadata?: Record<string, unknown>;
}

export interface AuthoritativeDiscountPreset {
  id: string;
  name: string;
  type: 'PERCENTAGE' | 'FIXED_AMOUNT';
  value: number;
  is_active?: boolean;
}

export function resolveAuthoritativePosDocType(input: {
  requestedDocType?: AutoEmitDocMode | null;
  billingPolicy: TenantBillingPolicy;
  cxcData?: { document_type?: string | null } | null;
}): AutoEmitDocMode {
  const allowSwitch = input.billingPolicy.pos_allow_cashier_switch !== false;
  if (input.cxcData) {
    if (input.cxcData.document_type === 'FISCAL_INVOICE') return 'INVOICE';
    if (!allowSwitch) return input.billingPolicy.credit_sale_document;
    return input.requestedDocType && input.requestedDocType !== 'NONE'
      ? input.requestedDocType
      : input.billingPolicy.credit_sale_document;
  }
  if (!allowSwitch) return input.billingPolicy.pos_default_document;
  return input.requestedDocType ?? input.billingPolicy.pos_default_document;
}

export interface AuthoritativePosSaleInput {
  lines: Array<{
    quantity: number;
    unit_price_primary: number;
    total_price_primary: number;
    is_tax_exempt?: boolean;
  }>;
  settingsValue?: Record<string, unknown> | null;
  billingPolicy: TenantBillingPolicy;
  defaultRate: number;
  primaryCurrency: string;
  secondaryCurrency?: string | null;
  rateVesUsd?: number | null;
  rateEurUsd?: number | null;
  paymentMethod: string;
  paymentCurrency: string;
  shippingPrimary: number;
  fiscalDocumentType?: AutoEmitDocMode;
  cxcData?: {
    document_type?: 'FISCAL_INVOICE' | 'COMMERCIAL_NOTE';
    down_payment_primary?: number;
    down_payment_usd?: number;
  } | null;
  discountsApplied?: unknown[];
  quoteDiscountPrimary?: number | null;
  isLocalVenezuela: boolean;
  igtfEnabled: boolean;
}

export interface AuthoritativePosSaleTotals {
  subtotalPrimary: number;
  discountPrimary: number;
  sanitizedDiscountsApplied: Array<{
    id: string;
    name: string;
    type: 'PERCENTAGE' | 'FIXED_AMOUNT';
    value: number;
    amount_primary: number;
  }>;
  taxPrimary: number;
  vatAmount: number;
  igtfAmount: number;
  shippingPrimary: number;
  totalPrimary: number;
  totalSecondary: number;
  exchangeRateApplied: number;
  paymentAmount: number;
}

/**
 * R2-02: Recalcula descuentos (solo presets activos o descuento autorizado de cotización),
 * IVA por línea exenta/gravada, IGTF 3% en divisas efectivo, tasa de cambio oficial y total a cobrar.
 */
export function computeAuthoritativePosSaleTotals(
  input: AuthoritativePosSaleInput
): AuthoritativePosSaleTotals {
  let subtotalExempt = 0;
  let subtotalTaxable = 0;
  for (const line of input.lines) {
    const lineTotal = Number(line.total_price_primary || 0);
    if (line.is_tax_exempt) {
      subtotalExempt += lineTotal;
    } else {
      subtotalTaxable += lineTotal;
    }
  }
  const subtotalPrimary = Number((subtotalExempt + subtotalTaxable).toFixed(2));

  const settingsVal = input.settingsValue || {};
  let discountPrimary = 0;
  const sanitizedDiscountsApplied: AuthoritativePosSaleTotals['sanitizedDiscountsApplied'] = [];

  if (input.quoteDiscountPrimary != null) {
    discountPrimary = Number(
      Math.min(subtotalPrimary, Math.max(0, Number(input.quoteDiscountPrimary || 0))).toFixed(2)
    );
    if (discountPrimary > 0) {
      sanitizedDiscountsApplied.push({
        id: 'quote-discount',
        name: 'Descuento Cotización',
        type: 'FIXED_AMOUNT',
        value: discountPrimary,
        amount_primary: discountPrimary,
      });
    }
  } else {
    const discConfig =
      typeof settingsVal.discounts === 'object' && settingsVal.discounts !== null
        ? (settingsVal.discounts as { allow_stacked?: unknown; presets?: unknown })
        : {};
    const allowStacked = Boolean(discConfig.allow_stacked);
    const rawPresets = Array.isArray(discConfig.presets) ? discConfig.presets : [];
    const presetMap = new Map<string, AuthoritativeDiscountPreset>();
    for (const rawPreset of rawPresets) {
      if (!rawPreset || typeof rawPreset !== 'object') continue;
      const p = rawPreset as Record<string, unknown>;
      const id = typeof p.id === 'string' ? p.id.trim() : '';
      const type = p.type === 'PERCENTAGE' || p.type === 'FIXED_AMOUNT' ? p.type : null;
      const value = Number(p.value);
      const isActive = p.is_active !== false;
      if (id && type && Number.isFinite(value) && value >= 0 && isActive) {
        presetMap.set(id, {
          id,
          name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : id,
          type,
          value,
          is_active: true,
        });
      }
    }

    const seenPresetIds = new Set<string>();
    const requestedDiscounts = Array.isArray(input.discountsApplied) ? input.discountsApplied : [];
    let runningDiscount = 0;
    for (const rawReq of requestedDiscounts) {
      if (!allowStacked && sanitizedDiscountsApplied.length >= 1) break;
      const reqId =
        rawReq && typeof rawReq === 'object' && typeof (rawReq as { id?: unknown }).id === 'string'
          ? (rawReq as { id: string }).id.trim()
          : '';
      if (!reqId || seenPresetIds.has(reqId)) continue;
      const preset = presetMap.get(reqId);
      if (!preset) continue;
      seenPresetIds.add(reqId);

      const amount =
        preset.type === 'PERCENTAGE'
          ? Number(((subtotalPrimary * Math.min(100, Math.max(0, preset.value))) / 100).toFixed(2))
          : Number(Math.max(0, preset.value).toFixed(2));
      runningDiscount += amount;
      sanitizedDiscountsApplied.push({
        id: preset.id,
        name: preset.name,
        type: preset.type,
        value: preset.value,
        amount_primary: amount,
      });
    }
    discountPrimary = Number(Math.min(subtotalPrimary, runningDiscount).toFixed(2));
  }

  const netSubtotal = Math.max(0, Number((subtotalPrimary - discountPrimary).toFixed(2)));
  const taxableRatio = subtotalPrimary > 0 ? subtotalTaxable / subtotalPrimary : 0;
  const netTaxable = Math.max(0, subtotalTaxable - discountPrimary * taxableRatio);

  const effectiveDocType = resolveAuthoritativePosDocType({
    requestedDocType: input.fiscalDocumentType,
    billingPolicy: input.billingPolicy,
    cxcData: input.cxcData,
  });

  const nestedTaxes =
    settingsVal.taxes && typeof settingsVal.taxes === 'object'
      ? (settingsVal.taxes as Record<string, unknown>)
      : null;
  const taxEnabled = Boolean(nestedTaxes?.tax_enabled ?? settingsVal.tax_enabled ?? true);
  const taxRate = Math.max(0, Number(nestedTaxes?.tax_rate ?? settingsVal.tax_rate ?? 16)) / 100;
  const pricesIncludeTax = Boolean(
    nestedTaxes?.prices_include_tax ?? settingsVal.prices_include_tax ?? false
  );
  const isTaxActive = effectiveDocType === 'INVOICE' && taxEnabled;

  let vatAmount = 0;
  if (isTaxActive && taxRate > 0) {
    vatAmount = pricesIncludeTax
      ? Number((netTaxable - netTaxable / (1 + taxRate)).toFixed(2))
      : Number((netTaxable * taxRate).toFixed(2));
  }

  const methodUpper = String(input.paymentMethod || '').toUpperCase();
  const isCashDivisas = methodUpper === 'CASH_USD' || methodUpper === 'CASH_EUR';
  const baseForIgtf = pricesIncludeTax ? netSubtotal : netSubtotal + vatAmount;
  const igtfAmount =
    isTaxActive && isCashDivisas && input.isLocalVenezuela && input.igtfEnabled
      ? Number((baseForIgtf * 0.03).toFixed(2))
      : 0;

  const taxPrimary = !isTaxActive
    ? 0
    : pricesIncludeTax
      ? igtfAmount
      : Number((vatAmount + igtfAmount).toFixed(2));

  const shippingPrimary = Number(Math.max(0, Number(input.shippingPrimary || 0)).toFixed(2));
  const totalPrimary = Number((netSubtotal + taxPrimary + shippingPrimary).toFixed(2));
  const normPri = String(input.primaryCurrency || 'USD').toUpperCase();
  const normSec = resolveTenantSecondaryCurrency(
    input.secondaryCurrency,
    normPri,
    input.isLocalVenezuela
  );
  const exchangeRateApplied = Math.max(Number(input.defaultRate || 1), 0.0001);
  const totalSecondary =
    normSec !== normPri && exchangeRateApplied > 0
      ? Number((totalPrimary * exchangeRateApplied).toFixed(2))
      : 0;
  const normPayCur = String(input.paymentCurrency || normPri).toUpperCase();
  const payablePrimary = input.cxcData
    ? Math.min(
        totalPrimary,
        Math.max(0, Number(input.cxcData.down_payment_primary ?? input.cxcData.down_payment_usd ?? 0))
      )
    : totalPrimary;

  let paymentAmount: number;
  if (normPayCur === normPri) {
    paymentAmount = Number(payablePrimary.toFixed(2));
  } else if (normPayCur === normSec && normSec !== normPri) {
    paymentAmount = Number((payablePrimary * exchangeRateApplied).toFixed(2));
  } else {
    try {
      paymentAmount = convertCurrencyAmount({
        amount: payablePrimary,
        fromCurrency: normPri,
        toCurrency: normPayCur,
        primaryCurrency: normPri,
        secondaryCurrency: normSec,
        exchangeRate: exchangeRateApplied,
        rateVesUsd: input.rateVesUsd,
        rateEurUsd: input.rateEurUsd,
        strict: true,
      });
    } catch {
      throw new TenantAuthError(
        `No existe tasa cruzada BCV autorizada para cobrar en ${normPayCur}.`,
        400
      );
    }
  }

  return {
    subtotalPrimary,
    discountPrimary,
    sanitizedDiscountsApplied,
    taxPrimary,
    vatAmount,
    igtfAmount,
    shippingPrimary,
    totalPrimary,
    totalSecondary,
    exchangeRateApplied,
    paymentAmount,
  };
}

export interface PreloadedCatalogMaps {
  storeId: string;
  prodMap: Map<
    string,
    {
      id: string;
      name: string;
      price_primary: string | number;
      is_tax_exempt: boolean;
      is_active: boolean;
      deleted_at: string | null;
      override_available: boolean | null;
      effective_price_primary: string | number | null;
    }
  >;
  varMap: Map<
    string,
    {
      id: string;
      product_id: string;
      price_adjustment_primary: string | number;
      is_active: boolean;
    }
  >;
  modMapByParent: Map<string, Map<string, number>>;
}

/**
 * Precarga en lote catálogo, overrides de sede, variantes y modificadores por sucursal
 * para evitar N+1 en sincronización offline POS.
 */
export async function preloadCatalogForItems(
  client: PoolClient,
  storeId: string,
  items: PricedOrderLineInput[]
): Promise<PreloadedCatalogMaps> {
  const productIds = Array.from(new Set(items.map((i) => i.product_id)));
  if (productIds.length === 0) {
    return { storeId, prodMap: new Map(), varMap: new Map(), modMapByParent: new Map() };
  }

  const variantIds = Array.from(
    new Set(
      items
        .map((i) => i.variant_id || (typeof i.metadata?.variant_id === 'string' ? i.metadata.variant_id : null))
        .filter((v): v is string => Boolean(v && v.trim()))
    )
  );
  const hasModifiers = items.some((i) => {
    const rawMods = i.modifiers ?? (Array.isArray(i.metadata?.modifiers) ? i.metadata?.modifiers : []);
    return Array.isArray(rawMods) && rawMods.length > 0;
  });

  const prodRes = await client.query<{
    id: string;
    name: string;
    price_primary: string | number;
    is_tax_exempt: boolean;
    is_active: boolean;
    deleted_at: string | null;
    override_available: boolean | null;
    effective_price_primary: string | number | null;
  }>(
    `SELECT p.id, p.name, p.price_primary, COALESCE(p.is_tax_exempt, false) AS is_tax_exempt,
            p.is_active, p.deleted_at,
            spo.is_available AS override_available,
            fn_effective_product_price(
              p.price_primary, spo.price_override, spo.promo_price_primary, spo.promo_starts_at, spo.promo_ends_at
            ) AS effective_price_primary
     FROM products p
     LEFT JOIN store_product_overrides spo ON spo.product_id = p.id AND spo.store_id = $2
     WHERE p.id = ANY($1::uuid[])`,
    [productIds, storeId]
  );

  const varRes =
    variantIds.length > 0
      ? await client.query<{
          id: string;
          product_id: string;
          price_adjustment_primary: string | number;
          is_active: boolean;
        }>(
          `SELECT id, product_id, price_adjustment_primary, is_active
           FROM product_variants WHERE id = ANY($1::uuid[])`,
          [variantIds]
        )
      : {
          rows: [] as Array<{
            id: string;
            product_id: string;
            price_adjustment_primary: string | number;
            is_active: boolean;
          }>,
        };

  const modRes = hasModifiers
    ? await client.query<{
        parent_product_id: string;
        mod_id: string;
        price_primary: string | number;
      }>(
        `SELECT pg.product_id AS parent_product_id, opt.id AS mod_id, COALESCE(opt.price_primary, 0) AS price_primary
         FROM fs_product_groups pg
         JOIN fs_modifier_groups mg ON mg.id = pg.group_id AND mg.is_active = true
         JOIN fs_group_modifiers gm ON gm.group_id = mg.id
         JOIN products opt ON opt.id = gm.product_id AND opt.is_active = true AND opt.deleted_at IS NULL
         WHERE pg.product_id = ANY($1::uuid[])`,
        [productIds]
      )
    : {
        rows: [] as Array<{ parent_product_id: string; mod_id: string; price_primary: string | number }>,
      };

  const prodMap = new Map(prodRes.rows.map((r) => [r.id, r]));
  const varMap = new Map(varRes.rows.map((r) => [r.id, r]));
  const modMapByParent = new Map<string, Map<string, number>>();
  for (const mr of modRes.rows) {
    let parentMap = modMapByParent.get(mr.parent_product_id);
    if (!parentMap) {
      parentMap = new Map();
      modMapByParent.set(mr.parent_product_id, parentMap);
    }
    parentMap.set(mr.mod_id, Number(mr.price_primary || 0));
  }

  return { storeId, prodMap, varMap, modMapByParent };
}

/**
 * Recalcula precios unitarios autoritativos desde catálogo, overrides por sede,
 * variantes y modificadores validados en BD (jamás confía en montos del cliente).
 */
export async function resolveServerCatalogPrices(
  client: PoolClient,
  storeId: string,
  items: PricedOrderLineInput[],
  options: { allowInactiveForOffline?: boolean; preloaded?: PreloadedCatalogMaps } = {}
): Promise<
  Array<{
    unit_price_primary: number;
    total_price_primary: number;
    product_name: string;
    is_tax_exempt: boolean;
  }>
> {
  const { prodMap, varMap, modMapByParent } =
    options.preloaded && options.preloaded.storeId === storeId
      ? options.preloaded
      : await preloadCatalogForItems(client, storeId, items);

  return items.map((item) => {
    const prod = prodMap.get(item.product_id);
    if (
      !prod ||
      (!options.allowInactiveForOffline && (!prod.is_active || prod.deleted_at !== null || prod.override_available === false))
    ) {
      throw new TenantAuthError(
        `El producto "${item.product_name || item.product_id}" no está disponible en la sucursal.`,
        400
      );
    }

    const basePrice = Number(prod.effective_price_primary ?? prod.price_primary ?? 0);
    const vId =
      item.variant_id || (typeof item.metadata?.variant_id === 'string' ? item.metadata.variant_id : null);
    let variantAdj = 0;
    if (vId && vId.trim()) {
      const variant = varMap.get(vId);
      if (!variant || variant.product_id !== item.product_id || (!options.allowInactiveForOffline && !variant.is_active)) {
        throw new TenantAuthError(`Variante inválida para "${prod.name}".`, 400);
      }
      variantAdj = Number(variant.price_adjustment_primary || 0);
    }

    const rawMods = item.modifiers ?? (Array.isArray(item.metadata?.modifiers) ? item.metadata?.modifiers : []);
    let modsPrice = 0;
    if (Array.isArray(rawMods) && rawMods.length > 0) {
      const allowedMods = modMapByParent.get(item.product_id);
      if (!allowedMods) {
        throw new TenantAuthError(`Modificadores no autorizados para "${prod.name}".`, 400);
      }
      for (const m of rawMods) {
        const modId = typeof (m as { id?: unknown })?.id === 'string' ? (m as { id: string }).id.trim() : '';
        if (!modId || !allowedMods.has(modId)) {
          throw new TenantAuthError(`Modificador inválido para "${prod.name}".`, 400);
        }
        modsPrice += allowedMods.get(modId) || 0;
      }
    }

    const unitPricePrimary = Number((basePrice + variantAdj + modsPrice).toFixed(2));
    const totalPricePrimary = Number((unitPricePrimary * item.quantity).toFixed(2));
    return {
      product_name: prod.name,
      unit_price_primary: unitPricePrimary,
      total_price_primary: totalPricePrimary,
      is_tax_exempt: Boolean(prod.is_tax_exempt),
    };
  });
}
