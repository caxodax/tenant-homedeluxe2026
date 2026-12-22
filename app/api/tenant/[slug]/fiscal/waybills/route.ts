import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { writeTenantAuditLog } from '@/lib/payment-methods';
import { tryAutoDispatchEntity } from '@/lib/fiscal/edi-dispatcher';
import { scheduleAfterResponse } from '@/lib/realtime/server-broadcast';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const issueWaybillSchema = z.object({
  idempotency_key: z.string().uuid().optional(),
  transfer_reason: z.enum(['SALE', 'INTER_BRANCH_TRANSFER', 'CONSIGNMENT', 'PURCHASE_RETURN', 'OTHER']).optional(),
  service_description: z.string().trim().max(240).optional().nullable(),
  merchandise_type: z.string().trim().max(120).optional().nullable(),
  merchandise_origin: z.enum(['DOMESTIC', 'IMPORTED']).optional(),
  order_id: z.string().uuid().optional().nullable(),
  stock_transfer_id: z.string().uuid().optional().nullable(),
  document_id: z.string().uuid().optional().nullable(),
  origin_store_id: z.string().uuid().optional().nullable(),
  destination_store_id: z.string().uuid().optional().nullable(),
  origin_address: z.string().trim().max(300).optional(),
  destination_address: z.string().trim().max(300).optional(),
  recipient_name: z.string().trim().max(180).optional(),
  recipient_tax_id_type: z.string().trim().max(16).optional().nullable(),
  recipient_tax_id_number: z.string().trim().max(40).optional().nullable(),
  recipient_phone: z.string().trim().max(40).optional().nullable(),
  recipient_email: z.string().trim().max(120).optional().nullable(),
  carrier_mode: z.enum(['OWN_FLEET', 'EXTERNAL_CARRIER', 'CUSTOMER_PICKUP']).optional(),
  carrier_name: z.string().trim().max(160).optional().nullable(),
  carrier_tax_id_type: z.string().trim().max(16).optional().nullable(),
  carrier_tax_id_number: z.string().trim().max(40).optional().nullable(),
  carrier_fiscal_address: z.string().trim().max(300).optional().nullable(),
  driver_name: z.string().trim().min(2).max(160),
  driver_id_type: z.string().trim().max(16).optional().nullable(),
  driver_id_number: z.string().trim().max(40).optional().nullable(),
  driver_license_category: z.string().trim().max(40).optional().nullable(),
  driver_phone: z.string().trim().max(40).optional().nullable(),
  vehicle_type: z.string().trim().max(80).optional().nullable(),
  vehicle_unit_number: z.string().trim().max(40).optional().nullable(),
  vehicle_plate: z.string().trim().min(2).max(32),
  packages_count: z.number().min(1).optional(),
  gross_weight_or_volume: z.number().min(0).optional(),
  weight_unit: z.enum(['KG', 'M3', 'UNIT']).optional(),
  lines: z
    .array(
      z.object({
        product_id: z.string().uuid().optional().nullable(),
        description: z.string().trim().min(1).max(300),
        quantity: z.number().positive(),
        unit_label: z.string().trim().max(24).optional(),
        weight_kg: z.number().min(0).optional(),
        unit_price_primary: z.number().min(0).default(0),
        tax_rate_percent: z.number().min(0).max(100).optional(),
        tax_category: z.enum(['STANDARD', 'REDUCED', 'ADDITIONAL', 'EXEMPT', 'ZERO_RATED', 'SURCHARGE']).optional(),
      })
    )
    .optional(),
});

const patchWaybillSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['IN_TRANSIT', 'DELIVERED', 'VOIDED']),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug);
    if (
      !ctx.isSuperAdmin &&
      !hasPermission(ctx.staff.role, 'orders', ctx.staff.custom_permissions) &&
      !hasPermission(ctx.staff.role, 'inventory', ctx.staff.custom_permissions) &&
      !hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions) &&
      !hasPermission(ctx.staff.role, 'reports', ctx.staff.custom_permissions)
    ) {
      throw new TenantAuthError('Sin permisos para consultar guías de despacho.', 403);
    }

    const sp = request.nextUrl.searchParams;
    const scope = await resolveAccessibleStoreScope(ctx, sp.get('storeId'));
    const schema = ctx.tenant.db_schema_name;
    const detailId = sp.get('id');

    return await withTenantDb(schema, null, async (client) => {
      if (detailId) {
        assertValidUuid(detailId, 'waybill_id');
        const wbRes = await client.query(
          `SELECT w.*, os.name AS origin_store_name, os.fiscal_name AS emitter_fiscal_name,
                  os.tax_id_type AS emitter_tax_id_type, os.tax_id_number AS emitter_tax_id_number,
                  os.timezone AS store_timezone, ds.name AS destination_store_name
           FROM dispatch_waybills w
           JOIN stores os ON os.id = w.origin_store_id
           LEFT JOIN stores ds ON ds.id = w.destination_store_id
           WHERE w.id = $1 LIMIT 1`,
          [detailId]
        );
        const waybill = wbRes.rows[0];
        if (!waybill) return NextResponse.json({ error: 'Guía no encontrada' }, { status: 404 });
        if (
          scope.storeIds &&
          !scope.storeIds.includes(waybill.origin_store_id) &&
          !(waybill.destination_store_id && scope.storeIds.includes(waybill.destination_store_id))
        ) {
          return NextResponse.json({ error: 'No autorizado para esta sucursal' }, { status: 403 });
        }
        const linesRes = await client.query(`SELECT * FROM dispatch_waybill_lines WHERE waybill_id = $1`, [detailId]);
        return NextResponse.json({ success: true, waybill, lines: linesRes.rows });
      }

      const conds: string[] = ['1=1'];
      const vals: unknown[] = [];
      let i = 1;
      if (scope.storeIds) {
        conds.push(`(w.origin_store_id = ANY($${i}::uuid[]) OR w.destination_store_id = ANY($${i}::uuid[]))`);
        vals.push(scope.storeIds);
        i++;
      }

      const res = await client.query(
        `SELECT w.id, w.waybill_number, w.control_code, w.transfer_reason, w.order_id, w.stock_transfer_id,
                w.origin_store_id, os.name AS origin_store_name, w.destination_store_id, ds.name AS destination_store_name,
                w.recipient_name, w.driver_name, w.vehicle_plate, w.packages_count, w.gross_weight_or_volume,
                w.weight_unit, w.currency, w.total_primary, w.total_secondary, w.status, w.edi_status, w.departure_at, w.created_at
         FROM dispatch_waybills w
         JOIN stores os ON os.id = w.origin_store_id
         LEFT JOIN stores ds ON ds.id = w.destination_store_id
         WHERE ${conds.join(' AND ')}
         ORDER BY w.created_at DESC
         LIMIT 50`,
        vals
      );
      return NextResponse.json({ success: true, waybills: res.rows });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error listando guías', {
      defaultStatus: 500,
      logLabel: '[fiscal/waybills GET]',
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
      !hasPermission(ctx.staff.role, 'inventory', ctx.staff.custom_permissions) &&
      !hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions)
    ) {
      throw new TenantAuthError('Sin permisos para emitir guías de despacho.', 403);
    }

    const parsed = issueWaybillSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Datos inválidos', details: parsed.error.flatten() }, { status: 400 });
    }
    const schema = ctx.tenant.db_schema_name;
    const data = parsed.data;
    const scope = await resolveAccessibleStoreScope(ctx);
    data.origin_store_id = await resolveOperationalStoreId(ctx, data.origin_store_id);
    assertStoreInScope(scope, data.origin_store_id, 'sucursal origen', { allowNullForGlobalOnly: true });

    const out = await withTenantDb(schema, ctx.staffProfileId, async (client) => {
      if (data.order_id) {
        const ordRes = await client.query<{ store_id: string }>(`SELECT store_id FROM orders WHERE id = $1 LIMIT 1`, [
          data.order_id,
        ]);
        if ((ordRes.rowCount || 0) === 0) throw new TenantAuthError('Pedido asociado no encontrado.', 404);
        assertStoreInScope(scope, ordRes.rows[0].store_id, 'pedido', { allowNullForGlobalOnly: true });
      }
      if (data.stock_transfer_id) {
        const trRes = await client.query<{ origin_store_id: string }>(
          `SELECT origin_store_id FROM stock_transfers WHERE id = $1 LIMIT 1`,
          [data.stock_transfer_id]
        );
        if ((trRes.rowCount || 0) === 0) throw new TenantAuthError('Traslado asociado no encontrado.', 404);
        assertStoreInScope(scope, trRes.rows[0].origin_store_id, 'traslado', { allowNullForGlobalOnly: true });
      }
      if (data.document_id) {
        const docRes = await client.query<{ store_id: string }>(
          `SELECT store_id FROM commercial_documents WHERE id = $1 LIMIT 1`,
          [data.document_id]
        );
        if ((docRes.rowCount || 0) === 0) throw new TenantAuthError('Documento fiscal asociado no encontrado.', 404);
        assertStoreInScope(scope, docRes.rows[0].store_id, 'documento fiscal', { allowNullForGlobalOnly: true });
      }

      const res = await client.query(`SELECT platform.rpc_core_issue_waybill($1, $2::jsonb, $3) AS res`, [
        schema,
        JSON.stringify(data),
        ctx.staffProfileId,
      ]);
      const payload = res.rows[0].res;
      await writeTenantAuditLog(client, {
        actorId: ctx.staff.id,
        actorName: ctx.staff.full_name,
        actorRole: ctx.staff.role,
        action: 'WAYBILL_ISSUED',
        entity: 'dispatch_waybill',
        entityId: payload.waybill.id,
        newData: { waybill_number: payload.waybill.waybill_number, vehicle_plate: payload.waybill.vehicle_plate },
      });
      return payload;
    });

    if (out?.waybill?.id && out.waybill.edi_status === 'PENDING_SEND') {
      const waybillId = out.waybill.id;
      scheduleAfterResponse(() =>
        tryAutoDispatchEntity(schema, slug, 'WAYBILL', waybillId).catch((err) => {
          console.error('[fiscal/waybills after EDI dispatch]', err);
          return null;
        })
      );
    }

    return NextResponse.json(out, { status: 201 });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error emitiendo guía', {
      defaultStatus: 400,
      logLabel: '[fiscal/waybills POST]',
    });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug);
    if (
      !ctx.isSuperAdmin &&
      !hasPermission(ctx.staff.role, 'inventory', ctx.staff.custom_permissions) &&
      !hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions)
    ) {
      throw new TenantAuthError('Sin permisos para actualizar guías de despacho.', 403);
    }

    const parsed = patchWaybillSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 });
    }
    if (
      parsed.data.status === 'VOIDED' &&
      !ctx.isSuperAdmin &&
      !hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions)
    ) {
      throw new TenantAuthError('Solo Finanzas o Gerencia puede anular guías de despacho.', 403);
    }

    const scope = await resolveAccessibleStoreScope(ctx);
    return await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const cur = await client.query<{ id: string; status: string; origin_store_id: string | null }>(
        `SELECT id, status, origin_store_id FROM dispatch_waybills WHERE id = $1 FOR UPDATE`,
        [parsed.data.id]
      );
      if ((cur.rowCount || 0) === 0) {
        return NextResponse.json({ error: 'Guía no encontrada' }, { status: 404 });
      }
      const existing = cur.rows[0];
      assertStoreInScope(scope, existing.origin_store_id, 'guía de despacho', { allowNullForGlobalOnly: true });
      if (existing.status === 'VOIDED' || existing.status === 'DELIVERED') {
        throw new TenantAuthError('Una guía finalizada o anulada no puede cambiar de estado.', 400);
      }

      const up = await client.query(
        `UPDATE dispatch_waybills
         SET status = $1,
             arrival_at = CASE WHEN $1 = 'DELIVERED' THEN COALESCE(arrival_at, now()) ELSE arrival_at END,
             updated_at = now()
         WHERE id = $2
         RETURNING *`,
        [parsed.data.status, parsed.data.id]
      );
      await writeTenantAuditLog(client, {
        actorId: ctx.staff.id,
        actorName: ctx.staff.full_name,
        actorRole: ctx.staff.role,
        action: 'WAYBILL_STATUS_UPDATED',
        entity: 'dispatch_waybill',
        entityId: parsed.data.id,
        oldData: { status: existing.status },
        newData: { status: parsed.data.status },
      });
      return NextResponse.json({ success: true, waybill: up.rows[0] });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error actualizando guía', {
      defaultStatus: 400,
      logLabel: '[fiscal/waybills PATCH]',
    });
  }
}
