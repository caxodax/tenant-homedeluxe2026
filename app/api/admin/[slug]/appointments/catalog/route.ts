import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { pool, withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { isSafeExternalAssetUrl } from '@/lib/r2';
import {
  AppointmentsBookingConfigSchema,
  normalizeAppointmentsConfig,
} from '@/lib/plugins/appointments-booking';
import {
  canManageAppointmentsCatalog,
  mapAppointmentSqlError,
} from '@/lib/plugins/appointments-server';
import { invalidateTenantCache } from '@/lib/tenant';
import { slugify } from '@/lib/utils';

const toApptSlug = (name: string): string =>
  slugify(name).replace(/^-+|-+$/g, '').slice(0, 60) || `item-${Date.now().toString(36)}`;

const CATALOG_DELETE_SQL: Record<string, string> = {
  specialty: `UPDATE appt_specialties SET deleted_at = now(), is_active = false WHERE id = $1`,
  service: `UPDATE appt_services SET deleted_at = now(), is_active = false WHERE id = $1`,
  resource: `UPDATE appt_resources SET deleted_at = now(), is_active = false WHERE id = $1`,
  schedule: `DELETE FROM appt_schedules WHERE id = $1`,
  blackout: `DELETE FROM appt_blackouts WHERE id = $1`,
  question: `DELETE FROM appt_questions WHERE id = $1`,
};

export const dynamic = 'force-dynamic';

const entityActionSchema = z.discriminatedUnion('entity', [
  z.object({
    entity: z.literal('specialty'),
    id: z.string().uuid().optional(),
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(400).optional().nullable(),
    color_hex: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).default('#059669'),
    enforce_one_active_per_customer: z.boolean().default(true),
    sort_order: z.coerce.number().int().default(0),
    is_active: z.boolean().default(true),
  }),
  z.object({
    entity: z.literal('service'),
    id: z.string().uuid().optional(),
    specialty_id: z.string().uuid(),
    name: z.string().trim().min(2).max(140),
    description: z.string().trim().max(600).optional().nullable(),
    duration_minutes: z.coerce.number().int().min(5).max(720),
    buffer_before_min: z.coerce.number().int().min(0).max(120).default(0),
    buffer_after_min: z.coerce.number().int().min(0).max(120).default(10),
    price_primary: z.coerce.number().min(0),
    is_tax_exempt: z.boolean().default(false),
    tax_rate_id: z.string().uuid().optional().nullable(),
    deposit_mode: z.enum(['NONE', 'FIXED', 'PERCENT']).default('NONE'),
    deposit_value: z.coerce.number().min(0).default(0),
    hold_ttl_minutes: z.coerce.number().int().min(5).max(120).default(15),
    cancel_window_hours: z.coerce.number().int().min(0).max(168).default(12),
    requires_secondary_resource: z.boolean().default(false),
    assignment_mode: z.enum(['AUTO', 'CUSTOMER_CHOICE']).default('CUSTOMER_CHOICE'),
    modality: z.enum(['IN_PERSON', 'VIDEO', 'HOME']).default('IN_PERSON'),
    default_meeting_url: z.string().trim().max(300).optional().nullable(),
    max_concurrent_bookings: z.coerce.number().int().min(1).max(100).default(1),
    is_public_bookable: z.boolean().default(true),
    is_active: z.boolean().default(true),
    sort_order: z.coerce.number().int().default(0),
  }),
  z.object({
    entity: z.literal('resource'),
    id: z.string().uuid().optional(),
    resource_type: z.enum(['STAFF', 'ROOM', 'EQUIPMENT']).default('STAFF'),
    staff_id: z.string().uuid().optional().nullable(),
    primary_store_id: z.string().uuid().optional().nullable(),
    display_name: z.string().trim().min(2).max(120),
    title_or_role: z.string().trim().max(120).optional().nullable(),
    bio: z.string().trim().max(500).optional().nullable(),
    capacity: z.coerce.number().int().min(1).max(100).default(1),
    is_public_selectable: z.boolean().default(true),
    is_active: z.boolean().default(true),
    service_ids: z.array(z.string().uuid()).optional(),
  }),
  z.object({
    entity: z.literal('schedule'),
    id: z.string().uuid().optional(),
    resource_id: z.string().uuid(),
    store_id: z.string().uuid(),
    day_of_week: z.coerce.number().int().min(0).max(6),
    start_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
    end_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
    slot_step_minutes: z.coerce.number().int().refine((v) => [5, 10, 15, 20, 30, 45, 60].includes(v)).default(30),
    is_active: z.boolean().default(true),
  }),
  z.object({
    entity: z.literal('blackout'),
    store_id: z.string().uuid().optional().nullable(),
    resource_id: z.string().uuid().optional().nullable(),
    starts_at: z.string().datetime({ offset: true }),
    ends_at: z.string().datetime({ offset: true }),
    reason: z.string().trim().min(2).max(200),
  }),
  z.object({
    entity: z.literal('question'),
    id: z.string().uuid().optional(),
    specialty_id: z.string().uuid().optional().nullable(),
    service_id: z.string().uuid().optional().nullable(),
    question_text: z.string().trim().min(2).max(200),
    field_type: z.enum(['TEXT', 'TEXTAREA', 'SELECT', 'BOOLEAN']).default('TEXT'),
    options_json: z.array(z.string().trim().min(1)).default([]),
    is_required: z.boolean().default(false),
    sort_order: z.coerce.number().int().default(0),
    is_active: z.boolean().default(true),
  }),
  z.object({
    entity: z.literal('config'),
    config: AppointmentsBookingConfigSchema,
  }),
]);

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'appointments', 'appointments_booking');
    const storeScope = await resolveAccessibleStoreScope(ctx);

    const cfgRes = await pool.query(
      `SELECT config FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'appointments_booking' LIMIT 1`,
      [ctx.tenant.id]
    );
    const config = normalizeAppointmentsConfig(cfgRes.rows[0]?.config);

    const data = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const storeIds = storeScope.storeIds;
      const storeFilterSql =
        storeIds === null ? `is_active = true` : `is_active = true AND id = ANY($1::uuid[])`;
      const storeParams = storeIds === null ? [] : [storeIds];

      const specsRes = await client.query(
        `SELECT * FROM appt_specialties WHERE deleted_at IS NULL ORDER BY sort_order ASC, name ASC`
      );
      const svcsRes = await client.query(
        `SELECT * FROM appt_services WHERE deleted_at IS NULL ORDER BY sort_order ASC, name ASC`
      );
      const resRes = await client.query(
        storeIds === null
          ? `SELECT * FROM appt_resources WHERE deleted_at IS NULL ORDER BY display_name ASC`
          : `SELECT * FROM appt_resources
             WHERE deleted_at IS NULL
               AND (primary_store_id IS NULL OR primary_store_id = ANY($1::uuid[]))
             ORDER BY display_name ASC`,
        storeParams
      );
      const rsRes = await client.query(`SELECT * FROM appt_resource_services WHERE is_active = true`);
      const schedRes = await client.query(
        storeIds === null
          ? `SELECT * FROM appt_schedules ORDER BY store_id ASC, resource_id ASC, day_of_week ASC, start_time ASC`
          : `SELECT * FROM appt_schedules
             WHERE store_id = ANY($1::uuid[])
             ORDER BY store_id ASC, resource_id ASC, day_of_week ASC, start_time ASC`,
        storeParams
      );
      const blackoutRes = await client.query(
        storeIds === null
          ? `SELECT * FROM appt_blackouts WHERE ends_at >= now() - interval '7 days' ORDER BY starts_at ASC LIMIT 100`
          : `SELECT * FROM appt_blackouts
             WHERE ends_at >= now() - interval '7 days'
               AND (store_id IS NULL OR store_id = ANY($1::uuid[]))
             ORDER BY starts_at ASC LIMIT 100`,
        storeParams
      );
      const qRes = await client.query(`SELECT * FROM appt_questions ORDER BY sort_order ASC, created_at ASC`);
      const storesRes = await client.query(
        `SELECT id, name, code, address, store_type, is_public_pickup, is_default, timezone, whatsapp_number
         FROM stores WHERE ${storeFilterSql} ORDER BY is_default DESC, name ASC`,
        storeParams
      );
      const staffRes = await client.query(
        storeIds === null
          ? `SELECT id, full_name, email, phone, role, assigned_store_id
             FROM staff_profiles WHERE is_active = true ORDER BY full_name ASC`
          : `SELECT id, full_name, email, phone, role, assigned_store_id
             FROM staff_profiles
             WHERE is_active = true
               AND (assigned_store_id = ANY($1::uuid[]) OR COALESCE(accessible_store_ids, '{}'::uuid[]) && $1::uuid[])
             ORDER BY full_name ASC`,
        storeParams
      );
      const taxRes = await client.query(
        `SELECT id, code, name, rate_percent, is_exempt
         FROM tax_rates WHERE tax_scope = 'LINE_TAX' AND is_active = true ORDER BY rate_percent ASC`
      );
      const accountsRes = await client.query(
        storeIds === null
          ? `SELECT id, name, type, account_scope, currency, store_id
             FROM cxp_payment_accounts WHERE is_active = true ORDER BY is_default DESC, sort_order ASC, name ASC`
          : `SELECT id, name, type, account_scope, currency, store_id
             FROM cxp_payment_accounts
             WHERE is_active = true AND store_id = ANY($1::uuid[])
             ORDER BY is_default DESC, sort_order ASC, name ASC`,
        storeParams
      );
      const methodsRes = await client.query(
        `SELECT code, name, currency FROM payment_methods WHERE is_active = true ORDER BY name ASC`
      );
      const seriesRes = await client.query(
        storeIds === null
          ? `SELECT id, store_id, channel, code AS series_code, code, prefix, is_default
             FROM document_series WHERE channel <> 'PURCHASE' AND document_type = 'INVOICE' AND is_active = true ORDER BY is_default DESC, code ASC`
          : `SELECT id, store_id, channel, code AS series_code, code, prefix, is_default
             FROM document_series
             WHERE channel <> 'PURCHASE' AND document_type = 'INVOICE' AND is_active = true
               AND (store_id IS NULL OR store_id = ANY($1::uuid[]))
             ORDER BY is_default DESC, code ASC`,
        storeParams
      );
      const settingsRes = await client.query(
        `SELECT business_name, whatsapp_number, primary_currency, secondary_currency, exchange_rate
         FROM settings WHERE key = 'general' LIMIT 1`
      );

      return {
        specialties: specsRes.rows,
        services: svcsRes.rows,
        resources: resRes.rows,
        resource_services: rsRes.rows,
        schedules: schedRes.rows,
        blackouts: blackoutRes.rows,
        questions: qRes.rows,
        stores: storesRes.rows,
        staff_list: staffRes.rows,
        tax_rates: taxRes.rows,
        payment_accounts: accountsRes.rows,
        payment_methods: methodsRes.rows,
        document_series: seriesRes.rows,
        settings: settingsRes.rows[0] || {
          business_name: ctx.tenant.name,
          whatsapp_number: null,
          primary_currency: 'USD',
          secondary_currency: ctx.activePlugins.includes('local_venezuela') ? 'VES' : null,
          exchange_rate: 1,
        },
        config,
        can_manage_catalog: canManageAppointmentsCatalog(ctx),
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}

