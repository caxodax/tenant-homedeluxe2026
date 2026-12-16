import { NextRequest, NextResponse } from 'next/server';
import type { PoolClient } from 'pg';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import {
  openTable,
  payTable,
  validateTablePayment,
  moveTable,
  releaseEmptyTable,
  FsOpenTableInputSchema,
  FsPayTableInputSchema,
} from '@/lib/plugins/food-service';
import { withTenantDb } from '@/lib/db';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';

export const dynamic = 'force-dynamic';

const DIGITAL_METHODS = new Set(['PAGO_MOVIL', 'ZELLE', 'TRANSFER', 'TRANSFERENCIA']);

async function assertTicketBelongsToTable(
  client: PoolClient,
  ticketId: string,
  expectedTableId: string
): Promise<void> {
  assertValidUuid(ticketId, 'ID de comanda');
  const res = await client.query<{ table_id: string }>(
    `SELECT table_id FROM fs_table_tickets WHERE id = $1 LIMIT 1`,
    [ticketId]
  );
  if ((res.rowCount || 0) === 0) {
    throw new TenantAuthError('Comanda de mesa no encontrada.', 404);
  }
  if (res.rows[0].table_id !== expectedTableId) {
    throw new TenantAuthError('La comanda indicada no pertenece a esta mesa.', 403);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id: tableId } = await params;
    const ctx = await requireTenantStaffApi(slug, 'pos', 'food_service');
    const { tenant, staff, staffProfileId } = ctx;
    assertValidUuid(tableId, 'ID de mesa');
    const storeScope = await resolveAccessibleStoreScope(ctx);

    const body = await request.json();
    const action = body.action || 'OPEN';
    const idempotencyKey = extractIdempotencyKey(body?.idempotency_key, request.headers) ?? null;

    const supportedActions = new Set([
      'OPEN',
      'REQUEST_BILL',
      'PAY',
      'VALIDATE_PAYMENT',
      'MOVE_TABLE',
      'RELEASE_EMPTY',
      'SET_STATUS',
    ]);
    if (!supportedActions.has(action)) {
      return NextResponse.json({ error: 'Acción no soportada' }, { status: 400 });
    }

    // Validación sincrónica antes de abrir transacción DB
    let openData: ReturnType<typeof FsOpenTableInputSchema.parse> | null = null;
    let payInput: (ReturnType<typeof FsPayTableInputSchema.parse> & {
      mark_pending: boolean;
      idempotency_key: string | null;
    }) | null = null;

    if (action === 'OPEN') {
      const parsed = FsOpenTableInputSchema.safeParse({
        ...body,
        table_id: tableId,
        staff_id: staffProfileId,
      });
      if (!parsed.success) {
        return NextResponse.json(
          { error: 'Datos de apertura inválidos', details: parsed.error.flatten() },
          { status: 400 }
        );
      }
      openData = parsed.data;
    } else if (action === 'PAY') {
      const parsed = FsPayTableInputSchema.safeParse({
        ...body,
        staff_id: staffProfileId,
      });
      if (!parsed.success) {
        return NextResponse.json(
          { error: 'Datos de pago inválidos', details: parsed.error.flatten() },
          { status: 400 }
        );
      }

      const isWaiter = staff.role === 'WAITER';
      const data = parsed.data;
      const globalMethodUpper = (data.payment_method || '').toUpperCase();
      const markGlobalPending =
        Boolean(data.mark_pending) || (isWaiter && DIGITAL_METHODS.has(globalMethodUpper));

      if (data.pay_mode === 'FULL' && DIGITAL_METHODS.has(globalMethodUpper) && !data.reference_number?.trim()) {
        return NextResponse.json(
          { error: 'Debes ingresar el número de referencia para Pago Móvil o Transferencia.' },
          { status: 400 }
        );
      }

      const normalizedSplits = (data.splits || []).map((s) => {
        const mUpper = (s.method || data.payment_method || '').toUpperCase();
        if (DIGITAL_METHODS.has(mUpper) && !s.reference?.trim() && !data.reference_number?.trim()) {
          throw new TenantAuthError(
            `Falta el número de referencia para ${s.label || 'la subcuenta'} (${mUpper}).`,
            400
          );
        }
        return {
          ...s,
          mark_pending: Boolean(s.mark_pending) || (isWaiter && DIGITAL_METHODS.has(mUpper)),
        };
      });

      assertValidUuid(data.ticket_id, 'ID de comanda');
      payInput = {
        ...data,
        splits: normalizedSplits,
        mark_pending: markGlobalPending,
        idempotency_key: idempotencyKey,
      };
    } else if (action === 'VALIDATE_PAYMENT') {
      if (staff.role === 'WAITER') {
        return NextResponse.json(
          { error: 'Solo Cajero, Gerente o Propietario pueden confirmar o rechazar pagos reportados.' },
          { status: 403 }
        );
      }
      if (!body.ticket_id || !body.payment_id) {
        return NextResponse.json({ error: 'ticket_id y payment_id son requeridos.' }, { status: 400 });
      }
      assertValidUuid(body.ticket_id, 'ID de comanda');
      assertValidUuid(body.payment_id, 'ID de pago');
    } else if (action === 'MOVE_TABLE') {
      if (!body.to_table_id) {
        return NextResponse.json({ error: 'Mesa de destino requerida.' }, { status: 400 });
      }
      assertValidUuid(body.to_table_id, 'ID de mesa destino');
    } else if (action === 'SET_STATUS') {
      if (!['FREE', 'OCCUPIED', 'RESERVED', 'CLEANING', 'BILL_REQUESTED', 'PENDING_VALIDATION'].includes(body.status)) {
        return NextResponse.json({ error: 'Estado de mesa no válido' }, { status: 400 });
      }
    }

    const responsePayload = await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      const tableRes = await client.query<{ store_id: string | null }>(
        `SELECT COALESCE(t.store_id, z.store_id) AS store_id
         FROM fs_tables t
         LEFT JOIN fs_zones z ON z.id = t.zone_id
         WHERE t.id = $1
         LIMIT 1`,
        [tableId]
      );
      if ((tableRes.rowCount || 0) === 0) {
        throw new TenantAuthError('Mesa no encontrada', 404);
      }
      const tableStoreId = tableRes.rows[0].store_id ?? null;
      assertStoreInScope(storeScope, tableStoreId, 'mesa', { allowNullForGlobalOnly: true });

      if (action === 'OPEN' && openData) {
        const result = await openTable(
          tenant.db_schema_name,
          openData.table_id,
          openData.staff_id || null,
          openData.covers,
          openData.notes || null,
          idempotencyKey,
          client
        );
        return { success: true, result };
      }

      if (action === 'REQUEST_BILL') {
        await client.query(
          `UPDATE fs_tables SET status = 'BILL_REQUESTED' WHERE id = $1 AND status IN ('OCCUPIED', 'BILL_REQUESTED')`,
          [tableId]
        );
        return { success: true, table_id: tableId, status: 'BILL_REQUESTED' };
      }

      if (action === 'PAY' && payInput) {
        await assertTicketBelongsToTable(client, payInput.ticket_id, tableId);
        const result = await payTable(tenant.db_schema_name, payInput, client);
        return { success: true, result };
      }

      if (action === 'VALIDATE_PAYMENT') {
        await assertTicketBelongsToTable(client, body.ticket_id, tableId);
        const result = await validateTablePayment(
          tenant.db_schema_name,
          body.ticket_id,
          body.payment_id,
          Boolean(body.approve),
          staffProfileId,
          body.rejection_reason || null,
          client
        );
        return { success: true, result };
      }

      if (action === 'MOVE_TABLE') {
        const destRes = await client.query<{ store_id: string | null }>(
          `SELECT COALESCE(t.store_id, z.store_id) AS store_id
           FROM fs_tables t
           LEFT JOIN fs_zones z ON z.id = t.zone_id
           WHERE t.id = $1
           LIMIT 1`,
          [body.to_table_id]
        );
        if ((destRes.rowCount || 0) === 0) {
          throw new TenantAuthError('Mesa de destino no encontrada', 404);
        }
        const destStoreId = destRes.rows[0].store_id ?? null;
        assertStoreInScope(storeScope, destStoreId, 'mesa de destino', { allowNullForGlobalOnly: true });
        if (tableStoreId && destStoreId && destStoreId !== tableStoreId) {
          throw new TenantAuthError('No puedes mover una cuenta a una mesa de otra sucursal', 403);
        }
        const result = await moveTable(tenant.db_schema_name, tableId, body.to_table_id, client);
        return { success: true, result };
      }

      if (action === 'RELEASE_EMPTY') {
        const result = await releaseEmptyTable(tenant.db_schema_name, tableId, client);
        return { success: true, result };
      }

      const status = body.status as string;
      const curRes = await client.query<{ status: string; has_open_ticket: boolean }>(
        `SELECT t.status,
                EXISTS (SELECT 1 FROM fs_table_tickets tk WHERE tk.table_id = t.id AND tk.status = 'OPEN') AS has_open_ticket
         FROM fs_tables t
         WHERE t.id = $1
         FOR UPDATE`,
        [tableId]
      );
      if ((curRes.rowCount || 0) === 0) {
        throw new TenantAuthError('Mesa no encontrada', 404);
      }
      const cur = curRes.rows[0];
      if (
        staff.role === 'WAITER' &&
        status === 'FREE' &&
        (cur.has_open_ticket || ['OCCUPIED', 'BILL_REQUESTED', 'PENDING_VALIDATION'].includes(cur.status))
      ) {
        throw new TenantAuthError(
          'Un mesero no puede liberar manualmente una mesa ocupada o con comanda activa.',
          403
        );
      }
      if (cur.has_open_ticket && ['FREE', 'CLEANING', 'RESERVED'].includes(status)) {
        throw new TenantAuthError(
          'No se puede liberar o cambiar estado de una mesa con comanda abierta; usa Liberar Mesa Vacía o liquida la cuenta.',
          409
        );
      }
      await client.query(`UPDATE fs_tables SET status = $1 WHERE id = $2`, [status, tableId]);
      return { success: true, table_id: tableId, status };
    });

    return NextResponse.json(responsePayload);
  } catch (error) {
    return safeApiErrorResponse(error, 'Error interno del servidor', {
      defaultStatus: 500,
      logLabel: '[food-service/tables actions POST]',
    });
  }
}
