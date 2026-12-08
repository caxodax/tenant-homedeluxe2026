import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const quarantineSchema = z.object({
  store_id: z.string().uuid().optional().nullable(),
  product_id: z.string().uuid(),
  variant_id: z.string().uuid().optional().nullable(),
  quantity: z.coerce.number().positive('La cantidad debe ser mayor a 0'),
  direction: z.enum(['TO_QUARANTINE', 'RELEASE_TO_SELLABLE']),
  notes: z.string().trim().min(2, 'Indica un motivo para mover a/desde cuarentena').max(300),
  batch_id: z.string().uuid().optional().nullable(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    const body = await request.json();
    const parsed = quarantineSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const storeId = await resolveOperationalStoreId(ctx, d.store_id ?? null);
    if (!storeId) {
      return NextResponse.json({ error: 'No se pudo determinar la sucursal activa' }, { status: 400 });
    }

    const out = await withTenantDb(ctx.tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const res = await client.query(
        `SELECT platform.rpc_core_toggle_quarantine(
           $1::text, $2::uuid, $3::uuid, $4::uuid, $5::numeric, $6::text, $7::text, $8::uuid, $9::uuid
         ) AS res`,
        [
          ctx.tenant.db_schema_name,
          storeId,
          d.product_id,
          d.variant_id || null,
          d.quantity,
          d.direction,
          d.notes,
          ctx.staffProfileId,
          d.batch_id || null,
        ]
      );
      const result = res.rows[0]?.res;
      if (!result?.success) {
        throw new Error(result?.error || 'No se pudo actualizar cuarentena');
      }
      return result;
    });

    invalidateTenantCache(slug, 'catalog');
    return NextResponse.json(out);
  } catch (err) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    const message = err instanceof Error ? err.message : 'Error moviendo stock de cuarentena';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
