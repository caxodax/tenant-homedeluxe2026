import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import {
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import {
  mapAppointmentSqlError,
  resolveAppointmentsActorId,
} from '@/lib/plugins/appointments-server';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { scheduleTenantAppointmentBroadcast } from '@/lib/realtime/server-broadcast';

export const dynamic = 'force-dynamic';

const submitAdminPaymentSchema = z.object({
  booking_id: z.string().uuid(),
  payment_kind: z.enum(['DEPOSIT', 'BALANCE', 'FULL', 'REFUND']).default('FULL'),
  method: z.string().trim().min(2).max(40),
  currency: z.string().trim().min(2).max(10).default('USD'),
  amount_original: z.coerce.number().positive(),
  exchange_rate_applied: z.coerce.number().positive().optional(),
  reference_number: z.string().trim().max(80).optional().nullable(),
  payment_account_id: z.string().uuid().optional().nullable(),
  shift_id: z.string().uuid().optional().nullable(),
  verify_immediately: z.boolean().optional().default(true),
  idempotency_key: z.string().trim().max(120).optional().nullable(),
});

const verifyPaymentSchema = z.object({
  payment_id: z.string().uuid(),
  decision: z.enum(['VERIFY', 'REJECT']),
  reason: z.string().trim().max(240).optional().nullable(),
  payment_account_id: z.string().uuid().optional().nullable(),
  idempotency_key: z.string().trim().max(120).optional().nullable(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'appointments', 'appointments_booking');
    const scope = await resolveAccessibleStoreScope(ctx, req.nextUrl.searchParams.get('store_id'));
    const status = req.nextUrl.searchParams.get('status');
    const bookingId = req.nextUrl.searchParams.get('booking_id')?.trim() || null;
    const isSpecialistOnly = ctx.staff.role === 'SPECIALIST' && !ctx.isSuperAdmin;

    const rows = await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      if (bookingId) {
        const bChk = await client.query(
          `SELECT b.store_id, pr.staff_id AS primary_staff_id, sr.staff_id AS secondary_staff_id
           FROM appt_bookings b
           LEFT JOIN appt_resources pr ON pr.id = b.primary_resource_id
           LEFT JOIN appt_resources sr ON sr.id = b.secondary_resource_id
           WHERE b.id = $1 LIMIT 1`,
          [bookingId]
        );
        if ((bChk.rowCount || 0) > 0) {
          const bRow = bChk.rows[0];
          assertStoreInScope(scope, bRow.store_id, 'cita');
          if (
            isSpecialistOnly &&
            bRow.primary_staff_id !== ctx.staffProfileId &&
            bRow.secondary_staff_id !== ctx.staffProfileId
          ) {
            throw new TenantAuthError('No autorizado para consultar pagos de citas de otro especialista.', 403);
          }
        }
      }
      const clauses: string[] = [];
      const values: unknown[] = [];
      if (scope.storeIds !== null) {
        values.push(scope.storeIds);
        clauses.push(`py.store_id = ANY($${values.length}::uuid[])`);
      }
      if (isSpecialistOnly) {
        if (!ctx.staffProfileId) {
          return [];
        }
        values.push(ctx.staffProfileId);
        clauses.push(`(pr.staff_id = $${values.length} OR sr.staff_id = $${values.length})`);
      }
      if (bookingId) {
        values.push(bookingId);
        clauses.push(`py.booking_id = $${values.length}::uuid`);
      }
      if (status && status !== 'ALL') {
        values.push(status);
        clauses.push(`py.status = $${values.length}`);
      }
      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const r = await client.query(
        `SELECT py.*, b.booking_code, b.customer_name, b.customer_id_number_raw, sv.name AS service_name
         FROM appt_payments py
         JOIN appt_bookings b ON b.id = py.booking_id
         JOIN appt_services sv ON sv.id = b.service_id
         LEFT JOIN appt_resources pr ON pr.id = b.primary_resource_id
         LEFT JOIN appt_resources sr ON sr.id = b.secondary_resource_id
         ${whereSql}
         ORDER BY py.created_at DESC
         LIMIT 150`,
        values
      );
      return r.rows;
    });

    return NextResponse.json({ payments: rows });
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'appointments', 'appointments_booking');
    if (ctx.staff.role === 'SPECIALIST' && !ctx.isSuperAdmin) {
      throw new TenantAuthError('Solo Caja/Recepción, Gerencia o Propietario puede registrar cobros.', 403);
    }

    const body = await req.json();
    const idempKey = extractIdempotencyKey(body?.idempotency_key, req.headers);
    const parsed = submitAdminPaymentSchema.safeParse({
      ...body,
      idempotency_key: idempKey ?? body?.idempotency_key,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos de pago inválidos' },
        { status: 400 }
      );
    }

    const resData = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const scope = await resolveAccessibleStoreScope(ctx, undefined, { client });
      const bkRes = await client.query<{ store_id: string | null }>(
        `SELECT store_id FROM appt_bookings WHERE id = $1 LIMIT 1`,
        [parsed.data.booking_id]
      );
      if (bkRes.rowCount === 0) {
        throw new TenantAuthError('Cita no encontrada.', 404);
      }
      assertStoreInScope(scope, bkRes.rows[0].store_id, 'cita', { allowNullForGlobalOnly: true });

      if (parsed.data.payment_account_id) {
        const accRes = await client.query<{ store_id: string | null }>(
          `SELECT store_id FROM cxp_payment_accounts WHERE id = $1 LIMIT 1`,
          [parsed.data.payment_account_id]
        );
        if (accRes.rowCount === 0) {
          throw new TenantAuthError('Cuenta de tesorería no encontrada.', 404);
        }
        assertStoreInScope(scope, accRes.rows[0].store_id, 'cuenta de tesorería', {
          allowNullForGlobalOnly: true,
        });
      }

      if (parsed.data.shift_id) {
        const shRes = await client.query<{ status: string; store_id: string | null }>(
          `SELECT cs.status, cr.store_id
           FROM cash_shifts cs
           JOIN cash_registers cr ON cr.id = cs.register_id
           WHERE cs.id = $1 LIMIT 1`,
          [parsed.data.shift_id]
        );
        if (shRes.rowCount === 0 || shRes.rows[0].status !== 'OPEN') {
          throw new TenantAuthError('Turno de caja no encontrado o cerrado.', 400);
        }
        assertStoreInScope(scope, shRes.rows[0].store_id, 'turno de caja', {
          allowNullForGlobalOnly: true,
        });
        if (bkRes.rows[0].store_id && shRes.rows[0].store_id !== bkRes.rows[0].store_id) {
          throw new TenantAuthError('El turno de caja no pertenece a la sucursal de la cita.', 403);
        }
      }

      const actorId = await resolveAppointmentsActorId(client, ctx);
      const r = await client.query(
        `SELECT platform.rpc_appt_submit_payment($1, $2, $3::jsonb, $4) AS res`,
        [ctx.tenant.db_schema_name, ctx.tenant.id, JSON.stringify({ ...parsed.data, idempotency_key: idempKey || parsed.data.idempotency_key || null }), actorId]
      );
      return r.rows[0].res;
    });

    scheduleTenantAppointmentBroadcast(ctx.tenant.slug, {
      type: 'STATUS_CHANGED',
      bookingId: resData.booking?.id,
      bookingCode: resData.booking?.booking_code,
      status: resData.booking?.status,
      storeId: resData.booking?.store_id,
    });

    return NextResponse.json(resData, { status: resData?.idempotent ? 200 : 201 });
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'appointments', 'appointments_booking');
    if (ctx.staff.role === 'SPECIALIST' && !ctx.isSuperAdmin) {
      throw new TenantAuthError('Solo Caja/Recepción, Gerencia o Propietario puede verificar abonos.', 403);
    }

    const body = await req.json();
    const idempKey = extractIdempotencyKey(body?.idempotency_key, req.headers);
    const parsed = verifyPaymentSchema.safeParse({
      ...body,
      idempotency_key: idempKey ?? body?.idempotency_key,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Solicitud de verificación inválida' },
        { status: 400 }
      );
    }
    const d = parsed.data;

    const resData = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const scope = await resolveAccessibleStoreScope(ctx, undefined, { client });
      const pyRes = await client.query<{
        store_id: string | null;
        payment_account_id: string | null;
        booking_store_id: string | null;
      }>(
        `SELECT py.store_id, py.payment_account_id, b.store_id AS booking_store_id
         FROM appt_payments py
         JOIN appt_bookings b ON b.id = py.booking_id
         WHERE py.id = $1 LIMIT 1`,
        [d.payment_id]
      );
      if (pyRes.rowCount === 0) {
        throw new TenantAuthError('Pago de cita no encontrado.', 404);
      }
      assertStoreInScope(
        scope,
        pyRes.rows[0].store_id || pyRes.rows[0].booking_store_id,
        'pago de cita',
        { allowNullForGlobalOnly: true }
      );

      const effAccId = d.payment_account_id || pyRes.rows[0].payment_account_id;
      if (d.payment_account_id || (d.decision === 'VERIFY' && effAccId)) {
        const accRes = await client.query<{ store_id: string | null }>(
          `SELECT store_id FROM cxp_payment_accounts WHERE id = $1 LIMIT 1`,
          [effAccId]
        );
        if (accRes.rowCount === 0 && d.payment_account_id) {
          throw new TenantAuthError('Cuenta de tesorería no encontrada.', 404);
        }
        if ((accRes.rowCount || 0) > 0) {
          assertStoreInScope(scope, accRes.rows[0].store_id, 'cuenta de tesorería', {
            allowNullForGlobalOnly: true,
          });
        }
      }

      const actorId = await resolveAppointmentsActorId(client, ctx);
      const r = await client.query(
        `SELECT platform.rpc_appt_verify_payment($1, $2, $3, $4, $5, $6, $7) AS res`,
        [
          ctx.tenant.db_schema_name,
          d.payment_id,
          d.decision,
          d.reason || null,
          actorId,
          d.payment_account_id || null,
          idempKey || d.idempotency_key || null,
        ]
      );
      return r.rows[0].res;
    });

    scheduleTenantAppointmentBroadcast(ctx.tenant.slug, {
      type: 'STATUS_CHANGED',
      bookingId: resData.booking?.id,
      bookingCode: resData.booking?.booking_code,
      status: resData.booking?.status,
      storeId: resData.booking?.store_id,
    });

    return NextResponse.json(resData);
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}
