import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { hasPermission } from '@/lib/auth/rbac';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import {
  mapAppointmentSqlError,
  resolveAppointmentsActorId,
} from '@/lib/plugins/appointments-server';
import { scheduleTenantAppointmentBroadcast } from '@/lib/realtime/server-broadcast';

export const dynamic = 'force-dynamic';

const patchBookingSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('CHECK_IN') }),
  z.object({ action: z.literal('START') }),
  z.object({ action: z.literal('COMPLETE') }),
  z.object({ action: z.literal('MARK_NO_SHOW') }),
  z.object({ action: z.literal('CANCEL'), reason: z.string().trim().max(240).optional() }),
  z.object({
    action: z.literal('RESCHEDULE'),
    starts_at: z.string().datetime({ offset: true }),
    store_id: z.string().uuid().optional(),
    primary_resource_id: z.string().uuid().optional(),
    secondary_resource_id: z.string().uuid().optional().nullable(),
    ignore_schedule: z.boolean().optional().default(false),
    allow_time_override: z.boolean().optional().default(false),
    override_reason: z.string().trim().max(240).optional(),
  }),
  z.object({
    action: z.literal('ISSUE_INVOICE'),
    document_type: z.enum(['INVOICE', 'DELIVERY_NOTE']).default('INVOICE'),
    series_id: z.string().uuid().optional().nullable(),
    reason_notes: z.string().trim().max(240).optional(),
  }),
  z.object({
    action: z.literal('MARK_WHATSAPP_SENT'),
    kind: z.enum(['confirmation', 'reminder']).default('confirmation'),
  }),
]);

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    assertValidUuid(id, 'booking_id');
    const ctx = await requireTenantStaffApi(slug, 'appointments', 'appointments_booking');
    const scope = await resolveAccessibleStoreScope(ctx);

    const body = await req.json();
    const parsed = patchBookingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Acción inválida' },
        { status: 400 }
      );
    }
    const payload = parsed.data;

    const result = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      // Guard multisucursal + restricción SPECIALIST
      const checkRes = await client.query(
        `SELECT b.id, b.store_id, b.primary_resource_id, r.staff_id AS primary_staff_id
         FROM appt_bookings b
         JOIN appt_resources r ON r.id = b.primary_resource_id
         WHERE b.id = $1 LIMIT 1`,
        [id]
      );
      const bkMeta = checkRes.rows[0];
      if (!bkMeta) throw new TenantAuthError('Cita no encontrada', 404);
      if (scope.storeIds !== null && !scope.storeIds.includes(bkMeta.store_id)) {
        throw new TenantAuthError('No tienes acceso a esta sucursal', 403);
      }
      const isSpecialist = ctx.staff.role === 'SPECIALIST' && !ctx.isSuperAdmin;
      if (isSpecialist && bkMeta.primary_staff_id !== ctx.staffProfileId) {
        throw new TenantAuthError('Solo puedes gestionar citas asignadas a tu agenda.', 403);
      }

      const actorId = await resolveAppointmentsActorId(client, ctx);

      if (payload.action === 'MARK_WHATSAPP_SENT') {
        const col = payload.kind === 'reminder' ? 'whatsapp_reminder_sent_at' : 'whatsapp_confirmation_sent_at';
        const upd = await client.query(
          `UPDATE appt_bookings SET ${col} = now(), updated_at = now() WHERE id = $1 RETURNING *`,
          [id]
        );
        return { success: true, booking: upd.rows[0] };
      }

      if (payload.action === 'ISSUE_INVOICE') {
        const canIssueDoc =
          ctx.isSuperAdmin ||
          hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions) ||
          hasPermission(ctx.staff.role, 'pos', ctx.staff.custom_permissions);
        if (!canIssueDoc) {
          throw new TenantAuthError('Sin permisos para emitir documentos fiscales de citas.', 403);
        }
        if (payload.series_id) {
          const serRes = await client.query<{ store_id: string | null }>(
            `SELECT store_id FROM document_series WHERE id = $1 LIMIT 1`,
            [payload.series_id]
          );
          if ((serRes.rowCount || 0) === 0) throw new TenantAuthError('Serie fiscal no encontrada.', 404);
          if (serRes.rows[0].store_id && serRes.rows[0].store_id !== bkMeta.store_id) {
            throw new TenantAuthError('La serie fiscal no pertenece a la sucursal de la cita.', 403);
          }
          assertStoreInScope(scope, serRes.rows[0].store_id, 'serie fiscal');
        }

        const inv = await client.query(
          `SELECT platform.rpc_appt_issue_invoice($1, $2, $3::jsonb, $4) AS res`,
          [
            ctx.tenant.db_schema_name,
            id,
            JSON.stringify({
              document_type: payload.document_type,
              series_id: payload.series_id || null,
              reason_notes: payload.reason_notes || null,
            }),
            actorId,
          ]
        );
        return inv.rows[0].res;
      }

      if (payload.action === 'RESCHEDULE') {
        if (payload.store_id) {
          await resolveOperationalStoreId(ctx, payload.store_id, { client });
        }
        if (isSpecialist) {
          if (payload.ignore_schedule || payload.allow_time_override) {
            throw new TenantAuthError('Un especialista no puede omitir horario ni forzar sobreventa.', 403);
          }
          if (payload.primary_resource_id && payload.primary_resource_id !== bkMeta.primary_resource_id) {
            throw new TenantAuthError('Un especialista no puede reasignar citas a otro profesional.', 403);
          }
        }
      }

      const trRes = await client.query(
        `SELECT platform.rpc_appt_transition_status($1, $2, $3, $4::jsonb, $5) AS res`,
        [ctx.tenant.db_schema_name, id, payload.action, JSON.stringify(payload), actorId]
      );
      return trRes.rows[0].res;
    });

    if (payload.action !== 'MARK_WHATSAPP_SENT') {
      scheduleTenantAppointmentBroadcast(ctx.tenant.slug, {
        type: payload.action === 'CHECK_IN' ? 'CHECKED_IN' : 'STATUS_CHANGED',
        bookingId: result.booking?.id || id,
        bookingCode: result.booking?.booking_code,
        status: result.booking?.status,
        storeId: result.booking?.store_id,
      });
    }

    return NextResponse.json(result);
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}
