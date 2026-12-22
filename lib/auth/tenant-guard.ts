import { cache } from 'react';
import { createHash } from 'crypto';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { sanitizeNextPath } from './safe-redirect';
import { createClient } from '@/lib/supabase/server';
import { assertValidTenantSchema, pool } from '@/lib/db';
import { getTenantRecordRaw } from '@/lib/tenant';
import type { PoolClient } from 'pg';
import {
  isSuperAdminMfaEnforced,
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
import {
  ADMIN_STORE_COOKIE,
  parseAdminStoreCookie,
} from '@/lib/admin/admin-shell-logic';

export interface TenantStaffContext {
  user: { id: string; email?: string | null };
  tenant: {
    id: string;
    slug: string;
    name: string;
    db_schema_name: string;
    status: string;
    plan_id: string;
    max_stores?: number;
    storefront_enabled: boolean;
    hidden_modules: string[];
    local_venezuela_config?: Record<string, unknown> | null;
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
  impersonatedBy?: { adminId: string; adminEmail: string } | null;
  isDevFallback?: boolean;
}

export function isAllowedSuperAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const allowRaw = process.env.ALLOWED_ADMIN_EMAILS?.trim();
  if (!allowRaw) {
    return process.env.NODE_ENV !== 'production';
  }
  const allowed = allowRaw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length === 0) {
    return process.env.NODE_ENV !== 'production';
  }
  return allowed.includes(email.trim().toLowerCase());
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

export const resolveTenantContext = cache(async (
  slug: string
): Promise<
  | { ok: true; ctx: TenantStaffContext }
  | { ok: false; reason: 'not_found' | 'maintenance' | 'unauthenticated'; tenant?: TenantStaffContext['tenant'] }
> => {
  const normalizedSlug = slug.toLowerCase().trim();
  const rawTenant = await getTenantRecordRaw(normalizedSlug);

  if (!rawTenant) {
    return { ok: false, reason: 'not_found' };
  }

  const tenant: TenantStaffContext['tenant'] = {
    id: rawTenant.id,
    slug: rawTenant.slug,
    name: rawTenant.name,
    db_schema_name: assertValidTenantSchema(rawTenant.db_schema_name),
    status: rawTenant.status,
    plan_id: rawTenant.plan_id,
    max_stores: Number(rawTenant.max_stores ?? 1),
    storefront_enabled: rawTenant.storefront_enabled,
    hidden_modules: Array.isArray(rawTenant.hidden_modules) ? rawTenant.hidden_modules : [],
    local_venezuela_config: rawTenant.local_venezuela_config ?? null,
  };
  const activePlugins = normalizePluginList(rawTenant.active_plugins ?? []);

  if (tenant.status !== 'active' && tenant.status !== 'trial') {
    return { ok: false, reason: 'maintenance', tenant };
  }

  const cookieStore = await cookies();
  const loggedOutFlag = cookieStore.get(LOGOUT_FLAG_COOKIE)?.value === '1';

  // S-06: Si el usuario cerró sesión explícitamente, no re-autenticar con cookies residuales
  if (loggedOutFlag) {
    return { ok: false, reason: 'unauthenticated', tenant };
  }

  // PERF-02 / R3-11: Verificar PRIMERO cookie HMAC local; si está presente e inválida/revocada, fallar cerrado sin fallback
  const sessionToken = cookieStore.get(STAFF_SESSION_COOKIE)?.value;
  if (sessionToken !== undefined) {
    const sessionPayload = verifySignedSessionToken(sessionToken);
    if (!sessionPayload) {
      return { ok: false, reason: 'unauthenticated', tenant };
    }

    if (
      sessionPayload.kind === 'tenant_staff' &&
      sessionPayload.schemaName === tenant.db_schema_name
    ) {
      const staffRes = await pool.query(
        `SELECT id, role, full_name, email, custom_permissions, assigned_store_id, accessible_store_ids, token_version
         FROM "${tenant.db_schema_name}".staff_profiles
         WHERE id = $1 AND is_active = true
         LIMIT 1`,
        [sessionPayload.staffId]
      );
      if ((staffRes.rowCount || 0) > 0) {
        const s = staffRes.rows[0];
        if (typeof sessionPayload.ver === 'number' && sessionPayload.ver === Number(s.token_version ?? 1)) {
          if (sessionPayload.impersonatedBy?.adminId) {
            let admValid = false;
            try {
              const admCheck = await pool.query<{ ok: boolean }>(
                `SELECT platform.rpc_verify_super_admin_active($1::uuid, $2::integer) AS ok`,
                [
                  sessionPayload.impersonatedBy.adminId,
                  typeof sessionPayload.impersonatedBy.adminVer === 'number'
                    ? sessionPayload.impersonatedBy.adminVer
                    : null,
                ]
              );
              admValid = admCheck.rows[0]?.ok === true;
            } catch {
              admValid = false;
            }
            if (!admValid) {
              return { ok: false, reason: 'unauthenticated', tenant };
            }
            const impId =
              sessionPayload.jti ||
              createHash('sha256').update(sessionToken).digest('hex').slice(0, 32);
            let isRevoked = true;
            try {
              const revCheck = await pool.query<{ revoked: boolean }>(
                `SELECT platform.rpc_is_impersonation_revoked($1) AS revoked`,
                [impId]
              );
              isRevoked = revCheck.rows[0]?.revoked !== false;
            } catch {
              isRevoked = true;
            }
            if (isRevoked) {
              return { ok: false, reason: 'unauthenticated', tenant };
            }
          }
          return {
            ok: true,
            ctx: {
              user: { id: s.id, email: s.email },
              tenant,
              staff: s,
              staffProfileId: s.id,
              activePlugins,
              impersonatedBy: sessionPayload.impersonatedBy ?? null,
            },
          };
        }
      }
      return { ok: false, reason: 'unauthenticated', tenant };
    }

    if (
      sessionPayload.kind === 'super_admin' &&
      isAllowedSuperAdminEmail(sessionPayload.email)
    ) {
      let rpcValid = false;
      try {
        const vRes = await pool.query<{ ok: boolean }>(
          `SELECT platform.rpc_verify_super_admin_active($1::uuid, $2::integer) AS ok`,
          [
            sessionPayload.staffId,
            typeof sessionPayload.ver === 'number' ? sessionPayload.ver : -1,
          ]
        );
        rpcValid = vRes.rows[0]?.ok === true;
      } catch {
        rpcValid = false;
      }
      if (!rpcValid) {
        return { ok: false, reason: 'unauthenticated', tenant };
      }

      if (typeof sessionPayload.ver !== 'number') {
        return { ok: false, reason: 'unauthenticated', tenant };
      }

      let adm: {
        id: string;
        full_name: string | null;
        email: string;
        mfa_enabled: boolean;
      } | null = null;
      try {
        const adminRes = await pool.query<{
          res?: {
            ok?: boolean;
            id?: string;
            email?: string;
            full_name?: string | null;
            mfa_enabled?: boolean;
          } | null;
        }>(
          `SELECT platform.rpc_verify_super_admin_session($1::uuid, $2::integer) AS res`,
          [sessionPayload.staffId, sessionPayload.ver]
        );
        const r = adminRes.rows[0]?.res;
        if (r?.ok && r.id && r.email) {
          adm = {
            id: r.id,
            email: r.email,
            full_name: r.full_name ?? null,
            mfa_enabled: Boolean(r.mfa_enabled),
          };
        }
      } catch {
        adm = null;
      }

      if (adm) {
        const mfaRequired = isSuperAdminMfaEnforced() || Boolean(adm.mfa_enabled);
        if (mfaRequired && sessionPayload.aal !== 'aal2') {
          return { ok: false, reason: 'unauthenticated', tenant };
        }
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
      return { ok: false, reason: 'unauthenticated', tenant };
    }

    return { ok: false, reason: 'unauthenticated', tenant };
  }

  // 2. Fallback a sesión nativa de Supabase Auth solo si NO existe cookie HMAC local
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user && user.email) {
      let staffRes = await pool.query(
        `SELECT id, role, full_name, email, custom_permissions, assigned_store_id, accessible_store_ids, token_version FROM "${tenant.db_schema_name}".staff_profiles
         WHERE auth_user_id = $1 AND is_active = true
         LIMIT 1`,
        [user.id]
      );

      // Auto-vincular por email SOLO si el correo en Supabase Auth está confirmado
      if ((staffRes.rowCount || 0) === 0 && Boolean(user.email_confirmed_at)) {
        staffRes = await pool.query(
          `UPDATE "${tenant.db_schema_name}".staff_profiles
           SET auth_user_id = $1, updated_at = now()
           WHERE lower(email) = lower($2) AND auth_user_id IS NULL AND is_active = true
           RETURNING id, role, full_name, email, custom_permissions, assigned_store_id, accessible_store_ids, token_version`,
          [user.id, user.email]
        );
      }

      if ((staffRes.rowCount || 0) > 0) {
        const sRow = staffRes.rows[0];
        if (Number(sRow.token_version ?? 1) > 1) {
          return { ok: false, reason: 'unauthenticated', tenant };
        }
        return {
          ok: true,
          ctx: { user, tenant, staff: sRow, staffProfileId: sRow.id, activePlugins },
        };
      }

      // Acceso supervisor de Super Admin vía RPC SECURITY DEFINER (allowlist, clave rotada, token_version y AAL2)
      if (Boolean(user.email_confirmed_at) && isAllowedSuperAdminEmail(user.email)) {
        const adminRes = await pool.query<{
          res?: {
            ok?: boolean;
            id?: string;
            email?: string;
            full_name?: string | null;
            mfa_enabled?: boolean;
          } | null;
        }>(
          `SELECT platform.rpc_verify_super_admin_session(NULL, 1, $1) AS res`,
          [user.email]
        );
        const adm = adminRes.rows[0]?.res;
        if (adm?.ok && adm.id && adm.email) {
          const mfaRequired = isSuperAdminMfaEnforced() || Boolean(adm.mfa_enabled);
          if (mfaRequired) {
            const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
            if (aalData?.currentLevel !== 'aal2') {
              return { ok: false, reason: 'unauthenticated', tenant };
            }
          }
          return {
            ok: true,
            ctx: {
              user,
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

      return { ok: false, reason: 'unauthenticated', tenant };
    }
  } catch {
    // Sin sesión Supabase
  }

  // 3. Blindaje Ponytail Ultra: Sin sesión válida, denegar acceso sin excepciones en todo entorno
  return { ok: false, reason: 'unauthenticated', tenant };
});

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
    const reqHeaders = await headers();
    const safeNext = sanitizeNextPath(
      reqHeaders.get('x-pathname'),
      '',
      `/t/${normalizedSlug}/`
    );
    const loginParams = new URLSearchParams();
    if (res.reason === 'maintenance') loginParams.set('reason', 'maintenance');
    if (safeNext) loginParams.set('next', safeNext);
    const qs = loginParams.toString();
    redirect(`/t/${normalizedSlug}/login${qs ? `?${qs}` : ''}`);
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
  'ACCOUNTANT',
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

async function fetchDefaultStoreId(schema: string, client?: PoolClient): Promise<string | null> {
  const sql = client
    ? `SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
    : `SELECT id FROM "${schema}".stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`;
  const res = client ? await client.query(sql) : await pool.query(sql);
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
  options: { allowConsolidatedForManagers?: boolean; client?: PoolClient } = {}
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
    const fallbackId = await fetchDefaultStoreId(ctx.tenant.db_schema_name, options.client);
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
  return fetchDefaultStoreId(ctx.tenant.db_schema_name, options.client);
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
  options: { allowConsolidated?: boolean; client?: PoolClient } = { allowConsolidated: true }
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
    const defId =
      ctx.staff.assigned_store_id || (await fetchDefaultStoreId(ctx.tenant.db_schema_name, options.client));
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

  const fallbackId = await fetchDefaultStoreId(ctx.tenant.db_schema_name, options.client);
  if (!fallbackId) {
    throw new TenantAuthError('Personal operativo sin sucursal asignada', 403);
  }
  return { mode: 'SINGLE', storeIds: [fallbackId] };
}

/**
 * Resuelve el `store_id` efectivo dando prioridad al parámetro explícito de la petición y
 * usando como respaldo la cookie global `marketos_admin_store` aislada por tenant y alcance RBAC.
 */
export async function readPersistedAdminStoreId(
  ctx: TenantStaffContext,
  explicitStoreId?: string | null
): Promise<string | null> {
  if (explicitStoreId !== undefined && explicitStoreId !== null && explicitStoreId.trim() !== '') {
    return explicitStoreId.trim();
  }

  let parsed: string | null = null;
  try {
    const cookieStore = await cookies();
    parsed = parseAdminStoreCookie(cookieStore.get(ADMIN_STORE_COOKIE)?.value, ctx.tenant.slug);
  } catch {
    return null;
  }

  if (!parsed) return null;
  if (parsed === 'ALL') return 'ALL';

  const allowedIds = getStaffAllowedStoreIds(ctx);
  if (!isGlobalStoreAccess(ctx, allowedIds) && !allowedIds.includes(parsed)) {
    return null;
  }

  return parsed;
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
 * S-09 / SEC-07: Valida límites de cuota del plan SaaS (`max_staff` / `max_products` / `max_stores`) antes de crear o reactivar registros.
 */
export async function assertTenantPlanQuota(
  client: PoolClient,
  tenantId: string,
  resource: 'staff' | 'products' | 'stores',
  incomingCount = 1
): Promise<void> {
  if (incomingCount <= 0) return;

  const planRes = await client.query(
    `SELECT sp.name AS plan_name, sp.max_staff, sp.max_products, sp.max_stores
     FROM platform.tenants t
     LEFT JOIN platform.subscription_plans sp ON sp.id = t.plan_id
     WHERE t.id = $1
     LIMIT 1`,
    [tenantId]
  );
  const plan = planRes.rows[0];
  if (!plan) return;

  if (resource === 'stores') {
    const maxStores = Number(plan.max_stores ?? 1);
    if (maxStores > 0) {
      const cntRes = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM stores WHERE is_active = true`
      );
      const current = Number(cntRes.rows[0]?.cnt ?? 0);
      if (current + incomingCount > maxStores) {
        throw new TenantAuthError(
          `Límite de sucursales activas alcanzado para tu plan ${plan.plan_name || ''} (${current}/${maxStores}). Actualiza tu suscripción para activar otra sede.`,
          403,
          'QUOTA_EXCEEDED'
        );
      }
    }
    return;
  }

  if (resource === 'staff') {
    const maxStaff = Number(plan.max_staff ?? 0);
    if (maxStaff > 0) {
      const cntRes = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM staff_profiles WHERE is_active = true AND role <> 'ACCOUNTANT'`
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

/**
 * R2-11: Exige alcance global (OWNER, SuperAdmin o MANAGER sin restricción de sucursal).
 */
export function assertGlobalStoreAccess(
  ctx: TenantStaffContext,
  label = 'esta operación'
): void {
  if (!isGlobalStoreAccess(ctx)) {
    throw new TenantAuthError(
      `Tu acceso restringido por sucursal no permite ejecutar ${label}.`,
      403
    );
  }
}

/**
 * R2-11: Valida que una cotización o perfil de vendedor pertenezca al scope de sucursales del actor.
 */
export async function assertQuoteStoreScope(
  client: PoolClient,
  scope: AccessibleStoreScope,
  quote: { sales_rep_id?: string | null; converted_order_id?: string | null }
): Promise<void> {
  if (scope.storeIds === null) return;
  if (quote.converted_order_id) {
    const ordRes = await client.query<{ store_id: string | null }>(
      `SELECT store_id FROM orders WHERE id = $1 LIMIT 1`,
      [quote.converted_order_id]
    );
    const ordStoreId = ordRes.rows[0]?.store_id ?? null;
    if (!ordStoreId || !scope.storeIds.includes(ordStoreId)) {
      throw new TenantAuthError('No tienes acceso a la sucursal de esta cotización.', 403);
    }
    return;
  }
  if (!quote.sales_rep_id) {
    throw new TenantAuthError('No tienes acceso a cotizaciones globales sin vendedor asignado.', 403);
  }
  const repRes = await client.query<{
    assigned_store_id: string | null;
    accessible_store_ids: string[] | null;
  }>(
    `SELECT assigned_store_id, accessible_store_ids FROM staff_profiles WHERE id = $1 LIMIT 1`,
    [quote.sales_rep_id]
  );
  const rep = repRes.rows[0];
  const repStores = new Set<string>();
  if (rep?.assigned_store_id && UUID_REGEX.test(rep.assigned_store_id)) {
    repStores.add(rep.assigned_store_id);
  }
  if (Array.isArray(rep?.accessible_store_ids)) {
    for (const s of rep.accessible_store_ids) {
      if (typeof s === 'string' && UUID_REGEX.test(s)) repStores.add(s);
    }
  }
  const intersects = scope.storeIds.some((id) => repStores.has(id));
  if (!intersects) {
    throw new TenantAuthError('No tienes acceso a cotizaciones de otra sucursal.', 403);
  }
}
