import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { fetchOfficialBcvRate, getCaracasIsoDate } from '@/lib/plugins/local-venezuela';
import { syncBcvRatesForTenants, type BcvSyncTenantTarget } from '@/lib/plugins/bcv-sync-server';
import { isValidBearerSecret, safeApiErrorResponse } from '@/lib/security/http-sanitize';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  // S-02 / SEC-09: Fail-closed obligatorio en todo entorno con comparación en tiempo constante
  const authHeader = request.headers.get('authorization');
  if (!isValidBearerSecret(authHeader, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  try {
    const rateInfo = await fetchOfficialBcvRate();
    if (!rateInfo.usdRate || rateInfo.usdRate <= 0) {
      return NextResponse.json({ error: 'No se pudo obtener la tasa oficial' }, { status: 502 });
    }

    // Buscar todos los inquilinos activos/trial con el plugin local_venezuela activo
    const tenantsRes = await pool.query<BcvSyncTenantTarget>(`
      SELECT t.id, t.slug, t.db_schema_name
      FROM platform.tenants t
      JOIN platform.tenant_plugins tp ON tp.tenant_id = t.id
      WHERE tp.plugin_id = 'local_venezuela'
        AND tp.is_active = true
        AND t.status IN ('active', 'trial')
    `);

    const today = getCaracasIsoDate();
    const { updatedTenants, failedTenants } = await syncBcvRatesForTenants(
      tenantsRes.rows,
      rateInfo,
      today
    );

    return NextResponse.json({
      success: failedTenants.length === 0,
      partial: failedTenants.length > 0 && updatedTenants.length > 0,
      dateRate: today,
      rate: rateInfo.usdRate,
      eur: rateInfo.eurRate,
      usdt: rateInfo.usdtRate,
      source: rateInfo.source,
      timestamp: rateInfo.timestamp,
      updatedTenants,
      failedTenants,
    });
  } catch (error) {
    return safeApiErrorResponse(error, 'Error interno de sincronización', {
      defaultStatus: 500,
      logLabel: '[cron/bcv-sync]',
    });
  }
}
