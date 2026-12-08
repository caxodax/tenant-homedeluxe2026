import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { fetchTenantPaymentMethods } from '@/lib/payment-methods';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const createMovementSchema = z.object({
  shift_id: z.string().uuid('shift_id inválido'),
  client_movement_id: z.string().uuid().optional().nullable(),
  movement_type: z.enum(['CASH_IN', 'CASH_OUT_EXPENSE', 'SAFE_DROP']),
  method: z.string().trim().min(2).max(40).default('CASH_USD'),
  currency: z.string().trim().min(2).max(10).optional(),
  amount_original: z.coerce.number().positive('El monto debe ser mayor a 0'),
  amount_primary: z.coerce.number().positive().optional(),
  amount_secondary: z.coerce.number().min(0).optional(),
  exchange_rate_applied: z.coerce.number().positive().optional(),
  reason_category: z.string().trim().min(2).max(60).default('GENERAL'),
  notes: z.string().trim().min(2, 'Describe el motivo del movimiento').max(500),
  proof_image_url: z.string().trim().max(600).optional().nullable(),
});

function handleError(err: unknown) {
  if (err instanceof TenantAuthError) {
    return NextResponse.json({ error: err.message }, { status: err.statusCode });
  }
  console.error('POS Shift Movements API error:', err);
  return NextResponse.json(
    { error: err instanceof Error ? err.message : 'Error en movimiento de caja' },
    { status: 400 }
  );
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'pos');
    const shiftId = request.nextUrl.searchParams.get('shift_id') || '';
    if (!z.string().uuid().safeParse(shiftId).success) {
      return NextResponse.json({ error: 'shift_id requerido' }, { status: 400 });
    }

    const movements = await withTenantDb(ctx.tenant.db_schema_name, null, async (client) => {
      const shiftRes = await client.query(
        `SELECT cs.id, cr.store_id
         FROM cash_shifts cs
         JOIN cash_registers cr ON cr.id = cs.register_id
         WHERE cs.id = $1 LIMIT 1`,
        [shiftId]
      );
      if (shiftRes.rowCount === 0) {
        throw new TenantAuthError('Turno de caja no encontrado', 404);
      }
      await resolveOperationalStoreId(ctx, shiftRes.rows[0].store_id);

      const res = await client.query(
        `SELECT * FROM cash_shift_movements WHERE shift_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [shiftId]
      );
      return res.rows;
    });

    return NextResponse.json({ success: true, movements });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'pos');
    const { tenant, staff, activePlugins } = ctx;

    const body = await request.json();
    const parsed = createMovementSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const payload = await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const [shiftRes, setRes] = await Promise.all([
        client.query(
          `SELECT cs.id, cs.status, cr.store_id
           FROM cash_shifts cs
           JOIN cash_registers cr ON cr.id = cs.register_id
           WHERE cs.id = $1 LIMIT 1`,
          [d.shift_id]
        ),
        client.query(
          `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
                  COALESCE(NULLIF(secondary_currency, ''), 'VES') AS secondary_currency,
                  COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate
           FROM settings WHERE key = 'general' LIMIT 1`
        ),
      ]);

      if (shiftRes.rowCount === 0) {
        throw new TenantAuthError('Turno de caja no encontrado', 404);
      }
      await resolveOperationalStoreId(ctx, shiftRes.rows[0].store_id);

      const pCur = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
      const sCur = String(setRes.rows[0]?.secondary_currency || 'VES').toUpperCase();
      const rate = Math.max(Number(d.exchange_rate_applied || setRes.rows[0]?.exchange_rate || 1), 0.0001);
      const methodUpper = d.method.toUpperCase();
      const cur = (
        d.currency || (methodUpper === 'CASH_LOCAL' || methodUpper === 'PAGO_MOVIL' ? sCur : pCur)
      ).toUpperCase();

      const amountOriginal = Number(d.amount_original.toFixed(2));
      const isSecondary = cur !== pCur && sCur !== pCur;
      const amountPrimary = Number(
        (d.amount_primary ?? (isSecondary && rate > 0 ? amountOriginal / rate : amountOriginal)).toFixed(2)
      );
      const amountSecondary = Number(
        (d.amount_secondary ?? (isSecondary ? amountOriginal : amountPrimary * rate)).toFixed(2)
      );

      const rpcData = {
        client_movement_id: d.client_movement_id || null,
        shift_id: d.shift_id,
        movement_type: d.movement_type,
        method: methodUpper,
        currency: cur,
        amount_original: amountOriginal,
        amount_primary: amountPrimary,
        amount_secondary: amountSecondary,
        exchange_rate_applied: rate,
        reason_category: d.reason_category,
        notes: d.notes,
        proof_image_url: d.proof_image_url || null,
      };

      const rpcRes = await client.query(
        `SELECT platform.rpc_core_record_shift_movement($1::text, $2::jsonb, $3::uuid, $4::text, $5::text) AS res`,
        [tenant.db_schema_name, JSON.stringify(rpcData), ctx.staffProfileId, staff.full_name, staff.role]
      );

      const [sumRes, rawMethods, movRes] = await Promise.all([
        client.query(`SELECT platform.rpc_core_compute_shift_expected($1::text, $2::uuid) AS res`, [
          tenant.db_schema_name,
          d.shift_id,
        ]),
        fetchTenantPaymentMethods(client, { activePlugins, onlyActive: true, channel: 'pos' }),
        client.query(`SELECT * FROM cash_shift_movements WHERE shift_id = $1 ORDER BY created_at DESC LIMIT 50`, [
          d.shift_id,
        ]),
      ]);

      const summary = sumRes.rows[0]?.res || {};
      const expectedByMethod: Record<string, number> = summary.expectedByMethod || {};
      const methods = rawMethods.map((m) => ({ code: m.code, name: m.name, currency: m.currency }));
      const seen = new Set(methods.map((m) => m.code));
      for (const k of Object.keys(expectedByMethod)) {
        if (!seen.has(k)) {
          methods.push({
            code: k,
            name: k === 'CASH_LOCAL' ? `Efectivo ${sCur}` : k,
            currency: k === 'CASH_LOCAL' ? sCur : pCur,
          });
        }
      }

      return {
        movement: rpcRes.rows[0]?.res,
        active_summary: { ...summary, methods },
        shift_movements: movRes.rows,
      };
    });

    return NextResponse.json({ success: true, ...payload }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}
