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
import { deterministicFiscalUuid } from '@/lib/fiscal/crypto';
import {
  convertCurrencyAmount,
  fetchLatestCrossRates,
  resolveTenantSecondaryCurrency,
} from '@/lib/currency';
import { isValidTenantScopedMediaRef } from '@/lib/r2';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const payBillSchema = z.object({
  bill_id: z.string().uuid('ID de factura requerido'),
  account_id: z.string().uuid('ID de cuenta de pago requerido'),
  amount_primary: z.number().min(0).optional(),
  amount_usd: z.number().min(0).optional(),
  currency: z.string().trim().min(1).optional(),
  original_amount: z.number().min(0, 'El monto no puede ser negativo'),
  exchange_rate: z.number().positive('La tasa debe ser mayor a 0').default(1.0),
  rate_override_reason: z.string().trim().optional().nullable(),
  notes: z.string().trim().optional().nullable(),
  voucher_r2_key: z.string().trim().max(300).optional().nullable(),
  idempotency_key: z.string().trim().uuid().optional().nullable(),
  withholding: z
    .object({
      concept_id: z.string().uuid(),
      control_code: z.string().trim().max(64).optional().nullable(),
      certificate_number: z.string().trim().max(48).optional().nullable(),
    })
    .optional()
    .nullable(),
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

    const rawBillId = searchParams.get('bill_id');
    const rawSupplierId = searchParams.get('supplier_id');
    const billId = rawBillId ? assertValidUuid(rawBillId, 'bill_id') : null;
    const supplierId = rawSupplierId ? assertValidUuid(rawSupplierId, 'supplier_id') : null;
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get('limit') || '50', 10) || 50));
    const offset = (page - 1) * limit;

    return await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const conditions: string[] = ['1=1'];
      const values: unknown[] = [];
      let paramIdx = 1;

      if (scope.storeIds !== null) {
        conditions.push(`pa.store_id = ANY($${paramIdx++}::uuid[])`);
        values.push(scope.storeIds);
      }
      if (billId) {
        conditions.push(`p.bill_id = $${paramIdx++}`);
        values.push(billId);
      }
      if (supplierId) {
        conditions.push(`b.supplier_id = $${paramIdx++}`);
        values.push(supplierId);
      }

      const limitIdx = paramIdx++;
      const offsetIdx = paramIdx++;
      const query = `
        SELECT 
          p.id,
          p.payment_number,
          p.bill_id,
          b.internal_number as bill_number,
          s.name as supplier_name,
          p.account_id,
          pa.name as account_name,
          pa.type as account_type,
          p.currency,
          p.original_amount,
          p.exchange_rate,
          p.amount_primary,
          p.amount_usd,
          p.balance_before_primary,
          p.balance_before_usd,
          p.balance_after_primary,
          p.balance_after_usd,
          p.paid_at,
          p.notes,
          st.full_name as paid_by_name,
          COUNT(*) OVER()::int AS _total_count
        FROM ${tenant.db_schema_name}.cxp_payments p
        JOIN ${tenant.db_schema_name}.cxp_bills b ON b.id = p.bill_id
        JOIN ${tenant.db_schema_name}.cxp_suppliers s ON s.id = b.supplier_id
        JOIN ${tenant.db_schema_name}.cxp_payment_accounts pa ON pa.id = p.account_id
        LEFT JOIN ${tenant.db_schema_name}.staff_profiles st ON st.id = p.paid_by
        WHERE ${conditions.join(' AND ')}
        ORDER BY p.paid_at DESC
        LIMIT $${limitIdx} OFFSET $${offsetIdx};
      `;

      const res = await client.query(query, [...values, limit, offset]);
      let total = Number(res.rows[0]?._total_count ?? 0);
      if (page > 1 && res.rows.length === 0) {
        const cntRes = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total
           FROM ${tenant.db_schema_name}.cxp_payments p
           JOIN ${tenant.db_schema_name}.cxp_bills b ON b.id = p.bill_id
           JOIN ${tenant.db_schema_name}.cxp_payment_accounts pa ON pa.id = p.account_id
           WHERE ${conditions.join(' AND ')}`,
          values
        );
        total = Number(cntRes.rows[0]?.total ?? 0);
      }

      return NextResponse.json({
        success: true,
        payments: res.rows.map((p) => {
          const rest = { ...p };
          delete rest._total_count;
          const amt = parseFloat(p.amount_primary ?? p.amount_usd) || 0;
          const bBefore = parseFloat(p.balance_before_primary ?? p.balance_before_usd) || 0;
          const bAfter = parseFloat(p.balance_after_primary ?? p.balance_after_usd) || 0;
          return {
            ...rest,
            amount_primary: amt,
            amount_usd: amt,
            original_amount: parseFloat(p.original_amount) || 0,
            balance_before_primary: bBefore,
            balance_before_usd: bBefore,
            balance_after_primary: bAfter,
            balance_after_usd: bAfter,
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
    return safeApiErrorResponse(err, 'Error al listar pagos', {
      defaultStatus: 500,
      logLabel: '[cxp/payments GET]',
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
    const { tenant, staffProfileId } = ctx;
    const scope = await resolveAccessibleStoreScope(ctx);
    const body = await request.json();
    const headerKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const data = payBillSchema.parse({
      ...body,
      idempotency_key: headerKey ?? body?.idempotency_key,
    });
    if (
      data.voucher_r2_key &&
      !isValidTenantScopedMediaRef(data.voucher_r2_key, slug, [
        'treasury',
        'fiscal',
        'proofs',
        'payment-proofs',
      ])
    ) {
      return NextResponse.json(
        { error: 'voucher_r2_key inválido o fuera del ámbito del comercio.' },
        { status: 400 }
      );
    }
    const idempKey = data.idempotency_key ?? headerKey ?? null;

    return await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      if (scope.storeIds !== null) {
        const accScopeRes = await client.query<{ store_id: string | null }>(
          `SELECT store_id FROM cxp_payment_accounts WHERE id = $1 LIMIT 1`,
          [data.account_id]
        );
        const billScopeRes = await client.query<{ store_id: string | null }>(
          `SELECT gr.store_id
           FROM cxp_bills b
           LEFT JOIN cxp_goods_receipts gr ON gr.id = b.goods_receipt_id
           WHERE b.id = $1 LIMIT 1`,
          [data.bill_id]
        );
        if ((accScopeRes.rowCount || 0) === 0) {
          throw new TenantAuthError('La cuenta de tesorería no existe', 404);
        }
        if ((billScopeRes.rowCount || 0) === 0) {
          throw new TenantAuthError('Factura CxP no encontrada', 404);
        }
        assertStoreInScope(scope, accScopeRes.rows[0].store_id, 'cuenta de pago', {
          allowNullForGlobalOnly: true,
        });
        assertStoreInScope(scope, billScopeRes.rows[0].store_id, 'factura CxP', {
          allowNullForGlobalOnly: true,
        });
      }
      const settingsRes = await client.query<{
        primary_currency: string | null;
        secondary_currency: string | null;
        exchange_rate: string | number | null;
      }>(
        `SELECT COALESCE(NULLIF(upper(trim(primary_currency)), ''), 'USD') AS primary_currency,
                NULLIF(upper(trim(secondary_currency)), '') AS secondary_currency,
                COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate
         FROM settings WHERE key = 'general' LIMIT 1`
      );
      const primaryCurrency = settingsRes.rows[0]?.primary_currency || 'USD';
      const secondaryCurrency = resolveTenantSecondaryCurrency(
        settingsRes.rows[0]?.secondary_currency,
        primaryCurrency,
        ctx.activePlugins.includes('local_venezuela')
      );
      const settingsRate = Math.max(Number(settingsRes.rows[0]?.exchange_rate || 1), 0.0001);
      const payCurrency = data.currency?.trim().toUpperCase() || primaryCurrency;
      let amountPrimary: number;
      if (data.amount_primary !== undefined) {
        amountPrimary = data.amount_primary;
      } else if (data.amount_usd !== undefined) {
        amountPrimary = data.amount_usd;
      } else if (payCurrency === primaryCurrency) {
        amountPrimary = data.original_amount;
      } else if (payCurrency === secondaryCurrency && secondaryCurrency !== primaryCurrency) {
        const divRate = data.exchange_rate > 0 ? data.exchange_rate : settingsRate;
        amountPrimary = Number((data.original_amount / divRate).toFixed(2));
      } else if (data.rate_override_reason?.trim()) {
        amountPrimary =
          data.exchange_rate > 0
            ? Number((data.original_amount / data.exchange_rate).toFixed(2))
            : data.original_amount;
      } else {
        const crossRates = await fetchLatestCrossRates(client);
        try {
          amountPrimary = convertCurrencyAmount({
            amount: data.original_amount,
            fromCurrency: payCurrency,
            toCurrency: primaryCurrency,
            primaryCurrency,
            secondaryCurrency,
            exchangeRate: settingsRate,
            rateVesUsd: crossRates?.rateVesUsd,
            rateEurUsd: crossRates?.rateEurUsd,
            strict: true,
          });
        } catch {
          throw new TenantAuthError(
            `No existe tasa cruzada BCV autorizada para convertir ${payCurrency} a ${primaryCurrency}.`,
            400
          );
        }
      }

      const billRes = await client.query(
        `SELECT id, internal_number, supplier_bill_number, issue_date, total_primary,
                control_code, commercial_document_id,
                subtotal_exempt_primary, subtotal_taxable_primary, tax_amount_primary
         FROM cxp_bills WHERE id = $1 FOR UPDATE`,
        [data.bill_id]
      );
      const bill = billRes.rows[0];
      if (!bill) throw new TenantAuthError('Factura CxP no encontrada', 404);

      let existingPayId: string | null = null;
      if (idempKey) {
        const existingPayRes = await client.query<{ id: string }>(
          `SELECT id FROM cxp_payments WHERE bill_id = $1 AND idempotency_key = $2 LIMIT 1`,
          [data.bill_id, idempKey]
        );
        existingPayId = existingPayRes.rows[0]?.id || null;
      }

      let withholdingResult: Record<string, unknown> | null = null;
      if (data.withholding?.concept_id && !existingPayId) {
        let docId = bill.commercial_document_id as string | null;
        if (!docId) {
          const taxableBase = Number(bill.subtotal_taxable_primary || 0);
          const taxAmount = Number(bill.tax_amount_primary || 0);
          const totalPri = Number(bill.total_primary || 0);
          const storedExempt = Number(bill.subtotal_exempt_primary || 0);
          const exemptBase =
            taxableBase > 0
              ? Number(
                  Math.max(
                    0,
                    storedExempt > 0 && Math.abs(storedExempt + taxableBase + taxAmount - totalPri) <= 0.02
                      ? storedExempt
                      : totalPri - taxableBase - taxAmount
                  ).toFixed(2)
                )
              : totalPri;
          const docLines: Array<Record<string, unknown>> = [];
          if (taxableBase > 0 && taxAmount > 0) {
            docLines.push({
              description: `Base Gravable Compra ${bill.supplier_bill_number || bill.internal_number}`,
              quantity: 1,
              unit_price_primary: Number(taxableBase.toFixed(2)),
              tax_rate_percent: Number(((taxAmount / taxableBase) * 100).toFixed(3)),
              tax_category: 'STANDARD',
              is_exempt: false,
              is_inclusive: false,
            });
          }
          if (exemptBase > 0 || docLines.length === 0) {
            docLines.push({
              description: `Compra ${bill.supplier_bill_number || bill.internal_number}`,
              quantity: 1,
              unit_price_primary: Number((docLines.length === 0 ? totalPri : exemptBase).toFixed(2)),
              tax_rate_percent: 0,
              tax_category: 'EXEMPT',
              is_exempt: true,
              is_inclusive: false,
            });
          }

          const docOut = await client.query(
            `SELECT platform.rpc_core_issue_document($1, $2::jsonb, $3) AS res`,
            [
              tenant.db_schema_name,
              JSON.stringify({
                direction: 'PURCHASE',
                document_type: 'INVOICE',
                source_cxp_bill_id: bill.id,
                document_number: bill.supplier_bill_number || bill.internal_number,
                control_code: data.withholding.control_code || bill.control_code || null,
                issue_date: bill.issue_date,
                idempotency_key: deterministicFiscalUuid(`${idempKey || data.bill_id}:doc`),
                lines: docLines,
              }),
              staffProfileId,
            ]
          );
          docId = docOut.rows[0]?.res?.document?.id || null;
        }
        const whtRes = await client.query(
          `SELECT platform.rpc_core_record_withholding($1, $2::jsonb, $3) AS res`,
          [
            tenant.db_schema_name,
            JSON.stringify({
              direction: 'OUTBOUND_PURCHASE',
              certificate_number: data.withholding.certificate_number || undefined,
              idempotency_key: idempKey ? deterministicFiscalUuid(`${idempKey}:wht`) : undefined,
              lines: [
                {
                  document_id: docId,
                  concept_id: data.withholding.concept_id,
                  referenced_doc_control_code: data.withholding.control_code || bill.control_code || undefined,
                },
              ],
            }),
            staffProfileId,
          ]
        );
        withholdingResult = whtRes.rows[0]?.res || null;
      }

      if (amountPrimary <= 0 && !withholdingResult && !existingPayId) {
        throw new TenantAuthError('El monto del pago debe ser mayor a 0.', 400);
      }

      let result: Record<string, unknown> | null = null;
      if (amountPrimary > 0 || existingPayId) {
        const res = await client.query(`
          SELECT platform.rpc_cxp_pay_bill($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) as result;
        `, [
          tenant.db_schema_name,
          data.bill_id,
          data.account_id,
          amountPrimary,
          payCurrency,
          data.exchange_rate,
          data.rate_override_reason || null,
          staffProfileId,
          data.notes || null,
          data.voucher_r2_key || null,
          data.original_amount > 0 ? data.original_amount : null,
          idempKey,
        ]);

        result = res.rows[0]?.result;
        if (!result?.success) {
          throw new TenantAuthError(
            (result?.message as string) || 'Error al procesar el abono a la factura',
            400
          );
        }
      }

      const isIdempotent = Boolean(result?.idempotent);
      return NextResponse.json({
        success: true,
        idempotent: isIdempotent,
        payment: result,
        withholding: withholdingResult,
      }, { status: isIdempotent ? 200 : 201 });
    });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al registrar pago', {
      defaultStatus: 500,
      logLabel: '[cxp/payments POST]',
    });
  }
}
