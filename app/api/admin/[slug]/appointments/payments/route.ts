import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import {
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import {
  mapAppointmentSqlError,
  resolveAppointmentsActorId,
} from '@/lib/plugins/appointments-server';
import { broadcastTenantAppointmentEvent } from '@/lib/realtime/tenant-appointments-channel';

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
});

const verifyPaymentSchema = z.object({
  payment_id: z.string().uuid(),
  decision: z.enum(['VERIFY', 'REJECT']),
  reason: z.string().trim().max(240).optional().nullable(),
  payment_account_id: z.string().uuid().optional().nullable(),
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

    const rows = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const clauses: string[] = [];
      const values: unknown[] = [];
      if (scope.storeIds !== null) {
        values.push(scope.storeIds);
        clauses.push(`py.store_id = ANY($${values.length}::uuid[])`);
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
    const parsed = submitAdminPaymentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos de pago inválidos' },
        { status: 400 }
      );
    }

    const resData = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const actorId = await resolveAppointmentsActorId(client, ctx);
      const r = await client.query(
        `SELECT platform.rpc_appt_submit_payment($1, $2, $3::jsonb, $4) AS res`,
        [ctx.tenant.db_schema_name, ctx.tenant.id, JSON.stringify(parsed.data), actorId]
      );
      return r.rows[0].res;
    });

    void broadcastTenantAppointmentEvent(ctx.tenant.slug, {
      type: 'STATUS_CHANGED',
      bookingId: resData.booking?.id,
      bookingCode: resData.booking?.booking_code,
      status: resData.booking?.status,
      storeId: resData.booking?.store_id,
    });

    return NextResponse.json(resData, { status: 201 });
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
    const parsed = verifyPaymentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Solicitud de verificación inválida' },
        { status: 400 }
      );
    }
    const d = parsed.data;

    const resData = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const actorId = await resolveAppointmentsActorId(client, ctx);
      const r = await client.query(
        `SELECT platform.rpc_appt_verify_payment($1, $2, $3, $4, $5, $6) AS res`,
        [
          ctx.tenant.db_schema_name,
          d.payment_id,
          d.decision,
          d.reason || null,
          actorId,
          d.payment_account_id || null,
        ]
      );
      return r.rows[0].res;
    });

    void broadcastTenantAppointmentEvent(ctx.tenant.slug, {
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
