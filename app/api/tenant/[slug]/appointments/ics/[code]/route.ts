import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { verifyAppointmentIcsToken } from '@/lib/auth/session';
import {
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
  type TenantStaffContext,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { buildAppointmentIcs } from '@/lib/plugins/appointments-booking';
import {
  getRequestClientIp,
  resolvePublicAppointmentsTenant,
} from '@/lib/plugins/appointments-server';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string; code: string }> }
) {
  const { slug, code } = await params;
  const cleanSlug = String(slug || '').toLowerCase().trim();
  const cleanCode = decodeURIComponent(String(code || '')).trim();
  if (!cleanCode || cleanCode.length > 64) {
    return NextResponse.json({ error: 'Código de cita inválido.' }, { status: 400 });
  }

  const rl = await checkRateLimit(
    `appt-ics:${cleanSlug}:${getRequestClientIp(req)}`,
    20,
    60_000
  );
  if (!rl.allowed) {
    return rateLimitExceededResponse(
      rl.resetAt,
      'Demasiadas descargas solicitadas. Intenta nuevamente en un minuto.'
    );
  }

  try {
    const token = req.nextUrl.searchParams.get('token');
    const tokenValid = verifyAppointmentIcsToken(token, cleanSlug, cleanCode);
    let staffCtx: TenantStaffContext | null = null;
    if (!tokenValid) {
      try {
        staffCtx = await requireTenantStaffApi(cleanSlug, 'appointments', 'appointments_booking');
      } catch {
        staffCtx = null;
      }
    }

    if (!tokenValid && !staffCtx) {
      return NextResponse.json(
        { error: 'Token de descarga de calendario inválido o expirado.' },
        { status: 401 }
      );
    }

    const apptCtx = await resolvePublicAppointmentsTenant(cleanSlug);
    if (!apptCtx) {
      return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 });
    }

    const booking = await withTenantDb(apptCtx.dbSchemaName, null, async (client) => {
      const r = await client.query(
        `SELECT b.booking_code, b.store_id, b.starts_at, b.ends_at, b.modality, b.meeting_url,
                sv.name AS service_name, res.display_name AS resource_name,
                res.staff_id AS primary_staff_id, sres.staff_id AS secondary_staff_id,
                st.name AS store_name, st.address AS store_address,
                COALESCE(s.business_name, $2) AS business_name
         FROM appt_bookings b
         JOIN appt_services sv ON sv.id = b.service_id
         JOIN appt_resources res ON res.id = b.primary_resource_id
         LEFT JOIN appt_resources sres ON sres.id = b.secondary_resource_id
         JOIN stores st ON st.id = b.store_id
         LEFT JOIN settings s ON s.key = 'general'
         WHERE upper(b.booking_code) = upper($1)
         LIMIT 1`,
        [cleanCode, apptCtx.name]
      );
      const row = r.rows[0] || null;
      if (row && !tokenValid && staffCtx) {
        const scope = await resolveAccessibleStoreScope(staffCtx, undefined, { client });
        assertStoreInScope(scope, row.store_id, 'cita', { allowNullForGlobalOnly: true });
        if (
          staffCtx.staff.role === 'SPECIALIST' &&
          !staffCtx.isSuperAdmin &&
          staffCtx.staffProfileId &&
          row.primary_staff_id !== staffCtx.staffProfileId &&
          row.secondary_staff_id !== staffCtx.staffProfileId
        ) {
          throw new TenantAuthError('No tienes acceso a citas de otro especialista.', 403);
        }
      }
      return row;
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
  } catch (err) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    console.error('[Appointments ICS GET Error]:', err);
    return NextResponse.json({ error: 'Error interno al generar calendario.' }, { status: 500 });
  }
}
