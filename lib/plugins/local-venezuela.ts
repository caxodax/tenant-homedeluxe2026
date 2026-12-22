/**
 * MarketOS — Plugin Local Venezuela (`local_venezuela`)
 * Módulo de dominio bimonetario, fiscal y bancario nacional (VET).
 * Principio Ponytail: Cero dependencias externas pesadas, funciones puras y tipado estricto.
 */
import type { LocalizationFiscalPreset } from '@/lib/fiscal/types';

// ============================================================================
// 1. BANCOS NACIONALES (SUDEBAN)
// ============================================================================

export interface VenezuelanBank {
  code: string;
  name: string;
  shortName: string;
}

export const VENEZUELAN_BANKS: VenezuelanBank[] = [
  { code: '0102', name: 'Banco de Venezuela, S.A. Banco Universal', shortName: 'Banco de Venezuela' },
  { code: '0104', name: 'Venezolano de Crédito, S.A. Banco Universal', shortName: 'Venezolano de Crédito' },
  { code: '0105', name: 'Mercantil, C.A. Banco Universal', shortName: 'Mercantil' },
  { code: '0108', name: 'Banco Provincial, S.A. Banco Universal', shortName: 'BBVA Provincial' },
  { code: '0114', name: 'Bancaribe C.A. Banco Universal', shortName: 'Bancaribe' },
  { code: '0115', name: 'Banco Exterior, C.A. Banco Universal', shortName: 'Banco Exterior' },
  { code: '0128', name: 'Banco Caroní, C.A. Banco Universal', shortName: 'Banco Caroní' },
  { code: '0134', name: 'Banesco Banco Universal, C.A.', shortName: 'Banesco' },
  { code: '0137', name: 'Banco Sofitasa Banco Universal, C.A.', shortName: 'Banco Sofitasa' },
  { code: '0138', name: 'Banco Plaza, C.A. Banco Universal', shortName: 'Banco Plaza' },
  { code: '0151', name: 'BFC Banco Fondo Común, C.A. Banco Universal', shortName: 'Banco Fondo Común' },
  { code: '0156', name: '100% Banco, Banco Universal C.A.', shortName: '100% Banco' },
  { code: '0157', name: 'DelSur, Banco Universal C.A.', shortName: 'DelSur' },
  { code: '0163', name: 'Banco del Tesoro, C.A. Banco Universal', shortName: 'Banco del Tesoro' },
  { code: '0166', name: 'Banco Agrícola de Venezuela, C.A. Banco Universal', shortName: 'Banco Agrícola' },
  { code: '0168', name: 'Bancrecer, S.A. Banco Microfinanciero', shortName: 'Bancrecer' },
  { code: '0169', name: 'Mi Banco, Banco Microfinanciero C.A.', shortName: 'Mi Banco' },
  { code: '0171', name: 'Banco Activo, C.A. Banco Universal', shortName: 'Banco Activo' },
  { code: '0172', name: 'Bancamiga Banco Universal, C.A.', shortName: 'Bancamiga' },
  { code: '0174', name: 'Banplus Banco Universal, C.A.', shortName: 'Banplus' },
  { code: '0175', name: 'Banco Bicentenario del Pueblo, Banco Universal C.A.', shortName: 'Banco Bicentenario' },
  { code: '0177', name: 'Banco de la Fuerza Armada Nacional Bolivariana (BANFANB)', shortName: 'BANFANB' },
  { code: '0191', name: 'Banco Nacional de Crédito, C.A. Banco Universal', shortName: 'Banco Nacional de Crédito (BNC)' },
];

export function getBankByCode(code: string): VenezuelanBank | undefined {
  return VENEZUELAN_BANKS.find((b) => b.code === code.trim());
}

export function getBankByName(name: string): VenezuelanBank | undefined {
  const normalized = name.toLowerCase().trim();
  return VENEZUELAN_BANKS.find(
    (b) => b.shortName.toLowerCase().includes(normalized) || b.name.toLowerCase().includes(normalized)
  );
}

// ============================================================================
// 2. VALIDACIONES DE IDENTIDAD Y TELÉFONOS MÓVILES
// ============================================================================

/**
 * Valida prefijos móviles venezolanos (0412, 0414, 0424, 0416, 0426)
 * Acepta tanto 04XX (11 dígitos) como +584XX / 584XX (12 dígitos).
 */
export function isValidVenezuelanMobile(phone: string): boolean {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) {
    const prefix = digits.substring(0, 4);
    return ['0412', '0414', '0424', '0416', '0426'].includes(prefix);
  }
  if (digits.length === 12 && digits.startsWith('58')) {
    const prefix = '0' + digits.substring(2, 5);
    return ['0412', '0414', '0424', '0416', '0426'].includes(prefix);
  }
  return false;
}

/**
 * Valida documentos de identidad venezolanos (Cédula o RIF: V, E, J, G seguido de 6 a 9 dígitos).
 */
export function isValidCedulaOrRif(doc: string): boolean {
  const trimmed = doc.trim().toUpperCase().replace(/[-.]/g, '');
  if (!trimmed) return false;
  return /^([VEJG])(\d{6,9})$/.test(trimmed);
}

/**
 * Valida la entrada completa de datos de un comprobante de Pago Móvil.
 */
