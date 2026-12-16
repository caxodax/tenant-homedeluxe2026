import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
} from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const supplierSchema = z.object({
  name: z.string().trim().min(2, 'El nombre o razón social del taller es requerido'),
  tax_id: z.string().trim().optional().nullable(),
  contact_name: z.string().trim().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  whatsapp: z.string().trim().optional().nullable(),
  email: z.string().email().optional().nullable().or(z.literal('')),
  address: z.string().trim().optional().nullable(),
  category: z.enum(['RAW_MATERIAL', 'MERCHANDISE', 'SERVICE', 'FIXED_COST', 'OTHER']).default('MERCHANDISE'),
  default_currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'Moneda ISO de 3 letras inválida')
    .default('USD'),
  payment_terms_days: z.number().int().min(0).default(15),
  notes: z.string().trim().optional().nullable(),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payables_cxp');
    const { tenant } = ctx;
    const sp = request.nextUrl.searchParams;
    const scope = await resolveAccessibleStoreScope(ctx, sp.get('store_id'));
    const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
    const limit = Math.min(500, Math.max(1, parseInt(sp.get('limit') || '200', 10) || 200));
    const offset = (page - 1) * limit;

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      // DB-07: Subconsultas LATERAL independientes para evitar producto cartesiano cxp_bills × cxp_advances
      const scoped = scope.storeIds !== null;
      const limitIdx = scoped ? 2 : 1;
      const offsetIdx = scoped ? 3 : 2;
      const queryParams = scoped ? [scope.storeIds, limit, offset] : [limit, offset];
      const query = `
        SELECT 
          s.id,
          s.name,
          s.tax_id,
          s.contact_name,
          s.phone,
          s.whatsapp,
          s.email,
          s.address,
          s.category,
          s.default_currency,
          s.payment_terms_days,
          s.notes,
          s.is_active,
          s.created_at,
          COALESCE(b_agg.total_debt_primary, 0.00) AS total_debt_primary,
          COALESCE(a_agg.open_advances_primary, 0.00) AS open_advances_primary,
          COALESCE(b_agg.open_bills_count, 0) AS open_bills_count,
          COUNT(*) OVER()::int AS _total_count
        FROM "${tenant.db_schema_name}".cxp_suppliers s
        LEFT JOIN LATERAL (
          SELECT
            COALESCE(SUM(b.balance_primary), 0.00) AS total_debt_primary,
            COUNT(b.id)::int AS open_bills_count
          FROM "${tenant.db_schema_name}".cxp_bills b
          ${scoped ? `JOIN "${tenant.db_schema_name}".cxp_goods_receipts gr ON gr.id = b.goods_receipt_id` : ''}
          WHERE b.supplier_id = s.id AND b.status IN ('OPEN', 'PARTIAL')
            ${scoped ? 'AND gr.store_id = ANY($1::uuid[])' : ''}
        ) b_agg ON true
        LEFT JOIN LATERAL (
          SELECT
            COALESCE(SUM(a.amount_primary - a.applied_primary), 0.00) AS open_advances_primary
          FROM "${tenant.db_schema_name}".cxp_advances a
          ${scoped ? `JOIN "${tenant.db_schema_name}".cxp_payment_accounts pa ON pa.id = a.account_id` : ''}
          WHERE a.supplier_id = s.id AND a.status = 'OPEN'
            ${scoped ? 'AND pa.store_id = ANY($1::uuid[])' : ''}
        ) a_agg ON true
        WHERE s.is_active = true
        ORDER BY s.name ASC
        LIMIT $${limitIdx} OFFSET $${offsetIdx};
      `;
      const res = await client.query(query, queryParams);
      let total = Number(res.rows[0]?._total_count ?? 0);
      if (page > 1 && res.rows.length === 0) {
        const cnt = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM "${tenant.db_schema_name}".cxp_suppliers WHERE is_active = true`
        );
        total = Number(cnt.rows[0]?.total ?? 0);
      }

      return NextResponse.json({
        success: true,
        suppliers: res.rows.map((row) => {
          const rest = { ...row };
          delete rest._total_count;
          const debt = parseFloat(row.total_debt_primary) || 0;
          const adv = parseFloat(row.open_advances_primary) || 0;
          return {
            ...rest,
            total_debt_primary: debt,
            total_debt_usd: debt,
            open_advances_primary: adv,
            open_advances_usd: adv,
            open_bills_count: parseInt(row.open_bills_count, 10) || 0,
          };
        }),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al listar proveedores', {
      defaultStatus: 500,
      logLabel: '[cxp/suppliers GET]',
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
    assertGlobalStoreAccess(ctx, 'registro de proveedores CxP');
    const { tenant, staff } = ctx;
    const body = await request.json();
    const data = supplierSchema.parse(body);

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const res = await client.query(`
        INSERT INTO ${tenant.db_schema_name}.cxp_suppliers (
          name, tax_id, contact_name, phone, whatsapp, email,
          address, category, default_currency, payment_terms_days, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        RETURNING *;
      `, [
        data.name,
        data.tax_id || null,
        data.contact_name || null,
        data.phone || null,
        data.whatsapp || null,
        data.email || null,
        data.address || null,
        data.category,
        data.default_currency,
        data.payment_terms_days,
        data.notes || null,
      ]);

      return NextResponse.json({
        success: true,
        supplier: res.rows[0],
      }, { status: 201 });
    });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al crear proveedor', {
      defaultStatus: 500,
      logLabel: '[cxp/suppliers POST]',
    });
  }
}
