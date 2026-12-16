import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const disburseSchema = z.object({
  account_id: z.string().uuid('ID de cuenta de tesorería requerido'),
  disbursement_method: z.enum(['TRANSFER', 'PAGO_MOVIL', 'ZELLE', 'CASH', 'BINANCE', 'OTHER']).default('TRANSFER'),
  reference: z.string().trim().optional().nullable(),
  shift_id: z.string().uuid('ID de turno inválido').optional().nullable(),
  idempotency_key: z.string().trim().uuid().optional().nullable(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    assertValidUuid(id, 'run_id');
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payroll_hr');
    assertGlobalStoreAccess(ctx, 'nómina corporativa');
    const { tenant, staffProfileId } = ctx;
    const scope = await resolveAccessibleStoreScope(ctx);

    const body = await request.json();
    const validated = disburseSchema.parse(body);
    const idempotencyKey = extractIdempotencyKey(validated.idempotency_key, request.headers) ?? null;

    return await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      const accRes = await client.query<{ id: string; store_id: string | null; is_active: boolean }>(
        `SELECT id, store_id, is_active FROM cxp_payment_accounts WHERE id = $1 LIMIT 1`,
        [validated.account_id]
      );
      if ((accRes.rowCount || 0) === 0 || !accRes.rows[0].is_active) {
        throw new TenantAuthError('La cuenta de tesorería no existe o está inactiva.', 404);
      }
      assertStoreInScope(scope, accRes.rows[0].store_id, 'cuenta de tesorería', {
        allowNullForGlobalOnly: true,
      });

      if (validated.shift_id) {
        const shiftRes = await client.query(
          `SELECT cs.status, cr.store_id
           FROM cash_shifts cs
           JOIN cash_registers cr ON cr.id = cs.register_id
           WHERE cs.id = $1 LIMIT 1`,
          [validated.shift_id]
        );
        if (shiftRes.rowCount === 0 || shiftRes.rows[0].status !== 'OPEN') {
          throw new TenantAuthError('El turno de caja seleccionado no existe o ya cerró.', 400);
        }
        await resolveOperationalStoreId(ctx, shiftRes.rows[0].store_id, { client });
      }

      const res = await client.query(
        'SELECT platform.rpc_pay_disburse_run($1, $2, $3, $4, $5, $6, $7, $8) as result',
        [
          tenant.db_schema_name,
          id,
          validated.account_id,
          validated.disbursement_method,
          validated.reference || null,
          staffProfileId,
          validated.shift_id || null,
          idempotencyKey,
        ]
      );

      const result = res.rows[0]?.result;
      return NextResponse.json(result);
    });
  } catch (error: unknown) {
    return safeApiErrorResponse(error, 'Error al liquidar nómina', {
      defaultStatus: 500,
      logLabel: '[payroll/runs/disburse POST]',
    });
  }
}
