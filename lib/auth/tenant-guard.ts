import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { assertValidTenantSchema, pool } from '@/lib/db';
import type { PoolClient } from 'pg';
import {
  LOGOUT_FLAG_COOKIE,
  STAFF_SESSION_COOKIE,
  verifySignedSessionToken,
} from './session';
import {
  getDefaultLandingPath,
  hasPermission,
  type TenantPermission,
} from './rbac';
import {
  normalizePluginId,
  normalizePluginList,
  PLUGIN_REGISTRY,
  type PluginId,
} from '@/lib/plugins/registry';

export interface TenantStaffContext {
  user: { id: string; email?: string | null };
  tenant: {
    id: string;
    slug: string;
    name: string;
    db_schema_name: string;
    status: string;
    plan_id: string;
    storefront_enabled: boolean;
    hidden_modules: string[];
  };
  staff: {
    id: string;
    role: string;
    full_name: string;
    email?: string;
    custom_permissions?: string[] | null;
    assigned_store_id?: string | null;
    accessible_store_ids?: string[] | null;
  };
  /** UUID real en `${schema}.staff_profiles(id)` o `null` cuando opera un `SuperAdmin` de plataforma */
  staffProfileId: string | null;
  /** Lista normalizada de plugins contratados y activos en `platform.tenant_plugins` */
  activePlugins: PluginId[];
  isSuperAdmin?: boolean;
  isDevFallback?: boolean;
}

export class TenantAuthError extends Error {
  statusCode: number;
  code?: string;
  constructor(message: string, statusCode = 401, code?: string) {
    super(message);
    this.name = 'TenantAuthError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

async function resolveTenantContext(
  slug: string
): Promise<
  | { ok: true; ctx: TenantStaffContext }
  | { ok: false; reason: 'not_found' | 'maintenance' | 'unauthenticated'; tenant?: TenantStaffContext['tenant'] }
> {
  const normalizedSlug = slug.toLowerCase().trim();

  const tenantRes = await pool.query(
    `SELECT t.id, t.slug, t.name, t.db_schema_name, t.status, t.plan_id,
            COALESCE(t.storefront_enabled, true) AS storefront_enabled,
            COALESCE(t.hidden_modules, '{}'::text[]) AS hidden_modules,
            COALESCE(
              ARRAY(
                SELECT tp.plugin_id
                FROM platform.tenant_plugins tp
                WHERE tp.tenant_id = t.id AND tp.is_active = true
              ),
              '{}'::text[]
            ) AS active_plugins
     FROM platform.tenants t
     WHERE t.slug = $1`,
    [normalizedSlug]
  );

  if (tenantRes.rowCount === 0) {
    return { ok: false, reason: 'not_found' };
  }

  const { active_plugins: rawActivePlugins, ...tenant } = tenantRes.rows[0];
  tenant.db_schema_name = assertValidTenantSchema(tenant.db_schema_name);
  const activePlugins = normalizePluginList(rawActivePlugins);

  if (tenant.status !== 'active' && tenant.status !== 'trial') {
    return { ok: false, reason: 'maintenance', tenant };
  }

  const cookieStore = await cookies();
  const loggedOutFlag = cookieStore.get(LOGOUT_FLAG_COOKIE)?.value === '1';

  // S-06: Si el usuario cerró sesión explícitamente, no re-autenticar con cookies residuales
  if (loggedOutFlag) {
    return { ok: false, reason: 'unauthenticated', tenant };
  }

  // 1. Verificar sesión nativa de Supabase Auth
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user && user.email) {
      let staffRes = await pool.query(
        `SELECT id, role, full_name, email, custom_permissions, assigned_store_id, accessible_store_ids FROM "${tenant.db_schema_name}".staff_profiles
         WHERE auth_user_id = $1 AND is_active = true
         LIMIT 1`,
        [user.id]
      );

      // Auto-vincular por email si el staff fue invitado previamente sin auth_user_id
      if ((staffRes.rowCount || 0) === 0) {
        staffRes = await pool.query(
          `UPDATE "${tenant.db_schema_name}".staff_profiles
           SET auth_user_id = $1, updated_at = now()
           WHERE lower(email) = lower($2) AND auth_user_id IS NULL AND is_active = true
           RETURNING id, role, full_name, email, custom_permissions, assigned_store_id, accessible_store_ids`,
          [user.id, user.email]
        );
      }

      if ((staffRes.rowCount || 0) > 0) {
        return {
          ok: true,
          ctx: { user, tenant, staff: staffRes.rows[0], staffProfileId: staffRes.rows[0].id, activePlugins },
        };
      }

      // Acceso supervisor de Super Admin
      const adminRes = await pool.query(
        `SELECT id, full_name, email FROM platform.super_admins WHERE lower(email) = lower($1) AND is_active = true LIMIT 1`,
        [user.email]
      );
      if ((adminRes.rowCount || 0) > 0) {
        return {
          ok: true,
          ctx: {
            user,
            tenant,
            isSuperAdmin: true,
            staffProfileId: null,
            activePlugins,
            staff: {
              id: adminRes.rows[0].id,
              role: 'OWNER',
              full_name: adminRes.rows[0].full_name || 'Super Admin',
              email: adminRes.rows[0].email,
            },
          },
        };
      }

      return { ok: false, reason: 'unauthenticated', tenant };
    }
  } catch {
    // Continuar con cookie de sesión firmada
  }

