import { NextRequest, NextResponse } from 'next/server';
import { pool, withTenantDb } from '@/lib/db';
import { assertGlobalStoreAccess, requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';
import { DEFAULT_BILLING_POLICY } from '@/lib/fiscal/types';
import { isValidTenantPublicMediaUrl } from '@/lib/r2';
import { isSafeSocialMediaValue } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const settingsUpdateSchema = z.object({
  business_name: z.string().min(2).max(200).optional(),
  category: z.string().optional(),
  phone: z.string().optional().nullable(),
  whatsapp_number: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  logo_url: z.string().optional().nullable(),
  banner_url: z.string().optional().nullable(),
  primary_color: z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/).optional(),
  secondary_color: z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/).optional(),
  accent_color: z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/).optional(),
  font_family: z.string().optional(),
  primary_currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(),
  secondary_currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(),
  contingency_offline_mode: z.string().optional(),
  offline_safety_buffer: z.number().min(0).optional(),
  business_hours: z.string().max(300).optional().nullable(),
  social_media: z
    .record(
      z.string(),
      z.string().refine(isSafeSocialMediaValue, 'Enlace de red social inválido; usa usuario o URL https://')
    )
    .optional(),
  taxes: z.object({
    tax_enabled: z.boolean(),
    tax_rate: z.number().min(0).max(100),
    prices_include_tax: z.boolean(),
  }).optional(),
  discounts: z.object({
    allow_stacked: z.boolean().default(false),
    presets: z.array(z.object({
      id: z.string(),
      name: z.string().min(1),
      type: z.enum(['PERCENTAGE', 'FIXED_AMOUNT']),
      value: z.number().min(0),
      is_active: z.boolean().default(true),
    })).default([]),
  }).optional(),
  features: z.object({
    tables_enabled: z.boolean().default(true),
    recipes_enabled: z.boolean().default(false),
    banner_style: z.enum(['clean', 'card']).default('clean'),
  }).optional(),
  billing_policy: z.object({
    pos_default_document: z.enum(['DELIVERY_NOTE', 'INVOICE', 'NONE']).default('DELIVERY_NOTE'),
    pos_allow_cashier_switch: z.boolean().default(true),
    credit_sale_document: z.enum(['DELIVERY_NOTE', 'INVOICE']).default('DELIVERY_NOTE'),
    web_order_auto_document: z.enum(['DELIVERY_NOTE', 'INVOICE', 'NONE']).default('DELIVERY_NOTE'),
  }).optional(),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'settings');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;

    const settings = await withTenantDb(schema, null, async (client) => {
      const res = await client.query(`SELECT * FROM settings WHERE key = 'general' LIMIT 1`);
      return res.rows[0] ?? null;
    });

    if (!settings) {
      return NextResponse.json({ error: 'Configuración no encontrada' }, { status: 404 });
    }

    // Aplanar social_media, taxes, discounts, features y business_hours desde el JSONB 'value' para el frontend
    const businessHours = settings.business_hours || settings.value?.business_hours || null;
    const socialMedia = settings.value?.social_media || {};
    const taxes = settings.value?.taxes || { tax_enabled: true, tax_rate: 16.0, prices_include_tax: false };
    const discounts = settings.value?.discounts || { allow_stacked: false, presets: [] };
    const features = settings.value?.features || { tables_enabled: true, recipes_enabled: false, banner_style: 'clean' };
    if (!features.banner_style) features.banner_style = 'clean';
    const billingPolicy = { ...DEFAULT_BILLING_POLICY, ...(settings.value?.billing_policy || {}) };
    const activePlugins = ctx.activePlugins;

    return NextResponse.json({ 
      settings: {
        ...settings,
        business_hours: businessHours,
        social_media: socialMedia,
        taxes,
        discounts,
        features,
        billing_policy: billingPolicy,
      },
      active_plugins: activePlugins,
      is_super_admin: Boolean(ctx.isSuperAdmin),
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching settings:', error);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'settings');
    assertGlobalStoreAccess(ctx, 'configuración global del comercio');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;
    const body = await request.json();
    const parsed = settingsUpdateSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const data = parsed.data;
    if (
      typeof data.logo_url === 'string' &&
      data.logo_url.trim().length > 0 &&
      !isValidTenantPublicMediaUrl(data.logo_url, slug, ['logos', 'branding'])
    ) {
      return NextResponse.json(
        { error: 'logo_url inválida. Usa una imagen subida en logos/branding de este comercio o HTTPS público.' },
        { status: 400 }
      );
    }
    if (
      typeof data.banner_url === 'string' &&
      data.banner_url.trim().length > 0 &&
      !isValidTenantPublicMediaUrl(data.banner_url, slug, ['banners', 'branding', 'logos'])
    ) {
      return NextResponse.json(
        { error: 'banner_url inválida. Usa una imagen subida en banners/branding de este comercio o HTTPS público.' },
        { status: 400 }
      );
    }
    const fields: string[] = [];
    const values: unknown[] = [];
    let paramIndex = 1;

    // Agrupar campos JSONB para fusionar en una única asignación atómica sin colisiones SQL
    const jsonPatch: Record<string, unknown> = {};
    if (data.business_hours !== undefined) jsonPatch.business_hours = data.business_hours;
    if (data.social_media !== undefined) jsonPatch.social_media = data.social_media;
    if (data.taxes !== undefined) jsonPatch.taxes = data.taxes;
    if (data.discounts !== undefined) jsonPatch.discounts = data.discounts;
    if (data.features !== undefined) {
      jsonPatch.features = data.features;
    }
    if (data.billing_policy !== undefined) {
      jsonPatch.billing_policy = data.billing_policy;
    }

    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined && key !== 'social_media' && key !== 'taxes' && key !== 'discounts' && key !== 'features' && key !== 'business_hours' && key !== 'billing_policy') {
        fields.push(`${key} = $${paramIndex}`);
        values.push(value);
        paramIndex++;
      }
    }

    if (Object.keys(jsonPatch).length > 0) {
      fields.push(`value = COALESCE(value, '{}'::jsonb) || $${paramIndex}::jsonb`);
      values.push(JSON.stringify(jsonPatch));
      paramIndex++;
    }

    if (fields.length === 0) {
      return NextResponse.json({ error: 'No hay campos para actualizar' }, { status: 400 });
    }

    await withTenantDb(schema, ctx.staffProfileId, async (client) => {
      await client.query(
        `UPDATE settings SET ${fields.join(', ')}, updated_at = now() WHERE key = 'general'`,
        values
      );

      // Sincronización condicional con local_venezuela (solo si el plugin está activo en este comercio)
      if (data.primary_currency) {
        await client.query('SAVEPOINT sp_settings_local_ve');
        try {
          const pluginRes = await client.query(
            `SELECT 1 FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'local_venezuela' AND is_active = true LIMIT 1`,
            [tenant.id]
          );
          if ((pluginRes.rowCount || 0) > 0) {
            const hRes = await client.query(`
              SELECT rate_ves_usd, rate_eur_usd FROM exchange_rate_history ORDER BY date_rate DESC LIMIT 1
            `);
            const latest = hRes.rows[0];
            if (latest) {
              const rateVesUsd = Number(latest.rate_ves_usd || 0);
              const rateEurUsd = Number(latest.rate_eur_usd || 0);
              const nextRate =
                data.primary_currency === 'EUR'
                  ? rateEurUsd
                  : data.primary_currency === 'VES'
                    ? (rateVesUsd > 0 ? Number((1 / rateVesUsd).toFixed(4)) : 0)
                    : rateVesUsd;
              if (nextRate > 0) {
                await client.query(`UPDATE settings SET exchange_rate = $1 WHERE key = 'general'`, [nextRate]);
              }
            }

            if (data.primary_currency === 'EUR') {
              await client.query(`
                INSERT INTO payment_methods (code, name, currency, is_active, plugin_id)
                VALUES ('CASH_EUR', 'Efectivo Euros (€)', 'EUR', true, 'local_venezuela')
                ON CONFLICT (code) DO UPDATE SET is_active = true, name = 'Efectivo Euros (€)', currency = 'EUR';
              `);
            } else {
              await client.query(`UPDATE payment_methods SET is_active = false WHERE code = 'CASH_EUR'`);
            }
          }
          await client.query('RELEASE SAVEPOINT sp_settings_local_ve');
        } catch (pluginErr) {
          await client.query('ROLLBACK TO SAVEPOINT sp_settings_local_ve').catch(() => {});
          await client.query('RELEASE SAVEPOINT sp_settings_local_ve').catch(() => {});
          console.warn('Advertencia ignorada: plugin local_venezuela no disponible o sin tabla de tasas:', pluginErr);
        }
      }
    });

    // Sincronizar en platform.tenants si aplica (vía RPC SECURITY DEFINER)
    if (data.business_name || data.contingency_offline_mode || data.offline_safety_buffer !== undefined) {
      await pool.query(
        `SELECT platform.rpc_tenant_sync_platform_state($1, NULL, $2, $3, $4)`,
        [schema, data.business_name || null, data.contingency_offline_mode || null, data.offline_safety_buffer ?? null]
      );
    }

    invalidateTenantCache(slug, 'settings');
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error updating settings:', error);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
