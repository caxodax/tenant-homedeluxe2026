import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const registerPaymentSchema = z
  .object({
    account_id: z.string().uuid('ID de cuenta requerido'),
    amount_primary: z.number().positive('El monto a abonar debe ser mayor a 0').optional(),
    amount_usd: z.number().positive('El monto a abonar debe ser mayor a 0').optional(),
    amount_original: z.number().positive().optional(),
    currency: z.string().trim().optional(),
    exchange_rate_applied: z.number().positive().default(1.0),
    payment_method: z.string().trim().min(2, 'Método de pago requerido'),
    reference: z.string().trim().optional().nullable(),
    tranche_id: z.string().uuid().optional().nullable(),
    shift_id: z.string().uuid().optional().nullable(),
    fee_amount_primary: z.number().min(0).optional(),
    fee_amount_usd: z.number().min(0).optional(),
    notes: z.string().trim().optional().nullable(),
    withholding: z
      .object({
        certificate_number: z.string().trim().min(2).max(48),
        concept_id: z.string().uuid().optional().nullable(),
        document_id: z.string().uuid().optional().nullable(),
        proof_r2_key: z.string().trim().max(300).optional().nullable(),
      })
      .optional()
      .nullable(),
  })
  .refine((d) => (d.amount_primary ?? d.amount_usd) !== undefined, {
    message: 'El monto a abonar es requerido',
    path: ['amount_primary'],
  });

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'cxc', 'credit_cxc');
    const { tenant, staff } = ctx;
    const staffProfileId = ctx.isSuperAdmin ? null : staff.id;
    const body = await request.json();
    const parsed = registerPaymentSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos de abono inválidos', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const data = parsed.data;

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

      const setRes = await client.query(
        `SELECT COALESCE(primary_currency, 'USD') AS primary_currency FROM settings WHERE key = 'general' LIMIT 1`
      );
      const primaryCurrency = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();

      const accRes = await client.query(
        `SELECT * FROM cxc_accounts WHERE id = $1 FOR UPDATE`,
        [data.account_id]
      );

      if (accRes.rows.length === 0) {
        throw new Error('Cuenta no encontrada');
      }

      const account = accRes.rows[0];
      const balanceBeforePrimary = Number(account.balance_primary ?? account.balance_usd ?? 0);
      const prevPaidPrimary = Number(account.total_paid_primary ?? account.total_paid_usd ?? 0);

      if (account.status === 'SETTLED' || balanceBeforePrimary <= 0) {
        throw new Error('Esta cuenta ya se encuentra totalmente liquidada');
      }

      if (account.status === 'CANCELLED') {
        throw new Error('No se pueden registrar abonos en una cuenta cancelada');
      }

      const amountPrimary = Number((data.amount_primary ?? data.amount_usd ?? 0).toFixed(2));
      const feeAmountPrimary = Number((data.fee_amount_primary ?? data.fee_amount_usd ?? 0).toFixed(2));

      // CF-04: Si es pago mediante comprobante de retención fiscal con documento vinculado, delegar al RPC maestro-detalle
      if (data.payment_method === 'WITHHOLDING_CERT' && data.withholding?.certificate_number) {
        let docId = data.withholding.document_id || null;
        if (!docId && account.order_id) {
          const dRes = await client.query(
            `SELECT id FROM commercial_documents WHERE source_order_id = $1 AND status = 'ISSUED' ORDER BY created_at DESC LIMIT 1`,
            [account.order_id]
          );
          docId = dRes.rows[0]?.id || null;
        }
        if (docId) {
          const wRes = await client.query(
            `SELECT platform.rpc_core_record_withholding($1, $2::jsonb, $3) AS res`,
            [
              tenant.db_schema_name,
              JSON.stringify({
                direction: 'INBOUND_SALE',
                certificate_number: data.withholding.certificate_number,
                proof_r2_key: data.withholding.proof_r2_key || null,
                shift_id: data.shift_id || null,
                record_order_payment: true,
                lines: [
                  {
                    document_id: docId,
                    concept_id: data.withholding.concept_id || null,
                    withholding_rate_percent: data.withholding.concept_id ? undefined : 100,
                  },
                ],
              }),
              staffProfileId,
            ]
          );
          const balAfterRes = await client.query(`SELECT balance_primary FROM cxc_accounts WHERE id = $1`, [account.id]);
          const balAfter = Number(balAfterRes.rows[0]?.balance_primary ?? 0);
          return NextResponse.json({
            success: true,
            withholding: wRes.rows[0].res,
            balance_before_primary: balanceBeforePrimary,
            balance_after_primary: balAfter,
            balance_before_usd: balanceBeforePrimary,
            balance_after_usd: balAfter,
            is_settled: balAfter <= 0.005,
            receipt_number: data.withholding.certificate_number,
          });
        }
      }

      if (amountPrimary > balanceBeforePrimary + 0.009) {
        throw new Error(
          `El monto (${amountPrimary} ${primaryCurrency}) excede el saldo pendiente (${balanceBeforePrimary} ${primaryCurrency})`
        );
      }

      const balanceAfterPrimary = Math.max(0, Number((balanceBeforePrimary - amountPrimary).toFixed(2)));
      const newTotalPaidPrimary = Number((prevPaidPrimary + amountPrimary).toFixed(2));
      const isSettled = balanceAfterPrimary <= 0.0;

      const now = new Date();
      const yyyymm = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
      const seqRes = await client.query(
        `SELECT nextval($1) AS seq`,
        [`"${tenant.db_schema_name}".cxc_receipt_seq`]
      );
      const receiptNumber = `REC-${yyyymm}-${String(seqRes.rows[0].seq).padStart(5, '0')}`;

      const exRate = Number(data.exchange_rate_applied || 1.0);
      const payCurrency = String(data.currency || primaryCurrency).toUpperCase();
      const origAmt =
        data.amount_original !== undefined
          ? Number(data.amount_original.toFixed(2))
          : payCurrency === primaryCurrency
            ? amountPrimary
            : Number((amountPrimary * exRate).toFixed(2));

      const insertPaymentRes = await client.query(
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
          $1, $2, $3, $4, $4, $5, $6, $7, $8, $9, $10, $10, $11, $11, $12, $13, $14, false
        ) RETURNING *`,
        [
          receiptNumber,
          account.id,
          data.tranche_id || null,
          amountPrimary,
          origAmt,
          payCurrency,
          exRate,
          data.payment_method,
          data.reference || null,
          balanceBeforePrimary,
          balanceAfterPrimary,
          staffProfileId,
          data.notes || null,
          data.shift_id || null,
        ]
      );

      const newPayment = insertPaymentRes.rows[0];

      let newCustody = account.custody_status;
      if (account.account_type === 'LAYAWAY' && isSettled) {
        newCustody = 'RELEASED_FOR_DELIVERY';
      }

      await client.query(
        `UPDATE cxc_accounts
         SET
           balance_primary = $1,
           balance_usd = $1,
           total_paid_primary = $2,
           total_paid_usd = $2,
           status = $3,
           custody_status = $4,
           closed_at = CASE WHEN $3 = 'SETTLED' THEN now() ELSE closed_at END,
           updated_at = now()
         WHERE id = $5`,
        [
          balanceAfterPrimary,
          newTotalPaidPrimary,
          isSettled ? 'SETTLED' : account.status,
          newCustody,
          account.id,
        ]
      );

      if (data.tranche_id) {
        await client.query(
          `UPDATE cxc_financing_tranches
           SET
             settled_amount_primary = settled_amount_primary + $1,
             settled_amount_usd = settled_amount_usd + $1,
             fee_amount_primary = fee_amount_primary + $2,
             fee_amount_usd = fee_amount_usd + $2,
             settled_date = CURRENT_DATE,
             status = 'SETTLED',
             settlement_reference = $3,
             settled_by = $4,
             updated_at = now()
           WHERE id = $5`,
          [amountPrimary, feeAmountPrimary, data.reference || null, staffProfileId, data.tranche_id]
        );
      }

      return NextResponse.json({
        success: true,
        payment: newPayment,
        balance_before_primary: balanceBeforePrimary,
        balance_after_primary: balanceAfterPrimary,
        balance_before_usd: balanceBeforePrimary,
        balance_after_usd: balanceAfterPrimary,
        is_settled: isSettled,
        receipt_number: receiptNumber,
      });
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error registering payment:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error al registrar abono' },
      { status: 500 }
    );
  }
}