export function validatePagoMovilInput(input: {
  phone: string;
  idDoc: string;
  reference: string;
}): { valid: boolean; error?: string } {
  if (!isValidVenezuelanMobile(input.phone)) {
    return {
      valid: false,
      error: 'Teléfono móvil inválido. Debe comenzar con 0412, 0414, 0424, 0416 o 0426.',
    };
  }

  if (!isValidCedulaOrRif(input.idDoc)) {
    return {
      valid: false,
      error: 'Documento inválido. Debe comenzar con V, E, J o G seguido de 6 a 9 números.',
    };
  }

  const cleanRef = input.reference.replace(/\D/g, '');
  if (cleanRef.length < 4) {
    return {
      valid: false,
      error: 'La referencia debe contener al menos los últimos 4 dígitos del comprobante.',
    };
  }

  return { valid: true };
}

// ============================================================================
// 3. CONVERSIÓN, FORMATEO MONETARIO E IGTF (3%)
// ============================================================================

/**
 * Convierte monto en USD a Bolívares (VES) redondeado a 2 decimales.
 */
export function convertUsdToVes(priceUsd: number, exchangeRate: number): number {
  if (priceUsd <= 0 || exchangeRate <= 0) return 0;
  return Number((priceUsd * exchangeRate).toFixed(2));
}

/**
 * Formato oficial venezolano (ej. "Bs. 1.250,50").
 */
export function formatBs(amount: number): string {
  const safe = isNaN(amount) ? 0 : amount;
  return `Bs. ${new Intl.NumberFormat('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe)}`;
}

export interface IgtfCalculationResult {
  baseAmountUsd: number;
  igtfPercentage: number;
  igtfAmountUsd: number;
  totalWithIgtfUsd: number;
  igtfAmountVes?: number;
  totalWithIgtfVes?: number;
}

/**
 * Calcula el Impuesto a las Grandes Transacciones Financieras (IGTF 3%)
 * Aplicable exclusivamente a pagos en divisas efectivo (CASH_USD) o similares.
 */
export function calculateIgtf(
  amountUsd: number,
  exchangeRate?: number,
  igtfPercentage: number = 3
): IgtfCalculationResult {
  if (amountUsd <= 0) {
    return {
      baseAmountUsd: 0,
      igtfPercentage,
      igtfAmountUsd: 0,
      totalWithIgtfUsd: 0,
      ...(exchangeRate ? { igtfAmountVes: 0, totalWithIgtfVes: 0 } : {}),
    };
  }

  const rateMultiplier = igtfPercentage / 100;
  const igtfAmountUsd = Number((amountUsd * rateMultiplier).toFixed(2));
  const totalWithIgtfUsd = Number((amountUsd + igtfAmountUsd).toFixed(2));

  let igtfAmountVes: number | undefined;
  let totalWithIgtfVes: number | undefined;

  if (exchangeRate && exchangeRate > 0) {
    igtfAmountVes = Number((igtfAmountUsd * exchangeRate).toFixed(2));
    totalWithIgtfVes = Number((totalWithIgtfUsd * exchangeRate).toFixed(2));
  }

  return {
    baseAmountUsd: amountUsd,
    igtfPercentage,
    igtfAmountUsd,
    totalWithIgtfUsd,
    igtfAmountVes,
    totalWithIgtfVes,
  };
}

// ============================================================================
// 4. CLIENTE RESILIENTE DE TASA OFICIAL BCV (SEGUNDO PLANO)
// ============================================================================

export interface BcvRateInfo {
  usdRate: number;
  eurRate?: number;
  usdtRate?: number;
  source: string;
  timestamp: string;
}

let memoryBcvCache: {
  data: BcvRateInfo;
  expiresAt: number;
} | null = null;

export const ALCAMBIO_GRAPHQL_URL = 'https://api.alcambio.app/graphql';
export const BCV_API_URL = 'https://bcv.today/api/v1/rate.json';

/**
 * Consulta la tasa oficial BCV de forma desatendida con fallback en cascada.
 * Memoria caché de 1 hora TTL para evitar saturación de red.
 */