  // 2. Verificar cookie de sesión firmada (Staff / POS / Super Admin)
  const sessionToken = cookieStore.get(STAFF_SESSION_COOKIE)?.value;
  const sessionPayload = verifySignedSessionToken(sessionToken);

  if (sessionPayload) {
    if (
      sessionPayload.kind === 'tenant_staff' &&
      sessionPayload.schemaName === tenant.db_schema_name
    ) {
      const staffRes = await pool.query(
        `SELECT id, role, full_name, email, custom_permissions, assigned_store_id, accessible_store_ids FROM "${tenant.db_schema_name}".staff_profiles
         WHERE id = $1 AND is_active = true
         LIMIT 1`,
        [sessionPayload.staffId]
      );
      if ((staffRes.rowCount || 0) > 0) {
        const s = staffRes.rows[0];
        return {
          ok: true,
          ctx: {
            user: { id: s.id, email: s.email },
            tenant,
            staff: s,
            staffProfileId: s.id,
            activePlugins,
          },
        };
      }
    } else if (sessionPayload.kind === 'super_admin') {
      const adminRes = await pool.query(
        `SELECT id, full_name, email FROM platform.super_admins WHERE id = $1 AND is_active = true LIMIT 1`,
        [sessionPayload.staffId]
      );
      if ((adminRes.rowCount || 0) > 0) {
        const adm = adminRes.rows[0];
        return {
          ok: true,
          ctx: {
            user: { id: adm.id, email: adm.email },
            tenant,
            isSuperAdmin: true,
            staffProfileId: null,
            activePlugins,
            staff: {
              id: adm.id,
              role: 'OWNER',
              full_name: adm.full_name || 'Super Admin',
              email: adm.email,
            },
          },
        };
      }
    }
  }

  // 3. Blindaje Ponytail Ultra: Sin sesión válida, denegar acceso sin excepciones en todo entorno
  return { ok: false, reason: 'unauthenticated', tenant };
}

export type PluginGuardOption = PluginId | { requiredPlugin?: PluginId };

function extractRequiredPlugin(opt?: PluginGuardOption): PluginId | undefined {
  if (!opt) return undefined;
  return typeof opt === 'string' ? opt : opt.requiredPlugin;
}

/**
 * Guardia para Server Components / páginas administrativas.
 * Redirige a `/t/[slug]/login` si falta sesión o al destino permitido por RBAC / licencia de plugin.
 */
export async function requireTenantStaff(
  slug: string,
  requiredPermission?: TenantPermission,
  pluginGuard?: PluginGuardOption
): Promise<TenantStaffContext> {
  const normalizedSlug = slug.toLowerCase().trim();
  const res = await resolveTenantContext(normalizedSlug);

  if (!res.ok) {
    if (res.reason === 'not_found') redirect('/');
    if (res.reason === 'maintenance') redirect(`/t/${normalizedSlug}/login?reason=maintenance`);
    redirect(`/t/${normalizedSlug}/login`);
  }

  if (requiredPermission && !hasPermission(res.ctx.staff.role, requiredPermission, res.ctx.staff.custom_permissions)) {
    redirect(getDefaultLandingPath(normalizedSlug, res.ctx.staff.role, res.ctx.tenant.hidden_modules));
  }

  const requiredPlugin = extractRequiredPlugin(pluginGuard);
  if (requiredPlugin && !res.ctx.activePlugins.includes(requiredPlugin)) {
    redirect(getDefaultLandingPath(normalizedSlug, res.ctx.staff.role, res.ctx.tenant.hidden_modules));
  }

  return res.ctx;
}

/**
 * Guardia para API Route Handlers (devuelve errores HTTP 401/403/404 limpios sin redirect).
 */
