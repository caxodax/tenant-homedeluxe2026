import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import {
  assertCanManageTenantPlugin,
  assertGlobalStoreAccess,
  requireTenantStaffApi,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';
import { normalizePluginId, PLUGIN_REGISTRY } from '@/lib/plugins/registry';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string; pluginId: string }> }
) {
  try {
    const { slug, pluginId: rawPluginId } = await params;
    const pluginId = normalizePluginId(rawPluginId);
    if (!pluginId) {
      return NextResponse.json({ error: 'Plugin no soportado' }, { status: 404 });
    }

    const { tenant } = await requireTenantStaffApi(slug, 'settings');
    const def = PLUGIN_REGISTRY[pluginId];

    const pluginRes = await pool.query(
      `SELECT is_active, config FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = $2`,
      [tenant.id, pluginId]
    );

    const is_active = Boolean(pluginRes.rows[0]?.is_active);
    const rawConfig = pluginRes.rows[0]?.config || {};
    const parsedDefault = def.configSchema.safeParse(rawConfig);

    return NextResponse.json({
      success: true,
      plugin_id: pluginId,
      is_active,
      config: parsedDefault.success ? parsedDefault.data : rawConfig,
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching plugin config:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; pluginId: string }> }
) {
  try {
    const { slug, pluginId: rawPluginId } = await params;
    const pluginId = normalizePluginId(rawPluginId);
    if (!pluginId) {
      return NextResponse.json({ error: 'Plugin no soportado' }, { status: 404 });
    }

    const ctx = await requireTenantStaffApi(slug, 'settings');
    assertGlobalStoreAccess(ctx, 'configuración global de módulos y plugins');
    const body = await request.json();
    const def = PLUGIN_REGISTRY[pluginId];

    const rawCandidate =
      body && typeof body === 'object' && body.config !== undefined
        ? body.config
        : (() => {
            const copy = { ...(body || {}) };
            delete copy.is_active;
            return copy;
          })();

    const parsedConfig = def.configSchema.safeParse(rawCandidate);
    if (!parsedConfig.success) {
      return NextResponse.json(
        { error: 'Configuración inválida', details: parsedConfig.error.flatten() },
        { status: 400 }
      );
    }

    const requestedActive = body.is_active !== undefined ? Boolean(body.is_active) : undefined;
    const gate = await assertCanManageTenantPlugin(ctx, pluginId, requestedActive);
    const hasConfigPayload = body.config !== undefined || Object.keys(rawCandidate || {}).length > 0;

    if (gate.shouldCallToggleRpc) {
      await pool.query(
        `SELECT platform.rpc_toggle_tenant_plugin($1, $2, $3, $4::jsonb, $5, $6) AS result`,
        [
          ctx.tenant.id,
          pluginId,
          gate.targetActive,
          hasConfigPayload ? JSON.stringify(parsedConfig.data) : null,
          gate.adminActorId,
          `${ctx.staff.role}: ${ctx.staff.full_name}`,
        ]
      );
    } else if (hasConfigPayload) {
      await pool.query(
        `UPDATE platform.tenant_plugins
         SET config = COALESCE(config, '{}'::jsonb) || $1::jsonb, updated_at = now()
         WHERE tenant_id = $2 AND plugin_id = $3`,
        [JSON.stringify(parsedConfig.data), ctx.tenant.id, pluginId]
      );
    }

    invalidateTenantCache(slug);

    return NextResponse.json({
      success: true,
      plugin_id: pluginId,
      config: parsedConfig.data,
      is_active: gate.targetActive,
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error updating plugin config:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}
