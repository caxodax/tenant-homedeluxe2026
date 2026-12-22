import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import { assertGlobalStoreAccess, requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const taxesActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('TAX_RATE'),
    id: z.string().uuid().optional().nullable(),
    code: z.string().trim().min(2).max(40).transform((s) => s.toUpperCase()),
    name: z.string().trim().min(2).max(120),
    tax_scope: z.enum(['LINE_TAX', 'PAYMENT_METHOD_TAX']).default('LINE_TAX'),
    tax_category: z.enum(['STANDARD', 'REDUCED', 'ADDITIONAL', 'EXEMPT', 'ZERO_RATED', 'SURCHARGE']).default('STANDARD'),
    rate_percent: z.number().min(0).max(100),
    is_exempt: z.boolean().default(false),
    is_inclusive: z.boolean().default(false),
    applies_to_currencies: z.array(z.string().trim().toUpperCase()).optional().nullable(),
    applies_to_methods: z.array(z.string().trim().toUpperCase()).optional().nullable(),
    is_default: z.boolean().default(false),
    is_active: z.boolean().default(true),
  }),
  z.object({
    kind: z.literal('WITHHOLDING_CONCEPT'),
    id: z.string().uuid().optional().nullable(),
    code: z.string().trim().min(2).max(40).transform((s) => s.toUpperCase()),
    name: z.string().trim().min(2).max(140),
    tax_category: z.enum(['INDIRECT_TAX', 'INCOME_TAX', 'LOCAL_TAX']),
    external_concept_code: z.string().trim().max(32).optional().nullable(),
    voucher_type_code: z.string().trim().max(32).optional().nullable(),
    party_type_filter: z.enum(['INDIVIDUAL', 'COMPANY', 'NON_RESIDENT']).optional().nullable(),
    base_type: z.enum(['TAX_AMOUNT', 'TAXABLE_SUBTOTAL']),
    min_base_primary: z.number().min(0).default(0),
    rate_percent: z.number().gt(0).max(100),
    fixed_subtract_primary: z.number().min(0).default(0),
    is_active: z.boolean().default(true),
  }),
]);

export async function GET(
  _request: NextRequest,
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
      throw new TenantAuthError('Sin permisos para consultar tasas fiscales.', 403);
    }

    return await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const ratesRes = await client.query(
        `SELECT * FROM tax_rates ORDER BY tax_scope ASC, is_default DESC, rate_percent ASC`
      );
      const conceptsRes = await client.query(
        `SELECT * FROM withholding_concepts ORDER BY tax_category ASC, rate_percent ASC`
      );
      return NextResponse.json({
        success: true,
        tax_rates: ratesRes.rows,
        withholding_concepts: conceptsRes.rows,
      });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error listando tasas', {
      defaultStatus: 500,
      logLabel: '[fiscal/taxes GET]',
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
      throw new TenantAuthError('Sin permisos para editar catálogo de impuestos y retenciones.', 403);
    }
    assertGlobalStoreAccess(ctx, 'catálogo de impuestos y retenciones');

    const parsed = taxesActionSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Datos inválidos', details: parsed.error.flatten() }, { status: 400 });
    }
    const d = parsed.data;

    return await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      if (d.kind === 'TAX_RATE') {
        if (d.is_default && d.tax_scope === 'LINE_TAX') {
          await client.query(`UPDATE tax_rates SET is_default = false WHERE tax_scope = 'LINE_TAX'`);
        }
        const res = await client.query(
          `INSERT INTO tax_rates (
             code, name, tax_scope, tax_category, rate_percent, is_exempt, is_inclusive,
             applies_to_currencies, applies_to_methods, is_default, is_active
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (code) DO UPDATE SET
             name = EXCLUDED.name, tax_scope = EXCLUDED.tax_scope, tax_category = EXCLUDED.tax_category,
             rate_percent = EXCLUDED.rate_percent, is_exempt = EXCLUDED.is_exempt, is_inclusive = EXCLUDED.is_inclusive,
             applies_to_currencies = EXCLUDED.applies_to_currencies, applies_to_methods = EXCLUDED.applies_to_methods,
             is_default = EXCLUDED.is_default, is_active = EXCLUDED.is_active
           RETURNING *`,
          [
            d.code,
            d.name,
            d.tax_scope,
            d.tax_category,
            d.rate_percent,
            d.is_exempt || d.rate_percent === 0,
            d.is_inclusive,
            d.applies_to_currencies?.length ? d.applies_to_currencies : null,
            d.applies_to_methods?.length ? d.applies_to_methods : null,
            d.is_default,
            d.is_active,
          ]
        );
        return NextResponse.json({ success: true, tax_rate: res.rows[0] }, { status: 201 });
      }

      const res = await client.query(
        `INSERT INTO withholding_concepts (
           code, name, tax_category, external_concept_code, voucher_type_code,
           party_type_filter, base_type, min_base_primary, rate_percent, fixed_subtract_primary, is_active
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name, tax_category = EXCLUDED.tax_category,
           external_concept_code = EXCLUDED.external_concept_code, voucher_type_code = EXCLUDED.voucher_type_code,
           party_type_filter = EXCLUDED.party_type_filter, base_type = EXCLUDED.base_type,
           min_base_primary = EXCLUDED.min_base_primary, rate_percent = EXCLUDED.rate_percent,
           fixed_subtract_primary = EXCLUDED.fixed_subtract_primary, is_active = EXCLUDED.is_active
         RETURNING *`,
        [
          d.code,
          d.name,
          d.tax_category,
          d.external_concept_code || null,
          d.voucher_type_code || null,
          d.party_type_filter || null,
          d.base_type,
          d.min_base_primary,
          d.rate_percent,
          d.fixed_subtract_primary,
          d.is_active,
        ]
      );
      return NextResponse.json({ success: true, withholding_concept: res.rows[0] }, { status: 201 });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error guardando tarifa', {
      defaultStatus: 400,
      logLabel: '[fiscal/taxes POST]',
    });
  }
}
