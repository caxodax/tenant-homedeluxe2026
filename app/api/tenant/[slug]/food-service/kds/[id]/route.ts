import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { assertValidUuid, requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { scheduleTenantKdsBroadcast, scheduleTenantOrderBroadcast } from '@/lib/realtime/server-broadcast';
import { FsKitchenUpdateInputSchema } from '@/lib/plugins/food-service';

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

    const { result, orderBroadcast, ticketStoreId, ticketOrderId } = await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const ticketCheck = await client.query<{ store_id: string; order_id: string | null }>(
        `SELECT store_id, order_id FROM fs_kitchen_tickets WHERE id = $1 FOR UPDATE`,
        [kitchenTicketId]
      );
      if ((ticketCheck.rowCount || 0) === 0) {
        throw new TenantAuthError('Comanda no encontrada', 404);
      }
      if (scopedStoreId && ticketCheck.rows[0].store_id !== scopedStoreId) {
        throw new TenantAuthError('No autorizado para actualizar comandas de otra sucursal', 403);
      }

      const rpcRes = await client.query(
        `SELECT platform.rpc_fs_kitchen_update($1, $2, $3, $4) AS result`,
        [
          tenant.db_schema_name,
          parsed.data.kitchen_ticket_id,
          parsed.data.item_ids || null,
          parsed.data.action,
        ]
      );
      const updResult = rpcRes.rows[0]?.result;

      let broadcastPayload: Parameters<typeof scheduleTenantOrderBroadcast>[1] | null = null;
      if (updResult?.status === 'READY' && ticketCheck.rows[0].order_id) {
        const orderUp = await client.query(
          `UPDATE orders
           SET status = 'READY_FOR_PICKUP', updated_at = now()
           WHERE id = $1
             AND status IN ('CONFIRMED', 'PREPARING')
           RETURNING id, order_number, total_primary, customer_name`,
          [ticketCheck.rows[0].order_id]
        );
        if ((orderUp.rowCount || 0) > 0) {
          const o = orderUp.rows[0];
          broadcastPayload = {
            type: 'ORDER_UPDATED',
            orderId: o.id,
            orderNumber: String(o.order_number),
            status: 'READY_FOR_PICKUP',
            totalPrimary: Number(o.total_primary || 0),
            customerName: o.customer_name || undefined,
            source: 'ADMIN',
          };
        }
      }

      return {
        result: updResult,
        orderBroadcast: broadcastPayload,
        ticketStoreId: ticketCheck.rows[0].store_id,
        ticketOrderId: ticketCheck.rows[0].order_id,
      };
    });

    if (orderBroadcast) {
      scheduleTenantOrderBroadcast(slug, orderBroadcast);
    }
    scheduleTenantKdsBroadcast(slug, {
      type: 'TICKET_UPDATED',
      ticketId: kitchenTicketId,
      orderId: ticketOrderId || undefined,
      storeId: ticketStoreId,
      status: result?.status || undefined,
    });

    return NextResponse.json({ success: true, result });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error updating KDS ticket:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}
