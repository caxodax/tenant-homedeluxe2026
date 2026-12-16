import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertQuoteStoreScope,
  readPersistedAdminStoreId,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
} from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const saveRepProfileSchema = z.object({
  staff_id: z.string().uuid('ID de vendedor requerido'),
  zone_or_route: z.string().trim().optional().nullable(),
  monthly_target_primary: z.number().min(0).default(0),
  default_commission_percent: z.number().min(0).max(100).default(0),
  commission_notes: z.string().trim().optional().nullable(),
  can_create_quotes: z.boolean().default(true),
  can_convert_to_order: z.boolean().default(true),
  can_edit_own_quotes: z.boolean().default(true),
  can_edit_others_quotes: z.boolean().default(false),
  can_view_all_reports: z.boolean().default(false),
  can_adjust_prices: z.boolean().default(false),
  max_discount_pct: z.number().min(0).max(100).default(0),
  is_active: z.boolean().default(true),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'staff', 'sales_team');
    const { tenant } = ctx;
    const { searchParams } = new URL(request.url);
    const requestedStoreId = await readPersistedAdminStoreId(ctx, searchParams.get('store_id'));
    const scope = await resolveAccessibleStoreScope(ctx, requestedStoreId);
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(500, Math.max(1, parseInt(searchParams.get('limit') || '200', 10) || 200));
    const offset = (page - 1) * limit;

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const baseParams: unknown[] = [];
      const storeFilter =
        scope.storeIds !== null
          ? (() => {
              baseParams.push(scope.storeIds);
              return `AND (sp.assigned_store_id = ANY($1::uuid[]) OR COALESCE(sp.accessible_store_ids, '{}'::uuid[]) && $1::uuid[])`;
            })()
          : '';
      const limitIdx = baseParams.length + 1;
      const offsetIdx = baseParams.length + 2;
      const res = await client.query(`
        SELECT 
          sp.id,
          sp.email,
          sp.full_name,
          sp.phone,
          sp.role,
          sp.is_active AS staff_is_active,
          sp.created_at AS staff_created_at,
          srp.zone_or_route,
          srp.monthly_target_primary,
          srp.default_commission_percent,
          srp.commission_notes,
          COALESCE(srp.can_create_quotes, true) AS can_create_quotes,
          COALESCE(srp.can_convert_to_order, true) AS can_convert_to_order,
          COALESCE(srp.can_edit_own_quotes, true) AS can_edit_own_quotes,
          COALESCE(srp.can_edit_others_quotes, false) AS can_edit_others_quotes,
          COALESCE(srp.can_view_all_reports, false) AS can_view_all_reports,
          COALESCE(srp.can_adjust_prices, false) AS can_adjust_prices,
          COALESCE(srp.max_discount_pct, 0.00) AS max_discount_pct,
          COALESCE(srp.is_active, true) AS rep_is_active,
          COUNT(*) OVER()::int AS _total_count
        FROM ${tenant.db_schema_name}.staff_profiles sp
        LEFT JOIN ${tenant.db_schema_name}.sales_rep_profiles srp ON srp.staff_id = sp.id
        WHERE sp.role = 'SALES_REP' ${storeFilter}
        ORDER BY sp.full_name ASC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}
      `, [...baseParams, limit, offset]);
      let total = Number(res.rows[0]?._total_count ?? 0);
      if (page > 1 && res.rows.length === 0) {
        const cnt = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total
           FROM ${tenant.db_schema_name}.staff_profiles sp
           WHERE sp.role = 'SALES_REP' ${storeFilter}`,
          baseParams
        );
        total = Number(cnt.rows[0]?.total ?? 0);
      }
      const reps = res.rows.map(({ _total_count: _ignored, ...rest }) => rest);

      return NextResponse.json({
        reps,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error al obtener vendedores', {
      defaultStatus: 500,
      logLabel: '[sales/reps GET]',
    });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'staff', 'sales_team');
    const { tenant, staff, staffProfileId } = ctx;
    const scope = await resolveAccessibleStoreScope(ctx);
    const json = await request.json();
    const data = saveRepProfileSchema.parse(json);

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      await assertQuoteStoreScope(client, scope, { sales_rep_id: data.staff_id });
      await client.query(`
        INSERT INTO ${tenant.db_schema_name}.sales_rep_profiles (
          staff_id, zone_or_route, monthly_target_primary, default_commission_percent,
          commission_notes, can_create_quotes, can_convert_to_order, can_edit_own_quotes,
          can_edit_others_quotes, can_view_all_reports, can_adjust_prices, max_discount_pct,
          is_active, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now()
        )
        ON CONFLICT (staff_id) DO UPDATE SET
          zone_or_route = EXCLUDED.zone_or_route,
          monthly_target_primary = EXCLUDED.monthly_target_primary,
          default_commission_percent = EXCLUDED.default_commission_percent,
          commission_notes = EXCLUDED.commission_notes,
          can_create_quotes = EXCLUDED.can_create_quotes,
          can_convert_to_order = EXCLUDED.can_convert_to_order,
          can_edit_own_quotes = EXCLUDED.can_edit_own_quotes,
          can_edit_others_quotes = EXCLUDED.can_edit_others_quotes,
          can_view_all_reports = EXCLUDED.can_view_all_reports,
          can_adjust_prices = EXCLUDED.can_adjust_prices,
          max_discount_pct = EXCLUDED.max_discount_pct,
          is_active = EXCLUDED.is_active,
          updated_at = now()
      `, [
        data.staff_id,
        data.zone_or_route || null,
        data.monthly_target_primary,
        data.default_commission_percent,
        data.commission_notes || null,
        data.can_create_quotes,
        data.can_convert_to_order,
        data.can_edit_own_quotes,
        data.can_edit_others_quotes,
        data.can_view_all_reports,
        data.can_adjust_prices,
        data.max_discount_pct,
        data.is_active,
      ]);

      // Auditoría (DB-08: actor_id nullable cuando opera Super Admin, preservando actor_name)
      await client.query(`
        INSERT INTO ${tenant.db_schema_name}.audit_logs (actor_id, actor_name, actor_role, action, entity, entity_id, new_data)
        VALUES ($1, $2, $3, 'SALES_REP_PROFILE_UPDATE', 'sales_rep_profiles', $4, $5)
      `, [staffProfileId, staff.full_name, staff.role, data.staff_id, JSON.stringify(data)]);

      return NextResponse.json({ success: true });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error al guardar perfil de vendedor', {
      defaultStatus: 400,
      logLabel: '[sales/reps POST]',
    });
  }
}
