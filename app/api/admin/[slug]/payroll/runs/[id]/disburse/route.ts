import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const disburseSchema = z.object({
  account_id: z.string().uuid('ID de cuenta de tesorería requerido'),
  disbursement_method: z.enum(['TRANSFER', 'PAGO_MOVIL', 'ZELLE', 'CASH', 'BINANCE', 'OTHER']).default('TRANSFER'),
  reference: z.string().trim().optional().nullable(),
  shift_id: z.string().uuid('ID de turno inválido').optional().nullable(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payroll_hr');
    const { tenant, staffProfileId } = ctx;

    const body = await request.json();
    const validated = disburseSchema.parse(body);

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      if (validated.shift_id) {
        const shiftRes = await client.query(
          `SELECT cs.status, cr.store_id
           FROM cash_shifts cs
           JOIN cash_registers cr ON cr.id = cs.register_id
           WHERE cs.id = $1 LIMIT 1`,
          [validated.shift_id]
        );
        if (shiftRes.rowCount === 0 || shiftRes.rows[0].status !== 'OPEN') {
          throw new TenantAuthError('El turno de caja seleccionado no existe o ya cerró.', 400);
        }
        await resolveOperationalStoreId(ctx, shiftRes.rows[0].store_id);
      }

      const res = await client.query(
        'SELECT platform.rpc_pay_disburse_run($1, $2, $3, $4, $5, $6, $7) as result',
        [
          tenant.db_schema_name,
          id,
          validated.account_id,
          validated.disbursement_method,
          validated.reference || null,
          staffProfileId,
          validated.shift_id || null,
        ]
      );

      const result = res.rows[0]?.result;
      return NextResponse.json(result);
    });
  } catch (error: any) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message || 'Datos inválidos' }, { status: 400 });
    }
    console.error('Error in POST /payroll/runs/[id]/disburse:', error);
    return NextResponse.json({ error: error.message || 'Error al liquidar nómina' }, { status: 500 });
  }
}
