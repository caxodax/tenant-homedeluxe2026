import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import {
  getRequestClientIp,
  mapAppointmentSqlError,
  resolvePublicAppointmentsTenant,
} from '@/lib/plugins/appointments-server';
import { normalizePhoneDigits } from '@/lib/plugins/appointments-booking';
import { checkMemoryRateLimit } from '@/lib/rate-limit';
import { broadcastTenantAppointmentEvent } from '@/lib/realtime/tenant-appointments-channel';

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
    const rl = checkMemoryRateLimit(`appt_book:${apptCtx.slug}:${ip}`, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Demasiadas solicitudes. Intenta nuevamente en un minuto.' },
        { status: 429 }
      );
    }

    const body = await req.json();
    const parsed = publicBookingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }
    const d = parsed.data;

    const result = await withTenantDb(apptCtx.dbSchemaName, null, async (client) => {
      const rpcRes = await client.query(
        `SELECT platform.rpc_appt_book_slot($1, $2::jsonb, NULL) AS res`,
        [
          apptCtx.dbSchemaName,
          JSON.stringify({
            ...d,
            customer_email: d.customer_email || null,
            source: 'PUBLIC_WEB',
          }),
        ]
      );
      return rpcRes.rows[0].res;
    });

    const booking = result.booking;
    const phone4 = normalizePhoneDigits(d.customer_phone).slice(-4);

    void broadcastTenantAppointmentEvent(apptCtx.slug, {
      type: 'BOOKING_CREATED',
      bookingId: booking?.id,
      bookingCode: booking?.booking_code,
      status: booking?.status,
      storeId: booking?.store_id,
    });

    return NextResponse.json(
      {
        success: true,
        booking,
        timezone: result.timezone,
        ics_url: `/api/tenant/${apptCtx.slug}/appointments/ics/${encodeURIComponent(booking.booking_code)}?phone4=${phone4}`,
      },
      { status: 201 }
    );
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}
