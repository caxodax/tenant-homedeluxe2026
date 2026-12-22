import type { PoolClient } from 'pg';
import { queryOptionalWithSavepoint } from '@/lib/db';
import { TenantAuthError } from '@/lib/auth/tenant-guard';

export class OrderCancellationConflictError extends TenantAuthError {
  constructor(message: string) {
    super(message, 409);
    this.name = 'OrderCancellationConflictError';
  }
}

export interface CancelOrderInventoryAndDocsOptions {
  schemaName: string;
  orderId: string;
  orderNumber: string;
  staffId: string | null;
  note?: string | null;
  voidDocuments?: boolean;
  reverseBatches?: boolean;
  allowLayawayForfeiture?: boolean;
}

/**
 * Cancela documentos fiscales asociados (ISSUED), reingresa una sola vez el inventario neto
 * descontado en `inventory_movements` (locks products -> product_variants -> inventory)
 * y revierte asignaciones de lotes si el plugin `inventory_batches` está activo.
 */
export async function cancelOrderInventoryAndDocsInTx(
  client: PoolClient,
  opts: CancelOrderInventoryAndDocsOptions
): Promise<void> {
  const {
    schemaName,
    orderId,
    orderNumber,
    staffId,
    note,
    voidDocuments = true,
    reverseBatches = false,
    allowLayawayForfeiture = false,
  } = opts;

  if (voidDocuments) {
    const activeFiscalDocs = await queryOptionalWithSavepoint<{ id: string }>(
      client,
      'sp_cancel_fiscal_docs',
      `SELECT id FROM commercial_documents
       WHERE source_order_id = $1 AND status = 'ISSUED'
       ORDER BY (document_type IN ('CREDIT_NOTE', 'DEBIT_NOTE', 'INVOICE')) DESC, created_at DESC`,
      [orderId]
    );

    for (const fd of activeFiscalDocs?.rows || []) {
      try {
        await client.query(`SELECT platform.rpc_core_void_document($1, $2, $3, $4)`, [
          schemaName,
          fd.id,
          note || `Cancelación de pedido #${orderNumber}`,
          staffId,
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
  }

  const netOutRes = await client.query<{
    store_id: string;
    product_id: string;
    variant_id: string | null;
    net_change: string | number;
  }>(
    `SELECT im.store_id, im.product_id, im.variant_id, SUM(im.quantity_change) AS net_change
     FROM inventory_movements im
     JOIN products p ON p.id = im.product_id
     WHERE im.reference_id = $1 AND p.track_inventory = true
     GROUP BY im.store_id, im.product_id, im.variant_id
     HAVING SUM(im.quantity_change) < -0.0005
     ORDER BY im.product_id ASC, im.variant_id ASC NULLS FIRST`,
    [orderNumber]
  );

  if ((netOutRes.rowCount || 0) > 0) {
    const pIds = Array.from(new Set(netOutRes.rows.map((r) => r.product_id))).sort();
    await client.query(`SELECT id FROM products WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`, [pIds]);
    const vIds = Array.from(new Set(netOutRes.rows.map((r) => r.variant_id).filter(Boolean))).sort();
    if (vIds.length > 0) {
      await client.query(
        `SELECT id FROM product_variants WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`,
        [vIds]
      );
    }

    for (const row of netOutRes.rows) {
      const qtyReturn = Math.abs(Number(row.net_change));
      const invRes = await client.query<{ id: string; quantity: string | number }>(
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
            orderNumber,
            note || `Reverso automático por cancelación de orden #${orderNumber}`,
            staffId,
          ]
        );
      }
    }
  }

  const cxcAccountsRes = await queryOptionalWithSavepoint<{
    id: string;
    account_type: string | null;
    down_payment_primary: string | number;
    total_paid_primary: string | number;
  }>(
    client,
    'sp_cancel_cxc_lookup',
    `SELECT id, account_type, down_payment_primary, total_paid_primary
     FROM cxc_accounts
     WHERE order_id = $1 AND status <> 'CANCELLED'
     ORDER BY id ASC
     FOR UPDATE`,
    [orderId]
  );

  for (const acc of cxcAccountsRes?.rows || []) {
    const payRes = await queryOptionalWithSavepoint<{ cnt: string | number }>(
      client,
      'sp_cancel_cxc_payments_check',
      `SELECT COUNT(*) AS cnt FROM cxc_payments WHERE account_id = $1 AND is_down_payment = false`,
      [acc.id]
    );
    const hasSubsequentPayments =
      Number(payRes?.rows[0]?.cnt || 0) > 0 ||
      Number(acc.total_paid_primary || 0) > Number(acc.down_payment_primary || 0) + 0.009;
    if (hasSubsequentPayments && !(allowLayawayForfeiture && acc.account_type === 'LAYAWAY')) {
      throw new OrderCancellationConflictError(
        'No se puede cancelar directamente un pedido a crédito con abonos posteriores registrados. Reversa los cobros CxC primero.'
      );
    }

    await queryOptionalWithSavepoint(
      client,
      'sp_cancel_cxc_tranches',
      `UPDATE cxc_financing_tranches
       SET status = 'CANCELLED', updated_at = now()
       WHERE account_id = $1 AND status NOT IN ('SETTLED', 'CANCELLED')`,
      [acc.id]
    );

    await queryOptionalWithSavepoint(
      client,
      'sp_cancel_cxc_account',
      `UPDATE cxc_accounts
       SET status = 'CANCELLED',
           balance_primary = 0.00,
           balance_usd = 0.00,
           custody_status = CASE
             WHEN custody_status IN ('IN_CUSTODY', 'RELEASED_FOR_DELIVERY') THEN 'CANCELLED_FORFEITED'
             ELSE custody_status
           END,
           closed_at = COALESCE(closed_at, now()),
           updated_at = now()
       WHERE id = $1`,
      [acc.id]
    );
  }

  await client.query(
    `UPDATE payments
     SET status = 'REJECTED',
         rejection_reason = COALESCE(NULLIF(rejection_reason, ''), $2)
     WHERE order_id = $1 AND status = 'PENDING'`,
    [orderId, note || `Cancelación de pedido #${orderNumber}`]
  );

  await queryOptionalWithSavepoint(
    client,
    'sp_cancel_sales_commissions',
    `UPDATE sales_commissions
     SET status = 'CANCELLED', updated_at = now()
     WHERE order_id = $1 AND status = 'PENDING'`,
    [orderId]
  );

  await queryOptionalWithSavepoint(
    client,
    'sp_cancel_dispatch_routes',
    `UPDATE df_dispatch_routes
     SET status = 'FAILED', updated_at = now()
     WHERE order_id = $1 AND status NOT IN ('COMPLETED', 'FAILED')`,
    [orderId]
  );

  const voidedKitchen = await queryOptionalWithSavepoint<{ id: string }>(
    client,
    'sp_cancel_kitchen_tickets',
    `UPDATE fs_kitchen_tickets
     SET status = 'VOIDED'
     WHERE order_id = $1 AND status NOT IN ('SERVED', 'VOIDED')
     RETURNING id`,
    [orderId]
  );
  const voidedTicketIds = (voidedKitchen?.rows || []).map((r) => r.id).filter(Boolean);
  if (voidedTicketIds.length > 0) {
    await queryOptionalWithSavepoint(
      client,
      'sp_cancel_kitchen_ticket_items',
      `UPDATE fs_kitchen_ticket_items
       SET status = 'VOIDED'
       WHERE kitchen_ticket_id = ANY($1::uuid[]) AND status <> 'VOIDED'`,
      [voidedTicketIds]
    );
  }

<<<<<<< ours
=======
  const consumedRecipes = await queryOptionalWithSavepoint<{
    raw_material_id: string;
    net_consumed: string | number;
    unit_cost: string | number;
    product_id: string;
    order_item_id: string;
  }>(
    client,
    'sp_cancel_fs_consumption_lookup',
    `SELECT raw_material_id,
            SUM(qty_consumed) AS net_consumed,
            MAX(unit_cost_snapshot_primary) AS unit_cost,
            MIN(product_id::text)::uuid AS product_id,
            MIN(order_item_id::text)::uuid AS order_item_id
     FROM fs_consumption_log
     WHERE order_id = $1
     GROUP BY raw_material_id
     HAVING SUM(qty_consumed) > 0.0005
     ORDER BY raw_material_id ASC`,
    [orderId]
  );

  for (const row of consumedRecipes?.rows || []) {
    const qtyReturn = Number(Number(row.net_consumed).toFixed(4));
    if (qtyReturn <= 0) continue;
    const matRes = await client.query<{ current_stock: string | number }>(
      `SELECT current_stock FROM fs_raw_materials WHERE id = $1 FOR UPDATE`,
      [row.raw_material_id]
    );
    if ((matRes.rowCount || 0) === 0) continue;
    const prevStock = Number(matRes.rows[0].current_stock);
    const newStock = Number((prevStock + qtyReturn).toFixed(3));
    await client.query(
      `UPDATE fs_raw_materials SET current_stock = $1 WHERE id = $2`,
      [newStock, row.raw_material_id]
    );
    await client.query(
      `INSERT INTO fs_consumption_log (
         order_id, order_item_id, product_id, raw_material_id,
         qty_consumed, unit_cost_snapshot_primary, stock_before, stock_after
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        orderId,
        row.order_item_id,
        row.product_id,
        row.raw_material_id,
        -qtyReturn,
        Number(row.unit_cost || 0),
        prevStock,
        newStock,
      ]
    );
  }

>>>>>>> theirs
  if (reverseBatches) {
    await client.query(
      `SELECT platform.rpc_ib_reverse_order_batches($1, $2::uuid, NULL, NULL, 'AVAILABLE', $3::uuid, $4, 'CANCELLED')`,
      [schemaName, orderId, staffId, note || `Cancelación de orden #${orderNumber}`]
    );
  }
}
