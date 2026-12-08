import { NextRequest, NextResponse } from 'next/server';
import { assertValidTenantSchema, pool, withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import { assertValidUuid, requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { writeTenantAuditLog } from '@/lib/payment-methods';
import { deterministicFiscalUuid } from '@/lib/fiscal/crypto';
import { DEFAULT_BILLING_POLICY } from '@/lib/fiscal/types';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { broadcastTenantOrderEvent } from '@/lib/realtime/tenant-orders-channel';

export const dynamic = 'force-dynamic';

const ORDER_STATUSES = [
  'CREATED',
  'PREORDER_PENDING_REVIEW',
  'PENDING_PAYMENT_VERIFICATION',
  'CONFIRMED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'EN_ROUTE',
  'DELIVERED',
  'CANCELLED',
] as const;

const patchOrderSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('UPDATE_STATUS'),
    status: z.enum(ORDER_STATUSES),
    note: z.string().max(300).optional(),
  }),
  z.object({
    action: z.literal('VERIFY_PAYMENT'),
    payment_id: z.string().uuid().optional(),
    auto_confirm_order: z.boolean().default(true),
  }),
  z.object({
    action: z.literal('REJECT_PAYMENT'),
    payment_id: z.string().uuid().optional(),
    rejection_reason: z.string().trim().min(3, 'Indica el motivo del rechazo').max(300),
  }),
  z.object({
    action: z.literal('ATTACH_PAYMENT_PROOF'),
    payment_id: z.string().uuid().optional(),
    method: z.string().trim().min(2).max(40).optional(),
    reference_number: z.string().trim().max(100).optional().nullable(),
    proof_image_url: z.string().trim().max(500).optional().nullable(),
    proof_file_hash: z.string().trim().max(128).optional().nullable(),
    bank_source: z.string().trim().max(100).optional().nullable(),
  }),
  z.object({
    action: z.literal('ASSIGN_DRIVER'),
    driver_id: z.string().uuid(),
  }),
]);

async function syncPluginsOnOrderProgression(
  tenantId: string,
  schema: string,
  orderId: string,
  newStatus: string,
  deliveryType?: string
) {
  if (!['CONFIRMED', 'PREPARING'].includes(newStatus)) return;

  try {
    // 1. Food Service (KDS): Enviar comanda si el plugin está activo
    const fsPlugin = await pool.query(
      `SELECT is_active FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'food_service'`,
      [tenantId]
    );
    if (fsPlugin.rows[0]?.is_active) {
      const safeSchema = assertValidTenantSchema(schema);
      const ktCheck = await pool.query(
        `SELECT id FROM "${safeSchema}".fs_kitchen_tickets WHERE order_id = $1 LIMIT 1`,
        [orderId]
      );
      if ((ktCheck.rowCount || 0) === 0) {
        await pool.query(
          `SELECT platform.rpc_fs_send_to_kitchen($1, $2, NULL, '{}'::jsonb)`,
          [safeSchema, orderId]
        );
      }
    }

    // 2. Delivery Fleet: Generar ruta de despacho si el plugin está activo y es entrega a domicilio
    if (deliveryType === 'DELIVERY') {
      const dfPlugin = await pool.query(
        `SELECT is_active FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'delivery_fleet'`,
        [tenantId]
      );
      if (dfPlugin.rows[0]?.is_active) {
        const safeSchema = assertValidTenantSchema(schema);
        const dfCheck = await pool.query(
          `SELECT id FROM "${safeSchema}".df_dispatch_routes WHERE order_id = $1 LIMIT 1`,
          [orderId]
        );
        if ((dfCheck.rowCount || 0) === 0) {
          await pool.query(
            `SELECT platform.rpc_df_create_dispatch($1, $2, $3::jsonb)`,
            [safeSchema, orderId, JSON.stringify({ notes: 'Despacho auto-generado al confirmar orden' })]
          );
        }
      }
    }
  } catch (err) {
    console.error('Error sincronizando plugins food_service/delivery_fleet:', err);
  }
}

