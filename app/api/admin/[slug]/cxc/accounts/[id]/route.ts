import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { hasPermission } from '@/lib/auth/rbac';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { cancelOrderInventoryAndDocsInTx } from '@/lib/orders/cancel-order';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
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
    assertValidUuid(id, 'account_id');
    const ctx = await requireTenantStaffApi(slug, 'cxc', 'credit_cxc');
    const scope = await resolveAccessibleStoreScope(ctx);
    const { tenant } = ctx;

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      // 1. Account details with customer, seller and originating store
      const accRes = await client.query(`
        SELECT 
          a.*,
          COALESCE(o.store_id, sp.assigned_store_id) AS resolved_store_id,
          c.name as customer_name,
          c.phone as customer_phone,
          c.email as customer_email,
          c.id_number as customer_id_number,
          c.address as customer_address,
          sp.full_name as seller_name,
          (a.due_date - platform.fn_store_local_date(COALESCE(st.timezone, def_st.timezone))) as days_remaining
        FROM ${tenant.db_schema_name}.cxc_accounts a
        JOIN ${tenant.db_schema_name}.customers c ON c.id = a.customer_id
        LEFT JOIN ${tenant.db_schema_name}.orders o ON o.id = a.order_id
        LEFT JOIN ${tenant.db_schema_name}.staff_profiles sp ON sp.id = COALESCE(a.seller_id, a.opened_by)
        LEFT JOIN ${tenant.db_schema_name}.stores st ON st.id = COALESCE(o.store_id, sp.assigned_store_id)
        LEFT JOIN LATERAL (
          SELECT timezone FROM ${tenant.db_schema_name}.stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1
        ) def_st ON true
        WHERE a.id = $1
      `, [id]);

      if (accRes.rows.length === 0) {
        return NextResponse.json({ error: 'Cuenta no encontrada' }, { status: 404 });
      }

      const account = accRes.rows[0];
      assertStoreInScope(scope, account.resolved_store_id, 'cuenta por cobrar', {
        allowNullForGlobalOnly: true,
      });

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
    return safeApiErrorResponse(error, 'Error al consultar cuenta', {
      defaultStatus: 500,
      logLabel: '[cxc/accounts/id GET]',
    });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    assertValidUuid(id, 'account_id');
    const ctx = await requireTenantStaffApi(slug, 'cxc', 'credit_cxc');
    const scope = await resolveAccessibleStoreScope(ctx);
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
        `SELECT a.*, COALESCE(o.store_id, sp.assigned_store_id) AS resolved_store_id
         FROM "${tenant.db_schema_name}".cxc_accounts a
         LEFT JOIN "${tenant.db_schema_name}".orders o ON o.id = a.order_id
         LEFT JOIN "${tenant.db_schema_name}".staff_profiles sp ON sp.id = COALESCE(a.seller_id, a.opened_by)
         WHERE a.id = $1
         FOR UPDATE OF a`,
        [id]
      );

      if (currentRes.rows.length === 0) {
        return NextResponse.json({ error: 'Cuenta no encontrada' }, { status: 404 });
      }

      const acc = currentRes.rows[0];
      assertStoreInScope(scope, acc.resolved_store_id, 'cuenta por cobrar', { allowNullForGlobalOnly: true });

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
        const balancePrimary = Number(acc.balance_primary ?? acc.balance_usd ?? 0);
        if (acc.status === 'CANCELLED') {
          return NextResponse.json({ error: 'No se puede entregar una cuenta cancelada.' }, { status: 400 });
        }
        if (balancePrimary > 0.005) {
          return NextResponse.json(
            { error: 'No se puede marcar como entregada una mercancía con saldo pendiente por cobrar.' },
            { status: 400 }
          );
        }
        if (acc.custody_status === 'DELIVERED') {
          return NextResponse.json({ error: 'Esta mercancía ya fue entregada previamente.' }, { status: 400 });
        }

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
          UPDATE "${tenant.db_schema_name}".cxc_accounts a
          SET 
            due_date = a.due_date + $2 * INTERVAL '1 day',
            term_days = a.term_days + $2,
            status = CASE
              WHEN a.due_date + $2 * INTERVAL '1 day' >= platform.fn_store_local_date(
                COALESCE(
                  (SELECT st.timezone FROM "${tenant.db_schema_name}".orders o JOIN "${tenant.db_schema_name}".stores st ON st.id = o.store_id WHERE o.id = a.order_id LIMIT 1),
                  (SELECT st.timezone FROM "${tenant.db_schema_name}".stores st WHERE st.is_active = true ORDER BY st.is_default DESC, st.created_at ASC LIMIT 1)
                )
              ) THEN 'CURRENT'
              ELSE a.status
            END,
            notes = COALESCE(a.notes, '') || E'\n[Prórroga]: Extendidos ' || $2 || ' días el ' || to_char(now(), 'YYYY-MM-DD HH24:MI'),
            updated_at = now()
          WHERE a.id = $1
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
        if (acc.account_type !== 'LAYAWAY') {
          return NextResponse.json(
            { error: 'La acción CANCEL_APARTADO solo aplica a cuentas de tipo apartado (LAYAWAY).' },
            { status: 400 }
          );
        }
        if (acc.custody_status === 'DELIVERED') {
          return NextResponse.json(
            { error: 'No se puede cancelar un apartado cuya mercancía ya fue entregada.' },
            { status: 400 }
          );
        }
        if (acc.status === 'SETTLED') {
          return NextResponse.json(
            { error: 'No se puede anular un apartado ya liquidado.' },
            { status: 400 }
          );
        }

        const penalty = penalty_percent !== undefined ? penalty_percent : 15;
        const totalPaidPrimary = Number(acc.total_paid_primary ?? acc.total_paid_usd ?? 0);
        const penaltyAmountPrimary = Number(((totalPaidPrimary * penalty) / 100).toFixed(2));
        const refundOrCreditPrimary = Number((totalPaidPrimary - penaltyAmountPrimary).toFixed(2));

        // DB-07: Reintegrar unidades físicas a stock (RETURN_IN) y anular docs si la orden asociada aún no estaba cancelada
        if (acc.order_id) {
          const ordRes = await client.query<{
            id: string;
            order_number: string;
            store_id: string;
            status: string;
          }>(
            `SELECT id, order_number, store_id, status FROM orders WHERE id = $1 FOR UPDATE`,
            [acc.order_id]
          );
          const ord = ordRes.rows[0];
          if (ord && ord.status !== 'CANCELLED') {
            await cancelOrderInventoryAndDocsInTx(client, {
              schemaName: tenant.db_schema_name,
              orderId: ord.id,
              orderNumber: ord.order_number,
              staffId: staffProfileId,
              note: `Cancelación de apartado ${acc.account_number}`,
              voidDocuments: true,
              reverseBatches: ctx.activePlugins.includes('inventory_batches'),
              allowLayawayForfeiture: true,
            });

            await client.query(
              `UPDATE orders SET status = 'CANCELLED', updated_at = now() WHERE id = $1`,
              [ord.id]
            );
          }
        }

        await client.query(`
          UPDATE "${tenant.db_schema_name}".cxc_accounts
          SET 
            status = 'CANCELLED',
            balance_primary = 0.00,
            balance_usd = 0.00,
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
    return safeApiErrorResponse(error, 'Error al actualizar cuenta', {
      defaultStatus: 500,
      logLabel: '[cxc/accounts/id PATCH]',
    });
  }
}
