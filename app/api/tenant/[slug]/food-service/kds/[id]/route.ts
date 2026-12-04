import { NextRequest, NextResponse } from 'next/server';
import { assertValidTenantSchema, pool } from '@/lib/db';
import { assertValidUuid, requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { broadcastTenantOrderEvent } from '@/lib/realtime/tenant-orders-channel';
import {
  updateKitchenStatus,
  FsKitchenUpdateInputSchema,
} from '@/lib/plugins/food-service';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id: kitchenTicketId } = await params;
    const ctx = await requireTenantStaffApi(slug, 'orders', 'food_service');
    const { tenant } = ctx;
    assertValidUuid(kitchenTicketId, 'ID de comanda');
    const scopedStoreId = await resolveOperationalStoreId(ctx, null, { allowConsolidatedForManagers: true });
    const safeSchema = assertValidTenantSchema(tenant.db_schema_name);

    const ticketCheck = await pool.query(
      `SELECT store_id FROM "${safeSchema}".fs_kitchen_tickets WHERE id = $1 LIMIT 1`,
      [kitchenTicketId]
    );
    if ((ticketCheck.rowCount || 0) === 0) {
      return NextResponse.json({ error: 'Comanda no encontrada' }, { status: 404 });
    }
    if (scopedStoreId && ticketCheck.rows[0].store_id !== scopedStoreId) {
      throw new TenantAuthError('No autorizado para actualizar comandas de otra sucursal', 403);
    }

    const body = await request.json();

    const parsed = FsKitchenUpdateInputSchema.safeParse({
      ...body,
      kitchen_ticket_id: kitchenTicketId,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos de actualización de comanda inválidos', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const result = await updateKitchenStatus(
      tenant.db_schema_name,
      parsed.data.kitchen_ticket_id,
      parsed.data.item_ids || null,
      parsed.data.action
    );

    // Sincronización milimétrica con el Core de Pedidos
    try {
      if (result?.status === 'READY') {
        const safeSchema = assertValidTenantSchema(tenant.db_schema_name);
        const orderUp = await pool.query(
          `UPDATE "${safeSchema}".orders
           SET status = 'READY_FOR_PICKUP', updated_at = now()
           WHERE id = (SELECT order_id FROM "${safeSchema}".fs_kitchen_tickets WHERE id = $1)
             AND status IN ('CONFIRMED', 'PREPARING')
           RETURNING id, order_number, total_primary, customer_name`,
          [parsed.data.kitchen_ticket_id]
        );
        if ((orderUp.rowCount || 0) > 0) {
          const o = orderUp.rows[0];
          await broadcastTenantOrderEvent(slug, {
            type: 'ORDER_UPDATED',
            orderId: o.id,
            orderNumber: String(o.order_number),
            status: 'READY_FOR_PICKUP',
            totalPrimary: Number(o.total_primary || 0),
            customerName: o.customer_name || undefined,
            source: 'ADMIN',
          });
        }
      }
    } catch (syncErr) {
      console.error('Error sincronizando estado de orden desde KDS:', syncErr);
    }

    return NextResponse.json({ success: true, result });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error updating KDS ticket:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}
