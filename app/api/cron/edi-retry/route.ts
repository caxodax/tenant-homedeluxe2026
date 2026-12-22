import { NextRequest, NextResponse } from 'next/server';
import { pool, withTenantDb } from '@/lib/db';
import { dispatchEdiById } from '@/lib/fiscal/edi-dispatcher';
import { isValidBearerSecret, safeApiErrorResponse } from '@/lib/security/http-sanitize';

export const dynamic = 'force-dynamic';

interface ActiveTenantTarget {
  id: string;
  slug: string;
  db_schema_name: string;
}

async function handleEdiRetry(request: NextRequest) {
  // S-02 / SEC-09: Fail-closed obligatorio con comparación en tiempo constante
  const authHeader = request.headers.get('authorization');
  if (!isValidBearerSecret(authHeader, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  try {
    const tenantsRes = await pool.query<ActiveTenantTarget>(
      `SELECT id, slug, db_schema_name
       FROM platform.tenants
       WHERE status IN ('active', 'trial')
         AND db_schema_name IS NOT NULL
         AND to_regnamespace(db_schema_name) IS NOT NULL
       ORDER BY created_at ASC`
    );

    let dispatchesFound = 0;
    let processed = 0;
    let accepted = 0;
    let retried = 0;
    let failed = 0;
    const results: Array<{
      slug: string;
      dispatchId: string;
      status: string;
      assignedControlCode?: string | null;
      error?: string;
    }> = [];

    for (const tenant of tenantsRes.rows) {
      let pendingIds: string[] = [];
      try {
        pendingIds = await withTenantDb(tenant.db_schema_name, null, async (client) => {
          const r = await client.query<{ id: string }>(
            `SELECT d.id
             FROM edi_dispatches d
             WHERE (
               (d.status = 'ERROR_RETRYABLE' AND (d.next_retry_at IS NULL OR d.next_retry_at <= now()))
               OR (d.status = 'QUEUED' AND d.created_at <= now() - interval '2 minutes')
             )
             AND EXISTS (
               SELECT 1 FROM edi_provider_configs c
               WHERE c.is_active = true AND c.provider_code = d.provider_code
             )
             ORDER BY d.created_at ASC
             LIMIT 25`
          );
          return r.rows.map((row: { id: string }) => row.id);
        });
      } catch (err) {
        failed++;
        results.push({
          slug: tenant.slug,
          dispatchId: '',
          status: 'TENANT_QUERY_ERROR',
          error: err instanceof Error ? err.message : 'Error consultando cola EDI',
        });
        continue;
      }

      dispatchesFound += pendingIds.length;
      for (const dispatchId of pendingIds) {
        processed++;
        try {
          const out = await dispatchEdiById(tenant.db_schema_name, tenant.slug, dispatchId);
          if (out.status === 'ACCEPTED') accepted++;
          else if (out.status === 'ERROR_RETRYABLE' || out.status === 'PROCESSING') retried++;
          else failed++;

          results.push({
            slug: tenant.slug,
            dispatchId,
            status: out.status,
            assignedControlCode: out.assignedControlCode ?? null,
            ...(out.errorMessage ? { error: out.errorMessage } : {}),
          });
        } catch (err) {
          failed++;
          results.push({
            slug: tenant.slug,
            dispatchId,
            status: 'ERROR',
            error: err instanceof Error ? err.message : 'Error reintentando despacho EDI',
          });
        }
      }
    }

    return NextResponse.json({
      success: failed === 0,
      tenantsChecked: tenantsRes.rows.length,
      dispatchesFound,
      processed,
      accepted,
      retried,
      failed,
      results,
    });
  } catch (error) {
    return safeApiErrorResponse(error, 'Error interno en reintento EDI', {
      defaultStatus: 500,
      logLabel: '[cron/edi-retry]',
    });
  }
}

export async function GET(request: NextRequest) {
  return handleEdiRetry(request);
}

export async function POST(request: NextRequest) {
  return handleEdiRetry(request);
}
