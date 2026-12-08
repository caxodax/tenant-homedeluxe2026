import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const settleTrancheSchema = z
  .object({
    settled_amount_primary: z.number().positive('El monto liquidado debe ser mayor a 0').optional(),
    settled_amount_usd: z.number().positive('El monto liquidado debe ser mayor a 0').optional(),
    fee_amount_primary: z.number().min(0).optional(),
    fee_amount_usd: z.number().min(0).optional(),
    settlement_reference: z.string().trim().min(2, 'Referencia de liquidación requerida'),
    shift_id: z.string().uuid().optional().nullable(),
    notes: z.string().trim().optional().nullable(),
  })
  .refine((d) => (d.settled_amount_primary ?? d.settled_amount_usd) !== undefined, {
    message: 'El monto liquidado es requerido',
    path: ['settled_amount_primary'],
  });

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    const ctx = await requireTenantStaffApi(slug, 'cxc', 'credit_cxc');
    const { tenant, staff } = ctx;
    const staffProfileId = ctx.isSuperAdmin ? null : staff.id;
    const body = await request.json();
    const parsed = settleTrancheSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const settledAmountPrimary = Number((data.settled_amount_primary ?? data.settled_amount_usd ?? 0).toFixed(2));
    const feeAmountPrimary = Number((data.fee_amount_primary ?? data.fee_amount_usd ?? 0).toFixed(2));

    return await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      if (data.shift_id) {
        const shiftRes = await client.query(
          `SELECT cs.status, cr.store_id
           FROM cash_shifts cs
           JOIN cash_registers cr ON cr.id = cs.register_id
           WHERE cs.id = $1 LIMIT 1`,
          [data.shift_id]
        );
        if (shiftRes.rowCount === 0 || shiftRes.rows[0].status !== 'OPEN') {
          throw new TenantAuthError('El turno de caja seleccionado no existe o ya cerró.', 400);
        }
        await resolveOperationalStoreId(ctx, shiftRes.rows[0].store_id);
      }

      const [setRes, trancheRes] = await Promise.all([
        client.query(
          `SELECT COALESCE(primary_currency, 'USD') AS primary_currency FROM settings WHERE key = 'general' LIMIT 1`
        ),
        client.query(
          `SELECT t.*, a.id AS account_id, a.balance_primary, a.balance_usd, a.total_paid_primary, a.total_paid_usd
           FROM cxc_financing_tranches t
           JOIN cxc_accounts a ON a.id = t.account_id
           WHERE t.id = $1
           FOR UPDATE`,
          [id]
        ),
      ]);

      if (trancheRes.rows.length === 0) {
        throw new Error('Bloque financiero no encontrado');
      }

      const primaryCurrency = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
      const tranche = trancheRes.rows[0];

      await client.query(
        `UPDATE cxc_financing_tranches
         SET
           settled_amount_primary = $1,
           settled_amount_usd = $1,
           fee_amount_primary = $2,
           fee_amount_usd = $2,
           settled_date = CURRENT_DATE,
           status = 'SETTLED',
           settlement_reference = $3,
           settled_by = $4,
           notes = $5,
           updated_at = now()
         WHERE id = $6`,
        [
          settledAmountPrimary,
          feeAmountPrimary,
          data.settlement_reference,
          staffProfileId,
          data.notes || null,
          id,
        ]
      );

      const now = new Date();
      const yyyymm = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
      const seqRes = await client.query(
        `SELECT nextval($1) AS seq`,
        [`"${tenant.db_schema_name}".cxc_receipt_seq`]
      );
      const receiptNumber = `REC-${yyyymm}-${String(seqRes.rows[0].seq).padStart(5, '0')}`;
      const balanceBeforePrimary = Number(tranche.balance_primary ?? tranche.balance_usd ?? 0);
      const balanceAfterPrimary = Math.max(0, Number((balanceBeforePrimary - settledAmountPrimary).toFixed(2)));
      const newTotalPaidPrimary = Number(
        (Number(tranche.total_paid_primary ?? tranche.total_paid_usd ?? 0) + settledAmountPrimary).toFixed(2)
      );
      const isSettled = balanceAfterPrimary <= 0.0;

      await client.query(
        `INSERT INTO cxc_payments (
          receipt_number,
          account_id,
          tranche_id,
          amount_primary,
          amount_usd,
          amount_original,
          currency,
          exchange_rate_applied,
          payment_method,
          reference,
          balance_before_primary,
          balance_before_usd,
          balance_after_primary,
          balance_after_usd,
          received_by,
          notes,
          shift_id,
          is_down_payment
        ) VALUES (
          $1, $2, $3, $4, $4, $4, $5, 1.0, 'CASHEA_SETTLEMENT', $6, $7, $7, $8, $8, $9, $10, $11, false
        )`,
        [
          receiptNumber,
          tranche.account_id,
          id,
          settledAmountPrimary,
          primaryCurrency,
          data.settlement_reference,
          balanceBeforePrimary,
          balanceAfterPrimary,
          staffProfileId,
          `Liquidación BNPL (${tranche.tranche_name}) - Retención fee: ${feeAmountPrimary} ${primaryCurrency}`,
          data.shift_id || null,
        ]
      );

      await client.query(
        `UPDATE cxc_accounts
         SET
           balance_primary = $1,
           balance_usd = $1,
           total_paid_primary = $2,
           total_paid_usd = $2,
           status = $3,
           closed_at = CASE WHEN $3 = 'SETTLED' THEN now() ELSE closed_at END,
           updated_at = now()
         WHERE id = $4`,
        [balanceAfterPrimary, newTotalPaidPrimary, isSettled ? 'SETTLED' : 'CURRENT', tranche.account_id]
      );

      return NextResponse.json({
        success: true,
        message: 'Bloque liquidado exitosamente',
        receipt_number: receiptNumber,
      });
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error settling tranche:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error al liquidar bloque' },
      { status: 500 }
    );
  }
}
