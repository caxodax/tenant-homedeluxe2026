import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import {
  assertValidUuid,
  isGlobalStoreAccess,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { writeTenantAuditLog } from '@/lib/payment-methods';
import { invalidateTenantCache } from '@/lib/tenant';
import { DEFAULT_BILLING_POLICY } from '@/lib/fiscal/types';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const seriesMutationSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('UPSERT_SERIES'),
    id: z.string().uuid().optional().nullable(),
    store_id: z.string().uuid().optional().nullable(),
    channel: z.enum(['ALL', 'POS', 'WEB', 'B2B_ADMIN', 'LOGISTICS', 'PURCHASE']),
    document_type: z.enum([
      'DELIVERY_NOTE',
      'INVOICE',
      'CREDIT_NOTE',
      'DEBIT_NOTE',
      'WAYBILL',
      'WITHHOLDING_CERT',
    ]),
    code: z.string().trim().max(24),
    prefix: z.string().trim().max(24).default(''),
    next_number: z.number().int().min(1).default(1),
    padding: z.number().int().min(1).max(16).default(8),
    emission_mode: z.enum(['STANDARD_INTERNAL', 'HARDWARE_FISCAL', 'ELECTRONIC_EDI']).default('STANDARD_INTERNAL'),
    edi_provider_code: z.string().trim().max(64).optional().nullable(),
    auth_resolution_number: z.string().trim().max(120).optional().nullable(),
    auth_range_from: z.number().int().min(1).optional().nullable(),
    auth_range_to: z.number().int().min(1).optional().nullable(),
    auth_expires_at: z.string().trim().optional().nullable(),
    is_contingency: z.boolean().default(false),
    is_default: z.boolean().default(false),
    is_active: z.boolean().default(true),
  }),
  z.object({
    action: z.literal('UPDATE_STORE_FISCAL'),
    store_id: z.string().uuid(),
    fiscal_name: z.string().trim().max(160).optional().nullable(),
    branch_fiscal_code: z.string().trim().min(1).max(16).default('0001'),
    tax_id_type: z.string().trim().max(16).optional().nullable(),
    tax_id_number: z.string().trim().max(40).optional().nullable(),
    tax_regime: z.string().trim().max(40).default('GENERAL'),
    country_code: z.string().trim().max(2).optional().nullable(),
    fiscal_address: z.string().trim().max(300).optional().nullable(),
  }),
  z.object({
    action: z.literal('UPDATE_BILLING_POLICY'),
    pos_default_document: z.enum(['DELIVERY_NOTE', 'INVOICE', 'NONE']),
    pos_allow_cashier_switch: z.boolean().default(true),
    credit_sale_document: z.enum(['DELIVERY_NOTE', 'INVOICE']).default('DELIVERY_NOTE'),
    web_order_auto_document: z.enum(['DELIVERY_NOTE', 'INVOICE', 'NONE']).default('DELIVERY_NOTE'),
  }),
]);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug);
    const canReadFiscal =
      ctx.isSuperAdmin ||
      hasPermission(ctx.staff.role, 'settings', ctx.staff.custom_permissions) ||
      hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions) ||
<<<<<<< ours
=======
      hasPermission(ctx.staff.role, 'reports', ctx.staff.custom_permissions) ||
>>>>>>> theirs
      hasPermission(ctx.staff.role, 'cxc', ctx.staff.custom_permissions) ||
      (hasPermission(ctx.staff.role, 'pos', ctx.staff.custom_permissions) &&
        ctx.staff.role !== 'WAITER');
    if (!canReadFiscal) {
      throw new TenantAuthError('Sin permisos para consultar configuración fiscal.', 403);
    }
    const scope = await resolveAccessibleStoreScope(ctx, request.nextUrl.searchParams.get('storeId'));

    return await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const storeFilter = scope.storeIds ? `AND (ds.store_id IS NULL OR ds.store_id = ANY($1))` : '';
      const storeQueryFilter = scope.storeIds ? `AND s.id = ANY($1)` : '';
      const qParams = scope.storeIds ? [scope.storeIds] : [];

      const seriesRes = await client.query(
        `SELECT ds.*, s.name AS store_name, s.code AS store_code
         FROM document_series ds
         LEFT JOIN stores s ON s.id = ds.store_id
         WHERE 1=1 ${storeFilter}
         ORDER BY ds.document_type ASC, ds.is_default DESC, ds.code ASC`,
        qParams
      );
      const storesRes = await client.query(
        `SELECT id, name, code, address, timezone, fiscal_name, branch_fiscal_code, tax_id_type,
                tax_id_number, tax_regime, country_code, fiscal_address, is_default, is_active
         FROM stores s
         WHERE s.is_active = true ${storeQueryFilter}
         ORDER BY s.is_default DESC, s.name ASC`,
        qParams
      );
      const settingsRes = await client.query(
        `SELECT value->'billing_policy' AS billing_policy FROM settings WHERE key = 'general' LIMIT 1`
      );