export async function requireTenantStaffApi(
  slug: string,
  requiredPermission?: TenantPermission,
  pluginGuard?: PluginGuardOption
): Promise<TenantStaffContext> {
  const normalizedSlug = slug.toLowerCase().trim();
  const res = await resolveTenantContext(normalizedSlug);

  if (!res.ok) {
    if (res.reason === 'not_found') {
      throw new TenantAuthError('Comercio no encontrado', 404);
    }
    if (res.reason === 'maintenance') {
      throw new TenantAuthError('Comercio inactivo o en mantenimiento', 403);
    }
    throw new TenantAuthError('Sesión requerida. Inicia sesión para continuar.', 401);
  }

  if (requiredPermission && !hasPermission(res.ctx.staff.role, requiredPermission, res.ctx.staff.custom_permissions)) {
    throw new TenantAuthError(
      `Permisos insuficientes para el rol ${res.ctx.staff.role}`,
      403
    );
  }

  const requiredPlugin = extractRequiredPlugin(pluginGuard);
  if (requiredPlugin && !res.ctx.activePlugins.includes(requiredPlugin)) {
    const label = PLUGIN_REGISTRY[requiredPlugin]?.name || requiredPlugin;
    throw new TenantAuthError(
      `El módulo "${label}" (${requiredPlugin}) no está activo en este comercio.`,
      403,
      'PLUGIN_INACTIVE'
    );
  }

  return res.ctx;
}


export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertValidUuid(value: string | null | undefined, label = 'ID'): string {
  const trimmed = value?.trim() || '';
  if (!UUID_REGEX.test(trimmed)) {
    throw new TenantAuthError(`${label} inválido`, 400);
  }
  return trimmed;
}

const OPERATIONAL_SCOPED_ROLES = new Set([
  'CASHIER',
  'WAITER',
  'KITCHEN',
  'SELLER',
  'SALES_REP',
  'INVENTORY',
  'DELIVERY',
  'SPECIALIST',
]);

export function getStaffAllowedStoreIds(ctx: TenantStaffContext): string[] {
  const ids = new Set<string>();
  if (ctx.staff.assigned_store_id && UUID_REGEX.test(ctx.staff.assigned_store_id)) {
    ids.add(ctx.staff.assigned_store_id);
  }
  if (Array.isArray(ctx.staff.accessible_store_ids)) {
    for (const id of ctx.staff.accessible_store_ids) {
      if (typeof id === 'string' && UUID_REGEX.test(id)) {
        ids.add(id);
      }
    }
  }
  return Array.from(ids);
}

export function isGlobalStoreAccess(
  ctx: TenantStaffContext,
  allowedIds = getStaffAllowedStoreIds(ctx)
): boolean {
  return (
    Boolean(ctx.isSuperAdmin) ||
    ctx.staff.role === 'OWNER' ||
    (ctx.staff.role === 'MANAGER' && allowedIds.length === 0)
  );
}