export async function fetchOfficialBcvRate(): Promise<BcvRateInfo> {
  if (memoryBcvCache && Date.now() < memoryBcvCache.expiresAt) {
    return memoryBcvCache.data;
  }

  // 1. Primario: AlCambio GraphQL
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);

    const query = `
      query getRates {
        getCountryConversions(payload: { countryCode: "VE" }) {
          dateBcv
          conversionRates {
            type
            official
            baseValue
            rateCurrency {
              code
            }
          }
        }
        getBinanceP2PAverages {
          sellAverage
          buyAverage
        }
      }
    `;

    const res = await fetch(ALCAMBIO_GRAPHQL_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MarketOS-LocalVenezuela/1.0',
        Accept: 'application/json',
      },
      body: JSON.stringify({ query }),
      signal: controller.signal,
    }).finally(() => clearTimeout(timeoutId));

    if (res.ok) {
      const json = await res.json();
      type ConvRateRow = { official?: boolean; rateCurrency?: { code?: string }; type?: string; baseValue?: number | string };
      const rates: ConvRateRow[] = json.data?.getCountryConversions?.conversionRates || [];
      const binance = json.data?.getBinanceP2PAverages;

      const officialUsd =
        rates.find(
          (r) =>
            r.official === true &&
            r.rateCurrency?.code === 'USD' &&
            (r.type === 'SECONDARY' || r.type === 'OTHER')
        ) ||
        rates.find((r) => r.official === true && r.rateCurrency?.code === 'USD');

      const officialEur =
        rates.find(
          (r) =>
            r.official === true &&
            r.rateCurrency?.code === 'EUR' &&
            (r.type === 'SECONDARY' || r.type === 'OTHER')
        ) ||
        rates.find((r) => r.rateCurrency?.code === 'EUR');

      let usdtRate: number | undefined;
      if (binance?.buyAverage && binance?.sellAverage) {
        const buy = Number(binance.buyAverage);
        const sell = Number(binance.sellAverage);
        if (!isNaN(buy) && !isNaN(sell) && buy > 0 && sell > 0) {
          usdtRate = Number(((buy + sell) / 2).toFixed(4));
        }
      }

      const usdRate = officialUsd ? Number(officialUsd.baseValue) : 0;
      const eurRate = officialEur ? Number(Number(officialEur.baseValue).toFixed(4)) : undefined;

      if (usdRate > 0) {
        const result: BcvRateInfo = {
          usdRate: Number(usdRate.toFixed(4)),
          eurRate,
          usdtRate,
          source: 'AlCambio (BCV Oficial)',
          timestamp: new Date().toISOString(),
        };

        memoryBcvCache = {
          data: result,
          expiresAt: Date.now() + 3600 * 1000,
        };
        return result;
      }
    }
  } catch (err) {
    console.warn('[local_venezuela] AlCambio fetch failed, trying backup:', err instanceof Error ? err.message : err);
  }

  // 2. Respaldo: bcv.today
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);

    const res = await fetch(BCV_API_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    }).finally(() => clearTimeout(timeoutId));

    if (res.ok) {
      const data = await res.json();
      const usdRate = typeof data.USD === 'number' ? data.USD : data.usd?.rate ?? 0;
      if (usdRate > 0) {
        const result: BcvRateInfo = {
          usdRate: Number(usdRate.toFixed(4)),
          source: 'bcv.today',
          timestamp: data.updated_at || new Date().toISOString(),
        };
        memoryBcvCache = {
          data: result,
          expiresAt: Date.now() + 3600 * 1000,
        };
        return result;
      }
    }
  } catch (err) {
    console.warn('[local_venezuela] Backup bcv.today failed:', err instanceof Error ? err.message : err);
  }

  // 3. Fallback de contingencia offline
  return {
    usdRate: 904.4485,
    source: 'BCV_FALLBACK_OFFLINE',
    timestamp: new Date().toISOString(),
  };
}

// ============================================================================
// 4.1 REGÍMENES DE CONVERSIÓN A BOLÍVARES (V4)
// ============================================================================

export type BcvRegimeMode =
  | 'bcv_direct'
  | 'bcv_average'
  | 'bcv_cross_eur'
  | 'custom_spread';

export interface BcvRegimeConfig {
  mode: BcvRegimeMode;
  customRate?: number;
}

export function calculateEffectiveRate(
  regime: BcvRegimeConfig,
  liveRates: BcvRateInfo,
  primaryCurrency: string = 'USD'
): number {
  const usd = liveRates.usdRate > 0 ? liveRates.usdRate : 904.4485;
  const eur = (liveRates.eurRate && liveRates.eurRate > 0) ? liveRates.eurRate : usd;

  switch (regime.mode) {
    case 'bcv_average':
      return Number(((usd + eur) / 2).toFixed(4));
    case 'bcv_cross_eur':
      return Number(eur.toFixed(4));
    case 'custom_spread':
      return regime.customRate && regime.customRate > 0
        ? Number(regime.customRate.toFixed(4))
        : Number(usd.toFixed(4));
    case 'bcv_direct':
    default:
      return primaryCurrency === 'EUR' ? Number(eur.toFixed(4)) : Number(usd.toFixed(4));
  }
}

// ============================================================================
// 5. PRESET FISCAL INTERNACIONAL Y EXPORTADORES SENIAT (FASE 22)
// ============================================================================

