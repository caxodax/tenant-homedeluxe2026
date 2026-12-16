import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import { extractIdempotencyKey } from '@/lib/idempotency';
import {
  getRequestClientIp,
  mapAppointmentSqlError,
  resolvePublicAppointmentsTenant,
} from '@/lib/plugins/appointments-server';
import { createAppointmentIcsToken } from '@/lib/auth/session';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { scheduleTenantAppointmentBroadcast } from '@/lib/realtime/server-broadcast';

export const dynamic = 'force-dynamic';

const publicBookingSchema = z.object({
  store_id: z.string().uuid('Sucursal requerida'),
  service_id: z.string().uuid('Servicio requerido'),
  primary_resource_id: z.string().uuid().optional().nullable(),
  starts_at: z.string().datetime({ offset: true }),
  customer_name: z.string().trim().min(2, 'Nombre obligatorio').max(140),
  customer_phone: z.string().trim().min(7, 'Celular válido obligatorio').max(30),
  customer_id_number: z.string().trim().min(5, 'Cédula válida obligatoria').max(40),
  customer_email: z.string().trim().email().optional().nullable().or(z.literal('')),
  answers_json: z.record(z.string(), z.unknown()).optional(),
  idempotency_key: z.string().trim().uuid().optional().nullable(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const apptCtx = await resolvePublicAppointmentsTenant(slug);
    if (!apptCtx) {
      return NextResponse.json({ error: 'Módulo de citas no disponible.' }, { status: 404 });
    }

    const ip = getRequestClientIp(req);
    const rl = await checkRateLimit(`appt_book:${apptCtx.slug}:${ip}`, 20, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.resetAt, 'Demasiadas solicitudes. Intenta nuevamente en un minuto.');
    }

    const body = await req.json();
    const headerKey = extractIdempotencyKey(body?.idempotency_key, req.headers);
    const parsed = publicBookingSchema.safeParse({
      ...body,
      idempotency_key: headerKey ?? body?.idempotency_key,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }
    const d = parsed.data;
    const idempKey = d.idempotency_key ?? headerKey ?? null;

    const result = await withTenantDb(apptCtx.dbSchemaName, null, async (client) => {
      const rpcRes = await client.query(
        `SELECT platform.rpc_appt_book_slot($1, $2::jsonb, NULL) AS res`,
        [
          apptCtx.dbSchemaName,
          JSON.stringify({
            ...d,
            customer_email: d.customer_email || null,
            idempotency_key: idempKey,
            source: 'PUBLIC_WEB',
          }),
        ]
      );
      return rpcRes.rows[0].res;
    });

    const isIdempotent = Boolean(result.idempotent);
    const booking = result.booking;
    const bookingCode = String(booking?.booking_code || '');
    const icsToken = createAppointmentIcsToken(apptCtx.slug, bookingCode);

    if (!isIdempotent) {
      scheduleTenantAppointmentBroadcast(apptCtx.slug, {
        type: 'BOOKING_CREATED',
        bookingId: booking?.id,
        bookingCode: booking?.booking_code,
        status: booking?.status,
        storeId: booking?.store_id,
      });
    }

    return NextResponse.json(
      {
        success: true,
        idempotent: isIdempotent,
        booking,
        timezone: result.timezone,
        ics_url: `/api/tenant/${apptCtx.slug}/appointments/ics/${encodeURIComponent(bookingCode)}?token=${encodeURIComponent(icsToken)}`,
      },
      { status: isIdempotent ? 200 : 201 }
    );
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}
