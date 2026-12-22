import { NextRequest, NextResponse } from 'next/server';
import { pool, withTenantDb } from '@/lib/db';
import {
  assertTenantPlanQuota,
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  requireTenantStaffApi,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { hashPassword } from '@/lib/auth/session';
import { ALL_TENANT_PERMISSIONS, STAFF_ROLES } from '@/lib/auth/rbac';
import { assertStaffMutationAllowed } from '@/lib/security/rbac-policy';
import { writeTenantAuditLog } from '@/lib/payment-methods';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const createStaffSchema = z.object({
  full_name: z.string().trim().min(2, 'Nombre requerido').max(120),
  email: z.string().trim().email('Correo electrónico inválido').toLowerCase(),
  phone: z.string().trim().max(30).optional().nullable(),
<<<<<<< ours
  role: z.enum(['OWNER', 'MANAGER', 'CASHIER', 'INVENTORY', 'DELIVERY', 'WAITER', 'KITCHEN', 'SALES_REP', 'SPECIALIST']),
=======
  role: z.enum(['OWNER', 'MANAGER', 'CASHIER', 'INVENTORY', 'DELIVERY', 'WAITER', 'KITCHEN', 'SALES_REP', 'SPECIALIST', 'ACCOUNTANT']),
>>>>>>> theirs
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(100),
  custom_permissions: z.array(z.enum(ALL_TENANT_PERMISSIONS)).optional().nullable(),
  assigned_store_id: z.string().uuid().optional().nullable(),
  accessible_store_ids: z.array(z.string().uuid('ID de sucursal inválido')).optional().nullable(),
});

const updateStaffSchema = z.object({
  id: z.string().uuid('ID de usuario inválido'),
  full_name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).optional().nullable(),
  role: z.enum(['OWNER', 'MANAGER', 'CASHIER', 'INVENTORY', 'DELIVERY', 'WAITER', 'KITCHEN', 'SALES_REP', 'SPECIALIST', 'ACCOUNTANT']).optional(),
  is_active: z.boolean().optional(),
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(100).optional(),
  custom_permissions: z.array(z.enum(ALL_TENANT_PERMISSIONS)).optional().nullable(),
  assigned_store_id: z.string().uuid().optional().nullable(),
  accessible_store_ids: z.array(z.string().uuid('ID de sucursal inválido')).optional().nullable(),
});

async function assertTenantStoresExist(
  client: import('pg').PoolClient,
  storeIds: Array<string | null | undefined>
): Promise<void> {
  const uniqueIds = Array.from(new Set(storeIds.filter((v): v is string => Boolean(v))));
  if (uniqueIds.length === 0) return;
  const res = await client.query(`SELECT id FROM stores WHERE id = ANY($1::uuid[])`, [uniqueIds]);
  if ((res.rowCount || 0) !== uniqueIds.length) {
    throw new TenantAuthError('Una o más sucursales no existen en este comercio', 400);
  }
}

