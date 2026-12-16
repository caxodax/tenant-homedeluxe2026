import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
} from '@/lib/auth/tenant-guard';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { formatIsoDateInTimeZone } from '@/lib/reports/date-range';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { invalidateTenantCache } from '@/lib/tenant';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const receiptItemSchema = z.object({
  product_id: z.string().uuid('ID de producto requerido'),
  variant_id: z.string().uuid().optional().nullable(),
  quantity: z.number().positive('La cantidad debe ser mayor a 0'),
  unit_cost_primary: z.number().min(0, 'El costo unitario no puede ser negativo').optional(),
  unit_cost_usd: z.number().min(0, 'El costo unitario no puede ser negativo').optional(),
  batch_number: z.string().trim().max(80).optional().nullable(),
  manufacture_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  expiration_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  location_bin: z.string().trim().max(80).optional().nullable(),
}).refine(data => (data.unit_cost_primary ?? data.unit_cost_usd) !== undefined, {
  message: 'El costo unitario es requerido',
  path: ['unit_cost_primary'],
});

const createReceiptSchema = z.object({
  supplier_id: z.string().uuid('ID de proveedor requerido'),
  store_id: z.string().uuid('ID de sucursal requerido').optional().nullable(),
  supplier_bill_number: z.string().trim().optional().nullable(),
  with_stock_entry: z.boolean().default(true),
  notes: z.string().trim().optional().nullable(),
  items: z.array(receiptItemSchema).min(1, 'Debe incluir al menos un producto a recibir'),
  auto_confirm: z.boolean().default(true),
  idempotency_key: z.string().trim().max(120).optional().nullable(),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payables_cxp');
    const { tenant } = ctx;
    const { searchParams } = new URL(request.url);

    const status = searchParams.get('status') || 'ALL';
    const rawSupplierId = searchParams.get('supplier_id');
    const supplierId = rawSupplierId ? assertValidUuid(rawSupplierId, 'supplier_id') : null;
    const scope = await resolveAccessibleStoreScope(ctx, searchParams.get('store_id'));

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const conditions: string[] = ['1=1'];
      const values: unknown[] = [];
      let paramIdx = 1;

      if (status !== 'ALL') {
        conditions.push(`r.status = $${paramIdx++}`);
        values.push(status);
      }
      if (supplierId) {
        conditions.push(`r.supplier_id = $${paramIdx++}`);
        values.push(supplierId);
      }
      if (scope.storeIds !== null) {
        conditions.push(`r.store_id = ANY($${paramIdx++}::uuid[])`);
        values.push(scope.storeIds);
      }

      const query = `
        SELECT 
          r.id,
          r.receipt_number,
          r.supplier_id,
          s.name as supplier_name,
          r.store_id,
          st.name as store_name,
          r.status,
          r.with_stock_entry,
          r.supplier_bill_number,
          r.notes,
          r.confirmed_at,
          r.created_at,
          b.id as bill_id,
          b.internal_number as bill_number,
          b.total_primary as bill_total_primary,
          b.total_usd as bill_total_usd,
          b.balance_primary as bill_balance_primary,
          b.balance_usd as bill_balance_usd,
          b.status as bill_status,
          COALESCE(
            json_agg(
              json_build_object(
                'id', ri.id,
                'product_id', ri.product_id,
                'product_name', p.name,
                'product_sku', p.sku,
                'variant_id', ri.variant_id,
                'variant_name', pv.name,
                'quantity', ri.quantity,
                'unit_cost_primary', ri.unit_cost_primary,
                'unit_cost_usd', ri.unit_cost_usd,
                'total_primary', ri.total_primary,
                'total_usd', ri.total_usd,
                'batch_number', ri.batch_number,
                'manufacture_date', ri.manufacture_date,
                'expiration_date', ri.expiration_date,
                'location_bin', ri.location_bin
              )
            ) FILTER (WHERE ri.id IS NOT NULL), '[]'::json
          ) as items,
          COALESCE(SUM(ri.total_primary), 0.00) as total_primary,
          COALESCE(SUM(ri.total_primary), 0.00) as total_usd
        FROM ${tenant.db_schema_name}.cxp_goods_receipts r
        JOIN ${tenant.db_schema_name}.cxp_suppliers s ON s.id = r.supplier_id
        LEFT JOIN ${tenant.db_schema_name}.stores st ON st.id = r.store_id
        LEFT JOIN ${tenant.db_schema_name}.cxp_bills b ON b.goods_receipt_id = r.id
        LEFT JOIN ${tenant.db_schema_name}.cxp_goods_receipt_items ri ON ri.receipt_id = r.id
        LEFT JOIN ${tenant.db_schema_name}.products p ON p.id = ri.product_id
        LEFT JOIN ${tenant.db_schema_name}.product_variants pv ON pv.id = ri.variant_id
        WHERE ${conditions.join(' AND ')}
        GROUP BY r.id, s.name, st.name, b.id, b.internal_number, b.total_primary, b.total_usd, b.balance_primary, b.balance_usd, b.status
        ORDER BY r.created_at DESC
        LIMIT 100;
      `;

      const res = await client.query(query, values);

      return NextResponse.json({
        success: true,
        receipts: res.rows.map((r) => {
          const tot = parseFloat(r.total_primary ?? r.total_usd) || 0;
          return {
            ...r,
            total_primary: tot,
            total_usd: tot,
          };
        }),
      });
    });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al listar recepciones', {
      defaultStatus: 500,
      logLabel: '[cxp/receipts GET]',
    });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payables_cxp');
    const { tenant, staff, staffProfileId } = ctx;
    const body = await request.json();
    const headerIdempKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const data = createReceiptSchema.parse({
      ...body,
      idempotency_key: headerIdempKey ?? body?.idempotency_key ?? null,
    });
    const idempKey = data.idempotency_key || headerIdempKey || null;
    const storeId = await resolveOperationalStoreId(ctx, data.store_id || null);
    if (!storeId) {
      return NextResponse.json({ error: 'No hay sucursales activas en el tenant.' }, { status: 400 });
    }

    const out = await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      if (idempKey) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('cxp_gr:' || $1))`, [idempKey]);
        const existingRes = await client.query<{
          id: string;
          receipt_number: string;
          status: string;
        }>(
          `SELECT id, receipt_number, status
           FROM ${tenant.db_schema_name}.cxp_goods_receipts
           WHERE idempotency_key = $1
           LIMIT 1`,
          [idempKey]
        );
        if ((existingRes.rowCount || 0) > 0) {
          const ex = existingRes.rows[0];
          return {
            status: 200,
            idempotent_replay: true,
            confirmed: ex.status === 'CONFIRMED',
            body: {
              success: true,
              idempotent_replay: true,
              receipt_id: ex.id,
              receipt_number: ex.receipt_number,
              confirmed: ex.status === 'CONFIRMED',
              confirmation: null,
            },
          };
        }
      }

      const tzRes = await client.query<{ timezone: string | null }>(
        `SELECT timezone FROM ${tenant.db_schema_name}.stores WHERE id = $1 LIMIT 1`,
        [storeId]
      );
      const yyyymm = formatIsoDateInTimeZone(new Date(), tzRes.rows[0]?.timezone)
        .slice(0, 7)
        .replace('-', '');

      // 2. Generar correlativo REC-YYYYMM-######
      const seqRes = await client.query(
        `SELECT format('REC-%s-%s', $1::text, lpad(nextval('${tenant.db_schema_name}.cxp_receipt_seq')::text, 6, '0')) as num;`,
        [yyyymm]
      );
      const receiptNumber = seqRes.rows[0].num;

      // 3. Insertar la recepción base en DRAFT
      const receiptRes = await client.query(`
        INSERT INTO ${tenant.db_schema_name}.cxp_goods_receipts (
          receipt_number, supplier_id, store_id, received_by, status,
          with_stock_entry, supplier_bill_number, notes, idempotency_key
        ) VALUES ($1, $2, $3, $4, 'DRAFT', $5, $6, $7, $8)
        RETURNING id, receipt_number;
      `, [
        receiptNumber,
        data.supplier_id,
        storeId,
        staffProfileId,
        data.with_stock_entry,
        data.supplier_bill_number || null,
        data.notes || null,
        idempKey,
      ]);
      const receiptId = receiptRes.rows[0].id;

      // 4. Insertar los ítems en lote vía UNNEST
      if (data.items.length > 0) {
        const productIds: string[] = [];
        const variantIds: (string | null)[] = [];
        const quantities: number[] = [];
        const unitCosts: number[] = [];
        const itemTotals: number[] = [];
        const batchNumbers: (string | null)[] = [];
        const mfgDates: (string | null)[] = [];
        const expDates: (string | null)[] = [];
        const locBins: (string | null)[] = [];

        for (const item of data.items) {
          const unitCost = item.unit_cost_primary ?? item.unit_cost_usd ?? 0;
          const itemTotal = Number((item.quantity * unitCost).toFixed(2));
          productIds.push(item.product_id);
          variantIds.push(item.variant_id || null);
          quantities.push(item.quantity);
          unitCosts.push(unitCost);
          itemTotals.push(itemTotal);
          batchNumbers.push(item.batch_number?.trim() || null);
          mfgDates.push(item.manufacture_date || null);
          expDates.push(item.expiration_date || null);
          locBins.push(item.location_bin?.trim() || null);
        }

        await client.query(`
          INSERT INTO ${tenant.db_schema_name}.cxp_goods_receipt_items (
            receipt_id, product_id, variant_id, quantity, unit_cost_primary, unit_cost_usd, total_primary, total_usd,
            batch_number, manufacture_date, expiration_date, location_bin
          )
          SELECT $1, u.product_id, u.variant_id, u.quantity, u.unit_cost, u.unit_cost, u.item_total, u.item_total,
                 u.batch_number, u.manufacture_date, u.expiration_date, u.location_bin
          FROM UNNEST(
            $2::uuid[], $3::uuid[], $4::numeric[], $5::numeric[], $6::numeric[],
            $7::text[], $8::date[], $9::date[], $10::text[]
          ) AS u(product_id, variant_id, quantity, unit_cost, item_total, batch_number, manufacture_date, expiration_date, location_bin);
        `, [
          receiptId,
          productIds,
          variantIds,
          quantities,
          unitCosts,
          itemTotals,
          batchNumbers,
          mfgDates,
          expDates,
          locBins,
        ]);
      }

      // 5. Si auto_confirm está activado, ejecutar confirmación e inserción al kardex
      let confirmResult = null;
      if (data.auto_confirm) {
        const confRes = await client.query(`
          SELECT platform.rpc_cxp_confirm_goods_receipt($1, $2, $3, $4, $5) as result;
        `, [
          tenant.db_schema_name,
          receiptId,
          staffProfileId,
          staff.role,
          data.supplier_bill_number || null,
        ]);
        confirmResult = confRes.rows[0]?.result;
      }

      return {
        status: 201,
        idempotent_replay: false,
        confirmed: !!confirmResult,
        body: {
          success: true,
          receipt_id: receiptId,
          receipt_number: receiptNumber,
          confirmed: !!confirmResult,
          confirmation: confirmResult,
        },
      };
    });

    if (!out.idempotent_replay && out.confirmed && data.with_stock_entry) {
      invalidateTenantCache(slug, 'overlay', 'immediate', storeId);
    }

    return NextResponse.json(out.body, { status: out.status });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al registrar recepción', {
      defaultStatus: 500,
      logLabel: '[cxp/receipts POST]',
    });
  }
}
