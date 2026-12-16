import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { invalidateTenantCache } from '@/lib/tenant';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import {
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
  UUID_REGEX,
} from '@/lib/auth/tenant-guard';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const createTransferSchema = z.object({
  origin_store_id: z.string().uuid(),
  destination_store_id: z.string().uuid(),
  notes: z.string().max(500).optional().nullable(),
  initial_status: z.enum(['REQUESTED', 'DRAFT']).optional().default('DRAFT'),
  origin_type: z.enum(['MANUAL', 'AUTO_RESUPPLY', 'BACKORDER']).optional().default('MANUAL'),
  auto_dispatch: z.boolean().optional().default(false),
  idempotency_key: z.string().trim().uuid().optional().nullable(),
  items: z
    .array(
      z.object({
        product_id: z.string().uuid(),
        variant_id: z.string().uuid().optional().nullable(),
        quantity: z.coerce.number().positive(),
      })
    )
    .min(1, 'Agrega al menos un producto al traslado'),
});

const resupplySchema = z.object({
  action: z.literal('GENERATE_RESUPPLY'),
  store_id: z.string().uuid().optional().nullable(),
});

const patchTransferSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('DISPATCH'),
    transfer_id: z.string().uuid(),
  }),
  z.object({
    action: z.literal('RECEIVE'),
    transfer_id: z.string().uuid(),
    items_received: z
      .array(
        z.object({
          item_id: z.string().uuid(),
          quantity_received: z.coerce.number().min(0),
          discrepancy_resolution: z.enum(['NONE', 'SHRINKAGE', 'BACKORDER']).optional().default('NONE'),
          discrepancy_reason: z.string().max(300).optional().nullable(),
        })
      )
      .optional(),
  }),
  z.object({
    action: z.literal('CANCEL'),
    transfer_id: z.string().uuid(),
  }),
]);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    const searchParams = request.nextUrl.searchParams;
    const mode = searchParams.get('mode');

    // Consulta bajo demanda de stock en sede origen al abrir modal (sin volcar catálogo en listado)
    if (mode === 'origin_stock') {
      const originStoreId = searchParams.get('origin_store_id')?.trim() || '';
      if (!UUID_REGEX.test(originStoreId)) {
        return NextResponse.json({ error: 'origin_store_id inválido' }, { status: 400 });
      }
      const scope = await resolveAccessibleStoreScope(ctx, null, { allowConsolidated: true });
      const q = searchParams.get('q')?.trim() || '';

      const products = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
        if (scope.storeIds !== null && !scope.storeIds.includes(originStoreId)) {
          const resupplyChk = await client.query(
            `SELECT 1 FROM stores WHERE id = ANY($1::uuid[]) AND resupply_from_store_id = $2 AND is_active = true LIMIT 1`,
            [scope.storeIds, originStoreId]
          );
          if ((resupplyChk.rowCount || 0) === 0) {
            throw new TenantAuthError('No autorizado para consultar stock de una sucursal fuera de tu alcance.', 403);
          }
        }
        const stCheck = await client.query(
          `SELECT id FROM stores WHERE id = $1 AND is_active = true LIMIT 1`,
          [originStoreId]
        );
        if ((stCheck.rowCount || 0) === 0) {
          throw new TenantAuthError('Sucursal origen no encontrada o inactiva', 404);
        }

        const paramsList: unknown[] = [originStoreId];
        let searchFilter = '';
        if (q) {
          paramsList.push(`%${q}%`);
          searchFilter = `AND (p.name ILIKE $2 OR p.sku ILIKE $2)`;
        }

        const res = await client.query(
          `WITH var_agg AS (
             SELECT pv.product_id,
                    jsonb_agg(jsonb_build_object(
                      'id', pv.id,
                      'name', pv.name,
                      'sku', pv.sku,
                      'available_quantity', COALESCE(iv.quantity, 0)
                    ) ORDER BY pv.name ASC) AS variants
             FROM product_variants pv
             LEFT JOIN inventory iv
               ON iv.product_id = pv.product_id AND iv.variant_id = pv.id AND iv.store_id = $1
             WHERE pv.is_active = true
             GROUP BY pv.product_id
           )
           SELECT p.id, p.name, p.sku,
                  COALESCE(inv.quantity, 0)::numeric AS available_quantity,
                  COALESCE(va.variants, '[]'::jsonb) AS variants
           FROM products p
           LEFT JOIN inventory inv
             ON inv.product_id = p.id AND inv.variant_id IS NULL AND inv.store_id = $1
           LEFT JOIN var_agg va ON va.product_id = p.id
           WHERE p.is_active = true
             AND p.deleted_at IS NULL
             AND (
               p.track_inventory = true
               OR COALESCE(inv.quantity, 0) > 0
               OR EXISTS (
                 SELECT 1 FROM inventory iv2
                 WHERE iv2.product_id = p.id AND iv2.store_id = $1 AND iv2.quantity > 0
               )
             )
             ${searchFilter}
           ORDER BY COALESCE(inv.quantity, 0) DESC, p.name ASC
           LIMIT 80`,
          paramsList
        );
        return res.rows;
      });

      return NextResponse.json({ success: true, mode: 'origin_stock', origin_store_id: originStoreId, products });
    }

    const scope = await resolveAccessibleStoreScope(ctx, searchParams.get('store_id'), {
      allowConsolidated: true,
    });
    const allowedIds = getStaffAllowedStoreIds(ctx);
    const isGlobal = isGlobalStoreAccess(ctx, allowedIds);
    const hasExplicitPaging = searchParams.get('page') !== null || searchParams.get('limit') !== null;
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, parseInt(searchParams.get('limit') || (hasExplicitPaging ? '25' : '60'), 10) || 60)
    );
    const offset = (page - 1) * limit;

    const data = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const storeWhere = scope.storeIds !== null
        ? `WHERE (st.origin_store_id = ANY($1::uuid[]) OR st.destination_store_id = ANY($1::uuid[]))`
        : '';
      const baseParams = scope.storeIds !== null ? [scope.storeIds] : [];
      const limitIdx = baseParams.length + 1;
      const offsetIdx = baseParams.length + 2;

      const storesRes = await client.query(
        `SELECT id, name, code, store_type, resupply_from_store_id, is_default
         FROM stores
         WHERE is_active = true
         ORDER BY is_default DESC, name ASC`
      );
      const transfersRes = await client.query(
        `WITH target_transfers AS (
           SELECT st.*, COUNT(*) OVER()::int AS _total_count
           FROM stock_transfers st
           ${storeWhere}
           ORDER BY st.created_at DESC
           LIMIT $${limitIdx} OFFSET $${offsetIdx}
         ),
         items_agg AS (
           SELECT sti.transfer_id,
                  jsonb_agg(jsonb_build_object(
                    'id', sti.id,
                    'product_id', sti.product_id,
                    'product_name', p.name,
                    'sku', p.sku,
                    'variant_id', sti.variant_id,
                    'variant_name', pv.name,
                    'quantity_requested', sti.quantity_requested,
                    'quantity_dispatched', sti.quantity_dispatched,
                    'quantity_received', sti.quantity_received,
                    'unit_cost_primary', sti.unit_cost_primary,
                    'discrepancy_resolution', sti.discrepancy_resolution,
                    'discrepancy_reason', sti.discrepancy_reason
                  ) ORDER BY p.name ASC, pv.name ASC NULLS FIRST) AS items
           FROM target_transfers tt
           JOIN stock_transfer_items sti ON sti.transfer_id = tt.id
           JOIN products p ON p.id = sti.product_id
           LEFT JOIN product_variants pv ON pv.id = sti.variant_id
           GROUP BY sti.transfer_id
         )
         SELECT st.*,
                so.name AS origin_store_name,
                sd.name AS destination_store_name,
                COALESCE(ia.items, '[]'::jsonb) AS items
         FROM target_transfers st
         JOIN stores so ON so.id = st.origin_store_id
         JOIN stores sd ON sd.id = st.destination_store_id
         LEFT JOIN items_agg ia ON ia.transfer_id = st.id
         ORDER BY st.created_at DESC`,
        [...baseParams, limit, offset]
      );
      let total = Number(transfersRes.rows[0]?._total_count ?? 0);
      if (page > 1 && transfersRes.rows.length === 0) {
        const cnt = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM stock_transfers st ${storeWhere}`,
          baseParams
        );
        total = Number(cnt.rows[0]?.total ?? 0);
      }
      const transfers = transfersRes.rows.map((r: Record<string, unknown>) => {
        const rest = { ...r };
        delete rest._total_count;
        return rest;
      });

      return {
        stores: storesRes.rows,
        products: [],
        transfers,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
        allowed_store_ids: isGlobal ? null : allowedIds,
      };
    });

    return NextResponse.json({ success: true, ...data });
  } catch (err) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    console.error('Error fetching transfers:', err);
    return NextResponse.json({ error: 'Error al consultar traslados' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    const { tenant, staffProfileId } = ctx;
    const allowedIds = getStaffAllowedStoreIds(ctx);
    const isGlobal = isGlobalStoreAccess(ctx, allowedIds);

    const body = await request.json();
    if (body?.action === 'GENERATE_RESUPPLY') {
      const parsedResupply = resupplySchema.safeParse(body);
      if (!parsedResupply.success) {
        return NextResponse.json(
          { error: parsedResupply.error.issues[0]?.message || 'Datos inválidos' },
          { status: 400 }
        );
      }
      const requestedStore = parsedResupply.data.store_id || null;
      if (requestedStore && !isGlobal && !allowedIds.includes(requestedStore)) {
        throw new TenantAuthError('No tienes acceso a la sucursal solicitada', 403);
      }
      const targetStoreId = isGlobal
        ? requestedStore
        : (requestedStore || ctx.staff.assigned_store_id || allowedIds[0] || null);

      const resupplyOut = await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
        const res = await client.query(
          `SELECT platform.rpc_core_generate_resupply_requests($1::text, $2::uuid, $3::uuid) AS res`,
          [tenant.db_schema_name, targetStoreId, staffProfileId]
        );
        return res.rows[0]?.res;
      });

      if (!resupplyOut?.success) {
        return NextResponse.json({ error: resupplyOut?.error || 'No se pudo generar reabastecimiento' }, { status: 400 });
      }
      return NextResponse.json(resupplyOut, { status: 201 });
    }

    const headerKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const parsed = createTransferSchema.safeParse({
      ...body,
      idempotency_key: headerKey ?? body?.idempotency_key,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const idempKey = d.idempotency_key ?? headerKey ?? null;
    if (d.origin_store_id === d.destination_store_id) {
      return NextResponse.json({ error: 'La sede origen y destino deben ser distintas' }, { status: 400 });
    }

    if (!isGlobal) {
      if (d.auto_dispatch || d.initial_status === 'DRAFT') {
        if (!allowedIds.includes(d.origin_store_id)) {
          throw new TenantAuthError('Solo puedes despachar o crear borradores desde tus sucursales asignadas', 403);
        }
      } else if (!allowedIds.includes(d.destination_store_id) && !allowedIds.includes(d.origin_store_id)) {
        throw new TenantAuthError('No autorizado para solicitar traslados para otra sucursal', 403);
      }
    }

    const result = await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      const reqRes = await client.query(
        `SELECT platform.rpc_core_request_transfer(
           $1::text, $2::uuid, $3::uuid, $4::jsonb, $5::uuid, $6::text, $7::text, $8::text, NULL, $9::text
         ) AS res`,
        [
          tenant.db_schema_name,
          d.origin_store_id,
          d.destination_store_id,
          JSON.stringify(d.items.map((i) => ({ product_id: i.product_id, variant_id: i.variant_id || null, quantity: i.quantity }))),
          staffProfileId,
          d.notes || null,
          d.origin_type,
          d.initial_status,
          idempKey,
        ]
      );
      const reqOut = reqRes.rows[0]?.res;
      if (!reqOut?.success || !reqOut?.transfer_id) {
        throw new TenantAuthError(reqOut?.error || 'Error al registrar traslado', 400);
      }

      const isIdempotent = Boolean(reqOut.idempotent);
      let dispatchOut: Record<string, unknown> | null = null;
      if (!isIdempotent && d.auto_dispatch) {
        const dispRes = await client.query(
          `SELECT platform.rpc_core_dispatch_transfer($1::text, $2::uuid, $3::uuid) AS res`,
          [tenant.db_schema_name, reqOut.transfer_id, staffProfileId]
        );
        dispatchOut = dispRes.rows[0]?.res;
        if (!dispatchOut?.success) {
          throw new TenantAuthError(
            (dispatchOut?.error as string) || 'Error al despachar traslado',
            400
          );
        }
      }

      return {
        idempotent: isIdempotent,
        transfer: {
          id: reqOut.transfer_id,
          transfer_number: reqOut.transfer_number,
          status: !isIdempotent && d.auto_dispatch ? 'DISPATCHED' : reqOut.status,
        },
        dispatch: dispatchOut,
      };
    });

    if (!result.idempotent && d.auto_dispatch) {
      invalidateTenantCache(slug, 'overlay', 'immediate', [d.origin_store_id, d.destination_store_id]);
    }

    return NextResponse.json({ success: true, ...result }, { status: result.idempotent ? 200 : 201 });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error al procesar traslado', {
      defaultStatus: 400,
      logLabel: '[transfers POST]',
    });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    const { tenant, staffProfileId } = ctx;
    const allowedIds = getStaffAllowedStoreIds(ctx);
    const isGlobal = isGlobalStoreAccess(ctx, allowedIds);

    const body = await request.json();
    const parsed = patchTransferSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Acción inválida' },
        { status: 400 }
      );
    }

    const d = parsed.data;

    const out = await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      const trRes = await client.query(
        `SELECT id, status, origin_store_id, destination_store_id FROM stock_transfers WHERE id = $1 LIMIT 1`,
        [d.transfer_id]
      );
      if ((trRes.rowCount || 0) === 0) {
        throw new TenantAuthError('Traslado no encontrado', 404);
      }
      const transfer = trRes.rows[0];

      if (!isGlobal) {
        if (d.action === 'DISPATCH' && !allowedIds.includes(transfer.origin_store_id)) {
          throw new TenantAuthError('No autorizado para despachar traslados de otra sucursal', 403);
        }
        if (d.action === 'RECEIVE' && !allowedIds.includes(transfer.destination_store_id)) {
          throw new TenantAuthError('No autorizado para recibir traslados destinados a otra sucursal', 403);
        }
        if (d.action === 'CANCEL') {
          const canCancelRequest =
            transfer.status === 'REQUESTED' &&
            (allowedIds.includes(transfer.origin_store_id) || allowedIds.includes(transfer.destination_store_id));
          const canCancelDraft = transfer.status === 'DRAFT' && allowedIds.includes(transfer.origin_store_id);
          if (!canCancelRequest && !canCancelDraft) {
            throw new TenantAuthError('No autorizado para cancelar este traslado', 403);
          }
        }
      }

      const storeIds = [transfer.origin_store_id, transfer.destination_store_id].filter(Boolean) as string[];

      if (d.action === 'CANCEL') {
        const res = await client.query(
          `UPDATE stock_transfers SET status = 'CANCELLED', updated_at = now()
           WHERE id = $1 AND status IN ('DRAFT', 'REQUESTED') RETURNING id`,
          [d.transfer_id]
        );
        if ((res.rowCount || 0) === 0) {
          throw new TenantAuthError('Solo se pueden cancelar traslados en estado Borrador o Solicitado', 400);
        }
        return { result: { success: true, status: 'CANCELLED' }, storeIds };
      }

      if (d.action === 'DISPATCH') {
        const res = await client.query(
          `SELECT platform.rpc_core_dispatch_transfer($1::text, $2::uuid, $3::uuid) AS res`,
          [tenant.db_schema_name, d.transfer_id, staffProfileId]
        );
        const r = res.rows[0]?.res;
        if (!r?.success) {
          throw new TenantAuthError(r?.error || 'No se pudo despachar el traslado', 400);
        }
        return { result: r, storeIds };
      }

      let itemsReceived = d.items_received;
      if (!itemsReceived || itemsReceived.length === 0) {
        const itRes = await client.query(
          `SELECT id AS item_id, quantity_dispatched AS quantity_received, 'NONE'::text AS discrepancy_resolution
           FROM stock_transfer_items WHERE transfer_id = $1`,
          [d.transfer_id]
        );
        itemsReceived = itRes.rows;
      }

      const res = await client.query(
        `SELECT platform.rpc_core_receive_transfer($1::text, $2::uuid, $3::jsonb, $4::uuid) AS res`,
        [tenant.db_schema_name, d.transfer_id, JSON.stringify(itemsReceived), staffProfileId]
      );
      const r = res.rows[0]?.res;
      if (!r?.success) {
        throw new TenantAuthError(r?.error || 'No se pudo recibir el traslado', 400);
      }
      return { result: r, storeIds };
    });

    if (d.action === 'DISPATCH' || d.action === 'RECEIVE') {
      invalidateTenantCache(slug, 'overlay', 'immediate', out.storeIds);
    }

    return NextResponse.json(out.result);
  } catch (err) {
    return safeApiErrorResponse(err, 'Error al procesar traslado', {
      defaultStatus: 400,
      logLabel: '[transfers PATCH]',
    });
  }
}
