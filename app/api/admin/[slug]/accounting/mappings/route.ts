import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import { requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';

export const dynamic = 'force-dynamic';

const updateMappingsSchema = z.object({
  mappings: z
    .array(
      z.object({
        operation_key: z.string().trim().min(2).max(60),
        account_code: z.string().trim().min(1, 'Código requerido').max(32),
        account_name: z.string().trim().min(2, 'Nombre requerido').max(120),
      })
    )
    .min(1)
    .max(40),
});

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug);
    const allowed =
      ctx.isSuperAdmin ||
      hasPermission(ctx.staff.role, 'reports', ctx.staff.custom_permissions) ||
      hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions) ||
      hasPermission(ctx.staff.role, 'settings', ctx.staff.custom_permissions);
    if (!allowed) {
      throw new TenantAuthError('Sin permisos para consultar el plan de cuentas.', 403);
    }

    const rows = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const res = await client.query(
        `SELECT operation_key, account_code, account_name, account_type, updated_at
         FROM accounting_account_mappings
         ORDER BY account_code ASC, operation_key ASC`
      );
      return res.rows;
    });

    const canEdit =
      ctx.isSuperAdmin ||
      hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions) ||
      hasPermission(ctx.staff.role, 'settings', ctx.staff.custom_permissions);

    return NextResponse.json({ success: true, mappings: rows, can_edit: canEdit });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error consultando mapeo contable', {
      defaultStatus: 500,
      logLabel: '[accounting/mappings GET]',
    });
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug);
    const canEdit =
      ctx.isSuperAdmin ||
      hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions) ||
      hasPermission(ctx.staff.role, 'settings', ctx.staff.custom_permissions);
    if (!canEdit) {
      throw new TenantAuthError('Solo Finanzas o Configuración puede editar el plan de cuentas.', 403);
    }

    const parsed = updateMappingsSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }

    const updated = await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      for (const m of parsed.data.mappings) {
        await client.query(
          `UPDATE accounting_account_mappings
           SET account_code = $1, account_name = $2, updated_at = now()
           WHERE operation_key = $3`,
          [m.account_code, m.account_name, m.operation_key]
        );
      }
      const res = await client.query(
        `SELECT operation_key, account_code, account_name, account_type, updated_at
         FROM accounting_account_mappings
         ORDER BY account_code ASC, operation_key ASC`
      );
      return res.rows;
    });

    return NextResponse.json({ success: true, mappings: updated });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error actualizando mapeo contable', {
      defaultStatus: 500,
      logLabel: '[accounting/mappings PUT]',
    });
  }
}
