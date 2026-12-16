import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope, canAssignDriver } from '@/lib/security/rbac-policy';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    const ctx = await requireTenantStaffApi(slug, 'orders', 'delivery_fleet');
    const { tenant, staff, staffProfileId } = ctx;
    if (
      !canAssignDriver({
        role: staff.role,
        customPermissions: staff.custom_permissions,
        isSuperAdmin: ctx.isSuperAdmin,
      })
    ) {
      throw new TenantAuthError('Tu rol no está autorizado para actualizar el estado de despacho.', 403);
    }
    assertValidUuid(id, 'ID de despacho');

    const body = await request.json();
    const { status, failure_reason } = body;

    if (!status || typeof status !== 'string') {
      return NextResponse.json({ error: 'Se requiere status' }, { status: 400 });
    }

    const data = await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      const scope = await resolveAccessibleStoreScope(ctx, undefined, { client });
      const dispatchCheck = await client.query<{ store_id: string | null; status: string }>(
        `SELECT o.store_id, o.status
         FROM df_dispatch_routes dr
         JOIN orders o ON o.id = dr.order_id
         WHERE dr.id = $1
         LIMIT 1`,
        [id]
      );
      if ((dispatchCheck.rowCount || 0) === 0) {
        throw new TenantAuthError('Despacho no encontrado', 404);
      }
      assertStoreInScope(scope, dispatchCheck.rows[0].store_id, 'despacho', {
        allowNullForGlobalOnly: true,
      });

      const orderStatus = String(dispatchCheck.rows[0].status || '').toUpperCase();
      if (orderStatus === 'CANCELLED') {
        throw new TenantAuthError('No se puede actualizar el despacho de un pedido anulado.', 400);
      }
      const nextDispatchStatus = status.trim().toUpperCase();
      if (
        ['EN_ROUTE', 'COMPLETED'].includes(nextDispatchStatus) &&
        ['CREATED', 'PENDING_PAYMENT_VERIFICATION', 'PREORDER_PENDING_REVIEW'].includes(orderStatus)
      ) {
        throw new TenantAuthError(
          'El pedido debe confirmarse antes de pasar a ruta o entrega.',
          400
        );
      }

      const res = await client.query(
        `SELECT platform.rpc_df_update_status($1, $2, $3, $4, $5, $6) AS result`,
        [
          tenant.db_schema_name,
          id,
          status,
          staffProfileId,
          `${staff.role}: ${staff.full_name}`,
          failure_reason || null,
        ]
      );
      return res.rows[0]?.result;
    });

    return NextResponse.json({
      success: true,
      data,
    });
  } catch (error: unknown) {
    return safeApiErrorResponse(error, 'Error al actualizar estado del despacho', {
      defaultStatus: 500,
      logLabel: '[delivery/dispatches status]',
    });
  }
}
