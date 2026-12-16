import { NextRequest, NextResponse } from 'next/server';
import type { PoolClient } from 'pg';
import { assertValidTenantSchema, queryOptionalWithSavepoint, withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { writeTenantAuditLog } from '@/lib/payment-methods';
import { deterministicFiscalUuid } from '@/lib/fiscal/crypto';
import { DEFAULT_BILLING_POLICY } from '@/lib/fiscal/types';
import { revalidatePath } from 'next/cache';
import { invalidateTenantCache } from '@/lib/tenant';
import { z } from 'zod';
import {
  scheduleTenantKdsBroadcast,
  scheduleTenantOrderBroadcast,
} from '@/lib/realtime/server-broadcast';
import { isValidTenantProofUrl } from '@/lib/r2';
import { preserveHistoricalOrderAmounts } from '@/lib/orders/historical-amounts';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { cancelOrderInventoryAndDocsInTx } from '@/lib/orders/cancel-order';
import {
  assertStoreInScope,
  canAssignDriver,
  canAttachPaymentProof,
  canTransitionOrderStatus,
  isFinanceOrAdmin,
} from '@/lib/security/rbac-policy';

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
  client: PoolClient,
  activePlugins: string[],
  schema: string,
  orderId: string,
  newStatus: string,
  deliveryType?: string
): Promise<{ kdsTicketCreated: boolean }> {
  if (!['CONFIRMED', 'PREPARING'].includes(newStatus)) return { kdsTicketCreated: false };

  const safeSchema = assertValidTenantSchema(schema);
  const activeSet = new Set(activePlugins);
  const syncFoodService = activeSet.has('food_service');
  const syncDeliveryFleet = deliveryType === 'DELIVERY' && activeSet.has('delivery_fleet');
  if (!syncFoodService && !syncDeliveryFleet) return { kdsTicketCreated: false };

  let kdsTicketCreated = false;
  await client.query(`SAVEPOINT sp_sync_plugins`);
  try {
    if (syncFoodService) {
      const ktCheck = await client.query(
        `SELECT id FROM fs_kitchen_tickets WHERE order_id = $1 LIMIT 1`,
        [orderId]
      );
      if ((ktCheck.rowCount || 0) === 0) {
        await client.query(
          `SELECT platform.rpc_fs_send_to_kitchen($1, $2, NULL, '{}'::jsonb)`,
          [safeSchema, orderId]
        );
        kdsTicketCreated = true;
      }
    }

    if (syncDeliveryFleet) {
      const dfCheck = await client.query(
        `SELECT id FROM df_dispatch_routes WHERE order_id = $1 LIMIT 1`,
        [orderId]
      );
      if ((dfCheck.rowCount || 0) === 0) {
        await client.query(
          `SELECT platform.rpc_df_create_dispatch($1, $2, $3::jsonb)`,
          [safeSchema, orderId, JSON.stringify({ notes: 'Despacho auto-generado al confirmar orden' })]
        );
      }
    }
    await client.query(`RELEASE SAVEPOINT sp_sync_plugins`);
    return { kdsTicketCreated };
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT sp_sync_plugins`).catch(() => {});
    console.error('Error sincronizando plugins food_service/delivery_fleet:', err);
    return { kdsTicketCreated: false };
  }
}

async function loadFullOrderDetail(schema: string, orderId: string, activePlugins?: string[]) {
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

    const itemsRes = await client.query(
      `SELECT oi.*, oi.unit_price_primary as unit_price_usd, oi.total_price_primary as total_price_usd, p.sku, p.image_url
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id
       WHERE oi.order_id = $1
       ORDER BY oi.created_at ASC`,
      [orderId]
    );
    const paymentsRes = await client.query(
      `SELECT py.*, sp.full_name AS verified_by_name
       FROM payments py
       LEFT JOIN staff_profiles sp ON sp.id = py.verified_by
       WHERE py.order_id = $1
       ORDER BY py.created_at DESC`,
      [orderId]
    );
    const auditRes = await client.query(
      `SELECT id, actor_name, actor_role, action, entity, entity_id, old_data, new_data, created_at
       FROM audit_logs
       WHERE entity = 'order' AND entity_id = $1
       ORDER BY created_at DESC`,
      [orderId]
    );
    const movementsRes = await client.query(
      `SELECT im.id, im.product_id, p.name AS product_name, im.quantity_change, im.previous_quantity, im.new_quantity, im.movement_type, im.notes, im.created_at
       FROM inventory_movements im
       LEFT JOIN products p ON p.id = im.product_id
       WHERE im.reference_id = $1
       ORDER BY im.created_at DESC`,
      [order.order_number]
    );
    const settingsRes = await client.query(
      `SELECT primary_currency, secondary_currency, exchange_rate, business_name, address, phone, whatsapp_number,
              NULLIF(trim(COALESCE(value->>'fiscal_rif', '')), '') AS tax_id
       FROM settings WHERE key = 'general' LIMIT 1`
    );

    const hasDeliveryFleet = !activePlugins || activePlugins.includes('delivery_fleet');
    const dispatchRes = hasDeliveryFleet
      ? await queryOptionalWithSavepoint(
          client,
          'sp_order_dispatch',
          `SELECT r.*, d.full_name as driver_name, d.phone as driver_phone, d.license_plate as driver_plate, d.vehicle_type as driver_vehicle
           FROM df_dispatch_routes r
           LEFT JOIN df_drivers d ON d.id = r.driver_id
           WHERE r.order_id = $1
           ORDER BY r.created_at DESC
           LIMIT 1`,
          [orderId]
        )
      : null;

    const fiscalDocsRes = await queryOptionalWithSavepoint(
      client,
      'sp_order_fiscal_docs',
      `SELECT id, document_type, document_number, control_code, status, edi_status, total_primary, total_secondary, converted_to_invoice_id, issue_date
       FROM commercial_documents
       WHERE source_order_id = $1
       ORDER BY created_at DESC`,
      [orderId]
    );

    const waybillsRes = await queryOptionalWithSavepoint(
      client,
      'sp_order_waybills',
      `SELECT id, waybill_number, control_code, status, edi_status, driver_name, vehicle_plate, departure_at
       FROM dispatch_waybills
       WHERE order_id = $1
       ORDER BY created_at DESC`,
      [orderId]
    );

    const settings = settingsRes.rows[0] || null;
    const preservedOrder = preserveHistoricalOrderAmounts(order);

    return {
      order: preservedOrder,
      items: itemsRes.rows,
      payments: paymentsRes.rows,
      audit_logs: auditRes.rows,
      inventory_movements: movementsRes.rows,
      dispatch: dispatchRes?.rows[0] || null,
      fiscal_documents: fiscalDocsRes?.rows || [],
      waybills: waybillsRes?.rows || [],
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
    const scope = await resolveAccessibleStoreScope(ctx);

    const detail = await loadFullOrderDetail(ctx.tenant.db_schema_name, id, ctx.activePlugins);
    if (!detail) {
      return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 });
    }
    assertStoreInScope(scope, detail.order.store_id, 'pedido');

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
    const scope = await resolveAccessibleStoreScope(ctx);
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
    let orderStoreId: string | null = null;
    let kdsTicketCreated = false;

    await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const orderRes = await client.query(
        `SELECT id, order_number, store_id, status, total_primary, delivery_type FROM orders WHERE id = $1 FOR UPDATE`,
        [id]
      );
      if ((orderRes.rowCount || 0) === 0) {
        throw new TenantAuthError('Pedido no encontrado', 404);
      }
      const order = orderRes.rows[0];
      assertStoreInScope(scope, order.store_id, 'pedido');
      orderDeliveryType = order.delivery_type || null;
      orderStoreId = order.store_id || null;

      if (payload.action === 'UPDATE_STATUS') {
        const transition = canTransitionOrderStatus(
          { role: staff.role, customPermissions: staff.custom_permissions, isSuperAdmin: ctx.isSuperAdmin },
          order.status,
          payload.status
        );
        if (!transition.allowed) {
          throw new TenantAuthError(transition.reason, transition.statusCode);
        }
        if (payload.status === 'CANCELLED' && order.status !== 'CANCELLED') {
          await cancelOrderInventoryAndDocsInTx(client, {
            schemaName: tenant.db_schema_name,
            orderId: id,
            orderNumber: order.order_number,
            staffId: staffUuid,
            note: payload.note || null,
            voidDocuments: true,
            reverseBatches: ctx.activePlugins.includes('inventory_batches'),
          });
        }

        resultingOrderStatus = payload.status;
        await client.query(
          `UPDATE orders SET status = $1, updated_at = now() WHERE id = $2`,
          [payload.status, id]
        );

        // Sincronización automática de ruta de delivery si existe
        if (ctx.activePlugins.includes('delivery_fleet')) {
          if (payload.status === 'EN_ROUTE') {
            await queryOptionalWithSavepoint(
              client,
              'sp_sync_df_route_en_route',
              `UPDATE df_dispatch_routes
               SET status = 'EN_ROUTE', en_route_at = COALESCE(en_route_at, now()), updated_at = now()
               WHERE order_id = $1`,
              [id]
            );
          } else if (payload.status === 'DELIVERED') {
            await queryOptionalWithSavepoint(
              client,
              'sp_sync_df_route_delivered',
              `UPDATE df_dispatch_routes
               SET status = 'COMPLETED', completed_at = COALESCE(completed_at, now()), updated_at = now()
               WHERE order_id = $1`,
              [id]
            );
          }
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
          isFinanceOrAdmin({
            role: staff.role,
            customPermissions: staff.custom_permissions,
            isSuperAdmin: ctx.isSuperAdmin,
          }) ||
          (staff.role === 'CASHIER' && hasPermission(staff.role, 'pos', staff.custom_permissions));
        if (!canVerifyPayment) {
          throw new TenantAuthError(
            'Solo Caja, Gerencia o Propietario puede aprobar o rechazar comprobantes de pago.',
            403
          );
        }
        if (order.status === 'CANCELLED') {
          throw new TenantAuthError('No se pueden verificar ni rechazar pagos de un pedido anulado.', 400);
        }
        if (payload.action === 'REJECT_PAYMENT' && order.status === 'DELIVERED') {
          throw new TenantAuthError('No se puede rechazar el pago de un pedido ya entregado.', 400);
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
          throw new TenantAuthError('No hay registro de pago asociado a este pedido', 404);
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
        if (!canAttachPaymentProof({ role: staff.role, customPermissions: staff.custom_permissions, isSuperAdmin: ctx.isSuperAdmin })) {
          throw new TenantAuthError('Tu rol no está autorizado para adjuntar o modificar comprobantes de pago.', 403);
        }
        if (order.status === 'CANCELLED') {
          throw new TenantAuthError('No se pueden adjuntar comprobantes a un pedido anulado.', 400);
        }
        if (payload.proof_image_url && !isValidTenantProofUrl(payload.proof_image_url, slug)) {
          throw new TenantAuthError('Ruta de comprobante inválida para este comercio.', 400);
        }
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
            throw new TenantAuthError(
              fraud.message || `Comprobante rechazado: ${fraud.reason}`,
              400
            );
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
          if (existingPay.status === 'VERIFIED') {
            throw new TenantAuthError('Un pago ya verificado no puede sobrescribirse.', 400);
          }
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
        if (!canAssignDriver({ role: staff.role, customPermissions: staff.custom_permissions, isSuperAdmin: ctx.isSuperAdmin })) {
          throw new TenantAuthError('Tu rol no está autorizado para asignar repartidores.', 403);
        }
        if (order.status === 'CANCELLED' || order.status === 'DELIVERED') {
          throw new TenantAuthError('No se puede asignar repartidor a un pedido anulado o ya entregado.', 400);
        }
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
          throw new TenantAuthError('No se pudo inicializar la ruta de despacho para este pedido', 400);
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

      if (resultingOrderStatus && ['CONFIRMED', 'PREPARING'].includes(resultingOrderStatus)) {
        const syncRes = await syncPluginsOnOrderProgression(
          client,
          ctx.activePlugins,
          tenant.db_schema_name,
          id,
          resultingOrderStatus,
          orderDeliveryType || undefined
        );
        kdsTicketCreated = syncRes.kdsTicketCreated;
      }
    });

    if (kdsTicketCreated) {
      scheduleTenantKdsBroadcast(slug, {
        type: 'TICKET_CREATED',
        orderId: id,
        storeId: orderStoreId,
        status: resultingOrderStatus || undefined,
      });
    } else if (resultingOrderStatus === 'CANCELLED' && ctx.activePlugins.includes('food_service')) {
      scheduleTenantKdsBroadcast(slug, {
        type: 'TICKET_VOIDED',
        orderId: id,
        storeId: orderStoreId,
        status: 'VOIDED',
      });
    }

    if (resultingOrderStatus === 'CANCELLED') {
      invalidateTenantCache(slug, 'overlay', 'immediate', orderStoreId);
    }

    try {
      revalidatePath(`/t/${slug}/admin/orders`);
      revalidatePath(`/t/${slug}/admin/orders/${id}`);
      revalidatePath(`/t/${slug}/admin`);
    } catch {
      // ignore revalidate outside request context
    }

    const updatedDetail = await loadFullOrderDetail(tenant.db_schema_name, id, ctx.activePlugins);
    if (updatedDetail?.order) {
      scheduleTenantOrderBroadcast(slug, {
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
    return safeApiErrorResponse(error, 'Error al actualizar el pedido', {
      defaultStatus: 400,
      logLabel: '[orders/id PATCH]',
    });
  }
}
