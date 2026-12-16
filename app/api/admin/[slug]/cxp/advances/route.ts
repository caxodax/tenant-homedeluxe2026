import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const registerAdvanceSchema = z.object({
  supplier_id: z.string().uuid('ID de proveedor requerido'),
  amount_primary: z.number().positive('El monto debe ser mayor a 0').optional(),
  amount_usd: z.number().positive('El monto debe ser mayor a 0').optional(),
  account_id: z.string().uuid('ID de cuenta de pago requerido'),
  currency: z.string().default('USD'),
  original_amount: z.number().positive('El monto original debe ser mayor a 0').optional(),
  exchange_rate: z.number().positive('La tasa debe ser mayor a 0').default(1.0),
  purpose: z.string().trim().min(3, 'Indique el propósito o motivo del anticipo (ej. compra de madera)'),
  link_option: z.enum(['LINK_EXISTING', 'UNLINKED']).default('UNLINKED'),
  bill_id: z.string().uuid().optional().nullable(),
  idempotency_key: z.string().trim().uuid().optional().nullable(),
}).refine(data => (data.amount_primary ?? data.amount_usd) !== undefined, {
  message: 'El monto del anticipo es requerido',
  path: ['amount_primary'],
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
    const scope = await resolveAccessibleStoreScope(ctx, searchParams.get('store_id'));

    const rawSupplierId = searchParams.get('supplier_id');
    const supplierId = rawSupplierId ? assertValidUuid(rawSupplierId, 'supplier_id') : null;
    const status = searchParams.get('status') || 'ALL';

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const conditions: string[] = ['1=1'];
      const values: unknown[] = [];
      let paramIdx = 1;

      if (scope.storeIds !== null) {
        conditions.push(`pa.store_id = ANY($${paramIdx++}::uuid[])`);
        values.push(scope.storeIds);
      }
      if (supplierId) {
        conditions.push(`a.supplier_id = $${paramIdx++}`);
        values.push(supplierId);
      }
      if (status !== 'ALL') {
        conditions.push(`a.status = $${paramIdx++}`);
        values.push(status);
      }

      const query = `
        SELECT 
          a.id,
          a.advance_number,
          a.supplier_id,
          s.name as supplier_name,
          a.amount_primary,
          a.amount_usd,
          a.applied_primary,
          a.applied_usd,
          (a.amount_primary - a.applied_primary) as remaining_primary,
          (a.amount_primary - a.applied_primary) as remaining_usd,
          a.account_id,
          pa.name as account_name,
          a.currency,
          a.original_amount,
          a.exchange_rate,
          a.purpose,
          a.status,
          a.created_at,
          COALESCE(
            (SELECT json_agg(
              json_build_object(
                'id', app.id,
                'bill_id', app.bill_id,
                'bill_number', b.internal_number,
                'amount_primary', app.amount_primary,
                'amount_usd', app.amount_usd,
                'applied_at', app.applied_at
              )
            ) FROM ${tenant.db_schema_name}.cxp_advance_applications app
              JOIN ${tenant.db_schema_name}.cxp_bills b ON b.id = app.bill_id
              WHERE app.advance_id = a.id
            ), '[]'::json
          ) as applications
        FROM ${tenant.db_schema_name}.cxp_advances a
        JOIN ${tenant.db_schema_name}.cxp_suppliers s ON s.id = a.supplier_id
        JOIN ${tenant.db_schema_name}.cxp_payment_accounts pa ON pa.id = a.account_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY a.created_at DESC;
      `;

      const res = await client.query(query, values);

      return NextResponse.json({
        success: true,
        advances: res.rows.map((r) => {
          const amt = parseFloat(r.amount_primary ?? r.amount_usd) || 0;
          const app = parseFloat(r.applied_primary ?? r.applied_usd) || 0;
          const rem = parseFloat(r.remaining_primary ?? r.remaining_usd) || 0;
          return {
            ...r,
            amount_primary: amt,
            amount_usd: amt,
            applied_primary: app,
            applied_usd: app,
            remaining_primary: rem,
            remaining_usd: rem,
            original_amount: parseFloat(r.original_amount) || 0,
          };
        }),
      });
    });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al listar anticipos', {
      defaultStatus: 500,
      logLabel: '[cxp/advances GET]',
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
    const { tenant, staff } = ctx;
    const staffProfileId = ctx.isSuperAdmin ? null : staff.id;
    const scope = await resolveAccessibleStoreScope(ctx);
    const body = await request.json();
    const data = registerAdvanceSchema.parse(body);
    const amountPrimary = data.amount_primary ?? data.amount_usd ?? 0;
    const idempotencyKey = extractIdempotencyKey(data.idempotency_key, request.headers) ?? null;

    return await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      if (scope.storeIds !== null) {
        const accScopeRes = await client.query<{ store_id: string | null }>(
          `SELECT store_id FROM cxp_payment_accounts WHERE id = $1 LIMIT 1`,
          [data.account_id]
        );
        if ((accScopeRes.rowCount || 0) === 0) {
          throw new TenantAuthError('La cuenta de tesorería no existe', 404);
        }
        assertStoreInScope(scope, accScopeRes.rows[0].store_id, 'cuenta de pago', {
          allowNullForGlobalOnly: true,
        });
        if (data.bill_id) {
          const billScopeRes = await client.query<{ store_id: string | null }>(
            `SELECT gr.store_id
             FROM cxp_bills b
             LEFT JOIN cxp_goods_receipts gr ON gr.id = b.goods_receipt_id
             WHERE b.id = $1 LIMIT 1`,
            [data.bill_id]
          );
          if ((billScopeRes.rowCount || 0) === 0) {
            throw new TenantAuthError('Factura CxP vinculada no encontrada', 404);
          }
          assertStoreInScope(scope, billScopeRes.rows[0].store_id, 'factura CxP', {
            allowNullForGlobalOnly: true,
          });
        }
      }
      const res = await client.query(
        `SELECT platform.rpc_cxp_register_advance(
          $1::text, $2::uuid, $3::numeric, $4::uuid, $5::text,
          $6::numeric, $7::text, $8::uuid, $9::text, $10::uuid, $11::jsonb,
          $12::text, $13::numeric
        ) AS result;`,
        [
          tenant.db_schema_name,
          data.supplier_id,
          amountPrimary,
          data.account_id,
          data.currency,
          data.exchange_rate,
          data.purpose,
          staffProfileId,
          data.link_option,
          data.bill_id || null,
          null,
          idempotencyKey,
          data.original_amount ?? null,
        ]
      );

      const result = res.rows[0]?.result;
      if (!result?.success) {
        throw new TenantAuthError(result?.message || 'Error al registrar anticipo', 400);
      }

      return NextResponse.json({
        success: true,
        advance: result,
      }, { status: 201 });
    });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al registrar anticipo', {
      defaultStatus: 500,
      logLabel: '[cxp/advances POST]',
    });
  }
}
