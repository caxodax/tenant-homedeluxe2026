import type { PoolClient } from 'pg';
import { getBnplLabel, getCurrencySymbol, getRateLabel } from '@/lib/utils';

export { getCurrencySymbol, getRateLabel, getBnplLabel };

export interface CrossRateSnapshot {
  rateVesUsd: number | null;
  rateEurUsd: number | null;
}

export interface ConvertCurrencyInput {
  amount: number;
  fromCurrency: string;
  toCurrency: string;
  primaryCurrency: string;
  secondaryCurrency?: string | null;
  exchangeRate?: number | null;
  rateVesUsd?: number | null;
  rateEurUsd?: number | null;
  strict?: boolean;
}

function roundMoney(value: number): number {
  return Number((Number.isFinite(value) ? value : 0).toFixed(2));
}

function normalizeCurrencyCode(
  currency: string | null | undefined,
  primaryCurrency: string,
  secondaryCurrency?: string | null
): string {
  const pri = (primaryCurrency || 'USD').toUpperCase();
  const sec = (secondaryCurrency || pri).toUpperCase();
  const raw = (currency || pri).trim().toUpperCase();
  if (!raw || raw === 'PRIMARY') return pri;
  if (raw === 'LOCAL' || raw === 'SECONDARY') return sec;
  return raw;
}

/**
 * Resuelve la moneda secundaria efectiva de un comercio sin asumir `'VES'` fuera de `local_venezuela`.
 */
export function resolveTenantSecondaryCurrency(
  rawSecondary: string | null | undefined,
  primaryCurrency: string,
  isLocalVenezuela: boolean
): string {
  const pri = (primaryCurrency || 'USD').trim().toUpperCase();
  const sec = (rawSecondary || '').trim().toUpperCase();
  if (sec) return sec;
  return isLocalVenezuela ? (pri === 'VES' ? 'USD' : 'VES') : pri;
}

/**
 * Resuelve la moneda efectiva de un método de pago de caja o transferencias.
 */
export function resolveCashMethodCurrency(
  methodCode: string,
  primaryCurrency: string,
  secondaryCurrency?: string | null,
  configuredCurrency?: string | null
): string {
  const code = (methodCode || '').trim().toUpperCase();
  const pri = (primaryCurrency || 'USD').toUpperCase();
  const sec = (secondaryCurrency || pri).toUpperCase();

  if (code === 'CASH_EUR') return 'EUR';
  if (code === 'CASH_USD') return 'USD';
  if (code === 'CASH_LOCAL' || code === 'PAGO_MOVIL') return sec;
  return normalizeCurrencyCode(configuredCurrency, pri, sec);
}

/**
 * Lee la última tasa oficial BCV (USD y EUR respecto a VES) de forma segura.
 * Tolera comercios sin el plugin local_venezuela usando SAVEPOINT.
 */
export async function fetchLatestCrossRates(client: PoolClient): Promise<CrossRateSnapshot | null> {
  const sp = 'sp_fx_cross_rates';
  await client.query(`SAVEPOINT ${sp}`);
  try {
    const res = await client.query(
      `SELECT rate_ves_usd, rate_eur_usd FROM exchange_rate_history ORDER BY date_rate DESC LIMIT 1`
    );
    await client.query(`RELEASE SAVEPOINT ${sp}`);
    const row = res.rows[0];
    if (!row) return null;
    const ves = Number(row.rate_ves_usd);
    const eur = Number(row.rate_eur_usd);
    return {
      rateVesUsd: Number.isFinite(ves) && ves > 0 ? ves : null,
      rateEurUsd: Number.isFinite(eur) && eur > 0 ? eur : null,
    };
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT ${sp}`).catch(() => {});
    const pgCode = (err as { code?: string } | null)?.code;
    if (pgCode === '42P01' || pgCode === '42703') {
      return null;
    }
    throw err;
  }
}

/**
 * Convierte montos entre moneda primaria, secundaria y EUR usando tasas cruzadas BCV
 * (`rateEurUsd / rateVesUsd`), evitando mezclar EUR con la tasa Bs/USD.
 */
export function convertCurrencyAmount(input: ConvertCurrencyInput): number {
  const pri = (input.primaryCurrency || 'USD').toUpperCase();
  const sec = (input.secondaryCurrency || pri).toUpperCase();
  const from = normalizeCurrencyCode(input.fromCurrency, pri, sec);
  const to = normalizeCurrencyCode(input.toCurrency, pri, sec);
  const amount = Number(input.amount);
  if (!Number.isFinite(amount)) return 0;
  if (from === to) return roundMoney(amount);

  const exRate = Number(input.exchangeRate || 0);
  if (exRate > 0 && sec !== pri) {
    if (from === pri && to === sec) return roundMoney(amount * exRate);
    if (from === sec && to === pri) return roundMoney(amount / exRate);
  }

  const rawVesUsd = Number(input.rateVesUsd || 0);
  const rawEurUsd = Number(input.rateEurUsd || 0);
  const vesPerUsd = rawVesUsd > 0 ? rawVesUsd : pri === 'USD' && sec === 'VES' && exRate > 0 ? exRate : 0;
  const vesPerEur = rawEurUsd > 0 ? rawEurUsd : pri === 'EUR' && sec === 'VES' && exRate > 0 ? exRate : 0;

  if (from === 'EUR' && to === 'USD' && vesPerEur > 0 && vesPerUsd > 0) {
    return roundMoney(amount * (vesPerEur / vesPerUsd));
  }
  if (from === 'USD' && to === 'EUR' && vesPerEur > 0 && vesPerUsd > 0) {
    return roundMoney(amount * (vesPerUsd / vesPerEur));
  }
  if (from === 'EUR' && to === 'VES' && vesPerEur > 0) {
    return roundMoney(amount * vesPerEur);
  }
  if (from === 'VES' && to === 'EUR' && vesPerEur > 0) {
    return roundMoney(amount / vesPerEur);
  }
  if (from === 'USD' && to === 'VES' && vesPerUsd > 0) {
    return roundMoney(amount * vesPerUsd);
  }
  if (from === 'VES' && to === 'USD' && vesPerUsd > 0) {
    return roundMoney(amount / vesPerUsd);
  }

  if (input.strict) {
    throw new Error(`No existe tasa cruzada autorizada para convertir ${from} a ${to}.`);
  }

  // ponytail: sin cross-rate BCV disponible se conserva el monto sin dividir por tasa secundaria ajena
  return roundMoney(amount);
}
