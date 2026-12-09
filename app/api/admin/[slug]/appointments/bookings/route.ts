import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import {
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import {
  mapAppointmentSqlError,
  resolveAppointmentsActorId,
} from '@/lib/plugins/appointments-server';
import { broadcastTenantAppointmentEvent } from '@/lib/realtime/tenant-appointments-channel';

export const dynamic = 'force-dynamic';

const createAdminBookingSchema = z.object({
  store_id: z.string().uuid().optional().nullable(),
  service_id: z.string().uuid('Servicio requerido'),
  primary_resource_id: z.string().uuid().optional().nullable(),
  secondary_resource_id: z.string().uuid().optional().nullable(),
  starts_at: z.string().datetime({ offset: true }).optional(),
  customer_name: z.string().trim().min(2, 'Nombre requerido').max(140),
  customer_phone: z.string().trim().min(7, 'Teléfono requerido').max(30),
  customer_id_number: z.string().trim().min(5, 'Cédula / documento requerido').max(40),
  customer_email: z.string().trim().email().optional().nullable(),
  source: z.enum(['ADMIN_DESK', 'WALK_IN']).default('ADMIN_DESK'),
  internal_notes: z.string().trim().max(500).optional().nullable(),
  meeting_url: z.string().trim().max(300).optional().nullable(),
  answers_json: z.record(z.string(), z.unknown()).optional(),
  ignore_schedule: z.boolean().optional().default(false),
  allow_time_override: z.boolean().optional().default(false),
  allow_specialty_override: z.boolean().optional().default(false),
  override_reason: z.string().trim().max(240).optional().nullable(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'appointments', 'appointments_booking');
    const sp = req.nextUrl.searchParams;
    const requestedStoreId = sp.get('store_id');
    const storeScope = await resolveAccessibleStoreScope(ctx, requestedStoreId);
    const dateFrom = sp.get('date_from');
    const dateTo = sp.get('date_to');
    const resourceId = sp.get('resource_id');
    const statusFilter = sp.get('status');
    const searchQ = (sp.get('q') || '').trim();

    const rows = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      // Expiración perezosa silenciosa para no mostrar HOLD caducos como activos
      await client.query(`
        UPDATE appt_bookings
        SET status = 'CANCELLED', cancelled_at = COALESCE(cancelled_at, now()),
            cancel_reason = COALESCE(cancel_reason, 'HOLD_EXPIRED'), updated_at = now()
        WHERE status = 'HOLD' AND hold_expires_at IS NOT NULL AND hold_expires_at <= now()
      `);

      const clauses: string[] = [];
      const values: unknown[] = [];

      if (storeScope.storeIds !== null) {
        values.push(storeScope.storeIds);
        clauses.push(`b.store_id = ANY($${values.length}::uuid[])`);
      }

      if (ctx.staff.role === 'SPECIALIST' && !ctx.isSuperAdmin && ctx.staffProfileId) {
        values.push(ctx.staffProfileId);
        clauses.push(`pr.staff_id = $${values.length}::uuid`);
      } else if (resourceId) {
        values.push(resourceId);
        clauses.push(`(b.primary_resource_id = $${values.length}::uuid OR b.secondary_resource_id = $${values.length}::uuid)`);
      }

      if (dateFrom) {
        values.push(dateFrom);
        clauses.push(`(b.starts_at AT TIME ZONE COALESCE(NULLIF(st.timezone, ''), 'America/Caracas'))::date >= $${values.length}::date`);
      }
      if (dateTo) {
        values.push(dateTo);
        clauses.push(`(b.starts_at AT TIME ZONE COALESCE(NULLIF(st.timezone, ''), 'America/Caracas'))::date <= $${values.length}::date`);
      }
      if (statusFilter && statusFilter !== 'ALL') {
        values.push(statusFilter);
        clauses.push(`b.status = $${values.length}`);
      }
      if (searchQ) {
        values.push(`%${searchQ}%`);
        clauses.push(`(b.booking_code ILIKE $${values.length} OR b.customer_name ILIKE $${values.length} OR b.customer_id_number_raw ILIKE $${values.length} OR b.customer_phone ILIKE $${values.length})`);
      }

      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const res = await client.query(
        `SELECT b.*,
                st.name AS store_name,
                st.timezone AS store_timezone,
                sp.name AS specialty_name,
                sp.color_hex AS specialty_color,
                sv.name AS service_name,
                sv.duration_minutes AS service_duration,
                sv.is_tax_exempt AS service_tax_exempt,
                pr.display_name AS primary_resource_name,
                pr.title_or_role AS primary_resource_title,
                sr.display_name AS secondary_resource_name,
                cd.document_number AS invoice_number,
                to_char(b.starts_at AT TIME ZONE COALESCE(NULLIF(st.timezone, ''), 'America/Caracas'), 'YYYY-MM-DD') AS local_date,
                to_char(b.starts_at AT TIME ZONE COALESCE(NULLIF(st.timezone, ''), 'America/Caracas'), 'HH24:MI') AS local_time,
                COALESCE(
                  (SELECT jsonb_agg(py ORDER BY py.created_at DESC)
                   FROM appt_payments py WHERE py.booking_id = b.id),
                  '[]'::jsonb
                ) AS payments
         FROM appt_bookings b
         JOIN stores st ON st.id = b.store_id
         JOIN appt_specialties sp ON sp.id = b.specialty_id
         JOIN appt_services sv ON sv.id = b.service_id
         JOIN appt_resources pr ON pr.id = b.primary_resource_id
         LEFT JOIN appt_resources sr ON sr.id = b.secondary_resource_id
         LEFT JOIN commercial_documents cd ON cd.id = b.commercial_document_id
         ${whereSql}
         ORDER BY b.starts_at ASC
         LIMIT 250`,
        values
      );
      return res.rows;
    });

    return NextResponse.json({ bookings: rows });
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
    const body = await req.json();
    const parsed = createAdminBookingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos de reserva inválidos' },
        { status: 400 }
      );
    }
    const d = parsed.data;

    if ((d.allow_specialty_override || d.allow_time_override) && ctx.staff.role === 'SPECIALIST' && !ctx.isSuperAdmin) {
      throw new TenantAuthError('Solo Recepción/Caja, Gerencia o Propietario puede autorizar excepciones de agenda.', 403);
    }

    const storeId = await resolveOperationalStoreId(ctx, d.store_id || null);
    const startsAtIso = d.starts_at || new Date().toISOString();

    const resData = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const actorId = await resolveAppointmentsActorId(client, ctx);
      const rpcRes = await client.query(
        `SELECT platform.rpc_appt_book_slot($1, $2::jsonb, $3) AS res`,
        [
          ctx.tenant.db_schema_name,
          JSON.stringify({
            ...d,
            store_id: storeId,
            starts_at: startsAtIso,
            ignore_schedule: d.source === 'WALK_IN' ? true : d.ignore_schedule,
          }),
          actorId,
        ]
      );
      return rpcRes.rows[0].res;
    });

    void broadcastTenantAppointmentEvent(ctx.tenant.slug, {
      type: d.source === 'WALK_IN' ? 'CHECKED_IN' : 'BOOKING_CREATED',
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
