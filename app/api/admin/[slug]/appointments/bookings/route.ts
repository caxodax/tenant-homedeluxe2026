import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import { extractIdempotencyKey } from '@/lib/idempotency';
import {
  readPersistedAdminStoreId,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import {
  mapAppointmentSqlError,
  resolveAppointmentsActorId,
} from '@/lib/plugins/appointments-server';
import { isSafeExternalAssetUrl } from '@/lib/r2';
import { scheduleTenantAppointmentBroadcast } from '@/lib/realtime/server-broadcast';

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
  answers_json: z
    .record(z.string().max(120), z.unknown())
    .refine(
      (obj) => Object.keys(obj).length <= 50 && JSON.stringify(obj).length <= 8192,
      'Las respuestas del formulario exceden el tamaño permitido.'
    )
    .optional(),
  ignore_schedule: z.boolean().optional().default(false),
  allow_time_override: z.boolean().optional().default(false),
  allow_specialty_override: z.boolean().optional().default(false),
  override_reason: z.string().trim().max(240).optional().nullable(),
  idempotency_key: z.string().trim().uuid().optional().nullable(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'appointments', 'appointments_booking');
    const sp = req.nextUrl.searchParams;
    const effectiveStoreParam = await readPersistedAdminStoreId(ctx, sp.get('store_id'));
    const storeScope = await resolveAccessibleStoreScope(ctx, effectiveStoreParam);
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
        clauses.push(`b.starts_at >= ($${values.length}::date::timestamp AT TIME ZONE COALESCE(NULLIF(st.timezone, ''), 'America/Caracas'))`);
      }
      if (dateTo) {
        values.push(dateTo);
        clauses.push(`b.starts_at < (($${values.length}::date + 1)::timestamp AT TIME ZONE COALESCE(NULLIF(st.timezone, ''), 'America/Caracas'))`);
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
    const headerKey = extractIdempotencyKey(body?.idempotency_key, req.headers);
    const parsed = createAdminBookingSchema.safeParse({
      ...body,
      idempotency_key: headerKey ?? body?.idempotency_key,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos de reserva inválidos' },
        { status: 400 }
      );
    }
    const d = parsed.data;
    if (d.meeting_url && !isSafeExternalAssetUrl(d.meeting_url)) {
      return NextResponse.json(
        { error: 'meeting_url inválida. Debe ser una URL https:// pública válida.' },
        { status: 400 }
      );
    }
    const idempKey = d.idempotency_key ?? headerKey ?? null;

    if (
      (d.allow_specialty_override || d.allow_time_override || d.ignore_schedule || d.source === 'WALK_IN') &&
      ctx.staff.role === 'SPECIALIST' &&
      !ctx.isSuperAdmin
    ) {
      throw new TenantAuthError('Solo Recepción/Caja, Gerencia o Propietario puede autorizar excepciones de agenda o WALK_IN.', 403);
    }

    const storeId = await resolveOperationalStoreId(ctx, d.store_id || null);
    const startsAtIso = d.starts_at || new Date().toISOString();

    const resData = await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      if (ctx.staff.role === 'SPECIALIST' && !ctx.isSuperAdmin) {
        if (!d.primary_resource_id || !ctx.staffProfileId) {
          throw new TenantAuthError('Solo puedes agendar citas sobre tu propio perfil de especialista.', 403);
        }
        const ownRes = await client.query(
          `SELECT id FROM appt_resources WHERE id = $1 AND staff_id = $2 AND is_active = true LIMIT 1`,
          [d.primary_resource_id, ctx.staffProfileId]
        );
        if ((ownRes.rowCount || 0) === 0) {
          throw new TenantAuthError('No autorizado para agendar citas en nombre de otro especialista.', 403);
        }
      }
      const actorId = await resolveAppointmentsActorId(client, ctx);
      const rpcRes = await client.query(
        `SELECT platform.rpc_appt_book_slot($1, $2::jsonb, $3) AS res`,
        [
          ctx.tenant.db_schema_name,
          JSON.stringify({
            ...d,
            store_id: storeId,
            starts_at: startsAtIso,
            idempotency_key: idempKey,
            ignore_schedule:
              ctx.staff.role === 'SPECIALIST' && !ctx.isSuperAdmin
                ? false
                : d.source === 'WALK_IN'
                  ? true
                  : d.ignore_schedule,
          }),
          actorId,
        ]
      );
      return rpcRes.rows[0].res;
    });

    const isIdempotent = Boolean(resData.idempotent);
    if (!isIdempotent) {
      scheduleTenantAppointmentBroadcast(ctx.tenant.slug, {
        type: d.source === 'WALK_IN' ? 'CHECKED_IN' : 'BOOKING_CREATED',
        bookingId: resData.booking?.id,
        bookingCode: resData.booking?.booking_code,
        status: resData.booking?.status,
        storeId: resData.booking?.store_id,
      });
    }

    return NextResponse.json({ ...resData, idempotent: isIdempotent }, { status: isIdempotent ? 200 : 201 });
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}