function handleAuthOrError(err: unknown) {
  return safeApiErrorResponse(err, 'Error interno del servidor', {
    defaultStatus: 400,
    logLabel: '[admin/staff]',
  });
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'staff');
    const { tenant } = ctx;
    const allowedIds = getStaffAllowedStoreIds(ctx);
    const isGlobal = isGlobalStoreAccess(ctx, allowedIds);

    const pluginsRes = await pool.query(
      `SELECT plugin_id FROM platform.tenant_plugins WHERE tenant_id = $1 AND is_active = true`,
      [tenant.id]
    );
    const activePlugins = pluginsRes.rows.map((r: { plugin_id: string }) => r.plugin_id);

    const { staffList, stores } = await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const staffFilter = !isGlobal
        ? `WHERE (sp.assigned_store_id = ANY($1::uuid[]) OR COALESCE(sp.accessible_store_ids, '{}'::uuid[]) && $1::uuid[])`
        : '';
      const storeFilter = !isGlobal ? `AND id = ANY($1::uuid[])` : '';
      const qParams = !isGlobal ? [allowedIds] : [];
      const res = await client.query(`
        SELECT sp.id, sp.email, sp.full_name, sp.phone, sp.role, sp.is_active, sp.custom_permissions,
               sp.assigned_store_id, sp.accessible_store_ids, s.name AS assigned_store_name,
               (sp.auth_user_id IS NOT NULL) AS has_supabase_link,
               (sp.password_hash IS NOT NULL) AS has_password,
               sp.created_at, sp.updated_at
        FROM staff_profiles sp
        LEFT JOIN stores s ON s.id = sp.assigned_store_id
        ${staffFilter}
        ORDER BY
          CASE sp.role
            WHEN 'OWNER' THEN 1
            WHEN 'MANAGER' THEN 2
            WHEN 'CASHIER' THEN 3
            WHEN 'INVENTORY' THEN 4
            ELSE 5
          END,
          sp.created_at ASC
      `, qParams);
      const storesRes = await client.query(
        `SELECT id, name, code, store_type, is_default FROM stores WHERE is_active = true ${storeFilter} ORDER BY is_default DESC, name ASC`,
        qParams
      );
      return { staffList: res.rows, stores: storesRes.rows };
    });

    return NextResponse.json({ 
      staff: staffList, 
      stores,
      roles: STAFF_ROLES, 
      active_plugins: activePlugins 
    });
  } catch (err) {
    return handleAuthOrError(err);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'staff');
    const { tenant, staff: actor } = ctx;

    const body = await request.json();
    const parsed = createStaffSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const actorAllowedIds = getStaffAllowedStoreIds(ctx);
    const actorIsGlobal = isGlobalStoreAccess(ctx, actorAllowedIds);
    const passwordHash = await hashPassword(d.password);

    const created = await withTenantDb(tenant.db_schema_name, actor.id, async (client) => {
      const normalizedAccessible =
        Array.isArray(d.accessible_store_ids) && d.accessible_store_ids.length > 0
          ? Array.from(new Set(d.accessible_store_ids))
          : null;

      let assignedStoreId = d.assigned_store_id || null;
      if (!assignedStoreId && !['OWNER', 'MANAGER', 'ACCOUNTANT'].includes(d.role)) {
        if (normalizedAccessible && normalizedAccessible.length > 0) {
          assignedStoreId = normalizedAccessible[0];
        } else if (!actorIsGlobal) {
          assignedStoreId = actor.assigned_store_id || actorAllowedIds[0] || null;
        } else {
          const defStore = await client.query(`SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`);
          assignedStoreId = defStore.rows[0]?.id || null;
        }
      }

      assertStaffMutationAllowed(
        { role: actor.role, isSuperAdmin: ctx.isSuperAdmin },
        null,
        d.role,
        {
          actorCustomPermissions: actor.custom_permissions,
          actorIsGlobalStore: actorIsGlobal,
          actorAllowedStoreIds: actorAllowedIds,
          nextCustomPermissions: d.custom_permissions ?? null,
          nextAssignedStoreId: assignedStoreId,
          nextAccessibleStoreIds: normalizedAccessible,
        }
      );

<<<<<<< ours
      await assertTenantPlanQuota(client, tenant.id, 'staff', 1);
=======
      if (d.role !== 'ACCOUNTANT') {
        await assertTenantPlanQuota(client, tenant.id, 'staff', 1);
      }
>>>>>>> theirs

      const exists = await client.query(
        `SELECT id FROM staff_profiles WHERE lower(email) = lower($1) LIMIT 1`,
        [d.email]
      );
      if ((exists.rowCount || 0) > 0) {
        throw new TenantAuthError(`Ya existe un miembro del equipo con el correo ${d.email}`, 409);
      }

      await assertTenantStoresExist(client, [assignedStoreId, ...(normalizedAccessible || [])]);

      const ins = await client.query(
        `INSERT INTO staff_profiles (email, full_name, phone, role, password_hash, is_active, custom_permissions, assigned_store_id, accessible_store_ids)
         VALUES ($1, $2, $3, $4, $5, true, $6, $7, $8::uuid[])
         RETURNING id, email, full_name, phone, role, is_active, custom_permissions, assigned_store_id, accessible_store_ids, created_at`,
        [d.email, d.full_name, d.phone || null, d.role, passwordHash, d.custom_permissions || null, assignedStoreId, normalizedAccessible]
      );

      if (d.role === 'SALES_REP') {
        try {
          await client.query('SAVEPOINT sp_sales_rep_create');
          await client.query(`
            INSERT INTO sales_rep_profiles (staff_id, zone_or_route, monthly_target_primary, default_commission_percent)
            VALUES ($1, 'General', 0.00, 0.00)
            ON CONFLICT (staff_id) DO NOTHING
          `, [ins.rows[0].id]);
          await client.query('RELEASE SAVEPOINT sp_sales_rep_create');
        } catch (_) {
          await client.query('ROLLBACK TO SAVEPOINT sp_sales_rep_create').catch(() => {});
        }
      }

      await writeTenantAuditLog(client, {
        actorId: actor.id,
        actorName: actor.full_name,
        actorRole: actor.role,
        action: 'STAFF_CREATED',
        entity: 'staff',
        entityId: ins.rows[0].id,
        newData: { email: d.email, full_name: d.full_name, role: d.role, assigned_store_id: assignedStoreId, accessible_store_ids: normalizedAccessible },
      });

      const cntRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM staff_profiles WHERE is_active = true AND role <> 'ACCOUNTANT'`
      );
      return { member: ins.rows[0], activeCount: Number(cntRes.rows[0]?.cnt ?? 0) };
    });

    await pool.query(
      `SELECT platform.rpc_tenant_sync_platform_state($1, $2)`,
      [tenant.db_schema_name, created.activeCount]
    );

    return NextResponse.json({ success: true, member: created.member }, { status: 201 });
  } catch (err) {
    return handleAuthOrError(err);
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'staff');
    const { tenant, staff: actor } = ctx;

    const body = await request.json();
    const parsed = updateStaffSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const actorAllowedIds = getStaffAllowedStoreIds(ctx);
    const actorIsGlobal = isGlobalStoreAccess(ctx, actorAllowedIds);
    const newPasswordHash = d.password ? await hashPassword(d.password) : null;

    const updated = await withTenantDb(tenant.db_schema_name, actor.id, async (client) => {
      const curRes = await client.query(
        `SELECT id, email, full_name, phone, role, is_active, custom_permissions, assigned_store_id, accessible_store_ids
         FROM staff_profiles WHERE id = $1 LIMIT 1 FOR UPDATE`,
        [d.id]
      );
      if ((curRes.rowCount || 0) === 0) {
        throw new TenantAuthError('Miembro de staff no encontrado', 404);
      }
      const prev = curRes.rows[0];

      const hasAccessibleUpdate = d.accessible_store_ids !== undefined;
      const normalizedAccessible =
        hasAccessibleUpdate && Array.isArray(d.accessible_store_ids) && d.accessible_store_ids.length > 0
          ? Array.from(new Set(d.accessible_store_ids))
          : null;

      const nextRole = d.role ?? prev.role;
      const nextCustomPermissions =
        d.custom_permissions !== undefined
          ? (d.custom_permissions ?? null)
          : (prev.custom_permissions as string[] | null);
      const nextAssignedStoreId =
        d.assigned_store_id !== undefined
          ? (d.assigned_store_id ?? null)
          : (prev.assigned_store_id as string | null);
      const nextAccessibleStoreIds = hasAccessibleUpdate
        ? normalizedAccessible
        : (prev.accessible_store_ids as string[] | null);

      assertStaffMutationAllowed(
        { role: actor.role, isSuperAdmin: ctx.isSuperAdmin },
        prev.role,
        nextRole,
        {
          isSelf: d.id === actor.id,
          hasRoleChange: d.role !== undefined && d.role !== prev.role,
          hasCustomPermissionsUpdate: d.custom_permissions !== undefined,
          hasAssignedStoreUpdate: d.assigned_store_id !== undefined,
          hasAccessibleStoresUpdate: hasAccessibleUpdate,
          actorCustomPermissions: actor.custom_permissions,
          actorIsGlobalStore: actorIsGlobal,
          actorAllowedStoreIds: actorAllowedIds,
          targetPrevAssignedStoreId: prev.assigned_store_id as string | null,
          targetPrevAccessibleStoreIds: prev.accessible_store_ids as string[] | null,
          nextCustomPermissions,
          nextAssignedStoreId,
          nextAccessibleStoreIds,
        }
      );

      // Impedir dejar el comercio sin ningún OWNER activo
      const nextActive = d.is_active ?? prev.is_active;
      if (!prev.is_active && nextActive && nextRole !== 'ACCOUNTANT') {
        await assertTenantPlanQuota(client, tenant.id, 'staff', 1);
      }
      if (prev.role === 'OWNER' && (nextRole !== 'OWNER' || !nextActive)) {
        const ownersRes = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM staff_profiles WHERE role = 'OWNER' AND is_active = true AND id != $1`,
          [d.id]
        );
        if ((ownersRes.rows[0]?.cnt || 0) === 0) {
          throw new TenantAuthError(
            'Debe permanecer al menos un Propietario (OWNER) activo en el comercio.',
            400
          );
        }
      }

      await assertTenantStoresExist(client, [d.assigned_store_id, ...(normalizedAccessible || [])]);

      const upd = await client.query(
        `UPDATE staff_profiles
         SET full_name = COALESCE($1, full_name),
             phone = COALESCE($2, phone),
             role = COALESCE($3, role),
             is_active = COALESCE($4, is_active),
             password_hash = COALESCE($5, password_hash),
             token_version = CASE WHEN ($5::text IS NOT NULL OR $4::boolean IS FALSE) THEN token_version + 1 ELSE token_version END,
             custom_permissions = CASE WHEN $6::boolean THEN $7 ELSE custom_permissions END,
             assigned_store_id = CASE WHEN $8::boolean THEN $9 ELSE assigned_store_id END,
             accessible_store_ids = CASE WHEN $10::boolean THEN $11::uuid[] ELSE accessible_store_ids END,
             updated_at = now()
         WHERE id = $12
         RETURNING id, email, full_name, phone, role, is_active, custom_permissions, assigned_store_id, accessible_store_ids, created_at, updated_at`,
        [
          d.full_name ?? null,
          d.phone !== undefined ? d.phone : null,
          d.role ?? null,
          d.is_active !== undefined ? d.is_active : null,
          newPasswordHash,
          d.custom_permissions !== undefined,
          d.custom_permissions ?? null,
          d.assigned_store_id !== undefined,
          d.assigned_store_id ?? null,
          hasAccessibleUpdate,
          normalizedAccessible,
          d.id,
        ]
      );

      if (upd.rows[0].role === 'SALES_REP') {
        try {
          await client.query('SAVEPOINT sp_sales_rep_upd');
          await client.query(`
            INSERT INTO sales_rep_profiles (staff_id, zone_or_route, monthly_target_primary, default_commission_percent)
            VALUES ($1, 'General', 0.00, 0.00)
            ON CONFLICT (staff_id) DO NOTHING
          `, [d.id]);
          await client.query('RELEASE SAVEPOINT sp_sales_rep_upd');
        } catch (_) {
          await client.query('ROLLBACK TO SAVEPOINT sp_sales_rep_upd').catch(() => {});
        }
      }

      await writeTenantAuditLog(client, {
        actorId: actor.id,
        actorName: actor.full_name,
        actorRole: actor.role,
        action: 'STAFF_UPDATED',
        entity: 'staff',
        entityId: d.id,
        oldData: { role: prev.role, is_active: prev.is_active, full_name: prev.full_name },
        newData: {
          role: upd.rows[0].role,
          is_active: upd.rows[0].is_active,
          full_name: upd.rows[0].full_name,
          assigned_store_id: upd.rows[0].assigned_store_id,
          accessible_store_ids: upd.rows[0].accessible_store_ids,
          password_reset: Boolean(newPasswordHash),
        },
      });

      let activeCount: number | null = null;
      if (prev.is_active !== upd.rows[0].is_active || prev.role !== upd.rows[0].role) {
        const cntRes = await client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM staff_profiles WHERE is_active = true AND role <> 'ACCOUNTANT'`
        );
        activeCount = Number(cntRes.rows[0]?.cnt ?? 0);
      }

      return { member: upd.rows[0], activeCount };
    });

    if (updated.activeCount !== null) {
      await pool.query(
        `SELECT platform.rpc_tenant_sync_platform_state($1, $2)`,
        [tenant.db_schema_name, updated.activeCount]
      );
    }

    return NextResponse.json({ success: true, member: updated.member });
  } catch (err) {
    return handleAuthOrError(err);
  }
}
