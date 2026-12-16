import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import {
  getRequestClientIp,
  mapAppointmentSqlError,
  resolvePublicAppointmentsTenant,
} from '@/lib/plugins/appointments-server';
import { createAppointmentIcsToken } from '@/lib/auth/session';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { scheduleTenantAppointmentBroadcast } from '@/lib/realtime/server-broadcast';

export const dynamic = 'force-dynamic';

const lookupSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('LOOKUP').default('LOOKUP'),
    id_number: z.string().trim().min(5, 'Ingresa tu cédula o documento completo'),
    phone_last4: z.string().trim().regex(/^\d{4}$/, 'Ingresa exactamente los últimos 4 dígitos de tu celular'),
  }),
  z.object({
    action: z.literal('CANCEL'),
    booking_id: z.string().uuid(),
    id_number: z.string().trim().min(5),
    phone_last4: z.string().trim().regex(/^\d{4}$/),
    reason: z.string().trim().max(240).optional(),
  }),
]);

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
    const rl = await checkRateLimit(`appt_lookup:${apptCtx.slug}:${ip}`, 10, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.resetAt, 'Demasiadas consultas seguidas. Intenta en un minuto.');
    }

    const body = await req.json();
    const parsed = lookupSchema.safeParse({
      ...body,
      action: body?.action || 'LOOKUP',
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }
    const d = parsed.data;

    if (d.action === 'CANCEL') {
      if (!apptCtx.config.allow_public_cancellation) {
        return NextResponse.json(
          { error: 'Este comercio gestiona cancelaciones directamente por WhatsApp o recepción.' },
          { status: 403 }
        );
      }
      const cancelRes = await withTenantDb(apptCtx.dbSchemaName, null, async (client) => {
        const r = await client.query(
          `SELECT platform.rpc_appt_transition_status($1, $2, 'CANCEL', $3::jsonb, NULL) AS res`,
          [
            apptCtx.dbSchemaName,
            d.booking_id,
            JSON.stringify({
              customer_id_number: d.id_number,
              phone_last4: d.phone_last4,
              reason: d.reason || 'CLIENT_CANCELLED',
            }),
          ]
        );
        return r.rows[0].res;
      });

      scheduleTenantAppointmentBroadcast(apptCtx.slug, {
        type: 'STATUS_CHANGED',
        bookingId: cancelRes.booking?.id,
        bookingCode: cancelRes.booking?.booking_code,
        status: cancelRes.booking?.status,
        storeId: cancelRes.booking?.store_id,
      });

      return NextResponse.json(cancelRes);
    }

    const lookupRes = await withTenantDb(apptCtx.dbSchemaName, null, async (client) => {
      const r = await client.query(
        `SELECT platform.rpc_appt_public_lookup($1, $2, $3) AS res`,
        [apptCtx.dbSchemaName, d.id_number, d.phone_last4]
      );
      return r.rows[0].res;
    });

    const bookings = Array.isArray(lookupRes.bookings)
      ? lookupRes.bookings.map((b: Record<string, unknown>) => {
          const bookingCode = String(b.booking_code || '');
          const icsToken = createAppointmentIcsToken(apptCtx.slug, bookingCode);
          return {
            ...b,
            can_cancel: apptCtx.config.allow_public_cancellation ? Boolean(b.can_cancel) : false,
            ics_url: `/api/tenant/${apptCtx.slug}/appointments/ics/${encodeURIComponent(bookingCode)}?token=${encodeURIComponent(icsToken)}`,
          };
        })
      : [];

    return NextResponse.json({ success: true, bookings });
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}
