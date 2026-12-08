import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { hasPermission } from '@/lib/auth/rbac';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const updateAccountSchema = z.object({
  action: z.enum(['UPDATE_DETAILS', 'RELEASE_CUSTODY', 'MARK_DELIVERED', 'EXTEND_TERM', 'CANCEL_APARTADO']).optional(),
  notes: z.string().trim().optional().nullable(),
  additional_days: z.number().int().min(1).optional(),
  cancellation_reason: z.string().trim().optional(),
  penalty_percent: z.number().min(0).max(100).optional(),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    const { tenant } = await requireTenantStaffApi(slug, 'cxc', 'credit_cxc');

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      // 1. Account details with customer and seller
      const accRes = await client.query(`
        SELECT 
          a.*,
          c.name as customer_name,
          c.phone as customer_phone,
          c.email as customer_email,
          c.id_number as customer_id_number,
          c.address as customer_address,
          sp.full_name as seller_name,
          (a.due_date - CURRENT_DATE) as days_remaining
        FROM ${tenant.db_schema_name}.cxc_accounts a
        JOIN ${tenant.db_schema_name}.customers c ON c.id = a.customer_id
        LEFT JOIN ${tenant.db_schema_name}.staff_profiles sp ON sp.id = a.seller_id
        WHERE a.id = $1
      `, [id]);

      if (accRes.rows.length === 0) {
        return NextResponse.json({ error: 'Cuenta no encontrada' }, { status: 404 });
      }

      const account = accRes.rows[0];

      // 2. Tranches
      const tranchesRes = await client.query(`
        SELECT *
        FROM ${tenant.db_schema_name}.cxc_financing_tranches
        WHERE account_id = $1
        ORDER BY tranche_number ASC
      `, [id]);

      // 3. Payments
      const paymentsRes = await client.query(`
        SELECT 
          p.*,
          sp.full_name as received_by_name
        FROM ${tenant.db_schema_name}.cxc_payments p
        LEFT JOIN ${tenant.db_schema_name}.staff_profiles sp ON sp.id = p.received_by
        WHERE p.account_id = $1
        ORDER BY p.created_at DESC
      `, [id]);

      // 4. Linked order items if order_id exists (DB-07: columna real oi.total_price_primary)
      let orderItems: unknown[] = [];
      if (account.order_id) {
        const itemsRes = await client.query(`
          SELECT 
            oi.id,
            oi.product_id,
            COALESCE(p.name, oi.product_name) AS product_name,
            oi.quantity,
            oi.unit_price_primary,
            oi.total_price_primary,
            oi.unit_price_primary AS unit_price_usd,
            oi.total_price_primary AS total_usd
          FROM "${tenant.db_schema_name}".order_items oi
          LEFT JOIN "${tenant.db_schema_name}".products p ON p.id = oi.product_id
          WHERE oi.order_id = $1
        `, [account.order_id]);
        orderItems = itemsRes.rows;
      }

      return NextResponse.json({
        success: true,
        account,
        tranches: tranchesRes.rows,
        payments: paymentsRes.rows,
        order_items: orderItems,
      });
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching account details:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error al consultar cuenta' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    const ctx = await requireTenantStaffApi(slug, 'cxc', 'credit_cxc');
    const { tenant, staff } = ctx;
    const staffProfileId = ctx.isSuperAdmin ? null : staff.id;
    const body = await request.json();
    const parsed = updateAccountSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const { action, notes, additional_days, cancellation_reason, penalty_percent } = parsed.data;

    return await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      const currentRes = await client.query(
        `SELECT * FROM "${tenant.db_schema_name}".cxc_accounts WHERE id = $1 FOR UPDATE`,
        [id]
      );

      if (currentRes.rows.length === 0) {
        return NextResponse.json({ error: 'Cuenta no encontrada' }, { status: 404 });
      }

      const acc = currentRes.rows[0];

      if (action === 'RELEASE_CUSTODY') {
        const balancePrimary = Number(acc.balance_primary ?? acc.balance_usd ?? 0);
        // Solo si saldo es 0.00 o si tiene permiso financiero (OWNER/MANAGER)
        if (balancePrimary > 0 && !hasPermission(staff.role, 'finance', staff.custom_permissions)) {
          return NextResponse.json(
            { error: 'No se puede autorizar liberación física si existe saldo pendiente' },
            { status: 400 }
          );
        }

        await client.query(`
          UPDATE "${tenant.db_schema_name}".cxc_accounts
          SET custody_status = 'RELEASED_FOR_DELIVERY', updated_at = now()
          WHERE id = $1
        `, [id]);

        return NextResponse.json({ success: true, message: 'Custodia liberada para entrega' });
      }

      if (action === 'MARK_DELIVERED') {
        await client.query(`
          UPDATE "${tenant.db_schema_name}".cxc_accounts
          SET custody_status = 'DELIVERED', updated_at = now()
          WHERE id = $1
        `, [id]);

        return NextResponse.json({ success: true, message: 'Mercancía entregada al cliente' });
      }

      if (action === 'EXTEND_TERM' && additional_days) {
        if (!hasPermission(staff.role, 'finance', staff.custom_permissions)) {
          throw new TenantAuthError('Solo Gerencia o Propietario puede prorrogar plazos de crédito.', 403);
        }
        await client.query(`
          UPDATE "${tenant.db_schema_name}".cxc_accounts
          SET 
            due_date = due_date + $2 * INTERVAL '1 day',
            term_days = term_days + $2,
            status = CASE WHEN due_date + $2 * INTERVAL '1 day' >= CURRENT_DATE THEN 'CURRENT' ELSE status END,
            notes = COALESCE(notes, '') || E'\n[Prórroga]: Extendidos ' || $2 || ' días el ' || to_char(now(), 'YYYY-MM-DD HH24:MI'),
            updated_at = now()
          WHERE id = $1
        `, [id, additional_days]);

        return NextResponse.json({ success: true, message: `Plazo extendido por ${additional_days} días` });
      }

      if (action === 'CANCEL_APARTADO') {
        if (!hasPermission(staff.role, 'finance', staff.custom_permissions)) {
          throw new TenantAuthError('Solo Gerencia o Propietario puede anular cuentas de apartado.', 403);
        }
        if (acc.status === 'CANCELLED') {
          return NextResponse.json({ error: 'Este apartado ya se encuentra cancelado.' }, { status: 400 });
        }

        const penalty = penalty_percent !== undefined ? penalty_percent : 15;
        const totalPaidPrimary = Number(acc.total_paid_primary ?? acc.total_paid_usd ?? 0);
        const penaltyAmountPrimary = Number(((totalPaidPrimary * penalty) / 100).toFixed(2));
        const refundOrCreditPrimary = Number((totalPaidPrimary - penaltyAmountPrimary).toFixed(2));

        // DB-07: Reintegrar unidades físicas a stock (RETURN_IN) si la orden asociada aún no estaba cancelada
        if (acc.order_id) {
          const ordRes = await client.query(
            `SELECT id, order_number, store_id, status FROM orders WHERE id = $1 FOR UPDATE`,
            [acc.order_id]
          );
          const ord = ordRes.rows[0];
          if (ord && ord.status !== 'CANCELLED') {
            const ordItems = await client.query(
              `SELECT oi.product_id, oi.quantity, oi.metadata, p.track_inventory
               FROM order_items oi
               JOIN products p ON p.id = oi.product_id
               WHERE oi.order_id = $1
               ORDER BY oi.product_id ASC`,
              [ord.id]
            );

            for (const it of ordItems.rows) {
              if (!it.track_inventory) continue;
              const qty = Number(it.quantity || 0);
              if (qty <= 0) continue;
              const rawVar = it.metadata?.variant_id;
              const variantId = typeof rawVar === 'string' && rawVar.trim().length > 0 ? rawVar.trim() : null;

              const invRes = await client.query(
                `SELECT quantity FROM inventory
                 WHERE store_id = $1 AND product_id = $2 AND variant_id IS NOT DISTINCT FROM $3
                 FOR UPDATE`,
                [ord.store_id, it.product_id, variantId]
              );
              const prevQty = Number(invRes.rows[0]?.quantity ?? 0);
              const nextQty = Number((prevQty + qty).toFixed(3));

              if ((invRes.rowCount || 0) > 0) {
                await client.query(
                  `UPDATE inventory
                   SET quantity = $1, updated_at = now()
                   WHERE store_id = $2 AND product_id = $3 AND variant_id IS NOT DISTINCT FROM $4`,
                  [nextQty, ord.store_id, it.product_id, variantId]
                );
              } else {
                await client.query(
                  `INSERT INTO inventory (store_id, product_id, variant_id, quantity)
                   VALUES ($1, $2, $3, $4)`,
                  [ord.store_id, it.product_id, variantId, nextQty]
                );
              }

              if (variantId) {
                await client.query(
                  `UPDATE product_variants SET current_stock = current_stock + $1, updated_at = now() WHERE id = $2`,
                  [qty, variantId]
                );
              }

              await client.query(
                `INSERT INTO inventory_movements (
                   store_id, product_id, variant_id, quantity_change, previous_quantity,
                   new_quantity, movement_type, reference_id, notes, created_by
                 ) VALUES ($1, $2, $3, $4, $5, $6, 'RETURN_IN', $7, $8, $9)`,
                [
                  ord.store_id,
                  it.product_id,
                  variantId,
                  qty,
                  prevQty,
                  nextQty,
                  ord.order_number,
                  `Reintegro a stock por anulación de apartado ${acc.account_number}`,
                  staffProfileId,
                ]
              );
            }

            await client.query(
              `UPDATE orders SET status = 'CANCELLED', updated_at = now() WHERE id = $1`,
              [ord.id]
            );

            if (ctx.activePlugins.includes('inventory_batches')) {
              await client.query(
                `SELECT platform.rpc_ib_reverse_order_batches($1, $2::uuid, NULL, NULL, 'AVAILABLE', $3::uuid, $4, 'CANCELLED')`,
                [tenant.db_schema_name, ord.id, staffProfileId, `Cancelación de apartado ${acc.account_number}`]
              );
            }
          }
        }

        await client.query(`
          UPDATE "${tenant.db_schema_name}".cxc_accounts
          SET 
            status = 'CANCELLED',
            custody_status = 'CANCELLED_FORFEITED',
            closed_at = now(),
            notes = COALESCE(notes, '') || E'\n[Cancelación Apartado]: ' || $2 || 
                    '. Penalidad retenida: ' || $3 || ' (' || $4 || '%). Saldo a favor/reembolso: ' || $5,
            updated_at = now()
          WHERE id = $1
        `, [id, cancellation_reason || 'Cancelado por vencimiento', penaltyAmountPrimary, penalty, refundOrCreditPrimary]);

        return NextResponse.json({
          success: true,
          message: 'Apartado cancelado y mercancía devuelta a stock',
          penalty_primary: penaltyAmountPrimary,
          credit_balance_primary: refundOrCreditPrimary,
        });
      }

      // Default: Update notes
      if (notes !== undefined) {
        await client.query(`
          UPDATE ${tenant.db_schema_name}.cxc_accounts
          SET notes = $2, updated_at = now()
          WHERE id = $1
        `, [id, notes]);
      }

      return NextResponse.json({ success: true });
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error updating account:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error al actualizar cuenta' },
      { status: 500 }
    );
  }
}
