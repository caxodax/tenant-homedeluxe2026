import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import {
  getRequestClientIp,
  mapAppointmentSqlError,
  resolvePublicAppointmentsTenant,
} from '@/lib/plugins/appointments-server';
import { normalizeIdDigits, normalizePhoneDigits } from '@/lib/plugins/appointments-booking';
import { checkMemoryRateLimit } from '@/lib/rate-limit';
import { broadcastTenantAppointmentEvent } from '@/lib/realtime/tenant-appointments-channel';

export const dynamic = 'force-dynamic';

const publicPaymentSchema = z.object({
  booking_id: z.string().uuid(),
  customer_id_number: z.string().trim().min(5).optional(),
  phone_last4: z.string().trim().regex(/^\d{4}$/).optional(),
  payment_kind: z.enum(['DEPOSIT', 'FULL']).default('DEPOSIT'),
  method: z.string().trim().min(2).max(40),
  currency: z.string().trim().min(2).max(10).default('USD'),
  amount_original: z.coerce.number().positive(),
  exchange_rate_applied: z.coerce.number().positive().optional(),
  reference_number: z.string().trim().min(4, 'Ingresa al menos 4 caracteres de referencia').max(80),
  bank_source: z.string().trim().max(40).optional(),
  proof_file_hash: z.string().trim().max(128).optional().nullable(),
  proof_r2_key: z.string().trim().max(300).optional().nullable(),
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
    const rl = checkMemoryRateLimit(`appt_pay:${apptCtx.slug}:${ip}`, 15, 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Demasiados intentos. Espera un minuto.' }, { status: 429 });
    }

    const body = await req.json();
    const parsed = publicPaymentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos de pago inválidos' },
        { status: 400 }
      );
    }
    const d = parsed.data;

    if (!d.customer_id_number && !d.phone_last4) {
      return NextResponse.json(
        { error: 'Se requiere cédula o últimos 4 dígitos del teléfono para asociar el pago.' },
        { status: 400 }
      );
    }

    const resData = await withTenantDb(apptCtx.dbSchemaName, null, async (client) => {
      const ownerCheck = await client.query(
        `SELECT customer_id_digits, customer_phone_digits FROM appt_bookings WHERE id = $1 LIMIT 1`,
        [d.booking_id]
      );
      const bk = ownerCheck.rows[0];
      if (!bk) {
        return NextResponse.json({ error: 'Cita no encontrada.' }, { status: 404 });
      }
      if (d.customer_id_number && normalizeIdDigits(d.customer_id_number) !== bk.customer_id_digits) {
        return NextResponse.json({ error: 'La cédula no coincide con la cita.' }, { status: 403 });
      }
      if (d.phone_last4 && normalizePhoneDigits(bk.customer_phone_digits).slice(-4) !== d.phone_last4) {
        return NextResponse.json({ error: 'Los 4 dígitos de teléfono no coinciden con la cita.' }, { status: 403 });
      }

      const rpcRes = await client.query(
        `SELECT platform.rpc_appt_submit_payment($1, $2, $3::jsonb, NULL) AS res`,
        [apptCtx.dbSchemaName, apptCtx.tenantId, JSON.stringify(d)]
      );
      return rpcRes.rows[0].res;
    });

    if (resData instanceof NextResponse) return resData;

    void broadcastTenantAppointmentEvent(apptCtx.slug, {
      type: 'PAYMENT_REPORTED',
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
