import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { resolveServerCatalogPrices } from '@/lib/orders/authoritative-pricing';
import { withTenantDb } from '@/lib/db';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { scheduleTenantKdsBroadcast } from '@/lib/realtime/server-broadcast';
import { invalidateTenantCache } from '@/lib/tenant';

export const dynamic = 'force-dynamic';

const TableOrderItemSchema = z.object({
  product_id: z.string().uuid(),
  variant_id: z.string().uuid().optional().nullable(),
  product_name: z.string().min(1),
  quantity: z.number().int().min(1).max(999),
  unit_price_primary: z.number().min(0).optional(),
  modifiers: z
    .array(
      z.object({
        id: z.string().uuid(),
        name: z.string().optional(),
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
  idempotency_key: z.string().trim().uuid().optional().nullable(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id: tableId } = await params;
    assertValidUuid(tableId, 'table_id');
    const ctx = await requireTenantStaffApi(slug, 'pos', 'food_service');
    const { tenant, staff, staffProfileId } = ctx;
    const body = await request.json();

    const headerKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const parsed = TableOrderInputSchema.safeParse({
      ...body,
      idempotency_key: headerKey ?? body?.idempotency_key,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos de comanda inválidos', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { items, covers, customer_name, notes, idempotency_key } = parsed.data;
    const idempKey = idempotency_key ?? headerKey ?? null;

    // Transacción única atómica: bloqueo FOR UPDATE OF t -> apertura de mesa -> orden -> KDS (rollback completo si falla KDS)
    const created = await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      const tableRes = await client.query(
        `SELECT t.id, t.label, COALESCE(t.store_id, z.store_id) AS store_id
         FROM fs_tables t
         LEFT JOIN fs_zones z ON z.id = t.zone_id
         WHERE t.id = $1
         FOR UPDATE OF t`,
        [tableId]
      );
      if ((tableRes.rowCount || 0) === 0) {
        throw new TenantAuthError('La mesa indicada no existe.', 404);
      }
      const tableLabel = String(tableRes.rows[0]?.label || 'Sala');
      let rawStoreId = tableRes.rows[0]?.store_id as string | null;
      if (!rawStoreId) {
        const storeRes = await client.query(
          `SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
        );
        rawStoreId = storeRes.rows[0]?.id || null;
      }
      const storeId = await resolveOperationalStoreId(ctx, rawStoreId, { client });
      if (!storeId) {
        throw new TenantAuthError('No existe una sucursal activa configurada.', 400);
      }

      const storeTzRes = await client.query<{ timezone: string | null }>(
        `SELECT timezone FROM stores WHERE id = $1 LIMIT 1`,
        [storeId]
      );
      const productIds = Array.from(new Set(items.map((it) => it.product_id)));
      const out86Res = await client.query<{ product_id: string; name: string }>(
        `SELECT d.product_id, COALESCE(p.name, d.product_id::text) AS name
         FROM fs_daily_86 d
         LEFT JOIN products p ON p.id = d.product_id
         WHERE d.store_id = $1
           AND d.service_date = platform.fn_store_local_date($2)
           AND d.is_86 = true
           AND d.product_id = ANY($3::uuid[])`,
        [storeId, storeTzRes.rows[0]?.timezone || null, productIds]
      );
      if ((out86Res.rowCount || 0) > 0) {
        const names86 = out86Res.rows.map((r) => r.name).join(', ');
        throw new TenantAuthError(`Productos agotados hoy (86): ${names86}`, 409);
      }

      const openRes = await client.query<{ res: { ticket_id?: string } }>(
        `SELECT platform.rpc_fs_open_table($1, $2, $3, $4, $5, $6) AS res`,
        [tenant.db_schema_name, tableId, staffProfileId, covers, notes || null, idempKey]
      );
      const ticketId = openRes.rows[0]?.res?.ticket_id;
      if (!ticketId) {
        throw new TenantAuthError('No se pudo abrir o recuperar el ticket de la mesa.', 400);
      }

      const settingsRes = await client.query(
        `SELECT exchange_rate, value FROM settings WHERE key = 'general' LIMIT 1`
      );
      const exchangeRate = Math.max(Number(settingsRes.rows[0]?.exchange_rate || 1), 0.0001);
      const settingsVal = (settingsRes.rows[0]?.value || {}) as Record<string, unknown>;
      const recipesEnabled = (settingsVal?.features as Record<string, unknown> | undefined)?.recipes_enabled !== false;
      if (!recipesEnabled) {
        await client.query(`SELECT set_config('app.skip_recipe_consumption', 'true', true)`);
      }

      const pricedLines = await resolveServerCatalogPrices(client, storeId, items);
      const subtotal = pricedLines.reduce((acc, line) => acc + line.total_price_primary, 0);
      const taxableSubtotal = pricedLines.reduce(
        (acc, line) => (line.is_tax_exempt ? acc : acc + line.total_price_primary),
        0
      );
      const nestedTaxes =
        settingsVal.taxes && typeof settingsVal.taxes === 'object'
          ? (settingsVal.taxes as Record<string, unknown>)
          : null;
      const taxEnabled = Boolean(nestedTaxes?.tax_enabled ?? settingsVal.tax_enabled ?? true);
      const taxRate = Math.max(0, Number(nestedTaxes?.tax_rate ?? settingsVal.tax_rate ?? 16)) / 100;
      const pricesIncludeTax = Boolean(
        nestedTaxes?.prices_include_tax ?? settingsVal.prices_include_tax ?? false
      );
      const taxPrimary =
        taxEnabled && taxRate > 0 && !pricesIncludeTax
          ? Number((taxableSubtotal * taxRate).toFixed(2))
          : 0;
      const subtotalPrimary = Number(subtotal.toFixed(2));
      const totalPrimary = Number((subtotalPrimary + taxPrimary).toFixed(2));
      const totalSecondary = Number((totalPrimary * exchangeRate).toFixed(2));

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
        idempotency_key: idempKey || undefined,
        subtotal_primary: subtotalPrimary,
        discount_primary: 0.0,
        tax_primary: taxPrimary,
        shipping_primary: 0.0,
        total_primary: totalPrimary,
        total_secondary: totalSecondary,
        exchange_rate_applied: exchangeRate,
        sales_rep_id: staffProfileId,
        seller_id: staffProfileId,
        notes: orderNote,
        items: items.map((it, idx) => ({
          product_id: it.product_id,
          product_name: pricedLines[idx].product_name,
          quantity: it.quantity,
          unit_price_primary: pricedLines[idx].unit_price_primary,
          total_price_primary: pricedLines[idx].total_price_primary,
          metadata: {
            variant_id: it.variant_id || null,
            modifiers: it.modifiers || [],
            prep_notes: it.prep_notes?.trim() || null,
          },
        })),
      };

      const rpcRes = await client.query(
        `SELECT platform.rpc_core_create_order($1, $2::jsonb) AS res`,
        [tenant.db_schema_name, JSON.stringify(orderPayload)]
      );
      const ordOut = rpcRes.rows[0]?.res;
      if (!ordOut?.success || !ordOut?.order_id) {
        throw new TenantAuthError('No se pudo registrar la comanda de mesa.', 400);
      }
      const orderId = String(ordOut.order_id);
      const orderNumber = String(ordOut.order_number);

      if (ordOut.idempotent === true) {
        const existingRoundRes = await client.query<{ ticket_id: string; round: number }>(
          `SELECT ticket_id, round FROM fs_ticket_orders WHERE order_id = $1 LIMIT 1`,
          [orderId]
        );
        return {
          idempotent: true,
          ticketId: existingRoundRes.rows[0]?.ticket_id || ticketId,
          orderId,
          orderNumber,
          tableLabel,
          round: Number(existingRoundRes.rows[0]?.round || 1),
          totalPrimary: Number(ordOut.total_primary ?? totalPrimary),
        };
      }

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

      await client.query(
        `SELECT platform.rpc_fs_send_to_kitchen($1, $2, $3, $4::jsonb) AS res`,
        [tenant.db_schema_name, orderId, ticketId, JSON.stringify(prepNotesMap)]
      );

      return {
        idempotent: false,
        storeId,
        ticketId,
        orderId,
        orderNumber,
        tableLabel,
        round: nextRound,
        totalPrimary,
      };
    });

    if (!created.idempotent) {
      invalidateTenantCache(slug, 'overlay', 'immediate', created.storeId);
      scheduleTenantKdsBroadcast(slug, {
        type: 'TICKET_CREATED',
        ticketId: created.ticketId,
        orderId: created.orderId,
        storeId: created.storeId,
      });
    }

    return NextResponse.json({
      success: true,
      idempotent: created.idempotent,
      ticket_id: created.ticketId,
      order_id: created.orderId,
      order_number: created.orderNumber,
      table_label: created.tableLabel,
      round: created.round,
      total_primary: created.totalPrimary,
    });
  } catch (error) {
    return safeApiErrorResponse(error, 'Error interno del servidor', {
      defaultStatus: 500,
      logLabel: '[food-service/tables order POST]',
    });
  }
}