<<<<<<< ours
=======

      const canWriteFiscal =
        ctx.isSuperAdmin ||
        hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions) ||
        hasPermission(ctx.staff.role, 'orders', ctx.staff.custom_permissions) ||
        (hasPermission(ctx.staff.role, 'pos', ctx.staff.custom_permissions) &&
          ctx.staff.role !== 'WAITER');
      const canManageSettings =
        ctx.isSuperAdmin ||
        hasPermission(ctx.staff.role, 'settings', ctx.staff.custom_permissions) ||
        hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions);
>>>>>>> theirs

      return NextResponse.json({
        success: true,
        series: seriesRes.rows,
        stores: storesRes.rows,
        billing_policy: { ...DEFAULT_BILLING_POLICY, ...(settingsRes.rows[0]?.billing_policy || {}) },
        can_write_fiscal: canWriteFiscal,
        can_manage_settings: canManageSettings,
        is_local_venezuela: ctx.activePlugins.includes('local_venezuela'),
      });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error listando series', {
      defaultStatus: 500,
      logLabel: '[fiscal/series GET]',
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
      throw new TenantAuthError('Solo Gerencia, Finanzas o Propietario puede configurar series fiscales.', 403);
    }

    const body = await request.json();
    const parsed = seriesMutationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Datos inválidos', details: parsed.error.flatten() }, { status: 400 });
    }

    const data = parsed.data;
    const scope = await resolveAccessibleStoreScope(ctx);
    const isGlobal = isGlobalStoreAccess(ctx);

    return await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      if (data.action === 'UPDATE_BILLING_POLICY') {
        if (
          !isGlobal ||
          (!ctx.isSuperAdmin && !hasPermission(ctx.staff.role, 'settings', ctx.staff.custom_permissions))
        ) {
          throw new TenantAuthError(
            'Solo Propietario o Gerencia con permiso global de Configuración puede cambiar la política fiscal.',
            403
          );
        }
        const policy = {
          pos_default_document: data.pos_default_document,
          pos_allow_cashier_switch: data.pos_allow_cashier_switch,
          credit_sale_document: data.credit_sale_document,
          web_order_auto_document: data.web_order_auto_document,
        };
        await client.query(
          `UPDATE settings
           SET value = COALESCE(value, '{}'::jsonb) || jsonb_build_object('billing_policy', $1::jsonb),
               updated_at = now()
           WHERE key = 'general'`,
          [JSON.stringify(policy)]
        );
        await writeTenantAuditLog(client, {
          actorId: ctx.staff.id,
          actorName: ctx.staff.full_name,
          actorRole: ctx.staff.role,
          action: 'BILLING_POLICY_UPDATED',
          entity: 'settings',
          entityId: ctx.tenant.id,
          newData: policy,
        });
        invalidateTenantCache(slug, 'settings');
        return NextResponse.json({ success: true, billing_policy: policy });
      }

      if (data.action === 'UPDATE_STORE_FISCAL') {
        assertValidUuid(data.store_id, 'store_id');
        assertStoreInScope(scope, data.store_id, 'sucursal');
        const up = await client.query(
          `UPDATE stores
           SET fiscal_name = $1,
               branch_fiscal_code = $2,
               tax_id_type = $3,
               tax_id_number = $4,
               tax_regime = $5,
               country_code = NULLIF(UPPER($6), ''),
               fiscal_address = $7,
               updated_at = now()
           WHERE id = $8
           RETURNING id, name, code, fiscal_name, branch_fiscal_code, tax_id_type, tax_id_number, tax_regime, country_code, fiscal_address`,
          [
            data.fiscal_name || null,
            data.branch_fiscal_code,
            data.tax_id_type || null,
            data.tax_id_number || null,
            data.tax_regime,
            data.country_code || '',
            data.fiscal_address || null,
            data.store_id,
          ]
        );
        if ((up.rowCount || 0) === 0) throw new TenantAuthError('Sucursal no encontrada', 404);
        await writeTenantAuditLog(client, {
          actorId: ctx.staff.id,
          actorName: ctx.staff.full_name,
          actorRole: ctx.staff.role,
          action: 'STORE_FISCAL_UPDATED',
          entity: 'store',
          entityId: data.store_id,
          newData: up.rows[0],
        });
        return NextResponse.json({ success: true, store: up.rows[0] });
      }

      assertStoreInScope(scope, data.store_id, 'series fiscales', { allowNullForGlobalOnly: true });
      if (data.id) {
        const curSer = await client.query<{ id: string; store_id: string | null }>(
          `SELECT id, store_id FROM document_series WHERE id = $1 FOR UPDATE`,
          [data.id]
        );
        if ((curSer.rowCount || 0) === 0) throw new TenantAuthError('Serie no encontrada', 404);
        assertStoreInScope(scope, curSer.rows[0].store_id, 'serie fiscal existente', {
          allowNullForGlobalOnly: true,
        });
      }

      if (data.is_default) {
        await client.query(
          `UPDATE document_series
           SET is_default = false, updated_at = now()
           WHERE COALESCE(store_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($1::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
             AND channel = $2 AND document_type = $3 AND id IS DISTINCT FROM $4`,
          [data.store_id || null, data.channel, data.document_type, data.id || null]
        );
      }

      let row;
      if (data.id) {
        const up = await client.query(
          `UPDATE document_series
           SET store_id = $1, channel = $2, document_type = $3, code = $4, prefix = $5,
               next_number = GREATEST(next_number, $6), padding = $7, emission_mode = $8,
               edi_provider_code = $9, auth_resolution_number = $10, auth_range_from = $11,
               auth_range_to = $12, auth_expires_at = NULLIF($13, '')::date,
               is_contingency = $14, is_default = $15, is_active = $16, updated_at = now()
           WHERE id = $17
           RETURNING *`,
          [
            data.store_id || null,
            data.channel,
            data.document_type,
            data.code,
            data.prefix,
            data.next_number,
            data.padding,
            data.emission_mode,
            data.edi_provider_code || null,
            data.auth_resolution_number || null,
            data.auth_range_from || null,
            data.auth_range_to || null,
            data.auth_expires_at || '',
            data.is_contingency,
            data.is_default,
            data.is_active,
            data.id,
          ]
        );
        if ((up.rowCount || 0) === 0) throw new TenantAuthError('Serie no encontrada', 404);
        row = up.rows[0];
      } else {
        const ins = await client.query(
          `INSERT INTO document_series (
             store_id, channel, document_type, code, prefix, next_number, padding,
             emission_mode, edi_provider_code, auth_resolution_number, auth_range_from,
             auth_range_to, auth_expires_at, is_contingency, is_default, is_active
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NULLIF($13, '')::date, $14, $15, $16
           ) RETURNING *`,
          [
            data.store_id || null,
            data.channel,
            data.document_type,
            data.code,
            data.prefix,
            data.next_number,
            data.padding,
            data.emission_mode,
            data.edi_provider_code || null,
            data.auth_resolution_number || null,
            data.auth_range_from || null,
            data.auth_range_to || null,
            data.auth_expires_at || '',
            data.is_contingency,
            data.is_default,
            data.is_active,
          ]
        );
        row = ins.rows[0];
      }

      await writeTenantAuditLog(client, {
        actorId: ctx.staff.id,
        actorName: ctx.staff.full_name,
        actorRole: ctx.staff.role,
        action: 'DOCUMENT_SERIES_SAVED',
        entity: 'document_series',
        entityId: row.id,
        newData: row,
      });

      return NextResponse.json({ success: true, series: row }, { status: data.id ? 200 : 201 });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error guardando serie', {
      defaultStatus: 400,
      logLabel: '[fiscal/series POST]',
    });
  }
}
