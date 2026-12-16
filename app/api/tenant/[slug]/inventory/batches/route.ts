import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';

export const dynamic = 'force-dynamic';

const createBatchSchema = z.object({
  store_id: z.string().uuid().optional().nullable(),
  product_id: z.string().uuid('Producto requerido'),
  variant_id: z.string().uuid().optional().nullable(),
  origin_type: z.enum(['OPENING_BALANCE', 'MANUAL']).default('MANUAL'),
  quantity: z.coerce.number().positive('La cantidad debe ser mayor a 0'),
  cost_primary: z.coerce.number().min(0, 'El costo no puede ser negativo').optional(),
  batch_number: z.string().trim().max(80).optional().nullable(),
  entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  manufacture_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  expiration_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  location_bin: z.string().trim().max(80).optional().nullable(),
  notes: z.string().trim().max(400).optional().nullable(),
  merge_if_exists: z.boolean().optional().default(false),
  enable_tracking: z.boolean().optional().default(true),
  dispatch_strategy: z.enum(['FIFO', 'FEFO']).optional(),
  require_batch_selection: z.boolean().optional(),
  block_expired_sales: z.boolean().optional(),
  alert_days_before_expiry: z.coerce.number().int().min(0).max(3650).optional(),
  idempotency_key: z.string().trim().max(120).optional().nullable(),
});

const patchSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('UPDATE_SETTINGS'),
    product_id: z.string().uuid(),
    is_batch_tracked: z.boolean(),
    dispatch_strategy: z.enum(['FIFO', 'FEFO']).default('FIFO'),
    require_batch_selection: z.boolean().default(false),
    block_expired_sales: z.boolean().default(true),
    alert_days_before_expiry: z.coerce.number().int().min(0).max(3650).default(30),
  }),
  z.object({
    action: z.literal('REGULARIZE_OFFLINE'),
    oib_id: z.string().uuid(),
    batch_id: z.string().uuid(),
  }),
]);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const sp = request.nextUrl.searchParams;
    const mode = (sp.get('mode') || 'list').toLowerCase();

    if (mode === 'pos_picker') {
      const ctx = await requireTenantStaffApi(slug, 'pos', 'inventory_batches');
      const productId = sp.get('product_id') || '';
      assertValidUuid(productId, 'product_id');
      const variantId = sp.get('variant_id') || null;
      if (variantId) assertValidUuid(variantId, 'variant_id');
      const storeId = await resolveOperationalStoreId(ctx, sp.get('store_id'));
      if (!storeId) {
        return NextResponse.json({ error: 'Sucursal no disponible' }, { status: 400 });
      }

      const out = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
        const cfgRes = await client.query(
          `SELECT is_batch_tracked, dispatch_strategy, require_batch_selection, block_expired_sales, alert_days_before_expiry
           FROM ib_product_settings WHERE product_id = $1 LIMIT 1`,
          [productId]
        );
        const cfg = cfgRes.rows[0] || {
          is_batch_tracked: false,
          dispatch_strategy: 'FIFO',
          require_batch_selection: false,
          block_expired_sales: true,
          alert_days_before_expiry: 30,
        };
        const blockExpired = cfg.block_expired_sales !== false;
        const strategy = cfg.dispatch_strategy === 'FEFO' ? 'FEFO' : 'FIFO';

        // Nunca exponer costos ni métricas financieras al cajero en el POS
        const batchesRes = await client.query(
          `SELECT id, batch_number, variant_id, current_quantity, expiration_date, location_bin, entry_date
           FROM inventory_batches
           WHERE store_id = $1
             AND product_id = $2
             AND ($3::uuid IS NULL OR variant_id IS NOT DISTINCT FROM $3)
             AND status = 'ACTIVE'
             AND current_quantity > 0
             AND ($4::boolean = false OR expiration_date IS NULL OR expiration_date >= platform.fn_store_local_date((SELECT timezone FROM stores WHERE id = $1 LIMIT 1)))
           ORDER BY
             CASE WHEN $5 = 'FEFO' THEN expiration_date ELSE NULL END ASC NULLS LAST,
             entry_date ASC, created_at ASC, id ASC
           LIMIT 50`,
          [storeId, productId, variantId, blockExpired, strategy]
        );
        return { settings: cfg, batches: batchesRes.rows };
      });

      return NextResponse.json({ success: true, store_id: storeId, ...out });
    }

    const ctx = await requireTenantStaffApi(slug, 'inventory', 'inventory_batches');
    const schema = ctx.tenant.db_schema_name;
    const scope = await resolveAccessibleStoreScope(ctx, sp.get('store_id'), {
      allowConsolidated: true,
    });

    if (mode === 'valuation') {
      let reportStoreId: string | null = null;
      if (scope.storeIds !== null) {
        reportStoreId =
          scope.storeIds.length === 1
            ? scope.storeIds[0]
            : await resolveOperationalStoreId(ctx, sp.get('store_id'), { allowConsolidatedForManagers: true });
      }
      const fromDate = sp.get('from_date')?.trim() || null;
      const toDate = sp.get('to_date')?.trim() || null;
      const searchBatch = sp.get('search')?.trim() || null;

      const data = await withTenantDb(schema, null, async (client) => {
        const repRes = await client.query(
          `SELECT platform.rpc_ib_valuation_report($1, $2::uuid, $3::date, $4::date, $5::text) AS report`,
          [schema, reportStoreId, fromDate, toDate, searchBatch]
        );
        const storesRes = await client.query(
          `SELECT id, name, code, is_default FROM stores
           WHERE is_active = true ${scope.storeIds !== null ? 'AND id = ANY($1::uuid[])' : ''}
           ORDER BY is_default DESC, name ASC`,
          scope.storeIds !== null ? [scope.storeIds] : []
        );
        const settingsRes = await client.query(
          `SELECT primary_currency, secondary_currency, exchange_rate FROM settings WHERE key = 'general' LIMIT 1`
        );
        const prodsRes = await client.query(
          `SELECT p.id, p.name, p.sku, p.cost_price,
                  COALESCE((
                    SELECT jsonb_agg(jsonb_build_object('id', pv.id, 'name', pv.name, 'sku', pv.sku) ORDER BY pv.name ASC)
                    FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = true
                  ), '[]'::jsonb) AS variants
           FROM products p WHERE p.deleted_at IS NULL AND p.is_active = true ORDER BY p.name ASC LIMIT 100`
        );
        const activeBatchesRes = await client.query(
          `SELECT id, batch_number, store_id, product_id, variant_id, current_quantity, expiration_date, cost_primary
           FROM inventory_batches
           WHERE status = 'ACTIVE' AND current_quantity > 0
             ${scope.storeIds !== null ? 'AND store_id = ANY($1::uuid[])' : ''}
           ORDER BY expiration_date ASC NULLS LAST, entry_date ASC
           LIMIT 200`,
          scope.storeIds !== null ? [scope.storeIds] : []
        );

        return {
          report: repRes.rows[0]?.report || {},
          stores: storesRes.rows,
          settings: settingsRes.rows[0] || {
            primary_currency: 'USD',
            secondary_currency: ctx.activePlugins.includes('local_venezuela') ? 'VES' : null,
            exchange_rate: 1,
          },
          products: prodsRes.rows,
          active_batches: activeBatchesRes.rows,
          scoped_store_id: reportStoreId,
        };
      });

      return NextResponse.json({ success: true, ...data });
    }

    // Default: list (por producto/sucursal)
    const productId = sp.get('product_id') || null;
    if (productId) assertValidUuid(productId, 'product_id');
    const variantId = sp.get('variant_id') || null;
    if (variantId) assertValidUuid(variantId, 'variant_id');
    const statusFilter = sp.get('status')?.trim().toUpperCase() || null;
    const search = sp.get('search')?.trim() || null;
    const hasExplicitLimit = sp.get('limit') !== null || sp.get('page') !== null;
    const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
    const limit = Math.min(
      250,
      Math.max(1, parseInt(sp.get('limit') || (hasExplicitLimit ? '25' : '150'), 10) || 150)
    );
    const offset = (page - 1) * limit;
    const batchSortAllowlist: Record<string, string> = {
      batch_number: 'ib.batch_number',
      product: 'p.name',
      quantity: 'ib.current_quantity',
      expiration: 'ib.expiration_date',
      entry: 'ib.entry_date',
      status: 'ib.status',
    };
    const sortByKey = (sp.get('sort_by') || '').trim().toLowerCase();
    const sortDir = (sp.get('sort_dir') || '').trim().toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
    const orderByClause = batchSortAllowlist[sortByKey]
      ? `${batchSortAllowlist[sortByKey]} ${sortDir} NULLS LAST, ib.id ASC`
      : `CASE ib.status WHEN 'ACTIVE' THEN 0 WHEN 'QUARANTINE' THEN 1 WHEN 'EXPIRED' THEN 2 ELSE 3 END, ib.expiration_date ASC NULLS LAST, ib.entry_date ASC, ib.created_at DESC`;

    const data = await withTenantDb(schema, null, async (client) => {
      const filters: string[] = [];
      const vals: unknown[] = [];
      if (scope.storeIds !== null) {
        vals.push(scope.storeIds);
        filters.push(`ib.store_id = ANY($${vals.length}::uuid[])`);
      }
      if (productId) {
        vals.push(productId);
        filters.push(`ib.product_id = $${vals.length}::uuid`);
      }
      if (variantId) {
        vals.push(variantId);
        filters.push(`ib.variant_id = $${vals.length}::uuid`);
      }
      if (statusFilter && ['ACTIVE', 'QUARANTINE', 'EXHAUSTED', 'EXPIRED'].includes(statusFilter)) {
        vals.push(statusFilter);
        filters.push(`ib.status = $${vals.length}`);
      }
      if (search) {
        vals.push(`%${search}%`);
        filters.push(`(ib.batch_number ILIKE $${vals.length} OR p.name ILIKE $${vals.length})`);
      }
      const whereSql = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
      const limitIdx = vals.length + 1;
      const offsetIdx = vals.length + 2;

      const batchesRes = await client.query(
        `SELECT ib.*, st.name AS store_name, p.name AS product_name, pv.name AS variant_name,
                COUNT(*) OVER()::int AS _total_count
         FROM inventory_batches ib
         JOIN stores st ON st.id = ib.store_id
         JOIN products p ON p.id = ib.product_id
         LEFT JOIN product_variants pv ON pv.id = ib.variant_id
         ${whereSql}
         ORDER BY ${orderByClause}
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...vals, limit, offset]
      );
      const totalBatches = Number(batchesRes.rows[0]?._total_count ?? 0);
      const batches = batchesRes.rows.map((r: Record<string, unknown>) => {
        const rest = { ...r };
        delete rest._total_count;
        return rest;
      });
      const cfgRes = productId
        ? await client.query(`SELECT * FROM ib_product_settings WHERE product_id = $1 LIMIT 1`, [productId])
        : { rows: [] };
      const varsRes = productId
        ? await client.query(
            `SELECT id, name, sku, cost_price FROM product_variants WHERE product_id = $1 AND is_active = true ORDER BY name ASC`,
            [productId]
          )
        : { rows: [] };
      const storesRes = await client.query(
        `SELECT id, name, code, is_default FROM stores
         WHERE is_active = true ${scope.storeIds !== null ? 'AND id = ANY($1::uuid[])' : ''}
         ORDER BY is_default DESC, name ASC`,
        scope.storeIds !== null ? [scope.storeIds] : []
      );
      const settingsRes = await client.query(
        `SELECT primary_currency, secondary_currency, exchange_rate FROM settings WHERE key = 'general' LIMIT 1`
      );

      return {
        batches,
        pagination: {
          page,
          limit,
          total: totalBatches,
          totalPages: Math.max(1, Math.ceil(totalBatches / limit)),
        },
        product_settings: cfgRes.rows[0] || {
          product_id: productId,
          is_batch_tracked: false,
          dispatch_strategy: 'FIFO',
          require_batch_selection: false,
          block_expired_sales: true,
          alert_days_before_expiry: 30,
        },
        variants: varsRes.rows,
        stores: storesRes.rows,
        currency: settingsRes.rows[0]?.primary_currency || 'USD',
      };
    });

    return NextResponse.json({ success: true, ...data });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error consultando lotes', {
      defaultStatus: 500,
      logLabel: '[inventory/batches GET]',
    });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory', 'inventory_batches');
    const body = await request.json();
    const headerIdempKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const parsed = createBatchSchema.safeParse({
      ...body,
      idempotency_key: headerIdempKey ?? body?.idempotency_key ?? null,
    });
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Datos inválidos' }, { status: 400 });
    }

    const d = parsed.data;
    const idempKey = d.idempotency_key || headerIdempKey || null;
    const storeId = await resolveOperationalStoreId(ctx, d.store_id ?? null);
    if (!storeId) {
      return NextResponse.json({ error: 'Sucursal requerida' }, { status: 400 });
    }

    const result = await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const res = await client.query(
        `SELECT platform.rpc_ib_create_manual_batch($1, $2::jsonb, $3::uuid) AS res`,
        [
          ctx.tenant.db_schema_name,
          JSON.stringify({ ...d, store_id: storeId, idempotency_key: idempKey }),
          ctx.staffProfileId,
        ]
      );
      return res.rows[0]?.res as { idempotent_replay?: boolean } & Record<string, unknown>;
    });

    if (!result?.idempotent_replay) {
      invalidateTenantCache(slug, 'overlay', 'immediate', storeId);
    }
    return NextResponse.json(result, { status: result?.idempotent_replay ? 200 : 201 });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error creando lote', {
      defaultStatus: 400,
      logLabel: '[inventory/batches POST]',
    });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory', 'inventory_batches');
    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Datos inválidos' }, { status: 400 });
    }

    const d = parsed.data;
    const schema = ctx.tenant.db_schema_name;

    if (d.action === 'UPDATE_SETTINGS') {
      assertGlobalStoreAccess(ctx, 'configuración global de lotes');
      const settings = await withTenantDb(schema, ctx.staffProfileId, async (client) => {
        const res = await client.query(
          `INSERT INTO ib_product_settings (
             product_id, is_batch_tracked, dispatch_strategy, require_batch_selection, block_expired_sales, alert_days_before_expiry
           ) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (product_id) DO UPDATE SET
             is_batch_tracked = EXCLUDED.is_batch_tracked,
             dispatch_strategy = EXCLUDED.dispatch_strategy,
             require_batch_selection = EXCLUDED.require_batch_selection,
             block_expired_sales = EXCLUDED.block_expired_sales,
             alert_days_before_expiry = EXCLUDED.alert_days_before_expiry,
             updated_at = now()
           RETURNING *`,
          [d.product_id, d.is_batch_tracked, d.dispatch_strategy, d.require_batch_selection, d.block_expired_sales, d.alert_days_before_expiry]
        );
        return res.rows[0];
      });
      invalidateTenantCache(slug, 'catalog');
      return NextResponse.json({ success: true, settings });
    }

    // REGULARIZE_OFFLINE
    const out = await withTenantDb(schema, ctx.staffProfileId, async (client) => {
      // S-02: verificar pertenencia del pendiente al scope del staff y capturar store_id afectado
      const scope = await resolveAccessibleStoreScope(ctx, null, { allowConsolidated: true, client });
      const oibChk = await client.query<{ store_id: string | null }>(
        `SELECT store_id FROM order_item_batches WHERE id = $1 LIMIT 1`,
        [d.oib_id]
      );
      const affectedStoreId = oibChk.rows[0]?.store_id ?? null;
      if (scope.storeIds !== null && affectedStoreId && !scope.storeIds.includes(affectedStoreId)) {
        throw new TenantAuthError('No autorizado para regularizar ventas de otra sucursal', 403);
      }
      const res = await client.query(
        `SELECT platform.rpc_ib_regularize_unassigned($1, $2::uuid, $3::uuid, $4::uuid) AS res`,
        [schema, d.oib_id, d.batch_id, ctx.staffProfileId]
      );
      return { res: res.rows[0]?.res, storeId: affectedStoreId };
    });

    invalidateTenantCache(slug, 'overlay', 'immediate', out.storeId);
    return NextResponse.json(out.res);
  } catch (err) {
    return safeApiErrorResponse(err, 'Error actualizando lotes', {
      defaultStatus: 400,
      logLabel: '[inventory/batches PATCH]',
    });
  }
}
