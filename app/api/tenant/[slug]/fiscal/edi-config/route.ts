import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import { assertGlobalStoreAccess, requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { encryptEdiSecret, maskSecret } from '@/lib/fiscal/crypto';
import { dispatchEdiById } from '@/lib/fiscal/edi-dispatcher';
import { assertSafeExternalUrl } from '@/lib/security/safe-fetch';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { writeTenantAuditLog } from '@/lib/payment-methods';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const ediPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('SAVE_CONFIG'),
    provider_code: z.string().trim().min(2).max(64),
    environment: z.enum(['SANDBOX', 'PRODUCTION']).default('SANDBOX'),
    base_url: z.string().trim().url('URL inválida'),
    api_token: z.string().trim().optional().nullable(),
    default_branch_code: z.string().trim().min(1).max(16).default('0001'),
    extra_config: z.record(z.string(), z.unknown()).optional(),
    is_active: z.boolean().default(true),
  }),
  z.object({
    action: z.literal('DISPATCH_NOW'),
    dispatch_id: z.string().uuid(),
  }),
]);

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug);
    if (
      !ctx.isSuperAdmin &&
      !hasPermission(ctx.staff.role, 'settings', ctx.staff.custom_permissions) &&
      !hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions)
    ) {
      throw new TenantAuthError('Sin permisos para consultar configuración EDI.', 403);
    }
    assertGlobalStoreAccess(ctx, 'configuración EDI');

    return await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const cfgRes = await client.query(
        `SELECT id, provider_code, environment, base_url, api_token_masked,
                default_branch_code, extra_config, is_active, updated_at
         FROM edi_provider_configs
         ORDER BY updated_at DESC`
      );
      const queueRes = await client.query(
        `SELECT id, entity_type, entity_id, provider_code, action, status, http_status,
                external_uuid, assigned_control_code, error_code, last_error, attempt_count,
                next_retry_at, certified_at, created_at
         FROM edi_dispatches
         ORDER BY created_at DESC
         LIMIT 40`
      );
      return NextResponse.json({
        success: true,
        configs: cfgRes.rows,
        dispatches: queueRes.rows,
      });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error listando config EDI', {
      defaultStatus: 500,
      logLabel: '[fiscal/edi-config GET]',
    });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug);
    if (
      !ctx.isSuperAdmin &&
      !hasPermission(ctx.staff.role, 'settings', ctx.staff.custom_permissions) &&
      !hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions)
    ) {
      throw new TenantAuthError('Sin permisos para configurar o despachar EDI.', 403);
    }
    assertGlobalStoreAccess(ctx, 'configuración EDI');

    const parsed = ediPostSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Datos inválidos', details: parsed.error.flatten() }, { status: 400 });
    }
    const data = parsed.data;
    const schema = ctx.tenant.db_schema_name;

    if (data.action === 'DISPATCH_NOW') {
      const res = await dispatchEdiById(schema, slug, data.dispatch_id);
      return NextResponse.json({ success: true, result: res });
    }

    await assertSafeExternalUrl(data.base_url);

    return await withTenantDb(schema, ctx.staffProfileId, async (client) => {
      const existingRes = await client.query(
        `SELECT api_token_encrypted, api_token_masked FROM edi_provider_configs WHERE provider_code = $1 AND environment = $2`,
        [data.provider_code, data.environment]
      );
      const plainToken = data.api_token?.trim();
      if (!plainToken && (existingRes.rowCount || 0) === 0) {
        throw new TenantAuthError('El token API del proveedor EDI es obligatorio.', 400);
      }

      const encrypted = plainToken ? encryptEdiSecret(plainToken) : existingRes.rows[0].api_token_encrypted;
      const masked = plainToken ? maskSecret(plainToken) : existingRes.rows[0].api_token_masked;

      const saved = await client.query(
        `INSERT INTO edi_provider_configs (
           provider_code, environment, base_url, api_token_encrypted, api_token_masked,
           default_branch_code, extra_config, is_active
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
         ON CONFLICT ON CONSTRAINT uq_edi_cfg_provider_env DO UPDATE SET
           base_url = EXCLUDED.base_url,
           api_token_encrypted = EXCLUDED.api_token_encrypted,
           api_token_masked = EXCLUDED.api_token_masked,
           default_branch_code = EXCLUDED.default_branch_code,
           extra_config = EXCLUDED.extra_config,
           is_active = EXCLUDED.is_active,
           updated_at = now()
         RETURNING id, provider_code, environment, base_url, api_token_masked, default_branch_code, extra_config, is_active, updated_at`,
        [
          data.provider_code,
          data.environment,
          data.base_url,
          encrypted,
          masked,
          data.default_branch_code,
          JSON.stringify(data.extra_config || {}),
          data.is_active,
        ]
      );

      await writeTenantAuditLog(client, {
        actorId: ctx.staff.id,
        actorName: ctx.staff.full_name,
        actorRole: ctx.staff.role,
        action: 'EDI_CONFIG_SAVED',
        entity: 'edi_provider_config',
        entityId: saved.rows[0].id,
        newData: { provider_code: data.provider_code, environment: data.environment, api_token_masked: masked },
      });

      return NextResponse.json({ success: true, config: saved.rows[0] }, { status: 201 });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error en configuración EDI', {
      defaultStatus: 400,
      logLabel: '[fiscal/edi-config POST]',
    });
  }
}
