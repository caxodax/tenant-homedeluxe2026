import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';
import { isValidTenantScopedMediaRef } from '@/lib/r2';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const createShrinkageSchema = z.object({
  store_id: z.string().uuid().optional().nullable(),
  product_id: z.string().uuid(),
  variant_id: z.string().uuid().optional().nullable(),
  reason_code: z.string().trim().min(2).max(40),
  quantity: z.coerce.number().positive('La cantidad debe ser mayor a 0'),
  notes: z.string().trim().min(3, 'Indica el detalle o motivo de la merma').max(500),
  from_quarantine: z.boolean().optional().default(false),
  evidence_image_url: z.string().trim().max(500).optional().nullable(),
  batch_id: z.string().uuid().optional().nullable(),
  idempotency_key: z.string().trim().max(120).optional().nullable(),
});

const approveShrinkageSchema = z.object({
  shrinkage_id: z.string().uuid(),
  decision: z.enum(['APPROVE', 'REJECT']),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    const scope = await resolveAccessibleStoreScope(ctx, request.nextUrl.searchParams.get('store_id'), {
      allowConsolidated: true,
    });
    const statusFilter = request.nextUrl.searchParams.get('status')?.trim().toUpperCase() || null;
    const sp = request.nextUrl.searchParams;
    const hasExplicitPaging = sp.get('page') !== null || sp.get('limit') !== null;
    const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
    const limit = Math.min(
      200,
      Math.max(1, parseInt(sp.get('limit') || (hasExplicitPaging ? '25' : '60'), 10) || 60)
    );
    const offset = (page - 1) * limit;

    const data = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const filters: string[] = [];
      const queryParams: unknown[] = [];

      if (scope.storeIds !== null) {
        queryParams.push(scope.storeIds);
        filters.push(`ss.store_id = ANY($${queryParams.length}::uuid[])`);
      }
      if (statusFilter && ['PENDING_APPROVAL', 'POSTED', 'REJECTED'].includes(statusFilter)) {
        queryParams.push(statusFilter);
        filters.push(`ss.status = $${queryParams.length}`);
      }

      const whereClause = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
      const limitIdx = queryParams.length + 1;
      const offsetIdx = queryParams.length + 2;

      const reasonsRes = await client.query(
        `SELECT code, name, category, requires_photo FROM shrinkage_reasons WHERE is_active = true ORDER BY name ASC`
      );
      const rowsRes = await client.query(
        `SELECT ss.*, s.name AS store_name, p.name AS product_name, pv.name AS variant_name, sr.name AS reason_name,
                COUNT(*) OVER()::int AS _total_count
         FROM stock_shrinkages ss
         JOIN stores s ON s.id = ss.store_id
         JOIN products p ON p.id = ss.product_id
         JOIN shrinkage_reasons sr ON sr.code = ss.reason_code
         LEFT JOIN product_variants pv ON pv.id = ss.variant_id
         ${whereClause}
         ORDER BY ss.created_at DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...queryParams, limit, offset]
      );
      let total = Number(rowsRes.rows[0]?._total_count ?? 0);
      if (page > 1 && rowsRes.rows.length === 0) {
        const cnt = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM stock_shrinkages ss ${whereClause}`,
          queryParams
        );
        total = Number(cnt.rows[0]?.total ?? 0);
      }
      const shrinkages = rowsRes.rows.map((r: Record<string, unknown>) => {
        const rest = { ...r };
        delete rest._total_count;
        return rest;
      });

      return {
        reasons: reasonsRes.rows,
        shrinkages,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      };
    });

    return NextResponse.json({ success: true, ...data });
  } catch (err) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    console.error('Error fetching shrinkages:', err);
    return NextResponse.json({ error: 'Error consultando mermas' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    const body = await request.json();
    const idempKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const parsed = createShrinkageSchema.safeParse({
      ...body,
      idempotency_key: idempKey ?? body?.idempotency_key,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }

    const d = parsed.data;
    if (
      d.evidence_image_url &&
      d.evidence_image_url.trim().length > 0 &&
      !isValidTenantScopedMediaRef(d.evidence_image_url, slug, ['shrinkages', 'products', 'general'])
    ) {
      return NextResponse.json(
        { error: 'URL de evidencia inválida. Debe pertenecer a shrinkages, products o general del comercio.' },
        { status: 400 }
      );
    }
    const storeId = await resolveOperationalStoreId(ctx, d.store_id ?? null);
    if (!storeId) {
      return NextResponse.json({ error: 'Sucursal requerida para registrar merma' }, { status: 400 });
    }

    const out = await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const res = await client.query(
        `SELECT platform.rpc_core_record_shrinkage(
           $1::text, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::numeric, $7::text,
           $8::uuid, $9::text, $10::text, $11::boolean, $12::text, $13::uuid, $14::text
         ) AS res`,
        [
          ctx.tenant.db_schema_name,
          storeId,
          d.product_id,
          d.variant_id || null,
          d.reason_code.toUpperCase(),
          d.quantity,
          d.notes,
          ctx.staffProfileId,
          ctx.staff.full_name || 'Staff',
          ctx.staff.role,
          d.from_quarantine,
          d.evidence_image_url || null,
          d.batch_id || null,
          d.idempotency_key ?? idempKey ?? null,
        ]
      );
      const result = res.rows[0]?.res;
      if (!result?.success) {
        throw new TenantAuthError(result?.error || 'No se pudo registrar la merma', 400);
      }
      return result;
    });

    if (!out?.idempotent) {
      invalidateTenantCache(slug, 'overlay', 'immediate', storeId);
    }
    return NextResponse.json(out, { status: out?.idempotent ? 200 : 201 });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error registrando merma', {
      defaultStatus: 400,
      logLabel: '[inventory/shrinkages POST]',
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
    if (!ctx.isSuperAdmin && !['OWNER', 'MANAGER'].includes(ctx.staff.role)) {
      throw new TenantAuthError('Solo gerencia o propietario puede aprobar/rechazar mermas', 403);
    }

    const body = await request.json();
    const parsed = approveShrinkageSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 });
    }

    const { shrinkage_id, decision } = parsed.data;
    const allowedIds = getStaffAllowedStoreIds(ctx);
    const isGlobal = isGlobalStoreAccess(ctx, allowedIds);

    const out = await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const sRes = await client.query<{ store_id: string | null }>(
        `SELECT store_id FROM stock_shrinkages WHERE id = $1 LIMIT 1`,
        [shrinkage_id]
      );
      const affectedStoreId = sRes.rows[0]?.store_id ?? null;
      if (!isGlobal && affectedStoreId && !allowedIds.includes(affectedStoreId)) {
        throw new TenantAuthError('No autorizado para aprobar mermas de otra sucursal', 403);
      }

      const res = await client.query(
        `SELECT platform.rpc_core_approve_shrinkage($1::text, $2::uuid, $3::text, $4::uuid) AS res`,
        [ctx.tenant.db_schema_name, shrinkage_id, decision, ctx.staffProfileId]
      );
      const result = res.rows[0]?.res;
      if (!result?.success) {
        throw new TenantAuthError(
          result?.error || 'No se pudo procesar la aprobación de merma',
          400
        );
      }
      return { result, storeId: affectedStoreId };
    });

    invalidateTenantCache(slug, 'overlay', 'immediate', out.storeId);
    return NextResponse.json(out.result);
  } catch (err) {
    return safeApiErrorResponse(err, 'Error procesando merma', {
      defaultStatus: 400,
      logLabel: '[inventory/shrinkages PATCH]',
    });
  }
}