async function upsertCatalogHandler(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'appointments', 'appointments_booking');
    if (!canManageAppointmentsCatalog(ctx)) {
      throw new TenantAuthError('Solo propietarios o gerentes pueden modificar la configuración de agenda.', 403);
    }

    const body = await req.json();
    const parsed = entityActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }
    const payload = parsed.data;

    if (payload.entity === 'config') {
      assertGlobalStoreAccess(ctx, 'catálogo global de agenda');
      const normalized = normalizeAppointmentsConfig(payload.config);
      await pool.query(
        `UPDATE platform.tenant_plugins
         SET config = $1::jsonb, updated_at = now()
         WHERE tenant_id = $2 AND plugin_id = 'appointments_booking'`,
        [JSON.stringify(normalized), ctx.tenant.id]
      );
      invalidateTenantCache(ctx.tenant.slug, 'all');
      return NextResponse.json({ success: true, config: normalized });
    }

    const result = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const storeScope = await resolveAccessibleStoreScope(ctx, undefined, { client });

      if (payload.entity === 'specialty') {
        assertGlobalStoreAccess(ctx, 'catálogo global de agenda');
        const slugVal = toApptSlug(payload.name);
        if (payload.id) {
          const r = await client.query(
            `UPDATE appt_specialties
             SET name = $1, description = $2, color_hex = $3,
                 enforce_one_active_per_customer = $4, sort_order = $5, is_active = $6, updated_at = now()
             WHERE id = $7 AND deleted_at IS NULL RETURNING *`,
            [
              payload.name,
              payload.description || null,
              payload.color_hex,
              payload.enforce_one_active_per_customer,
              payload.sort_order,
              payload.is_active,
              payload.id,
            ]
          );
          if (r.rowCount === 0) throw new TenantAuthError('Especialidad no encontrada', 404);
          return r.rows[0];
        }
        const uniqueSlug = `${slugVal}-${Math.random().toString(36).slice(2, 6)}`;
        const r = await client.query(
          `INSERT INTO appt_specialties (name, slug, description, color_hex, enforce_one_active_per_customer, sort_order, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
          [
            payload.name,
            uniqueSlug,
            payload.description || null,
            payload.color_hex,
            payload.enforce_one_active_per_customer,
            payload.sort_order,
            payload.is_active,
          ]
        );
        return r.rows[0];
      }

      if (payload.entity === 'service') {
        assertGlobalStoreAccess(ctx, 'catálogo global de agenda');
        if (
          payload.default_meeting_url &&
          !isSafeExternalAssetUrl(payload.default_meeting_url)
        ) {
          throw new TenantAuthError(
            'default_meeting_url inválida. Debe ser una URL https:// pública válida.',
            400
          );
        }
        const depVal = payload.deposit_mode === 'NONE' ? 0 : payload.deposit_value;
        if (payload.deposit_mode === 'PERCENT' && (depVal <= 0 || depVal > 100)) {
          throw new TenantAuthError('El porcentaje de abono debe estar entre 1% y 100%.', 400);
        }
        if (payload.deposit_mode === 'FIXED' && (depVal <= 0 || depVal > payload.price_primary)) {
          throw new TenantAuthError('El abono fijo debe ser mayor a 0 y no superar el precio del servicio.', 400);
        }
        if (payload.id) {
          const r = await client.query(
            `UPDATE appt_services
             SET specialty_id = $1, name = $2, description = $3, duration_minutes = $4,
                 buffer_before_min = $5, buffer_after_min = $6, price_primary = $7,
                 is_tax_exempt = $8, tax_rate_id = $9, deposit_mode = $10, deposit_value = $11,
                 hold_ttl_minutes = $12, cancel_window_hours = $13, requires_secondary_resource = $14,
                 assignment_mode = $15, modality = $16, default_meeting_url = $17,
                 max_concurrent_bookings = $18, is_public_bookable = $19, is_active = $20,
                 sort_order = $21, updated_at = now()
             WHERE id = $22 AND deleted_at IS NULL RETURNING *`,
            [
              payload.specialty_id,
              payload.name,
              payload.description || null,
              payload.duration_minutes,
              payload.buffer_before_min,
              payload.buffer_after_min,
              payload.price_primary,
              payload.is_tax_exempt,
              payload.tax_rate_id || null,
              payload.deposit_mode,
              depVal,
              payload.hold_ttl_minutes,
              payload.cancel_window_hours,
              payload.requires_secondary_resource,
              payload.assignment_mode,
              payload.modality,
              payload.default_meeting_url || null,
              payload.max_concurrent_bookings,
              payload.is_public_bookable,
              payload.is_active,
              payload.sort_order,
              payload.id,
            ]
          );
          if (r.rowCount === 0) throw new TenantAuthError('Servicio no encontrado', 404);
          return r.rows[0];
        }
        const uniqueSlug = `${toApptSlug(payload.name)}-${Math.random().toString(36).slice(2, 6)}`;
        const r = await client.query(
          `INSERT INTO appt_services (
             specialty_id, name, slug, description, duration_minutes, buffer_before_min, buffer_after_min,
             price_primary, is_tax_exempt, tax_rate_id, deposit_mode, deposit_value,
             hold_ttl_minutes, cancel_window_hours, requires_secondary_resource, assignment_mode,
             modality, default_meeting_url, max_concurrent_bookings, is_public_bookable, is_active, sort_order
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,
          [
            payload.specialty_id,
            payload.name,
            uniqueSlug,
            payload.description || null,
            payload.duration_minutes,
            payload.buffer_before_min,
            payload.buffer_after_min,
            payload.price_primary,
            payload.is_tax_exempt,
            payload.tax_rate_id || null,
            payload.deposit_mode,
            depVal,
            payload.hold_ttl_minutes,
            payload.cancel_window_hours,
            payload.requires_secondary_resource,
            payload.assignment_mode,
            payload.modality,
            payload.default_meeting_url || null,
            payload.max_concurrent_bookings,
            payload.is_public_bookable,
            payload.is_active,
            payload.sort_order,
          ]
        );
        return r.rows[0];
      }

      if (payload.entity === 'resource') {
        assertStoreInScope(storeScope, payload.primary_store_id ?? null, 'recurso de agenda', {
          allowNullForGlobalOnly: true,
        });
        if (payload.staff_id && storeScope.storeIds !== null) {
          const spRes = await client.query<{ assigned_store_id: string | null; accessible_store_ids: string[] | null }>(
            `SELECT assigned_store_id, accessible_store_ids FROM staff_profiles WHERE id = $1 LIMIT 1`,
            [payload.staff_id]
          );
          if (spRes.rowCount === 0) {
            throw new TenantAuthError('Especialista/staff no encontrado.', 404);
          }
          const sp = spRes.rows[0];
          const spStores = new Set([
            ...(sp.assigned_store_id ? [sp.assigned_store_id] : []),
            ...(Array.isArray(sp.accessible_store_ids) ? sp.accessible_store_ids : []),
          ]);
          if (!storeScope.storeIds.some((id) => spStores.has(id))) {
            throw new TenantAuthError('El miembro del equipo pertenece a otra sucursal.', 403);
          }
        }
        let resourceRow;
        if (payload.id) {
          const prevRes = await client.query<{ primary_store_id: string | null }>(
            `SELECT primary_store_id FROM appt_resources WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
            [payload.id]
          );
          if (prevRes.rowCount === 0) throw new TenantAuthError('Recurso no encontrado', 404);
          assertStoreInScope(storeScope, prevRes.rows[0].primary_store_id, 'recurso de agenda', {
            allowNullForGlobalOnly: true,
          });
          const r = await client.query(
            `UPDATE appt_resources
             SET resource_type = $1, staff_id = $2, primary_store_id = $3, display_name = $4,
                 title_or_role = $5, bio = $6, capacity = $7, is_public_selectable = $8,
                 is_active = $9, updated_at = now()
             WHERE id = $10 AND deleted_at IS NULL RETURNING *`,
            [
              payload.resource_type,
              payload.staff_id || null,
              payload.primary_store_id || null,
              payload.display_name,
              payload.title_or_role || null,
              payload.bio || null,
              payload.capacity,
              payload.is_public_selectable,
              payload.is_active,
              payload.id,
            ]
          );
          if (r.rowCount === 0) throw new TenantAuthError('Recurso no encontrado', 404);
          resourceRow = r.rows[0];
        } else {
          const r = await client.query(
            `INSERT INTO appt_resources (resource_type, staff_id, primary_store_id, display_name, title_or_role, bio, capacity, is_public_selectable, is_active)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
            [
              payload.resource_type,
              payload.staff_id || null,
              payload.primary_store_id || null,
              payload.display_name,
              payload.title_or_role || null,
              payload.bio || null,
              payload.capacity,
              payload.is_public_selectable,
              payload.is_active,
            ]
          );
          resourceRow = r.rows[0];
        }

        if (Array.isArray(payload.service_ids)) {
          await client.query(`DELETE FROM appt_resource_services WHERE resource_id = $1`, [resourceRow.id]);
          const uniqueServiceIds = Array.from(new Set(payload.service_ids));
          if (uniqueServiceIds.length > 0) {
            await client.query(
              `INSERT INTO appt_resource_services (resource_id, service_id, is_active)
               SELECT $1, unnest($2::uuid[]), true
               ON CONFLICT (resource_id, service_id) DO UPDATE SET is_active = true`,
              [resourceRow.id, uniqueServiceIds]
            );
          }
        }
        return resourceRow;
      }

      if (payload.entity === 'schedule') {
        assertStoreInScope(storeScope, payload.store_id, 'horario de agenda');
        const resCheck = await client.query<{ primary_store_id: string | null }>(
          `SELECT primary_store_id FROM appt_resources WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
          [payload.resource_id]
        );
        if (resCheck.rowCount === 0) throw new TenantAuthError('Recurso no encontrado', 404);
        if (resCheck.rows[0].primary_store_id) {
          assertStoreInScope(storeScope, resCheck.rows[0].primary_store_id, 'recurso de agenda');
        }
        if (payload.end_time <= payload.start_time) {
          throw new TenantAuthError('La hora de fin debe ser posterior a la hora de inicio.', 400);
        }
        if (payload.id) {
          const prevSched = await client.query<{ store_id: string }>(
            `SELECT store_id FROM appt_schedules WHERE id = $1 FOR UPDATE`,
            [payload.id]
          );
          if (prevSched.rowCount === 0) throw new TenantAuthError('Horario no encontrado', 404);
          assertStoreInScope(storeScope, prevSched.rows[0].store_id, 'horario de agenda');
          const r = await client.query(
            `UPDATE appt_schedules
             SET resource_id = $1, store_id = $2, day_of_week = $3, start_time = $4, end_time = $5,
                 slot_step_minutes = $6, is_active = $7, updated_at = now()
             WHERE id = $8 RETURNING *`,
            [
              payload.resource_id,
              payload.store_id,
              payload.day_of_week,
              payload.start_time,
              payload.end_time,
              payload.slot_step_minutes,
              payload.is_active,
              payload.id,
            ]
          );
          return r.rows[0];
        }
        const r = await client.query(
          `INSERT INTO appt_schedules (resource_id, store_id, day_of_week, start_time, end_time, slot_step_minutes, is_active)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [
            payload.resource_id,
            payload.store_id,
            payload.day_of_week,
            payload.start_time,
            payload.end_time,
            payload.slot_step_minutes,
            payload.is_active,
          ]
        );
        return r.rows[0];
      }

      if (payload.entity === 'blackout') {
        assertStoreInScope(storeScope, payload.store_id ?? null, 'bloqueo de agenda', {
          allowNullForGlobalOnly: true,
        });
        if (payload.resource_id) {
          const resCheck = await client.query<{ primary_store_id: string | null }>(
            `SELECT primary_store_id FROM appt_resources WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
            [payload.resource_id]
          );
          if (resCheck.rowCount === 0) throw new TenantAuthError('Recurso no encontrado', 404);
          if (resCheck.rows[0].primary_store_id) {
            assertStoreInScope(storeScope, resCheck.rows[0].primary_store_id, 'recurso de agenda');
          }
        }
        if (new Date(payload.ends_at) <= new Date(payload.starts_at)) {
          throw new TenantAuthError('La fecha fin del bloqueo debe ser posterior al inicio.', 400);
        }
        const r = await client.query(
          `INSERT INTO appt_blackouts (store_id, resource_id, starts_at, ends_at, reason, created_by)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
          [
            payload.store_id || null,
            payload.resource_id || null,
            payload.starts_at,
            payload.ends_at,
            payload.reason,
            ctx.staffProfileId,
          ]
        );
        return r.rows[0];
      }

      assertGlobalStoreAccess(ctx, 'catálogo global de agenda');
      if (payload.id) {
        const r = await client.query(
          `UPDATE appt_questions
           SET specialty_id = $1, service_id = $2, question_text = $3, field_type = $4,
               options_json = $5::jsonb, is_required = $6, sort_order = $7, is_active = $8, updated_at = now()
           WHERE id = $9 RETURNING *`,
          [
            payload.specialty_id || null,
            payload.service_id || null,
            payload.question_text,
            payload.field_type,
            JSON.stringify(payload.options_json),
            payload.is_required,
            payload.sort_order,
            payload.is_active,
            payload.id,
          ]
        );
        return r.rows[0];
      }

      const r = await client.query(
        `INSERT INTO appt_questions (specialty_id, service_id, question_text, field_type, options_json, is_required, sort_order, is_active)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8) RETURNING *`,
        [
          payload.specialty_id || null,
          payload.service_id || null,
          payload.question_text,
          payload.field_type,
          JSON.stringify(payload.options_json),
          payload.is_required,
          payload.sort_order,
          payload.is_active,
        ]
      );
      return r.rows[0];
    });

    return NextResponse.json({ success: true, item: result }, { status: payload.entity !== 'blackout' && 'id' in payload && payload.id ? 200 : 201 });
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}