export const VENEZUELA_FISCAL_PRESET: LocalizationFiscalPreset = {
  countryCode: 'VE',
  defaultTaxRates: [
    { code: 'EXEMPT_0', name: 'Exento / No Sujeto (0%)', taxScope: 'LINE_TAX', taxCategory: 'EXEMPT', ratePercent: 0, isExempt: true },
    { code: 'VAT_GENERAL_16', name: 'IVA General (16%)', taxScope: 'LINE_TAX', taxCategory: 'STANDARD', ratePercent: 16 },
    { code: 'VAT_REDUCED_8', name: 'IVA Reducido (8%)', taxScope: 'LINE_TAX', taxCategory: 'REDUCED', ratePercent: 8 },
    { code: 'VAT_LUXURY_31', name: 'IVA Suntuario (31%)', taxScope: 'LINE_TAX', taxCategory: 'ADDITIONAL', ratePercent: 31 },
    {
      code: 'FX_CASH_SURCHARGE_3',
      name: 'Recargo Divisas Efectivo IGTF (3%)',
      taxScope: 'PAYMENT_METHOD_TAX',
      taxCategory: 'SURCHARGE',
      ratePercent: 3,
      appliesToCurrencies: ['USD', 'EUR'],
      appliesToMethods: ['CASH_USD', 'CASH_EUR'],
    },
  ],
  defaultWithholdingConcepts: [
    { code: 'WHT_VAT_75', name: 'Retención IVA Contribuyente 75%', taxCategory: 'INDIRECT_TAX', externalConceptCode: 'IVA-75', voucherTypeCode: 'IVA', baseType: 'TAX_AMOUNT', minBasePrimary: 0, ratePercent: 75 },
    { code: 'WHT_VAT_100', name: 'Retención IVA Total 100%', taxCategory: 'INDIRECT_TAX', externalConceptCode: 'IVA-100', voucherTypeCode: 'IVA', baseType: 'TAX_AMOUNT', minBasePrimary: 0, ratePercent: 100 },
    { code: 'WHT_ISLR_NAT_1', name: 'Retención ISLR Servicios PN (1%)', taxCategory: 'INCOME_TAX', externalConceptCode: '001', voucherTypeCode: 'ISLR', baseType: 'TAXABLE_SUBTOTAL', minBasePrimary: 0, ratePercent: 1 },
    { code: 'WHT_ISLR_JUR_2', name: 'Retención ISLR Servicios PJ (2%)', taxCategory: 'INCOME_TAX', externalConceptCode: '055', voucherTypeCode: 'ISLR', baseType: 'TAXABLE_SUBTOTAL', minBasePrimary: 0, ratePercent: 2 },
    { code: 'WHT_ISLR_HON_3', name: 'Retención ISLR Honorarios PN (3%)', taxCategory: 'INCOME_TAX', externalConceptCode: '003', voucherTypeCode: 'ISLR', baseType: 'TAXABLE_SUBTOTAL', minBasePrimary: 0, ratePercent: 3 },
    { code: 'WHT_ISLR_HON_5', name: 'Retención ISLR Honorarios PJ (5%)', taxCategory: 'INCOME_TAX', externalConceptCode: '053', voucherTypeCode: 'ISLR', baseType: 'TAXABLE_SUBTOTAL', minBasePrimary: 0, ratePercent: 5 },
  ],
  validateTaxId: (_type, value) => isValidCedulaOrRif(value),
  exporters: [
    { id: 'art177_xlsx', label: 'Libro Inventario Art. 177 RLISLR (Excel .xlsx)', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    { id: 'art177_csv', label: 'Libro Inventario Art. 177 RLISLR (CSV)', mimeType: 'text/csv' },
    { id: 'sales_csv', label: 'Libro de Ventas SENIAT (CSV)', mimeType: 'text/csv' },
    { id: 'purchases_csv', label: 'Libro de Compras SENIAT (CSV)', mimeType: 'text/csv' },
    { id: 'iva_txt', label: 'TXT Quincenal Retenciones IVA', mimeType: 'text/plain' },
    { id: 'islr_xml', label: 'XML Mensual Retenciones ISLR', mimeType: 'application/xml' },
  ],
};

export interface CommercialDocForLedger {
  id: string;
  direction: 'SALE' | 'PURCHASE';
  document_type: string;
  document_number: string;
  control_code?: string | null;
  origin_document_number?: string | null;
  issue_date: string;
  status: string;
  party_name: string;
  party_tax_id_type?: string | null;
  party_tax_id_number: string;
  party_tax_regime?: string | null;
  operation_scope?: string | null;
  is_contingency?: boolean | null;
  exchange_rate_applied: number | string;
  subtotal_exempt_primary: number | string;
  subtotal_taxable_primary: number | string;
  line_tax_total_primary: number | string;
  payment_surcharge_base_primary?: number | string;
  payment_surcharge_tax_primary?: number | string;
  tax_breakdown?: unknown;
  withheld_vat_primary?: number | string | null;
  withholding_voucher_number?: string | null;
  withholding_voucher_date?: string | null;
  total_primary: number | string;
  total_secondary?: number | string;
}

export interface InventoryValuationLine {
  line_no: number;
  product_id: string;
  variant_id: string | null;
  sku: string;
  description: string;
  category_name: string;
  opening_qty: number;
  opening_unit_cost_sec: number;
  opening_cost_sec: number;
  purchase_in_qty: number;
  purchase_in_sec: number;
  purchase_return_qty: number;
  purchase_return_sec: number;
  sale_out_qty: number;
  sale_out_sec: number;
  sale_return_qty: number;
  sale_return_sec: number;
  internal_use_qty: number;
  internal_use_sec: number;
  shrinkage_qty: number;
  shrinkage_sec: number;
  adjustment_qty: number;
  adjustment_sec: number;
  closing_qty: number;
  closing_unit_cost_sec: number;
  closing_cost_sec: number;
  opening_cost_pri: number;
  closing_cost_pri: number;
}

export interface InventoryValuationLedgerResult {
  success: boolean;
  period: string;
  is_consolidated: boolean;
  store_ids: string[] | null;
  scope_label: string;
  primary_currency: string;
  secondary_currency: string;
  business_name: string;
  tax_id: string;
  summary: {
    sku_count: number;
    opening_qty: number;
    opening_cost_sec: number;
    opening_cost_pri: number;
    purchase_in_qty: number;
    purchase_in_sec: number;
    purchase_return_qty: number;
    purchase_return_sec: number;
    sale_out_qty: number;
    sale_out_sec: number;
    sale_return_qty: number;
    sale_return_sec: number;
    internal_use_qty: number;
    internal_use_sec: number;
    shrinkage_qty: number;
    shrinkage_sec: number;
    adjustment_qty: number;
    adjustment_sec: number;
    closing_qty: number;
    closing_cost_sec: number;
    closing_cost_pri: number;
    net_cogs_sec: number;
  };
  lines: InventoryValuationLine[];
}

function toIsoDate(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val || '').slice(0, 10);
}

/**
 * PERF-04: Devuelve la fecha YYYY-MM-DD en zona horaria Venezuela (`America/Caracas`, UTC-4).
 */
export function getCaracasIsoDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Caracas',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * SEC-09: Neutraliza CSV Formula Injection (CWE-1236) en celdas con prefijo =, +, -, @, \t o \r.
 */
