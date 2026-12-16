import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { isValidTenantScopedMediaRef } from '@/lib/r2';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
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
    idempotency_key: z.string().trim().uuid().optional().nullable(),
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
    const headerKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const parsed = registerPaymentSchema.safeParse({
      ...body,
      idempotency_key: headerKey ?? body?.idempotency_key,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos de abono inválidos', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const idempKey = data.idempotency_key ?? headerKey ?? null;
    if (
      data.withholding?.proof_r2_key &&
      !isValidTenantScopedMediaRef(data.withholding.proof_r2_key, slug, [
        'fiscal',
        'proofs',
        'payment-proofs',
      ])
    ) {
      return NextResponse.json(
        { error: 'Ruta de comprobante fiscal inválida o fuera del ámbito del comercio.' },
        { status: 400 }
      );
    }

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
        await resolveOperationalStoreId(ctx, shiftRes.rows[0].store_id, { client });
      }

      const scope = await resolveAccessibleStoreScope(ctx, undefined, { client });
      const scopeAccRes = await client.query(
        `SELECT a.id, COALESCE(o.store_id, sp.assigned_store_id) AS resolved_store_id
         FROM cxc_accounts a
         LEFT JOIN orders o ON o.id = a.order_id
         LEFT JOIN staff_profiles sp ON sp.id = COALESCE(a.seller_id, a.opened_by)
         WHERE a.id = $1
         LIMIT 1`,
        [data.account_id]
      );
      if (scopeAccRes.rowCount === 0) {
        throw new TenantAuthError('Cuenta no encontrada', 404);
      }
      assertStoreInScope(scope, scopeAccRes.rows[0].resolved_store_id, 'cuenta por cobrar', {
        allowNullForGlobalOnly: true,
      });

      const amountPrimary = Number((data.amount_primary ?? data.amount_usd ?? 0).toFixed(2));
      const feeAmountPrimary = Number((data.fee_amount_primary ?? data.fee_amount_usd ?? 0).toFixed(2));

      // CF-04: Si es pago mediante comprobante de retención fiscal con documento vinculado, delegar al RPC maestro-detalle
      if (data.payment_method === 'WITHHOLDING_CERT' && data.withholding?.certificate_number) {
        const accRes = await client.query(`SELECT * FROM cxc_accounts WHERE id = $1 FOR UPDATE`, [
          data.account_id,
        ]);
        if (accRes.rows.length === 0) {
          throw new TenantAuthError('Cuenta no encontrada', 404);
        }
        const account = accRes.rows[0];
        const balanceBeforePrimary = Number(account.balance_primary ?? account.balance_usd ?? 0);
        if (account.status === 'SETTLED' || balanceBeforePrimary <= 0) {
          throw new TenantAuthError('Esta cuenta ya se encuentra totalmente liquidada', 400);
        }
        if (account.status === 'CANCELLED') {
          throw new TenantAuthError('No se pueden registrar abonos en una cuenta cancelada', 400);
        }

        let docId = data.withholding.document_id || null;
        if (!docId && account.order_id) {
          const dRes = await client.query(
            `SELECT id FROM commercial_documents WHERE source_order_id = $1 AND status = 'ISSUED' ORDER BY created_at DESC LIMIT 1`,
            [account.order_id]
          );
          docId = dRes.rows[0]?.id || null;
        }
        if (docId) {
          const docRes = await client.query<{
            id: string;
            store_id: string | null;
            direction: string;
            status: string;
            source_order_id: string | null;
          }>(
            `SELECT id, store_id, direction, status, source_order_id
             FROM commercial_documents
             WHERE id = $1
             LIMIT 1`,
            [docId]
          );
          if (docRes.rowCount === 0) {
            throw new TenantAuthError('Documento fiscal asociado no encontrado.', 404);
          }
          const docRow = docRes.rows[0];
          assertStoreInScope(scope, docRow.store_id, 'documento fiscal', {
            allowNullForGlobalOnly: true,
          });
          if (
            docRow.direction !== 'SALE' ||
            !account.order_id ||
            docRow.source_order_id !== account.order_id
          ) {
            throw new TenantAuthError(
              'El documento fiscal indicado no pertenece al pedido de esta cuenta por cobrar.',
              403
            );
          }

          const wRes = await client.query(
            `SELECT platform.rpc_core_record_withholding($1, $2::jsonb, $3) AS res`,
            [
              tenant.db_schema_name,
              JSON.stringify({
                idempotency_key: idempKey || undefined,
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
          const whtResPayload = wRes.rows[0]?.res as { idempotent_replay?: boolean } | undefined;
          const balAfterRes = await client.query(`SELECT balance_primary FROM cxc_accounts WHERE id = $1`, [account.id]);
          const balAfter = Number(balAfterRes.rows[0]?.balance_primary ?? 0);
          if (!whtResPayload?.idempotent_replay && balAfter >= balanceBeforePrimary) {
            throw new TenantAuthError(
              'La retención no amortizó la cuenta CxC vinculada; verifique el documento fiscal asociado.',
              400
            );
          }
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

      const rpcRes = await client.query<{ res: Record<string, unknown> }>(
        `SELECT platform.rpc_cxc_record_payment($1, $2::jsonb, $3) AS res`,
        [
          tenant.db_schema_name,
          JSON.stringify({
            account_id: data.account_id,
            amount_primary: amountPrimary,
            amount_original: data.amount_original ?? null,
            currency: data.currency || null,
            exchange_rate_applied: data.exchange_rate_applied,
            payment_method: data.payment_method,
            reference: data.reference || null,
            tranche_id: data.tranche_id || null,
            shift_id: data.shift_id || null,
            fee_amount_primary: feeAmountPrimary,
            notes: data.notes || null,
            idempotency_key: idempKey,
          }),
          staffProfileId,
        ]
      );

      return NextResponse.json(rpcRes.rows[0].res);
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const msg = error instanceof Error ? error.message : 'Error al registrar abono';
    if (msg.includes('CXC_ACCOUNT_NOT_FOUND') || msg.includes('CXC_TRANCHE_NOT_FOUND')) {
      return NextResponse.json({ error: msg.replace(/^CXC_[A-Z_]+:\s*/, '') }, { status: 404 });
    }
    if (
      msg.includes('CXC_SHIFT_CLOSED') ||
      msg.includes('CXC_ACCOUNT_SETTLED') ||
      msg.includes('CXC_ACCOUNT_CANCELLED') ||
      msg.includes('CXC_OVERPAYMENT') ||
      msg.includes('CXC_TRANCHE_CLOSED') ||
      msg.includes('CXC_TRANCHE_OVERPAYMENT') ||
      msg.includes('CXC_INVALID_AMOUNT') ||
      msg.includes('CXC_INVALID_METHOD') ||
      msg.includes('CXC_ACCOUNT_REQUIRED') ||
      msg.includes('WITHHOLDING_EXCEEDS_') ||
      msg.includes('CXP_BILL_VOID')
    ) {
      return NextResponse.json(
        { error: msg.replace(/^(?:CXC_[A-Z_]+|WITHHOLDING_EXCEEDS_[A-Z_]+|CXP_BILL_VOID):\s*/, '') },
        { status: 400 }
      );
    }
    return safeApiErrorResponse(error, 'Error al registrar abono', {
      defaultStatus: 500,
      logLabel: '[cxc/payments POST]',
    });
  }
}