export const POST = upsertCatalogHandler;
export const PATCH = upsertCatalogHandler;

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'appointments', 'appointments_booking');
    if (!canManageAppointmentsCatalog(ctx)) {
      throw new TenantAuthError('Solo propietarios o gerentes pueden eliminar elementos.', 403);
    }

    const sp = req.nextUrl.searchParams;
    const entity = sp.get('entity') || '';
    const id = sp.get('id') || '';
    assertValidUuid(id, 'id');

    if (!Object.hasOwn(CATALOG_DELETE_SQL, entity)) {
      throw new TenantAuthError('Entidad no soportada para eliminación', 400);
    }
    if (['specialty', 'service', 'question'].includes(entity)) {
      assertGlobalStoreAccess(ctx, 'catálogo global de agenda');
    }
    const deleteSql = CATALOG_DELETE_SQL[entity];

    await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const storeScope = await resolveAccessibleStoreScope(ctx, undefined, { client });
      if (entity === 'resource') {
        const cur = await client.query<{ primary_store_id: string | null }>(
          `SELECT primary_store_id FROM appt_resources WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
          [id]
        );
        if (cur.rowCount === 0) throw new TenantAuthError('Recurso no encontrado', 404);
        assertStoreInScope(storeScope, cur.rows[0].primary_store_id, 'recurso de agenda', {
          allowNullForGlobalOnly: true,
        });
      } else if (entity === 'schedule') {
        const cur = await client.query<{ store_id: string }>(
          `SELECT store_id FROM appt_schedules WHERE id = $1 FOR UPDATE`,
          [id]
        );
        if (cur.rowCount === 0) throw new TenantAuthError('Horario no encontrado', 404);
        assertStoreInScope(storeScope, cur.rows[0].store_id, 'horario de agenda');
      } else if (entity === 'blackout') {
        const cur = await client.query<{ store_id: string | null }>(
          `SELECT store_id FROM appt_blackouts WHERE id = $1 FOR UPDATE`,
          [id]
        );
        if (cur.rowCount === 0) throw new TenantAuthError('Bloqueo no encontrado', 404);
        assertStoreInScope(storeScope, cur.rows[0].store_id, 'bloqueo de agenda', {
          allowNullForGlobalOnly: true,
        });
      }
      await client.query(deleteSql, [id]);
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}