async function fetchDefaultStoreId(schema: string): Promise<string | null> {
  const res = await pool.query(
    `SELECT id FROM "${schema}".stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
  );
  return res.rows[0]?.id || null;
}

/**
 * Resuelve la sucursal activa garantizando aislamiento por sede y alcance regional (Zero Data Bleed).
 * - OWNER / SuperAdmin / MANAGER sin restricciones: acceso global o consolidado (`null`).
 * - Supervisores regionales y roles operativos con sedes asignadas (`allowedIds.length >= 1`):
 *   validan pertenencia de `requestedStoreId` (`403` fuera de rango) y nunca reciben `null`.
 * - Roles operativos sin sede explícita caen a la sede default del comercio.
 */
export async function resolveOperationalStoreId(
  ctx: TenantStaffContext,
  requestedStoreId?: string | null,
  options: { allowConsolidatedForManagers?: boolean } = {}
): Promise<string | null> {
  const normalizedRequested = requestedStoreId?.trim() || null;
  if (normalizedRequested && normalizedRequested !== 'ALL' && !UUID_REGEX.test(normalizedRequested)) {
    throw new TenantAuthError('ID de sucursal inválido', 400);
  }

  const allowedIds = getStaffAllowedStoreIds(ctx);
  const isGlobal = isGlobalStoreAccess(ctx, allowedIds);

  if (!isGlobal && allowedIds.length >= 1) {
    if (normalizedRequested && normalizedRequested !== 'ALL') {
      if (!allowedIds.includes(normalizedRequested)) {
        throw new TenantAuthError('No tienes acceso a la sucursal solicitada', 403);
      }
      return normalizedRequested;
    }
    return ctx.staff.assigned_store_id || allowedIds[0];
  }

  if (!isGlobal && OPERATIONAL_SCOPED_ROLES.has(ctx.staff.role)) {
    const fallbackId = await fetchDefaultStoreId(ctx.tenant.db_schema_name);
    if (!fallbackId) {
      throw new TenantAuthError('Personal operativo sin sucursal asignada', 403);
    }
    return fallbackId;
  }

  if (normalizedRequested && normalizedRequested !== 'ALL') {
    return normalizedRequested;
  }
  if (options.allowConsolidatedForManagers && (!normalizedRequested || normalizedRequested === 'ALL')) {
    return null;
  }
  if (ctx.staff.assigned_store_id) {
    return ctx.staff.assigned_store_id;
  }
  return fetchDefaultStoreId(ctx.tenant.db_schema_name);
}

export interface AccessibleStoreScope {
  mode: 'GLOBAL' | 'MULTI' | 'SINGLE';
  storeIds: string[] | null;
}

/**
 * Resuelve el ámbito multi-sucursal para consultas consolidadas (reportes, órdenes, traslados, dashboard).
 * - Global (`OWNER` / `SuperAdmin` / `MANAGER` sin restricción): `GLOBAL` (`storeIds = null`) o `SINGLE`.
 * - Supervisor Regional (`allowedIds.length >= 1`): `MULTI` acotado a `allowedIds` o `SINGLE` validado (`403` si está fuera).
 */
export async function resolveAccessibleStoreScope(
  ctx: TenantStaffContext,
  requestedStoreId?: string | null,
  options: { allowConsolidated?: boolean } = { allowConsolidated: true }
): Promise<AccessibleStoreScope> {
  const normalizedRequested = requestedStoreId?.trim() || null;
  if (normalizedRequested && normalizedRequested !== 'ALL' && !UUID_REGEX.test(normalizedRequested)) {
    throw new TenantAuthError('ID de sucursal inválido', 400);
  }

  const allowConsolidated = options.allowConsolidated !== false;
  const allowedIds = getStaffAllowedStoreIds(ctx);
  const isGlobal = isGlobalStoreAccess(ctx, allowedIds);

  if (isGlobal) {
    if (normalizedRequested && normalizedRequested !== 'ALL') {
      return { mode: 'SINGLE', storeIds: [normalizedRequested] };
    }
    if (allowConsolidated) {
      return { mode: 'GLOBAL', storeIds: null };
    }
    const defId = ctx.staff.assigned_store_id || (await fetchDefaultStoreId(ctx.tenant.db_schema_name));
    return { mode: 'SINGLE', storeIds: defId ? [defId] : [] };
  }

  if (allowedIds.length >= 1) {
    if (normalizedRequested && normalizedRequested !== 'ALL') {
      if (!allowedIds.includes(normalizedRequested)) {
        throw new TenantAuthError('No tienes acceso a la sucursal solicitada', 403);
      }
      return { mode: 'SINGLE', storeIds: [normalizedRequested] };
    }
    if (allowConsolidated && allowedIds.length > 1) {
      return { mode: 'MULTI', storeIds: allowedIds };
    }
    return { mode: 'SINGLE', storeIds: [ctx.staff.assigned_store_id || allowedIds[0]] };
  }

  const fallbackId = await fetchDefaultStoreId(ctx.tenant.db_schema_name);
  if (!fallbackId) {
    throw new TenantAuthError('Personal operativo sin sucursal asignada', 403);
  }
  return { mode: 'SINGLE', storeIds: [fallbackId] };
}

/**
 * S-07: Impide que usuarios del comercio auto-activen plugins pagos o fuera de su plan.
 * Retorna `{ currentActive, shouldCallToggleRpc, adminActorId }`.
 */
export async function assertCanManageTenantPlugin(
  ctx: TenantStaffContext,
  rawPluginId: string,
  requestedActive?: boolean
): Promise<{ pluginId: PluginId; currentActive: boolean; targetActive: boolean; shouldCallToggleRpc: boolean; adminActorId: string | null }> {
  const pluginId = normalizePluginId(rawPluginId);
  if (!pluginId) {
    throw new TenantAuthError('Plugin no válido o no soportado', 404);
  }
  const infoRes = await pool.query(
    `SELECT
       COALESCE(tp.is_active, false) AS current_active,
       COALESCE(pc.price_usd_monthly, 0) AS price_monthly,
       COALESCE(sp.allowed_plugins, '{}'::text[]) AS allowed_plugins
     FROM platform.tenants t
     LEFT JOIN platform.subscription_plans sp ON sp.id = t.plan_id
     LEFT JOIN platform.plugins_catalog pc ON pc.id = $2 AND pc.is_active = true
     LEFT JOIN platform.tenant_plugins tp ON tp.tenant_id = t.id AND tp.plugin_id = $2
     WHERE t.id = $1
     LIMIT 1`,
    [ctx.tenant.id, pluginId]
  );

  const row = infoRes.rows[0];
  if (!row) {
    throw new TenantAuthError('Comercio o plugin no válido', 404);
  }

  const currentActive = Boolean(row.current_active);
  const targetActive = requestedActive !== undefined ? Boolean(requestedActive) : currentActive;
  const priceMonthly = Number(row.price_monthly || 0);
  const allowedPlugins: string[] = Array.isArray(row.allowed_plugins) ? row.allowed_plugins : [];

  if (!ctx.isSuperAdmin) {
    if (targetActive !== currentActive) {
      if (priceMonthly > 0 || !allowedPlugins.includes(pluginId)) {
        throw new TenantAuthError(
          `El módulo "${pluginId}" es una extensión comercial gestionada por plataforma. Solicita su activación al administrador.`,
          403
        );
      }
    } else if (!currentActive) {
      throw new TenantAuthError(
        `El módulo "${pluginId}" no está activo en este comercio.`,
        403
      );
    }
  }

  return {
    pluginId,
    currentActive,
    targetActive,
    shouldCallToggleRpc: Boolean(ctx.isSuperAdmin) || targetActive !== currentActive,
    adminActorId: ctx.isSuperAdmin ? ctx.staff.id : null,
  };
}

/**
 * S-09: Valida límites de cuota del plan SaaS (`max_staff` / `max_products`) antes de crear o reactivar registros.
 */
export async function assertTenantPlanQuota(
  client: PoolClient,
  tenantId: string,
  resource: 'staff' | 'products',
  incomingCount = 1
): Promise<void> {
  if (incomingCount <= 0) return;

  const planRes = await client.query(
    `SELECT sp.name AS plan_name, sp.max_staff, sp.max_products
     FROM platform.tenants t
     LEFT JOIN platform.subscription_plans sp ON sp.id = t.plan_id
     WHERE t.id = $1
     LIMIT 1`,
    [tenantId]
  );
  const plan = planRes.rows[0];
  if (!plan) return;

  if (resource === 'staff') {
    const maxStaff = Number(plan.max_staff ?? 0);
    if (maxStaff > 0) {
      const cntRes = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM staff_profiles WHERE is_active = true`
      );
      const current = Number(cntRes.rows[0]?.cnt ?? 0);
      if (current + incomingCount > maxStaff) {
        throw new TenantAuthError(
          `Límite de usuarios activos alcanzado para tu plan ${plan.plan_name || ''} (${current}/${maxStaff}). Actualiza tu suscripción para añadir más personal.`,
          403,
          'QUOTA_EXCEEDED'
        );
      }
    }
    return;
  }

  const maxProducts = Number(plan.max_products ?? 0);
  if (maxProducts > 0) {
    const cntRes = await client.query(
      `SELECT COUNT(*)::int AS cnt FROM products WHERE deleted_at IS NULL`
    );
    const current = Number(cntRes.rows[0]?.cnt ?? 0);
    if (current + incomingCount > maxProducts) {
      throw new TenantAuthError(
        `Límite de catálogo alcanzado para tu plan ${plan.plan_name || ''} (${current}/${maxProducts} productos). Actualiza tu suscripción o archiva productos en desuso.`,
        403,
        'QUOTA_EXCEEDED'
      );
    }
  }
}

/**
 * S-09: Aísla cotizaciones entre vendedores (`SALES_REP`) salvo delegación explícita en `sales_rep_profiles`.
 */
export async function assertCanAccessSalesQuote(
  client: PoolClient,
  staff: TenantStaffContext['staff'],
  quoteSalesRepId: string | null | undefined,
  mode: 'view' | 'edit' = 'view'
): Promise<void> {
  if (staff.role !== 'SALES_REP') return;
  if (quoteSalesRepId && quoteSalesRepId === staff.id) return;

  const profRes = await client.query(
    `SELECT can_edit_others_quotes, can_view_all_reports
     FROM sales_rep_profiles
     WHERE staff_id = $1
     LIMIT 1`,
    [staff.id]
  );
  const prof = profRes.rows[0];
  const allowed =
    mode === 'edit'
      ? Boolean(prof?.can_edit_others_quotes)
      : Boolean(prof?.can_edit_others_quotes || prof?.can_view_all_reports);

  if (!allowed) {
    throw new TenantAuthError('No tienes permiso para acceder a cotizaciones de otro vendedor.', 403);
  }
}
