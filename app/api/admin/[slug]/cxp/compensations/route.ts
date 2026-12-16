import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  requireTenantStaffApi,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const recordCompSchema = z.object({
  from_supplier_id: z.string().uuid('Proveedor origen requerido (quien entregó material / ej. Sheraton)'),
  to_supplier_id: z.string().uuid('Proveedor destino requerido (quien retiró el material / ej. Fabiana)'),
  amount_primary: z.number().positive('El monto a compensar debe ser mayor a 0').optional(),
  amount_usd: z.number().positive().optional(),
  reason: z.string().trim().min(3, 'Indique el motivo del cruce de cuentas'),
  from_bill_id: z.string().uuid().optional().nullable(),
  to_bill_id: z.string().uuid().optional().nullable(),
  idempotency_key: z.string().trim().max(120).optional().nullable(),
}).refine(data => data.amount_primary !== undefined || data.amount_usd !== undefined, {
  message: 'El monto a compensar debe ser mayor a 0',
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payables_cxp');
    assertGlobalStoreAccess(ctx, 'compensaciones entre proveedores CxP');
    const { tenant } = ctx;

    const sp = request.nextUrl.searchParams;
    const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(sp.get('limit') || '100', 10) || 100));
    const offset = (page - 1) * limit;

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const query = `
        SELECT 
          c.id,
          c.compensation_number,
          c.from_supplier_id,
          sf.name as from_supplier_name,
          c.to_supplier_id,
          st.name as to_supplier_name,
          c.from_bill_id,
          bf.internal_number as from_bill_number,
          c.to_bill_id,
          bt.internal_number as to_bill_number,
          c.amount_primary,
          COALESCE(c.amount_primary, c.amount_usd) as amount_usd,
          c.reason,
          c.created_at,
          sp.full_name as authorized_by_name,
          COUNT(*) OVER()::int AS _total_count
        FROM ${tenant.db_schema_name}.cxp_compensations c
        JOIN ${tenant.db_schema_name}.cxp_suppliers sf ON sf.id = c.from_supplier_id
        JOIN ${tenant.db_schema_name}.cxp_suppliers st ON st.id = c.to_supplier_id
        LEFT JOIN ${tenant.db_schema_name}.cxp_bills bf ON bf.id = c.from_bill_id
        LEFT JOIN ${tenant.db_schema_name}.cxp_bills bt ON bt.id = c.to_bill_id
        LEFT JOIN ${tenant.db_schema_name}.staff_profiles sp ON sp.id = c.authorized_by
        ORDER BY c.created_at DESC
        LIMIT $1 OFFSET $2;
      `;

      const res = await client.query(query, [limit, offset]);
      let total = Number(res.rows[0]?._total_count ?? 0);
      if (page > 1 && res.rows.length === 0) {
        const cnt = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM ${tenant.db_schema_name}.cxp_compensations`
        );
        total = Number(cnt.rows[0]?.total ?? 0);
      }

      return NextResponse.json({
        success: true,
        compensations: res.rows.map((r) => {
          const rest = { ...r };
          delete rest._total_count;
          const amt = parseFloat(r.amount_primary ?? r.amount_usd) || 0;
          return {
            ...rest,
            amount_primary: amt,
            amount_usd: amt,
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
    return safeApiErrorResponse(err, 'Error al listar compensaciones', {
      defaultStatus: 500,
      logLabel: '[cxp/compensations GET]',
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
    assertGlobalStoreAccess(ctx, 'compensaciones entre proveedores CxP');
    const { tenant, staffProfileId } = ctx;
    const body = await request.json();
    const headerKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const data = recordCompSchema.parse({
      ...body,
      idempotency_key: headerKey ?? body?.idempotency_key,
    });
    const idempKey = data.idempotency_key ?? headerKey ?? null;
    const amountPrimary = data.amount_primary ?? data.amount_usd!;

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const res = await client.query(`
        SELECT platform.rpc_cxp_record_compensation($1, $2, $3, $4, $5, $6, $7, $8, $9) as result;
      `, [
        tenant.db_schema_name,
        data.from_supplier_id,
        data.to_supplier_id,
        amountPrimary,
        data.reason,
        staffProfileId,
        data.from_bill_id || null,
        data.to_bill_id || null,
        idempKey,
      ]);

      const result = res.rows[0]?.result;
      if (!result?.success) {
        throw new TenantAuthError(result?.message || 'Error al registrar compensación', 400);
      }

      return NextResponse.json({
        success: true,
        compensation: result,
      }, { status: result?.idempotent ? 200 : 201 });
    });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al registrar compensación', {
      defaultStatus: 500,
      logLabel: '[cxp/compensations POST]',
    });
  }
}
