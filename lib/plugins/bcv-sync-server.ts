import { invalidateTenantCache } from '@/lib/tenant';
import { withTenantDb } from '@/lib/db';
import {
  calculateEffectiveRate,
  getCaracasIsoDate,
  type BcvRateInfo,
  type BcvRegimeConfig,
} from '@/lib/plugins/local-venezuela';

export const BCV_SYNC_CONCURRENCY = 5;

export interface BcvSyncTenantTarget {
  id: string;
  slug: string;
  db_schema_name: string;
}

export interface BcvSyncTenantFailure {
  slug: string;
  error: string;
}

export interface BcvSyncBatchResult {
  dateRate: string;
  updatedTenants: string[];
  failedTenants: BcvSyncTenantFailure[];
}

async function syncSingleTenantBcvRate(
  tenant: BcvSyncTenantTarget,
  rateInfo: BcvRateInfo,
  dateRate: string
): Promise<void> {
  await withTenantDb(tenant.db_schema_name, null, async (client) => {
    // 1. Guardar o actualizar en historial de tasas del comercio
    await client.query(
      `INSERT INTO exchange_rate_history (date_rate, rate_ves_usd, rate_eur_usd, rate_usdt, source)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (date_rate) DO UPDATE
       SET rate_ves_usd = EXCLUDED.rate_ves_usd,
           rate_eur_usd = EXCLUDED.rate_eur_usd,
           rate_usdt = COALESCE(EXCLUDED.rate_usdt, exchange_rate_history.rate_usdt),
           source = EXCLUDED.source,
           created_at = now()`,
      [
        dateRate,
        rateInfo.usdRate,
        rateInfo.eurRate || null,
        rateInfo.usdtRate || null,
        rateInfo.source,
      ]
    );

    // 2. Actualizar configuración activa respetando régimen cambiario y moneda base
    const sRes = await client.query<{
      primary_currency?: string;
      value?: { bcv_regime?: BcvRegimeConfig };
    }>(`SELECT primary_currency, value FROM settings WHERE key = 'general' LIMIT 1`);
    const baseCurr = sRes.rows[0]?.primary_currency || 'USD';
    const regime: BcvRegimeConfig = sRes.rows[0]?.value?.bcv_regime || { mode: 'bcv_direct' };
    const effectiveRate = calculateEffectiveRate(regime, rateInfo, baseCurr);

    await client.query(
      `UPDATE settings
       SET exchange_rate = $1,
           secondary_currency = CASE
             WHEN COALESCE(NULLIF(UPPER(TRIM(primary_currency)), ''), 'USD') = 'VES'
               THEN secondary_currency
             ELSE 'VES'
           END,
           updated_at = now()
       WHERE key = 'general'`,
      [effectiveRate]
    );
  });

  invalidateTenantCache(tenant.slug, 'settings', 'immediate');
}

/**
 * PERF-04 / R2-24: Sincroniza la tasa BCV en lotes con concurrencia acotada
 * aislando cada tenant en un try/catch para no abortar al resto de comercios.
 */
export async function syncBcvRatesForTenants(
  tenants: BcvSyncTenantTarget[],
  rateInfo: BcvRateInfo,
  dateRate: string = getCaracasIsoDate(),
  concurrency: number = BCV_SYNC_CONCURRENCY
): Promise<BcvSyncBatchResult> {
  const updatedTenants: string[] = [];
  const failedTenants: BcvSyncTenantFailure[] = [];
  if (tenants.length === 0) {
    return { dateRate, updatedTenants, failedTenants };
  }

  const workerCount = Math.min(Math.max(1, Math.floor(concurrency) || 1), tenants.length);
  let cursor = 0;

  async function worker() {
    while (cursor < tenants.length) {
      const idx = cursor;
      cursor += 1;
      const tenant = tenants[idx];
      try {
        await syncSingleTenantBcvRate(tenant, rateInfo, dateRate);
        updatedTenants.push(tenant.slug);
      } catch (tenantError) {
        const msg = tenantError instanceof Error ? tenantError.message : 'Error de sincronización';
        console.error(`[cron/bcv-sync] Error sincronizando tenant ${tenant.slug}:`, tenantError);
        failedTenants.push({ slug: tenant.slug, error: msg });
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return {
    dateRate,
    updatedTenants,
    failedTenants,
  };
}
