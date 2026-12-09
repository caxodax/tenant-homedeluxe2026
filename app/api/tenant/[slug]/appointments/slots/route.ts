import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { assertValidUuid, UUID_REGEX } from '@/lib/auth/tenant-guard';
import {
  mapAppointmentSqlError,
  resolvePublicAppointmentsTenant,
} from '@/lib/plugins/appointments-server';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const apptCtx = await resolvePublicAppointmentsTenant(slug);
    if (!apptCtx) {
      return NextResponse.json({ error: 'Módulo de citas no activo.' }, { status: 404 });
    }

    const sp = req.nextUrl.searchParams;
    const storeId = sp.get('store_id') || '';
    const serviceId = sp.get('service_id') || '';
    const dateFrom = sp.get('date_from') || '';
    const dateTo = sp.get('date_to') || dateFrom;
    const resourceId = sp.get('resource_id') || null;
    const customerIdNumber = sp.get('customer_id_number') || null;

    assertValidUuid(storeId, 'store_id');
    assertValidUuid(serviceId, 'service_id');
    if (resourceId && !UUID_REGEX.test(resourceId)) {
      return NextResponse.json({ error: 'resource_id inválido' }, { status: 400 });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      return NextResponse.json({ error: 'Fechas inválidas (use YYYY-MM-DD)' }, { status: 400 });
    }

    const slotsRes = await withTenantDb(apptCtx.dbSchemaName, null, async (client) => {
      const r = await client.query(
        `SELECT platform.rpc_appt_get_available_slots($1, $2, $3, $4::date, $5::date, $6, $7, false) AS res`,
        [
          apptCtx.dbSchemaName,
          storeId,
          serviceId,
          dateFrom,
          dateTo,
          resourceId,
          customerIdNumber,
        ]
      );
      return r.rows[0].res;
    });

    return NextResponse.json(slotsRes);
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}
