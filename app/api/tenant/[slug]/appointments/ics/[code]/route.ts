import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { buildAppointmentIcs } from '@/lib/plugins/appointments-booking';
import { resolvePublicAppointmentsTenant } from '@/lib/plugins/appointments-server';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string; code: string }> }
) {
  const { slug, code } = await params;
  const phone4 = (req.nextUrl.searchParams.get('phone4') || '').replace(/[^0-9]/g, '');
  if (!code || !/^\d{4}$/.test(phone4)) {
    return NextResponse.json({ error: 'Código o verificación de teléfono inválidos.' }, { status: 400 });
  }

  const apptCtx = await resolvePublicAppointmentsTenant(slug);
  if (!apptCtx) {
    return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 });
  }

  const booking = await withTenantDb(apptCtx.dbSchemaName, null, async (client) => {
    const r = await client.query(
      `SELECT b.booking_code, b.starts_at, b.ends_at, b.modality, b.meeting_url,
              sv.name AS service_name, res.display_name AS resource_name,
              st.name AS store_name, st.address AS store_address,
              COALESCE(s.business_name, $3) AS business_name
       FROM appt_bookings b
       JOIN appt_services sv ON sv.id = b.service_id
       JOIN appt_resources res ON res.id = b.primary_resource_id
       JOIN stores st ON st.id = b.store_id
       LEFT JOIN settings s ON s.key = 'general'
       WHERE upper(b.booking_code) = upper($1)
         AND right(b.customer_phone_digits, 4) = $2
       LIMIT 1`,
      [code, phone4, apptCtx.name]
    );
    return r.rows[0] || null;
  });

  if (!booking) {
    return NextResponse.json({ error: 'Cita no encontrada.' }, { status: 404 });
  }

  const icsBody = buildAppointmentIcs({
    bookingCode: booking.booking_code,
    businessName: booking.business_name,
    serviceName: booking.service_name,
    resourceName: booking.resource_name,
    storeName: booking.store_name,
    storeAddress: booking.store_address,
    startsAt: booking.starts_at,
    endsAt: booking.ends_at,
    modality: booking.modality,
    meetingUrl: booking.meeting_url,
  });

  return new NextResponse(icsBody, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="cita-${booking.booking_code}.ics"`,
      'Cache-Control': 'no-store',
    },
  });
}