export function sanitizeCsvCell(value: unknown): string {
  const flat = String(value ?? '').replace(/[\r\n]+/g, ' ');
  const safe = /^[\t\r]|^\s*[=+\-@]/.test(flat) ? `'${flat}` : flat;
  return `"${safe.replace(/"/g, '""')}"`;
}

<<<<<<< ours
=======
function extractTaxBucketsSec(
  doc: CommercialDocForLedger,
  rate: number,
  sign: number,
  fallbackTaxableSec: number,
  fallbackTaxSec: number
): { base8: number; iva8: number; base16: number; iva16: number; base31: number; iva31: number } {
  const out = { base8: 0, iva8: 0, base16: 0, iva16: 0, base31: 0, iva31: 0 };
  const raw = Array.isArray(doc.tax_breakdown) ? doc.tax_breakdown : [];
  let matchedAny = false;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const cat = String(row.tax_category || '').toUpperCase();
    const pct = Number(row.rate_percent ?? 0);
    if (cat === 'SURCHARGE' || cat === 'EXEMPT' || cat === 'ZERO_RATED' || pct <= 0) continue;
    const baseSec = Number(row.base_primary || 0) * rate * sign;
    const taxSec = Number(row.tax_primary || 0) * rate * sign;
    if (Math.abs(pct - 8) < 0.1 || cat === 'REDUCED') {
      out.base8 += baseSec;
      out.iva8 += taxSec;
      matchedAny = true;
    } else if (Math.abs(pct - 31) < 0.1 || cat === 'ADDITIONAL') {
      out.base31 += baseSec;
      out.iva31 += taxSec;
      matchedAny = true;
    } else {
      out.base16 += baseSec;
      out.iva16 += taxSec;
      matchedAny = true;
    }
  }
  if (!matchedAny && (Math.abs(fallbackTaxableSec) > 0 || Math.abs(fallbackTaxSec) > 0)) {
    out.base16 = fallbackTaxableSec;
    out.iva16 = fallbackTaxSec;
  }
  return out;
}

>>>>>>> theirs
export function generateLedgerCsvFromCommercialDocs(options: {
  direction: 'SALE' | 'PURCHASE';
  docs: CommercialDocForLedger[];
  businessName: string;
  rif: string;
  periodLabel: string;
}): string {
  const { direction, docs, businessName, rif, periodLabel } = options;
  const title = direction === 'SALE'
    ? 'LIBRO DE VENTAS E INGRESOS (Providencia SNAT/2026/00093)'
    : 'LIBRO DE COMPRAS FISCAL (Providencia SNAT/2026/00093)';

  const out: string[] = [
    sanitizeCsvCell(title),
    `"CONTRIBUYENTE:",${sanitizeCsvCell(businessName)}`,
    `"RIF:",${sanitizeCsvCell(rif)}`,
    `"PERIODO:",${sanitizeCsvCell(periodLabel)}`,
    '',
    [
<<<<<<< ours
      'Nro Operación', 'Fecha', 'RIF Tercero', 'Nombre / Razón Social', 'Tipo Doc.',
      'Nro Documento', 'Nro Control', 'Doc. Afectado', 'Estado',
      'Exento (Bs.)', 'Base Imponible (Bs.)', 'IVA (Bs.)', 'IGTF (Bs.)', 'Total (Bs.)', 'Total Divisa', 'Tasa',
=======
      'Nro Operación', 'Fecha', 'RIF Tercero', 'Nombre / Razón Social', 'Condición Fiscal', 'Tipo Doc.',
      'Nro Documento', 'Nro Control', 'Marca Contingencia', 'Doc. Afectado', 'Estado',
      'Exento / No Sujeto (Bs.)', 'Exportaciones (Bs.)',
      'Base Gravada Contribuyente (Bs.)', 'Base Gravada No Contribuyente (Bs.)',
      'Base Imponible 8% (Bs.)', 'IVA 8% (Bs.)',
      'Base Imponible 16% (Bs.)', 'IVA 16% (Bs.)',
      'Base Imponible 31% (Bs.)', 'IVA 31% (Bs.)',
      'Base Imponible Total (Bs.)', 'IVA Total (Bs.)', 'IGTF 3% (Bs.)',
      'IVA Retenido (Bs.)', 'Comprobante Ret. IVA', 'Fecha Comprobante Ret.',
      'Total (Bs.)', 'Total Divisa', 'Tasa',
>>>>>>> theirs
    ].map((h) => sanitizeCsvCell(h)).join(','),
  ];

  docs.forEach((d, idx) => {
    const rate = Math.max(Number(d.exchange_rate_applied || 1), 0.0001);
    const sign = d.status === 'VOIDED' ? 0 : d.document_type === 'CREDIT_NOTE' ? -1 : 1;
    const isExport = String(d.operation_scope || 'DOMESTIC').toUpperCase() === 'EXPORT';
    const rawExemptSec = Number(d.subtotal_exempt_primary || 0) * rate * sign;
    const exportSec = isExport ? rawExemptSec : 0;
    const exemptSec = isExport ? 0 : rawExemptSec;
    const taxableSec = Number(d.subtotal_taxable_primary || 0) * rate * sign;
    const taxSec = Number(d.line_tax_total_primary || 0) * rate * sign;
    const surSec = Number(d.payment_surcharge_tax_primary || 0) * rate * sign;
    const withheldVatSec = Number(d.withheld_vat_primary || 0) * rate * sign;
    const totSec = (Number(d.total_secondary || 0) > 0 ? Number(d.total_secondary) : Number(d.total_primary || 0) * rate) * sign;
    const totPri = Number(d.total_primary || 0) * sign;
    const partyDoc = d.party_tax_id_type ? `${d.party_tax_id_type}-${d.party_tax_id_number}` : d.party_tax_id_number;
    const regime = String(d.party_tax_regime || '').toUpperCase();
    const isTaxpayer =
      regime === 'ORDINARY' ||
      regime === 'SPECIAL_AGENT' ||
      regime === 'COMPANY' ||
      /^[JGP]/i.test(String(d.party_tax_id_type || d.party_tax_id_number || ''));
    const contribLabel = isTaxpayer ? 'Contribuyente' : 'No Contribuyente';
    const buckets = extractTaxBucketsSec(d, rate, sign, taxableSec, taxSec);
    const docTag =
      d.document_type === 'INVOICE' ? 'FAC'
      : d.document_type === 'CREDIT_NOTE' ? 'NC'
      : d.document_type === 'DEBIT_NOTE' ? 'ND'
      : 'NE';

    out.push([
      idx + 1,
      sanitizeCsvCell(toIsoDate(d.issue_date)),
      sanitizeCsvCell(partyDoc),
      sanitizeCsvCell(d.party_name || ''),
<<<<<<< ours
      sanitizeCsvCell(docTag),
      sanitizeCsvCell(d.document_number),
      sanitizeCsvCell(d.control_code || ''),
=======
      sanitizeCsvCell(contribLabel),
      sanitizeCsvCell(docTag),
      sanitizeCsvCell(d.document_number),
      sanitizeCsvCell(d.control_code || ''),
      sanitizeCsvCell(d.is_contingency ? 'CONTINGENCIA' : 'NORMAL'),
>>>>>>> theirs
      sanitizeCsvCell(d.origin_document_number || ''),
      sanitizeCsvCell(d.status),
      exemptSec.toFixed(2),
      exportSec.toFixed(2),
      (isTaxpayer ? taxableSec : 0).toFixed(2),
      (isTaxpayer ? 0 : taxableSec).toFixed(2),
      buckets.base8.toFixed(2),
      buckets.iva8.toFixed(2),
      buckets.base16.toFixed(2),
      buckets.iva16.toFixed(2),
      buckets.base31.toFixed(2),
      buckets.iva31.toFixed(2),
      taxableSec.toFixed(2),
      taxSec.toFixed(2),
      surSec.toFixed(2),
      withheldVatSec.toFixed(2),
      sanitizeCsvCell(d.withholding_voucher_number || ''),
      sanitizeCsvCell(d.withholding_voucher_date ? toIsoDate(d.withholding_voucher_date) : ''),
      totSec.toFixed(2),
      totPri.toFixed(2),
      rate.toFixed(4),
    ].join(','));
  });

  return out.join('\r\n');
}

