import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { NextResponse } from 'next/server';
import { assertValidTenantSchema, pool } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import { TenantAuthError, type TenantStaffContext } from '@/lib/auth/tenant-guard';
import {
  normalizeAppointmentsConfig,
  type NormalizedAppointmentsConfig,
} from './appointments-booking';

export interface PublicAppointmentsTenantContext {
  tenantId: string;
  slug: string;
  name: string;
  dbSchemaName: string;
  config: NormalizedAppointmentsConfig;
}

/** Verifica comercio activo + plugin appointments_booking activo para rutas públicas. */
export async function resolvePublicAppointmentsTenant(
  slug: string
): Promise<PublicAppointmentsTenantContext | null> {
  const normalized = slug.toLowerCase().trim();
  const res = await pool.query(
    `SELECT t.id, t.slug, t.name, t.db_schema_name, tp.config
     FROM platform.tenants t
     JOIN platform.tenant_plugins tp ON tp.tenant_id = t.id
     WHERE t.slug = $1
       AND t.status IN ('active', 'trial')
       AND tp.plugin_id = 'appointments_booking'
       AND tp.is_active = true
     LIMIT 1`,
    [normalized]
  );

  if ((res.rowCount || 0) === 0) return null;
  const row = res.rows[0];
  return {
    tenantId: row.id,
    slug: row.slug,
    name: row.name,
    dbSchemaName: assertValidTenantSchema(row.db_schema_name),
    config: normalizeAppointmentsConfig(row.config),
  };
}

/**
 * Resuelve staff_profiles.id para RPCs de agenda cuando opera personal real o SuperAdmin en soporte.
 */
export async function resolveAppointmentsActorId(
  client: PoolClient,
  ctx: TenantStaffContext
): Promise<string | null> {
  if (ctx.staffProfileId) return ctx.staffProfileId;
  if (!ctx.isSuperAdmin) return null;
  const ownerRes = await client.query(
    `SELECT id FROM staff_profiles WHERE role = 'OWNER' AND is_active = true ORDER BY created_at ASC LIMIT 1`
  );
  return ownerRes.rows[0]?.id || null;
}

const KNOWN_CONFLICT_CODES = [
  'APPT_RESOURCE_CONFLICT',
  'APPT_SECONDARY_RESOURCE_CONFLICT',
  'APPT_SECONDARY_RESOURCE_UNAVAILABLE',
  'APPT_CUSTOMER_TIME_CONFLICT',
  'APPT_SPECIALTY_ACTIVE_LIMIT',
  'APPT_OUTSIDE_SCHEDULE',
  'APPT_BLACKOUT_CONFLICT',
  'APPT_HOLD_EXPIRED',
  'APPT_PAYMENT_FRAUD',
  'APPT_CANCEL_WINDOW_CLOSED',
];

const KNOWN_BAD_REQUEST_CODES = [
  'APPT_INVALID_TIME',
  'APPT_PAST_SLOT',
  'APPT_INVALID_STORE',
  'APPT_INVALID_SERVICE',
  'APPT_SERVICE_PRIVATE',
  'APPT_RESOURCE_SERVICE_MISMATCH',
  'APPT_INVALID_RESOURCE',
  'APPT_INVALID_CUSTOMER',
  'APPT_INVALID_CUSTOMER_PHONE',
  'APPT_INVALID_CUSTOMER_ID',
  'APPT_LOOKUP_INVALID_INPUT',
  'APPT_LOOKUP_MISMATCH',
];

export function mapAppointmentSqlError(err: unknown): NextResponse {
  if (err instanceof TenantAuthError) {
    return NextResponse.json(
      { error: err.message, ...(err.code ? { code: err.code } : {}) },
      { status: err.statusCode }
    );
  }
  const msg = err instanceof Error ? err.message : 'Error procesando cita';

  for (const code of KNOWN_CONFLICT_CODES) {
    if (msg.includes(code)) {
      const clean = msg.replace(`${code}:`, '').trim();
      return NextResponse.json({ error: clean || msg, code }, { status: 409 });
    }
  }
  for (const code of KNOWN_BAD_REQUEST_CODES) {
    if (msg.includes(code)) {
      const clean = msg.replace(`${code}:`, '').trim();
      return NextResponse.json({ error: clean || msg, code }, { status: 400 });
    }
  }

  const pgCode = (err as { code?: string } | null)?.code;
  if (pgCode === 'P0001') {
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  console.error('[Appointments API Error]:', err);
  return NextResponse.json({ error: msg }, { status: 500 });
}

export function canManageAppointmentsCatalog(ctx: TenantStaffContext): boolean {
  return (
    Boolean(ctx.isSuperAdmin) ||
    ctx.staff.role === 'OWNER' ||
    ctx.staff.role === 'MANAGER' ||
    hasPermission(ctx.staff.role, 'settings', ctx.staff.custom_permissions)
  );
}

export function getRequestClientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip') || 'unknown';
}

export function slugifyApptText(input: string): string {
  const base = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || `item-${Date.now().toString(36)}`;
}