async function loadFullOrderDetail(schema: string, orderId: string) {
  return withTenantDb(schema, null, async (client) => {
    const orderRes = await client.query(
      `SELECT o.*, 
              o.total_primary as total_usd, 
              o.subtotal_primary as subtotal_usd,
              COALESCE(o.discount_primary, 0) as discount_usd,
              COALESCE(o.discount_primary, 0) as discount_primary,
              COALESCE(o.shipping_primary, 0) as shipping_usd,
              COALESCE(o.shipping_primary, 0) as shipping_primary,
              s.name AS store_name
       FROM orders o
       LEFT JOIN stores s ON s.id = o.store_id
       WHERE o.id = $1
       LIMIT 1`,
      [orderId]
    );

    if ((orderRes.rowCount || 0) === 0) return null;
    const order = orderRes.rows[0];

    const [itemsRes, paymentsRes, auditRes, movementsRes, settingsRes, dispatchRes, fiscalDocsRes, waybillsRes] = await Promise.all([
      client.query(
        `SELECT oi.*, oi.unit_price_primary as unit_price_usd, oi.total_price_primary as total_price_usd, p.sku, p.image_url
         FROM order_items oi
         LEFT JOIN products p ON p.id = oi.product_id
         WHERE oi.order_id = $1
         ORDER BY oi.created_at ASC`,
        [orderId]
      ),
      client.query(
        `SELECT py.*, sp.full_name AS verified_by_name
         FROM payments py
         LEFT JOIN staff_profiles sp ON sp.id = py.verified_by
         WHERE py.order_id = $1
         ORDER BY py.created_at DESC`,
        [orderId]
      ),
      client.query(
        `SELECT id, actor_name, actor_role, action, entity, entity_id, old_data, new_data, created_at
         FROM audit_logs
         WHERE entity = 'order' AND entity_id = $1
         ORDER BY created_at DESC`,
        [orderId]
      ),
      client.query(
        `SELECT im.id, im.product_id, p.name AS product_name, im.quantity_change, im.previous_quantity, im.new_quantity, im.movement_type, im.notes, im.created_at
         FROM inventory_movements im
         LEFT JOIN products p ON p.id = im.product_id
         WHERE im.reference_id = $1
         ORDER BY im.created_at DESC`,
        [order.order_number]
      ),
      client.query(
        `SELECT primary_currency, secondary_currency, exchange_rate, business_name, address, phone, whatsapp_number
         FROM settings WHERE key = 'general' LIMIT 1`
      ),
      client.query(
        `SELECT r.*, d.full_name as driver_name, d.phone as driver_phone, d.license_plate as driver_plate, d.vehicle_type as driver_vehicle
         FROM df_dispatch_routes r
         LEFT JOIN df_drivers d ON d.id = r.driver_id
         WHERE r.order_id = $1
         ORDER BY r.created_at DESC
         LIMIT 1`,
        [orderId]
      ).catch(() => ({ rows: [] })),
      client.query(
        `SELECT id, document_type, document_number, control_code, status, edi_status, total_primary, total_secondary, converted_to_invoice_id, issue_date
         FROM commercial_documents
         WHERE source_order_id = $1
         ORDER BY created_at DESC`,
        [orderId]
      ).catch(() => ({ rows: [] })),
      client.query(
        `SELECT id, waybill_number, control_code, status, edi_status, driver_name, vehicle_plate, departure_at
         FROM dispatch_waybills
         WHERE order_id = $1
         ORDER BY created_at DESC`,
        [orderId]
      ).catch(() => ({ rows: [] })),
    ]);

    const settings = settingsRes.rows[0] || null;
    const storeRate = parseFloat(settings?.exchange_rate || '0');
    const appliedRate = parseFloat(order.exchange_rate_applied || '0');
    const effectiveRate = appliedRate > 1.01 ? appliedRate : (storeRate > 1.01 ? storeRate : null);

    if (effectiveRate && (!order.exchange_rate_applied || parseFloat(order.exchange_rate_applied) <= 1.01)) {
      order.exchange_rate_applied = effectiveRate.toString();
    }
    if (effectiveRate && (!order.total_secondary || parseFloat(order.total_secondary) <= 0)) {
      order.total_secondary = (parseFloat(order.total_primary) * effectiveRate).toFixed(2);
    }

    return {
      order,
      items: itemsRes.rows,
      payments: paymentsRes.rows,
      audit_logs: auditRes.rows,
      inventory_movements: movementsRes.rows,
      dispatch: dispatchRes.rows[0] || null,
      fiscal_documents: fiscalDocsRes.rows || [],
      waybills: waybillsRes.rows || [],
      settings,
    };
  });
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    assertValidUuid(id, 'ID de pedido');
    const ctx = await requireTenantStaffApi(slug, 'orders');
    const scopedStoreId = await resolveOperationalStoreId(ctx, null, { allowConsolidatedForManagers: true });

    const detail = await loadFullOrderDetail(ctx.tenant.db_schema_name, id);
    if (!detail) {
      return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 });
    }
    if (scopedStoreId && detail.order?.store_id !== scopedStoreId) {
      return NextResponse.json({ error: 'No autorizado para consultar pedidos de otra sucursal' }, { status: 403 });
    }

    return NextResponse.json(detail);
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching order detail:', error);
    return NextResponse.json({ error: 'Error al consultar el pedido' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    assertValidUuid(id, 'ID de pedido');
    const ctx = await requireTenantStaffApi(slug, 'orders');
    const { tenant, staff } = ctx;
    const scopedStoreId = await resolveOperationalStoreId(ctx, null, { allowConsolidatedForManagers: true });
    const body = await request.json();
    const parsed = patchOrderSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const payload = parsed.data;
    const staffUuid = ctx.staffProfileId;

    let resultingOrderStatus: string | null = null;
    let orderDeliveryType: string | null = null;

    await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const orderRes = await client.query(
        `SELECT id, order_number, store_id, status, total_primary, delivery_type FROM orders WHERE id = $1 FOR UPDATE`,
        [id]
      );
      if ((orderRes.rowCount || 0) === 0) {
        throw new Error('Pedido no encontrado');
      }
      const order = orderRes.rows[0];
      if (scopedStoreId && order.store_id !== scopedStoreId) {
        throw new TenantAuthError('No autorizado para modificar pedidos de otra sucursal', 403);
      }
      orderDeliveryType = order.delivery_type || null;

      if (payload.action === 'UPDATE_STATUS') {
        if (payload.status === 'CANCELLED' && order.status !== 'CANCELLED') {
          const activeFiscalDocs = await client.query(
            `SELECT id FROM commercial_documents
             WHERE source_order_id = $1 AND status = 'ISSUED'
             ORDER BY (document_type IN ('CREDIT_NOTE', 'DEBIT_NOTE', 'INVOICE')) DESC, created_at DESC`,
            [id]
          ).catch(() => ({ rows: [] as Array<{ id: string }> }));

          for (const fd of activeFiscalDocs.rows) {
            try {
              await client.query(`SELECT platform.rpc_core_void_document($1, $2, $3, $4)`, [
                tenant.db_schema_name,
                fd.id,
                payload.note || `Cancelación de pedido #${order.order_number}`,
                staffUuid,
              ]);
            } catch (voidErr) {
              throw new TenantAuthError(
                voidErr instanceof Error
                  ? voidErr.message
                  : 'Este pedido posee documentos fiscales cerrados; emita una Nota de Crédito en Facturación.',
                409
              );
            }
          }

          // F-02: Reingresar inventario neto descontado una sola vez (Products -> Variants -> Inventory)
          const netOutRes = await client.query(
            `SELECT im.store_id, im.product_id, im.variant_id, SUM(im.quantity_change) AS net_change
             FROM inventory_movements im
             JOIN products p ON p.id = im.product_id
             WHERE im.reference_id = $1 AND p.track_inventory = true
             GROUP BY im.store_id, im.product_id, im.variant_id
             HAVING SUM(im.quantity_change) < -0.0005
             ORDER BY im.product_id ASC, im.variant_id ASC NULLS FIRST`,
            [order.order_number]
          );

          if ((netOutRes.rowCount || 0) > 0) {
            const pIds = Array.from(new Set(netOutRes.rows.map((r) => r.product_id))).sort();
            await client.query(`SELECT id FROM products WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`, [pIds]);
            const vIds = Array.from(new Set(netOutRes.rows.map((r) => r.variant_id).filter(Boolean))).sort();
            if (vIds.length > 0) {
              await client.query(`SELECT id FROM product_variants WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`, [vIds]);
            }

            for (const row of netOutRes.rows) {
              const qtyReturn = Math.abs(Number(row.net_change));
              const invRes = await client.query(
                `SELECT id, quantity FROM inventory
                 WHERE store_id = $1 AND product_id = $2 AND variant_id IS NOT DISTINCT FROM $3
                 FOR UPDATE`,
                [row.store_id, row.product_id, row.variant_id || null]
              );
              if ((invRes.rowCount || 0) > 0) {
                const prevQty = Number(invRes.rows[0].quantity);
                const newQty = Number((prevQty + qtyReturn).toFixed(3));
                await client.query(`UPDATE inventory SET quantity = $1, updated_at = now() WHERE id = $2`, [
                  newQty,
                  invRes.rows[0].id,
                ]);
                await client.query(
                  `INSERT INTO inventory_movements (
                     store_id, product_id, variant_id, quantity_change, previous_quantity,
                     new_quantity, movement_type, reference_id, notes, created_by
                   ) VALUES ($1, $2, $3, $4, $5, $6, 'RETURN_IN', $7, $8, $9)`,
                  [
                    row.store_id,
                    row.product_id,
                    row.variant_id || null,
                    qtyReturn,
                    prevQty,
                    newQty,
                    order.order_number,
                    payload.note || `Reverso automático por cancelación de orden #${order.order_number}`,
                    staffUuid,
                  ]
                );
              }
            }
          }

          if (ctx.activePlugins.includes('inventory_batches')) {
            await client.query(
              `SELECT platform.rpc_ib_reverse_order_batches($1, $2::uuid, NULL, NULL, 'AVAILABLE', $3::uuid, $4, 'CANCELLED')`,
              [tenant.db_schema_name, id, staffUuid, payload.note || `Cancelación de orden #${order.order_number}`]
            );
          }
        }

        resultingOrderStatus = payload.status;
        await client.query(
          `UPDATE orders SET status = $1, updated_at = now() WHERE id = $2`,
          [payload.status, id]
        );

        // Sincronización automática de ruta de delivery si existe
        if (payload.status === 'EN_ROUTE') {
          await client.query(
            `UPDATE df_dispatch_routes 
             SET status = 'EN_ROUTE', en_route_at = COALESCE(en_route_at, now()), updated_at = now() 
             WHERE order_id = $1`,
            [id]
          ).catch(() => {});
        } else if (payload.status === 'DELIVERED') {
          await client.query(
            `UPDATE df_dispatch_routes 
             SET status = 'COMPLETED', completed_at = COALESCE(completed_at, now()), updated_at = now() 
             WHERE order_id = $1`,
            [id]
          ).catch(() => {});
        }

        await writeTenantAuditLog(client, {
          actorId: staff.id,
          actorName: staff.full_name,
          actorRole: staff.role,
          action: 'ORDER_STATUS_UPDATED',
          entity: 'order',
          entityId: id,
          oldData: { status: order.status },
          newData: { status: payload.status, note: payload.note || null },
        });
      } else if (payload.action === 'VERIFY_PAYMENT' || payload.action === 'REJECT_PAYMENT') {
        const canVerifyPayment =
          hasPermission(staff.role, 'finance', staff.custom_permissions) ||
          staff.role === 'CASHIER';
        if (!canVerifyPayment) {
          throw new TenantAuthError(
            'Solo Caja, Gerencia o Propietario puede aprobar o rechazar comprobantes de pago.',
            403
          );
        }
        const payRes = payload.payment_id
          ? await client.query(`SELECT * FROM payments WHERE id = $1 AND order_id = $2 FOR UPDATE`, [
              payload.payment_id,
              id,
            ])
          : await client.query(
              `SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
              [id]
            );

        if ((payRes.rowCount || 0) === 0) {
          throw new Error('No hay registro de pago asociado a este pedido');
        }
        const payment = payRes.rows[0];

        let validVerifiedBy: string | null = null;
        if (staffUuid) {
          const sCheck = await client.query(`SELECT id FROM staff_profiles WHERE id = $1`, [staffUuid]);
          if ((sCheck.rowCount || 0) > 0) validVerifiedBy = staffUuid;
        }

        if (payload.action === 'VERIFY_PAYMENT') {
          await client.query(
            `UPDATE payments
             SET status = 'VERIFIED',
                 verified_by = $1,
                 verified_at = now(),
                 rejection_reason = NULL
             WHERE id = $2`,
            [validVerifiedBy, payment.id]
          );

          let nextOrderStatus = order.status;
          if (
            payload.auto_confirm_order &&
            ['CREATED', 'PENDING_PAYMENT_VERIFICATION', 'PREORDER_PENDING_REVIEW'].includes(order.status)
          ) {
            nextOrderStatus = 'CONFIRMED';
            await client.query(`UPDATE orders SET status = 'CONFIRMED', updated_at = now() WHERE id = $1`, [
              id,
            ]);
          }
          resultingOrderStatus = nextOrderStatus;

          await writeTenantAuditLog(client, {
            actorId: staff.id,
            actorName: staff.full_name,
            actorRole: staff.role,
            action: 'PAYMENT_VERIFIED',
            entity: 'order',
            entityId: id,
            oldData: { payment_status: payment.status, order_status: order.status },
            newData: {
              payment_id: payment.id,
              payment_status: 'VERIFIED',
              reference_number: payment.reference_number,
              order_status: nextOrderStatus,
            },
          });
        } else {
          await client.query(
            `UPDATE payments
             SET status = 'REJECTED',
                 verified_by = $1,
                 verified_at = now(),
                 rejection_reason = $2
             WHERE id = $3`,
            [validVerifiedBy, payload.rejection_reason, payment.id]
          );

          await client.query(
            `UPDATE orders SET status = 'PENDING_PAYMENT_VERIFICATION', updated_at = now() WHERE id = $1`,
            [id]
          );

          await writeTenantAuditLog(client, {
            actorId: staff.id,
            actorName: staff.full_name,
            actorRole: staff.role,
            action: 'PAYMENT_REJECTED',
            entity: 'order',
            entityId: id,
            oldData: { payment_status: payment.status, order_status: order.status },
            newData: {
              payment_id: payment.id,
              payment_status: 'REJECTED',
              rejection_reason: payload.rejection_reason,
              order_status: 'PENDING_PAYMENT_VERIFICATION',
            },
          });
        }
      } else if (payload.action === 'ATTACH_PAYMENT_PROOF') {
        // Si adjunta comprobante con hash SHA-256, validar en el muro antifraude global
        if (payload.proof_file_hash && payload.proof_file_hash.trim().length > 0) {
          const refToCheck = payload.reference_number?.trim() || order.order_number;
          const fraudRes = await client.query(
            `SELECT platform.rpc_check_payment_fraud($1, $2, $3, $4, $5) AS res`,
            [
              payload.proof_file_hash.trim(),
              tenant.id,
              refToCheck,
              payload.bank_source || null,
              parseFloat(order.total_primary),
            ]
          );
          const fraud = fraudRes.rows[0]?.res;
          if (fraud?.is_fraud) {
            throw new Error(fraud.message || `Comprobante rechazado: ${fraud.reason}`);
          }
        }

        const payRes = payload.payment_id
          ? await client.query(`SELECT * FROM payments WHERE id = $1 AND order_id = $2 FOR UPDATE`, [
              payload.payment_id,
              id,
            ])
          : await client.query(
              `SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
              [id]
            );

        if ((payRes.rowCount || 0) > 0) {
          const existingPay = payRes.rows[0];
          await client.query(
            `UPDATE payments
             SET method = COALESCE($1, method),
                 reference_number = COALESCE($2, reference_number),
                 proof_image_url = COALESCE($3, proof_image_url),
                 proof_file_hash = COALESCE($4, proof_file_hash),
                 status = 'PENDING',
                 rejection_reason = NULL
             WHERE id = $5`,
            [
              payload.method || null,
              payload.reference_number ?? null,
              payload.proof_image_url ?? null,
              payload.proof_file_hash ?? null,
              existingPay.id,
            ]
          );

          await writeTenantAuditLog(client, {
            actorId: staff.id,
            actorName: staff.full_name,
            actorRole: staff.role,
            action: 'PAYMENT_PROOF_ATTACHED',
            entity: 'order',
            entityId: id,
            oldData: {
              method: existingPay.method,
              reference_number: existingPay.reference_number,
              proof_image_url: existingPay.proof_image_url,
            },
            newData: {
              method: payload.method || existingPay.method,
              reference_number: payload.reference_number ?? existingPay.reference_number,
              proof_image_url: payload.proof_image_url ?? existingPay.proof_image_url,
            },
          });
        } else {
          const ins = await client.query(
            `INSERT INTO payments (
               order_id, method, amount, currency, reference_number, proof_image_url, proof_file_hash, status
             ) VALUES (
               $1, $2, $3,
               COALESCE((SELECT primary_currency FROM settings WHERE key = 'general' LIMIT 1), 'USD'),
               $4, $5, $6, 'PENDING'
             )
             RETURNING id`,
            [
              id,
              payload.method || 'BANK_TRANSFER',
              order.total_primary,
              payload.reference_number || null,
              payload.proof_image_url || null,
              payload.proof_file_hash || null,
            ]
          );

          await writeTenantAuditLog(client, {
            actorId: staff.id,
            actorName: staff.full_name,
            actorRole: staff.role,
            action: 'PAYMENT_PROOF_ATTACHED',
            entity: 'order',
            entityId: id,
            newData: {
              payment_id: ins.rows[0].id,
              method: payload.method || 'BANK_TRANSFER',
              reference_number: payload.reference_number || null,
              proof_image_url: payload.proof_image_url || null,
            },
          });
        }
      } else if (payload.action === 'ASSIGN_DRIVER') {
        const dRes = await client.query(
          `SELECT id FROM df_dispatch_routes WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [id]
        );
        let dispatchId = dRes.rows[0]?.id;
        if (!dispatchId) {
          const createRes = await client.query(
            `SELECT platform.rpc_df_create_dispatch($1, $2, $3::jsonb) AS result`,
            [tenant.db_schema_name, id, JSON.stringify({ notes: 'Asignado desde panel de órdenes' })]
          );
          dispatchId = createRes.rows[0]?.result?.dispatch_id;
        }

        if (!dispatchId) {
          throw new Error('No se pudo inicializar la ruta de despacho para este pedido');
        }

        await client.query(
          `SELECT platform.rpc_df_assign_driver($1, $2, $3, $4, $5)`,
          [tenant.db_schema_name, dispatchId, payload.driver_id, staffUuid, staff.full_name]
        );

        await writeTenantAuditLog(client, {
          actorId: staff.id,
          actorName: staff.full_name,
          actorRole: staff.role,
          action: 'DISPATCH_ASSIGNED',
          entity: 'order',
          entityId: id,
          oldData: null,
          newData: { driver_id: payload.driver_id, dispatch_id: dispatchId },
        });
      }

      // Emisión automática en Pedidos Web/Admin al verificar pago o confirmar/entregar pedido
      const shouldAutoEmitWebDoc =
        payload.action === 'VERIFY_PAYMENT' ||
        (payload.action === 'UPDATE_STATUS' && (payload.status === 'CONFIRMED' || payload.status === 'DELIVERED'));
      if (shouldAutoEmitWebDoc && resultingOrderStatus !== 'CANCELLED') {
        const spName = 'sp_web_auto_fiscal';
        await client.query(`SAVEPOINT ${spName}`);
        try {
          const tblCheck = await client.query(`SELECT to_regclass('commercial_documents') AS tbl`);
          if (tblCheck.rows[0]?.tbl) {
            const existsDoc = await client.query(
              `SELECT 1 FROM commercial_documents WHERE source_order_id = $1 AND status = 'ISSUED' LIMIT 1`,
              [id]
            );
            if ((existsDoc.rowCount || 0) === 0) {
              const polRes = await client.query(
                `SELECT value->'billing_policy'->>'web_order_auto_document' AS mode FROM settings WHERE key = 'general' LIMIT 1`
              );
              const rawMode = polRes.rows[0]?.mode;
              const autoDocType =
                rawMode === 'DELIVERY_NOTE' || rawMode === 'INVOICE' || rawMode === 'NONE'
                  ? rawMode
                  : DEFAULT_BILLING_POLICY.web_order_auto_document;
              if (autoDocType !== 'NONE') {
                await client.query(`SELECT platform.rpc_core_issue_document($1, $2::jsonb, $3)`, [
                  tenant.db_schema_name,
                  JSON.stringify({
                    idempotency_key: deterministicFiscalUuid(`web-order-doc:${id}`),
                    direction: 'SALE',
                    document_type: autoDocType,
                    channel: 'WEB',
                    source_order_id: id,
                  }),
                  staffUuid,
                ]);
              }
            }
          }
          await client.query(`RELEASE SAVEPOINT ${spName}`);
        } catch (autoErr) {
          await client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
          console.warn('Web order auto fiscal doc warning:', autoErr instanceof Error ? autoErr.message : autoErr);
        }
      }
    });

    if (resultingOrderStatus && ['CONFIRMED', 'PREPARING'].includes(resultingOrderStatus)) {
      await syncPluginsOnOrderProgression(
        tenant.id,
        tenant.db_schema_name,
        id,
        resultingOrderStatus,
        orderDeliveryType || undefined
      );
    }

    try {
      revalidatePath(`/t/${slug}/admin/orders`);
      revalidatePath(`/t/${slug}/admin/orders/${id}`);
      revalidatePath(`/t/${slug}/admin`);
    } catch {
      // ignore revalidate outside request context
    }

    const updatedDetail = await loadFullOrderDetail(tenant.db_schema_name, id);
    if (updatedDetail?.order) {
      await broadcastTenantOrderEvent(slug, {
        type: 'ORDER_UPDATED',
        orderId: id,
        orderNumber: String(updatedDetail.order.order_number || ''),
        status: String(updatedDetail.order.status || ''),
        totalPrimary: Number(updatedDetail.order.total_primary || 0),
        primaryCurrency: updatedDetail.settings?.primary_currency || 'USD',
        customerName: updatedDetail.order.customer_name || undefined,
        source: 'ADMIN',
      });
    }
    return NextResponse.json({ success: true, ...updatedDetail });
  } catch (error: unknown) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error updating order:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error al actualizar el pedido' },
      { status: 400 }
    );
  }
}