export function generateInventoryArt177Csv(ledger: InventoryValuationLedgerResult): string {
  const s = ledger.summary;
  const headers = [
    'Nro.', 'Código / SKU', 'Descripción de Mercancía', 'Categoría',
    'Exist. Inicial (Cant.)', 'Costo Unit. Inicial (Bs.)', 'Exist. Inicial (Bs.)',
    'Compras / Entradas (Cant.)', 'Compras / Entradas (Bs.)',
    'Dev. en Compras (Cant.)', 'Dev. en Compras (Bs.)',
    'Ventas / Salidas (Cant.)', 'Costo de Ventas Bruto (Bs.)',
    'Dev. en Ventas (Cant.)', 'Dev. en Ventas (Bs.)',
    'Autoconsumo / Uso Interno (Cant.)', 'Autoconsumo / Uso Interno (Bs.)',
    'Retiros y Mermas (Cant.)', 'Retiros y Mermas (Bs.)',
    'Ajustes / Traslados Netos (Cant.)', 'Ajustes / Traslados Netos (Bs.)',
    'Exist. Final (Cant.)', 'Costo Unit. Final (Bs.)', 'Exist. Final (Bs.)',
  ];

  const out: string[] = [
    sanitizeCsvCell('REGISTRO DETALLADO DE ENTRADAS Y SALIDAS DE MERCANCÍAS — ART. 177 REGLAMENTO LISLR (SENIAT)'),
    `"CONTRIBUYENTE:",${sanitizeCsvCell(ledger.business_name || '')},"RIF:",${sanitizeCsvCell(ledger.tax_id || '')}`,
    `"ALCANCE:",${sanitizeCsvCell(ledger.is_consolidated ? 'CONSOLIDADO FISCAL RIF' : ledger.scope_label)}`,
    `"PERIODO:",${sanitizeCsvCell(ledger.period)},"MONEDA:",${sanitizeCsvCell('Bolívares (Bs.)')}`,
    '',
    headers.map((h) => sanitizeCsvCell(h)).join(','),
  ];

  for (const l of ledger.lines) {
    out.push([
      l.line_no,
      sanitizeCsvCell(l.sku || ''),
      sanitizeCsvCell(l.description || ''),
      sanitizeCsvCell(l.category_name || 'General'),
      Number(l.opening_qty).toFixed(3),
      Number(l.opening_unit_cost_sec).toFixed(4),
      Number(l.opening_cost_sec).toFixed(2),
      Number(l.purchase_in_qty).toFixed(3),
      Number(l.purchase_in_sec).toFixed(2),
      Number(l.purchase_return_qty).toFixed(3),
      Number(l.purchase_return_sec).toFixed(2),
      Number(l.sale_out_qty).toFixed(3),
      Number(l.sale_out_sec).toFixed(2),
      Number(l.sale_return_qty).toFixed(3),
      Number(l.sale_return_sec).toFixed(2),
      Number(l.internal_use_qty).toFixed(3),
      Number(l.internal_use_sec).toFixed(2),
      Number(l.shrinkage_qty).toFixed(3),
      Number(l.shrinkage_sec).toFixed(2),
      Number(l.adjustment_qty).toFixed(3),
      Number(l.adjustment_sec).toFixed(2),
      Number(l.closing_qty).toFixed(3),
      Number(l.closing_unit_cost_sec).toFixed(4),
      Number(l.closing_cost_sec).toFixed(2),
    ].join(','));
  }

  out.push([
    '',
    sanitizeCsvCell('TOTALES DEL PERÍODO'),
    sanitizeCsvCell(`${ledger.lines.length} ítems`),
    '',
    Number(s.opening_qty).toFixed(3),
    '',
    Number(s.opening_cost_sec).toFixed(2),
    Number(s.purchase_in_qty).toFixed(3),
    Number(s.purchase_in_sec).toFixed(2),
    Number(s.purchase_return_qty).toFixed(3),
    Number(s.purchase_return_sec).toFixed(2),
    Number(s.sale_out_qty).toFixed(3),
    Number(s.sale_out_sec).toFixed(2),
    Number(s.sale_return_qty).toFixed(3),
    Number(s.sale_return_sec).toFixed(2),
    Number(s.internal_use_qty).toFixed(3),
    Number(s.internal_use_sec).toFixed(2),
    Number(s.shrinkage_qty).toFixed(3),
    Number(s.shrinkage_sec).toFixed(2),
    Number(s.adjustment_qty).toFixed(3),
    Number(s.adjustment_sec).toFixed(2),
    Number(s.closing_qty).toFixed(3),
    '',
    Number(s.closing_cost_sec).toFixed(2),
  ].join(','));

  return '\uFEFF' + out.join('\r\n');
}

