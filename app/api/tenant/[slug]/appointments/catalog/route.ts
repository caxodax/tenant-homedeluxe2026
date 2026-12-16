import { NextRequest, NextResponse } from 'next/server';
import { pool, withTenantDb } from '@/lib/db';
import { fetchTenantPaymentMethods } from '@/lib/payment-methods';
import { createProofUploadToken } from '@/lib/auth/session';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import {
  getRequestClientIp,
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
    const cleanSlug = String(slug || '').toLowerCase().trim();
    const rl = await checkRateLimit(
      `appt-catalog:${cleanSlug}:${getRequestClientIp(req)}`,
      60,
      60_000
    );
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.resetAt, 'Demasiadas consultas seguidas. Intenta en un minuto.');
    }

    const apptCtx = await resolvePublicAppointmentsTenant(cleanSlug);
    if (!apptCtx) {
      return NextResponse.json(
        { error: 'Módulo de citas no disponible para este comercio.' },
        { status: 404 }
      );
    }

    const pluginsRes = await pool.query(
      `SELECT plugin_id FROM platform.tenant_plugins WHERE tenant_id = $1 AND is_active = true`,
      [apptCtx.tenantId]
    );
    const activePlugins = pluginsRes.rows.map((r: { plugin_id: string }) => r.plugin_id);

    const data = await withTenantDb(apptCtx.dbSchemaName, null, async (client) => {
      const storesRes = await client.query(
        `SELECT id, name, address, phone, whatsapp_number, is_default, timezone
         FROM stores
         WHERE is_active = true AND store_type <> 'WAREHOUSE_HUB' AND is_public_pickup = true
         ORDER BY is_default DESC, name ASC`
      );
      const specsRes = await client.query(
        `SELECT id, name, slug, description, color_hex, enforce_one_active_per_customer, sort_order
         FROM appt_specialties
         WHERE is_active = true AND deleted_at IS NULL
         ORDER BY sort_order ASC, name ASC`
      );
      const svcsRes = await client.query(
        `SELECT id, specialty_id, name, slug, description, duration_minutes,
                price_primary, is_tax_exempt, deposit_mode, deposit_value,
                hold_ttl_minutes, cancel_window_hours, assignment_mode, modality, sort_order
         FROM appt_services
         WHERE is_active = true AND is_public_bookable = true AND deleted_at IS NULL
         ORDER BY sort_order ASC, name ASC`
      );
      const resRes = await client.query(
        `SELECT id, resource_type, primary_store_id, display_name, title_or_role, bio, avatar_url
         FROM appt_resources
         WHERE resource_type = 'STAFF' AND is_active = true AND is_public_selectable = true AND deleted_at IS NULL
         ORDER BY display_name ASC`
      );
      const rsRes = await client.query(
        `SELECT resource_id, service_id, custom_duration_minutes, custom_price_primary
         FROM appt_resource_services WHERE is_active = true`
      );
      const qRes = await client.query(
        `SELECT id, specialty_id, service_id, question_text, field_type, options_json, is_required, sort_order
         FROM appt_questions WHERE is_active = true ORDER BY sort_order ASC, created_at ASC`
      );
      const paymentMethods = await fetchTenantPaymentMethods(client, {
        activePlugins,
        onlyActive: true,
        channel: 'storefront',
      });
      const settingsRes = await client.query(
        `SELECT business_name, phone, whatsapp_number, primary_currency, secondary_currency, exchange_rate
         FROM settings WHERE key = 'general' LIMIT 1`
      );

      return {
        stores: storesRes.rows,
        specialties: specsRes.rows,
        services: svcsRes.rows,
        resources: resRes.rows,
        resource_services: rsRes.rows,
        questions: qRes.rows,
        payment_methods: paymentMethods,
        settings: settingsRes.rows[0] || {
          business_name: apptCtx.name,
          phone: null,
          whatsapp_number: null,
          primary_currency: 'USD',
          secondary_currency: null,
          exchange_rate: 1,
        },
        config: apptCtx.config,
        proof_upload_token: createProofUploadToken(apptCtx.slug),
      };
    });

    return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}
