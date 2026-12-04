import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { openTable, sendToKitchen } from '@/lib/plugins/food-service';
import { withTenantDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

const TableOrderItemSchema = z.object({
  product_id: z.string().uuid(),
  variant_id: z.string().uuid().optional().nullable(),
  product_name: z.string().min(1),
  quantity: z.number().int().min(1),
  unit_price_primary: z.number().min(0),
  modifiers: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string(),
        price: z.number().optional(),
      })
    )
    .optional()
    .default([]),
  prep_notes: z.string().max(200).optional().nullable(),
});

const TableOrderInputSchema = z.object({
  items: z.array(TableOrderItemSchema).min(1, 'La comanda debe tener al menos 1 producto'),
  covers: z.number().int().min(1).optional().default(2),
  customer_name: z.string().max(120).optional().nullable(),
  notes: z.string().max(300).optional().nullable(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id: tableId } = await params;
    const { tenant, staff, staffProfileId } = await requireTenantStaffApi(slug, 'pos', 'food_service');
    const body = await request.json();

    const parsed = TableOrderInputSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos de comanda inválidos', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { items, covers, customer_name, notes } = parsed.data;

    // 1. Abrir mesa o recuperar ticket abierto
    const openResult = await openTable(
      tenant.db_schema_name,
      tableId,
      staffProfileId,
      covers,
      notes || null
    );
    const ticketId = openResult?.ticket_id as string;
    if (!ticketId) {
      return NextResponse.json({ error: 'No se pudo abrir o recuperar el ticket de la mesa.' }, { status: 500 });
    }

    // 2. Crear orden atómica en la sede real de la mesa vía rpc_core_create_order (descuento de stock + recetas)
    const created = await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      const tableRes = await client.query(
        `SELECT t.label, COALESCE(t.store_id, z.store_id) AS store_id
         FROM fs_tables t
         LEFT JOIN fs_zones z ON z.id = t.zone_id
         WHERE t.id = $1`,
        [tableId]
      );
      if ((tableRes.rowCount || 0) === 0) {
        throw new TenantAuthError('La mesa indicada no existe.', 404);
      }
      const tableLabel = tableRes.rows[0]?.label || 'Sala';
      let storeId = tableRes.rows[0]?.store_id as string | null;

      if (!storeId) {
        const storeRes = await client.query(
          `SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
        );
        storeId = storeRes.rows[0]?.id || null;
      }
      if (!storeId) {
        throw new TenantAuthError('No existe una sucursal activa configurada.', 400);
      }

      const settingsRes = await client.query(
        `SELECT exchange_rate, value FROM settings WHERE key = 'general' LIMIT 1`
      );
      const exchangeRate = Math.max(Number(settingsRes.rows[0]?.exchange_rate || 1), 1);
      const recipesEnabled = settingsRes.rows[0]?.value?.features?.recipes_enabled !== false;
      if (!recipesEnabled) {
        await client.query(`SELECT set_config('app.skip_recipe_consumption', 'true', true)`);
      }

      const subtotal = items.reduce(
        (acc, it) => acc + Math.round(it.unit_price_primary * it.quantity * 100) / 100,
        0
      );
      const totalPrimary = Math.round(subtotal * 100) / 100;
      const totalSecondary = Math.round(totalPrimary * exchangeRate * 100) / 100;

      const orderNote = [
        `Mesa ${tableLabel}`,
        `Mesero: ${staff.full_name}`,
        notes?.trim() ? notes.trim() : null,
      ]
        .filter(Boolean)
        .join(' · ');

      const orderPayload = {
        order_source: 'DINE_IN',
        store_id: storeId,
        customer_name: customer_name?.trim() || `Mesa ${tableLabel}`,
        customer_phone: '0000000000',
        delivery_type: 'DINE_IN',
        subtotal_primary: totalPrimary,
        discount_primary: 0.0,
        tax_primary: 0.0,
        shipping_primary: 0.0,
        total_primary: totalPrimary,
        total_secondary: totalSecondary,
        exchange_rate_applied: exchangeRate,
        sales_rep_id: staffProfileId,
        seller_id: staffProfileId,
        notes: orderNote,
        items: items.map((it) => {
          const lineTotal = Math.round(it.unit_price_primary * it.quantity * 100) / 100;
          return {
            product_id: it.product_id,
            product_name: it.product_name,
            quantity: it.quantity,
            unit_price_primary: it.unit_price_primary,
            total_price_primary: lineTotal,
            metadata: {
              variant_id: it.variant_id || null,
              modifiers: it.modifiers || [],
              prep_notes: it.prep_notes?.trim() || null,
              is_custom_quote: true,
            },
          };
        }),
      };

      const rpcRes = await client.query(
        `SELECT platform.rpc_core_create_order($1, $2::jsonb) AS res`,
        [tenant.db_schema_name, JSON.stringify(orderPayload)]
      );
      const ordOut = rpcRes.rows[0]?.res;
      if (!ordOut?.success || !ordOut?.order_id) {
        throw new Error('No se pudo registrar la comanda de mesa.');
      }
      const orderId = ordOut.order_id as string;
      const orderNumber = ordOut.order_number as string;

      await client.query(`UPDATE orders SET status = 'PREPARING', updated_at = now() WHERE id = $1`, [orderId]);

      const oiNotesRes = await client.query(
        `SELECT id, metadata->>'prep_notes' AS prep_notes
         FROM order_items
         WHERE order_id = $1 AND NULLIF(trim(COALESCE(metadata->>'prep_notes', '')), '') IS NOT NULL`,
        [orderId]
      );
      const prepNotesMap: Record<string, string> = {};
      for (const r of oiNotesRes.rows) {
        prepNotesMap[r.id] = r.prep_notes;
      }

      const roundRes = await client.query(
        `SELECT COALESCE(MAX(round), 0) + 1 AS next_round FROM fs_ticket_orders WHERE ticket_id = $1`,
        [ticketId]
      );
      const nextRound = Number(roundRes.rows[0]?.next_round || 1);

      await client.query(
        `INSERT INTO fs_ticket_orders (ticket_id, order_id, round) VALUES ($1, $2, $3)
         ON CONFLICT (ticket_id, order_id) DO NOTHING`,
        [ticketId, orderId, nextRound]
      );

      await client.query(
        `UPDATE fs_tables SET status = 'OCCUPIED' WHERE id = $1 AND status IN ('FREE', 'BILL_REQUESTED')`,
        [tableId]
      );

      return {
        orderId,
        orderNumber,
        tableLabel,
        round: nextRound,
        totalPrimary,
        prepNotesMap,
      };
    });

    // 3. Disparar comanda al KDS (Cocina)
    await sendToKitchen(tenant.db_schema_name, created.orderId, ticketId, created.prepNotesMap);

    return NextResponse.json({
      success: true,
      ticket_id: ticketId,
      order_id: created.orderId,
      order_number: created.orderNumber,
      table_label: created.tableLabel,
      round: created.round,
      total_primary: created.totalPrimary,
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error sending table order to kitchen:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error interno del servidor' },
      { status: 500 }
    );
  }
}