export interface WithholdingExportLine {
  direction?: 'INBOUND_SALE' | 'OUTBOUND_PURCHASE';
  certificate_number: string;
  tax_period: string;
  issued_at: string;
  party_tax_id_type?: string | null;
  party_tax_id_number: string;
  referenced_doc_type: string;
  referenced_doc_sequence: string;
  referenced_doc_control_code?: string | null;
  referenced_doc_date: string;
  doc_total_primary: number | string;
  doc_exempt_primary: number | string;
  taxable_base_primary: number | string;
  doc_tax_rate_percent: number | string;
  doc_tax_amount_primary: number | string;
  withholding_rate_percent: number | string;
  withheld_amount_primary: number | string;
  external_concept_code?: string | null;
  exchange_rate_applied: number | string;
}

export function generateSeniatIvaWithholdingTxt(options: {
  agentRif: string;
  lines: WithholdingExportLine[];
}): string {
  const cleanAgent = options.agentRif.toUpperCase().replace(/[^VEJG0-9]/g, '');
  return options.lines
    .map((l) => {
      const rate = Math.max(Number(l.exchange_rate_applied || 1), 0.0001);
      const supplierRif = `${l.party_tax_id_type || 'J'}${l.party_tax_id_number}`.replace(/[^VEJG0-9]/g, '');
      const docType = l.referenced_doc_type === 'CREDIT_NOTE' ? '03' : l.referenced_doc_type === 'DEBIT_NOTE' ? '02' : '01';
      const opCode = l.direction === 'INBOUND_SALE' ? 'V' : 'C';
      return [
        cleanAgent,
        String(l.tax_period).replace('-', ''),
        toIsoDate(l.referenced_doc_date),
        opCode,
        docType,
        supplierRif,
        l.referenced_doc_sequence,
        l.referenced_doc_control_code || '00',
        (Number(l.doc_total_primary) * rate).toFixed(2),
        (Number(l.taxable_base_primary) * rate).toFixed(2),
        (Number(l.withheld_amount_primary) * rate).toFixed(2),
        '0',
        l.certificate_number,
        (Number(l.doc_exempt_primary || 0) * rate).toFixed(2),
        Number(l.doc_tax_rate_percent || 0).toFixed(2),
        '0',
      ].join('\t');
    })
    .join('\r\n');
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function generateSeniatIslrWithholdingXml(options: {
  agentRif: string;
  periodYYYYMM: string;
  lines: WithholdingExportLine[];
}): string {
  const cleanAgent = escapeXml(options.agentRif.toUpperCase().replace(/[^VEJG0-9]/g, ''));
  const details = options.lines
    .map((l) => {
      const rate = Math.max(Number(l.exchange_rate_applied || 1), 0.0001);
      const rifRetenido = escapeXml(`${l.party_tax_id_type || 'J'}${l.party_tax_id_number}`.replace(/[^VEJG0-9]/g, ''));
      const fechaIso = toIsoDate(l.referenced_doc_date);
      const fechaFmt = `${fechaIso.slice(8, 10)}/${fechaIso.slice(5, 7)}/${fechaIso.slice(0, 4)}`;
      return [
        '  <DetalleRetencion>',
        `    <RifRetenido>${rifRetenido}</RifRetenido>`,
        `    <NumeroFactura>${escapeXml(l.referenced_doc_sequence)}</NumeroFactura>`,
        `    <NumeroControl>${escapeXml(l.referenced_doc_control_code || '00')}</NumeroControl>`,
        `    <FechaOperacion>${fechaFmt}</FechaOperacion>`,
        `    <CodigoConcepto>${escapeXml(l.external_concept_code || '055')}</CodigoConcepto>`,
        `    <MontoOperacion>${(Number(l.taxable_base_primary) * rate).toFixed(2)}</MontoOperacion>`,
        `    <PorcentajeRetencion>${Number(l.withholding_rate_percent).toFixed(2)}</PorcentajeRetencion>`,
        `    <MontoRetenido>${(Number(l.withheld_amount_primary) * rate).toFixed(2)}</MontoRetenido>`,
        '  </DetalleRetencion>',
      ].join('\n');
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<RelacionRetencionesISLR RifAgente="${cleanAgent}" Periodo="${escapeXml(options.periodYYYYMM)}">\n${details}\n</RelacionRetencionesISLR>\n`;
}

export interface AccountingBridgeEntry {
  date: string;
  voucher: string;
  reference: string;
  account_code: string;
  account_name: string;
  description: string;
  debit: number;
  credit: number;
}

export interface AccountingFxDetail {
  date: string;
  source: 'CXC' | 'CXP' | 'TESORERIA';
  reference: string;
  currency: string;
  amount_primary: number;
  origin_rate: number;
  payment_rate: number;
  fx_gain_loss_secondary: number;
  kind: 'GANANCIA' | 'PERDIDA';
}

export interface AccountingBridgeResult {
  success: boolean;
  period: string;
  currency: string;
  business_name: string;
  tax_id: string;
  totals: {
    total_debit: number;
    total_credit: number;
    is_balanced: boolean;
    entry_count: number;
    fx_gain: number;
    fx_loss: number;
    fx_net: number;
  };
  entries: AccountingBridgeEntry[];
  fx_details: AccountingFxDetail[];
}

export function generateAccountingBridgeCsv(result: AccountingBridgeResult): string {
  const out: string[] = [
    sanitizeCsvCell(`ASIENTOS CONTABLES VEN-NIF (PUENTE UNIVERSAL) - PERIODO ${result.period}`),
    `"CONTRIBUYENTE:",${sanitizeCsvCell(result.business_name)}`,
    `"RIF:",${sanitizeCsvCell(result.tax_id || 'S/N')}`,
    `"MONEDA:",${sanitizeCsvCell(result.currency)}`,
    '',
    ['Fecha', 'Comprobante', 'Cuenta', 'Nombre Cuenta', 'Descripción', 'Debe', 'Haber', 'Referencia'].join(','),
  ];

  for (const e of result.entries) {
    out.push(
      [
        sanitizeCsvCell(e.date),
        sanitizeCsvCell(e.voucher),
        sanitizeCsvCell(e.account_code),
        sanitizeCsvCell(e.account_name),
        sanitizeCsvCell(e.description),
        Number(e.debit || 0).toFixed(2),
        Number(e.credit || 0).toFixed(2),
        sanitizeCsvCell(e.reference),
      ].join(',')
    );
  }

  out.push(
    [
      '',
      '',
      '',
      sanitizeCsvCell('TOTALES'),
      sanitizeCsvCell(result.totals.is_balanced ? 'CUADRADO (Debe = Haber)' : 'DESCUADRADO'),
      Number(result.totals.total_debit || 0).toFixed(2),
      Number(result.totals.total_credit || 0).toFixed(2),
      '',
    ].join(',')
  );

  return '\uFEFF' + out.join('\r\n');
}

export function generateFxVarianceCsv(result: AccountingBridgeResult): string {
  const out: string[] = [
    sanitizeCsvCell(`REPORTE DE DIFERENCIAL CAMBIARIO REALIZADO - PERIODO ${result.period}`),
    `"CONTRIBUYENTE:",${sanitizeCsvCell(result.business_name)}`,
    `"RIF:",${sanitizeCsvCell(result.tax_id || 'S/N')}`,
    `"MONEDA:",${sanitizeCsvCell(result.currency)}`,
    '',
    [
      'Fecha',
      'Origen',
      'Documento / Recibo',
      'Moneda Pago',
      'Monto Primario',
      'Tasa Origen',
      'Tasa Pago',
      `Diferencial (${result.currency})`,
      'Tipo',
    ].join(','),
  ];

  for (const row of result.fx_details) {
    out.push(
      [
        sanitizeCsvCell(row.date),
        sanitizeCsvCell(row.source),
        sanitizeCsvCell(row.reference),
        sanitizeCsvCell(row.currency),
        Number(row.amount_primary || 0).toFixed(2),
        Number(row.origin_rate || 0).toFixed(4),
        Number(row.payment_rate || 0).toFixed(4),
        Number(row.fx_gain_loss_secondary || 0).toFixed(2),
        sanitizeCsvCell(row.kind),
      ].join(',')
    );
  }

  out.push('');
  out.push(
    [
      sanitizeCsvCell('RESUMEN'),
      sanitizeCsvCell(`Ganancia: ${Number(result.totals.fx_gain || 0).toFixed(2)}`),
      sanitizeCsvCell(`Pérdida: ${Number(result.totals.fx_loss || 0).toFixed(2)}`),
      sanitizeCsvCell(`Neto: ${Number(result.totals.fx_net || 0).toFixed(2)}`),
    ].join(',')
  );

  return '\uFEFF' + out.join('\r\n');
}
