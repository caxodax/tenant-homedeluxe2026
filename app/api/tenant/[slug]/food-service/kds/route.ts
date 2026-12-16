import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { scheduleTenantKdsBroadcast } from '@/lib/realtime/server-broadcast';
import {
  getActiveKitchenTickets,
  FsSendToKitchenInputSchema,
} from '@/lib/plugins/food-service';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    // Permiso orders para personal de cocina y meseros
    const ctx = await requireTenantStaffApi(slug, 'orders', 'food_service');
    const storeId = await resolveOperationalStoreId(ctx, request.nextUrl.searchParams.get('store_id'));

    const tickets = await getActiveKitchenTickets(ctx.tenant.db_schema_name, storeId);

    return NextResponse.json({
      success: true,
      store_id: storeId,
      tickets,
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching KDS tickets:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'pos', 'food_service');
    const body = await request.json();

    const parsed = FsSendToKitchenInputSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos de envío a cocina inválidos', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const result = await withTenantDb(
      ctx.tenant.db_schema_name,
      ctx.staffProfileId,
      async (client) => {
        const scope = await resolveAccessibleStoreScope(ctx, undefined, { client });
        const ordRes = await client.query<{ id: string; store_id: string | null }>(
          `SELECT id, store_id FROM orders WHERE id = $1 LIMIT 1`,
          [parsed.data.order_id]
        );
        if (ordRes.rowCount === 0) {
          throw new TenantAuthError('Pedido no encontrado.', 404);
        }
        assertStoreInScope(scope, ordRes.rows[0].store_id, 'pedido', {
          allowNullForGlobalOnly: true,
        });

        if (parsed.data.ticket_id) {
          const tkRes = await client.query<{ id: string; store_id: string | null }>(
            `SELECT tk.id, COALESCE(t.store_id, z.store_id) AS store_id
             FROM fs_table_tickets tk
             JOIN fs_tables t ON t.id = tk.table_id
             LEFT JOIN fs_zones z ON z.id = t.zone_id
             WHERE tk.id = $1 LIMIT 1`,
            [parsed.data.ticket_id]
          );
          if (tkRes.rowCount === 0) {
            throw new TenantAuthError('Comanda de mesa no encontrada.', 404);
          }
          assertStoreInScope(scope, tkRes.rows[0].store_id, 'comanda de mesa', {
            allowNullForGlobalOnly: true,
          });
          if (
            ordRes.rows[0].store_id &&
            tkRes.rows[0].store_id &&
            ordRes.rows[0].store_id !== tkRes.rows[0].store_id
          ) {
            throw new TenantAuthError(
              'La comanda y el pedido pertenecen a sucursales distintas.',
              403
            );
          }
        }

        const r = await client.query(
          `SELECT platform.rpc_fs_send_to_kitchen($1, $2, $3, $4::jsonb) AS result`,
          [
            ctx.tenant.db_schema_name,
            parsed.data.order_id,
            parsed.data.ticket_id || null,
            JSON.stringify(parsed.data.prep_notes || {}),
          ]
        );
        return { result: r.rows[0]?.result, storeId: ordRes.rows[0].store_id };
      }
    );

    scheduleTenantKdsBroadcast(slug, {
      type: 'TICKET_CREATED',
      ticketId: result.result?.kitchen_ticket_id || undefined,
      orderId: parsed.data.order_id,
      storeId: result.storeId,
    });

    return NextResponse.json({ success: true, result: result.result });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error sending order to kitchen:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}
