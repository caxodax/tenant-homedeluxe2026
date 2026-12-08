import { NextRequest, NextResponse } from 'next/server';
import { pool, withTenantDb } from '@/lib/db';
import { requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { broadcastTenantOrderEvent } from '@/lib/realtime/tenant-orders-channel';
import { invalidateTenantCache } from '@/lib/tenant';
import { deterministicFiscalUuid } from '@/lib/fiscal/crypto';
import { DEFAULT_BILLING_POLICY, type TenantBillingPolicy } from '@/lib/fiscal/types';
import { z } from 'zod';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Lectura retrocompatible en frontera solo para colas offline preexistentes en IndexedDB;
// toda lógica interna y persistencia usa exclusivamente *_primary y *_secondary.
const saleItemSchema = z.object({
  product_id: z.string().min(1, 'ID de producto requerido'),
  product_name: z.string(),
  quantity: z.number().positive(),
  unit_price_primary: z.number().nonnegative().optional(),
  unit_price_usd: z.number().nonnegative().optional(),
  total_price_primary: z.number().nonnegative().optional(),
  total_price_usd: z.number().nonnegative().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const saleSchema = z.object({
  store_id: z.string().min(1, 'ID de sucursal requerido'),
  customer_name: z.string().min(1),
  customer_phone: z.string().optional().default('0000000000'),
  items: z.array(saleItemSchema).min(1),
  subtotal_primary: z.number().nonnegative().optional(),
  subtotal_usd: z.number().nonnegative().optional(),
  discount_primary: z.number().nonnegative().optional(),
  discount_usd: z.number().nonnegative().optional(),
  discounts_applied: z.array(z.unknown()).optional(),
  tax_primary: z.number().nonnegative().optional(),
  tax_usd: z.number().nonnegative().optional(),
  shipping_primary: z.number().nonnegative().optional(),
  shipping_usd: z.number().nonnegative().optional(),
  total_primary: z.number().nonnegative().optional(),
  total_usd: z.number().nonnegative().optional(),
  total_secondary: z.number().nonnegative().optional().nullable(),
  exchange_rate_applied: z.number().positive().default(1.0),
  offline_ticket_ref: z.string().min(1),
  is_offline_sale: z.literal(true),
  fiscal_document_type: z.enum(['DELIVERY_NOTE', 'INVOICE', 'NONE']).optional(),
  customer_tax_id_type: z.string().max(16).optional().nullable(),
  customer_tax_id_number: z.string().max(40).optional().nullable(),
  payment: z.object({
    method: z.string().min(2),
    amount: z.number().nonnegative(),
    currency: z.string().optional(),
    reference_number: z.string().optional(),
  }),
  cxc_data: z
    .object({
      account_type: z.enum(['LAYAWAY', 'BNPL_FINANCING', 'DIRECT_CREDIT']),
      document_type: z.enum(['FISCAL_INVOICE', 'COMMERCIAL_NOTE']).default('COMMERCIAL_NOTE'),
      financing_provider: z.string().optional().nullable(),
      external_reference: z.string().optional().nullable(),
      down_payment_primary: z.number().min(0).optional(),
      down_payment_usd: z.number().min(0).optional(),
      down_payment_method: z.string().optional(),
      term_days: z.number().int().positive().default(30),
      notes: z.string().optional().nullable(),
      customer_id_number: z.string().optional().nullable(),
    })
    .optional()
    .nullable(),
  sales_rep_id: z.string().uuid().optional().nullable(),
  quote_id: z.string().uuid().optional().nullable(),
  shift_id: z.string().uuid().optional().nullable(),
  internal_notes: z.string().optional().nullable(),
  notes: z.string().optional(),
});

const shiftMovementSchema = z.object({
  client_movement_id: z.string().uuid(),
  shift_id: z.string().uuid(),
  store_id: z.string().optional().nullable(),
  movement_type: z.enum(['CASH_IN', 'CASH_OUT_EXPENSE', 'SAFE_DROP']),
  method: z.string().trim().min(2).max(40).default('CASH_USD'),
  currency: z.string().trim().min(2).max(10).optional(),
  amount_original: z.coerce.number().positive(),
  amount_primary: z.coerce.number().positive().optional(),
  amount_secondary: z.coerce.number().min(0).optional(),
  exchange_rate_applied: z.coerce.number().positive().optional(),
  reason_category: z.string().trim().min(2).max(60).default('GENERAL'),
  notes: z.string().trim().min(2).max(500),
  proof_image_url: z.string().trim().max(600).optional().nullable(),
});

const syncRequestSchema = z
  .object({
    tenant_slug: z.string().min(3),
    sales_batch: z.array(saleSchema).max(50).optional().default([]),
    shift_movements_batch: z.array(shiftMovementSchema).max(50).optional().default([]),
    batch_hash: z.string().min(32).max(128).optional(),
  })
  .refine((d) => d.sales_batch.length + d.shift_movements_batch.length > 0, {
    message: 'Debe enviar al menos una venta o un movimiento de caja',
  })
  .refine((d) => d.sales_batch.length === 0 || Boolean(d.batch_hash), {
    message: 'batch_hash requerido para ventas offline',
    path: ['batch_hash'],
  });

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = syncRequestSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid payload', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { tenant_slug, sales_batch, shift_movements_batch, batch_hash } = parsed.data;

    // S-02: Autenticación obligatoria de personal con permiso POS y aislamiento de sede
    const ctx = await requireTenantStaffApi(tenant_slug, 'pos');
    const schemaName = ctx.tenant.db_schema_name;
    const enforcedStoreId = await resolveOperationalStoreId(ctx);
    const isScopedRole = Boolean(ctx.staff.assigned_store_id && ctx.staff.role !== 'OWNER');

    const metaInfo = await withTenantDb(schemaName, ctx.staffProfileId, async (client) => {
      const [stRes, setRes, pmRes] = await Promise.all([
        client.query(`SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`),
        client.query(
          `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
                  COALESCE(NULLIF(secondary_currency, ''), 'VES') AS secondary_currency,
                  COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate,
                  value
           FROM settings WHERE key = 'general' LIMIT 1`
        ),
        client.query(`SELECT code, currency FROM payment_methods`),
      ]);
      const pCur = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
      const sCur = String(setRes.rows[0]?.secondary_currency || 'VES').toUpperCase();
      const defaultRate = Math.max(Number(setRes.rows[0]?.exchange_rate || 1), 0.0001);
      const billingPolicy: TenantBillingPolicy = {
        ...DEFAULT_BILLING_POLICY,
        ...(setRes.rows[0]?.value?.billing_policy || {}),
      };
      const methodCurrencies: Record<string, string> = {};
      for (const r of pmRes.rows) {
        const raw = String(r.currency || pCur).toUpperCase();
        methodCurrencies[String(r.code)] = raw === 'LOCAL' ? sCur : raw;
      }
      return {
        defaultStoreId: stRes.rows[0]?.id || null,
        primaryCurrency: pCur,
        secondaryCurrency: sCur,
        defaultRate,
        billingPolicy,
        methodCurrencies,
      };
    });

    const isCxcActive = ctx.activePlugins.includes('credit_cxc');
    const { defaultStoreId, primaryCurrency, secondaryCurrency, defaultRate, billingPolicy, methodCurrencies } = metaInfo;

    let syncResult: Record<string, unknown> = {
      success: true,
      reconciled_count: 0,
      details: [],
    };

    if (sales_batch.length > 0) {
      const normalizedBatch = sales_batch.map((sale) => {
        const candidateStore = UUID_REGEX.test(sale.store_id) ? sale.store_id : defaultStoreId || sale.store_id;
        const resolvedStoreId = isScopedRole && enforcedStoreId ? enforcedStoreId : candidateStore;
        const phone = sale.customer_phone?.trim();
        const resolvedPhone = phone && phone.length >= 7 ? phone : '0000000000';
        const totalPrimary = sale.total_primary ?? sale.total_usd ?? 0;
        const subtotalPrimary = sale.subtotal_primary ?? sale.subtotal_usd ?? totalPrimary;
        const discountPrimary = sale.discount_primary ?? sale.discount_usd ?? 0;
        const taxPrimary = sale.tax_primary ?? sale.tax_usd ?? 0;
        const shippingPrimary = sale.shipping_primary ?? sale.shipping_usd ?? 0;
        const resolvedPayCur = (
          sale.payment.currency ||
          methodCurrencies[sale.payment.method] ||
          (sale.payment.method === 'PAGO_MOVIL' || sale.payment.method === 'CASH_LOCAL' ? secondaryCurrency : primaryCurrency)
        ).toUpperCase();

        return {
          order_source: 'POS_DESK',
          store_id: resolvedStoreId,
          customer_name: sale.customer_name,
          customer_phone: resolvedPhone,
          subtotal_primary: subtotalPrimary,
          discount_primary: discountPrimary,
          discounts_applied: sale.discounts_applied || [],
          tax_primary: taxPrimary,
          shipping_primary: shippingPrimary,
          total_primary: totalPrimary,
          total_secondary: sale.total_secondary ?? null,
          exchange_rate_applied: sale.exchange_rate_applied,
          offline_ticket_ref: sale.offline_ticket_ref,
          is_offline_sale: true as const,
          sales_rep_id: sale.sales_rep_id || null,
          seller_id: sale.sales_rep_id || null,
          quote_id: sale.quote_id || null,
          shift_id: sale.shift_id || null,
          internal_notes: sale.internal_notes || null,
          notes: sale.notes,
          payment: {
            ...sale.payment,
            currency: resolvedPayCur,
          },
          cxc_data: sale.cxc_data || null,
          items: sale.items.map((i) => {
            const unitPricePrimary = i.unit_price_primary ?? i.unit_price_usd ?? 0;
            const totalPricePrimary =
              i.total_price_primary ?? i.total_price_usd ?? Number((unitPricePrimary * i.quantity).toFixed(2));
            return {
              product_id: i.product_id,
              product_name: i.product_name,
              quantity: i.quantity,
              unit_price_primary: unitPricePrimary,
              total_price_primary: totalPricePrimary,
              metadata: i.metadata,
            };
          }),
        };
      });

      const result = await pool.query(
        `SELECT platform.rpc_core_reconcile_offline_sales($1, $2::jsonb, $3)`,
        [schemaName, JSON.stringify(normalizedBatch), batch_hash]
      );

      syncResult = result.rows[0]?.rpc_core_reconcile_offline_sales || syncResult;
      const reconciledCount = Number(syncResult?.reconciled_count || 0);

      if (reconciledCount > 0) {
        const details = Array.isArray(syncResult?.details) ? syncResult.details : [];
        const firstReconciled = details.find(
          (d: { status?: string; order_id?: string }) => d.status === 'RECONCILED'
        );
        const batchTotalPrimary = normalizedBatch.reduce(
          (sum, sale) => sum + Number(sale.total_primary || 0),
          0
        );

        invalidateTenantCache(tenant_slug, 'catalog', 'swr');

        // Procesar Cuentas por Cobrar (CxC) solo si el plugin credit_cxc está contratado y activo
        if (isCxcActive) {
          try {
            const salesWithCxc = normalizedBatch.filter((s) => Boolean(s.cxc_data));
            if (salesWithCxc.length > 0) {
              await withTenantDb(schemaName, ctx.staffProfileId, async (client) => {
                const checkTbl = await client.query(`SELECT to_regclass('cxc_accounts') AS tbl`);
                if (!checkTbl.rows[0]?.tbl) return;

                for (const d of details) {
                  if (d.status !== 'RECONCILED' || !d.order_id) continue;
                  const sale = normalizedBatch.find((s) => s.offline_ticket_ref === d.offline_ref);
                  if (!sale || !sale.cxc_data) continue;

                  const existingAcc = await client.query(
                    `SELECT id FROM cxc_accounts WHERE order_id = $1 LIMIT 1`,
                    [d.order_id]
                  );
                  if (existingAcc.rowCount && existingAcc.rowCount > 0) continue;

                  const custRes = await client.query(
                    `INSERT INTO customers (name, phone, id_number)
                     VALUES ($1, $2, $3)
                     ON CONFLICT (phone) DO UPDATE
                     SET name = EXCLUDED.name,
                         id_number = COALESCE(EXCLUDED.id_number, customers.id_number)
                     RETURNING id`,
                    [sale.customer_name, sale.customer_phone, sale.cxc_data.customer_id_number || null]
                  );
                  const customerId = custRes.rows[0].id;

                  const seqRes = await client.query(
                    `SELECT format('CXC-%s-%s', to_char(now(), 'YYYYMM'), lpad(nextval('cxc_account_seq')::text, 5, '0')) AS acc_num`
                  );
                  const accountNumber = seqRes.rows[0].acc_num;

                  const originalAmountPrimary = Number(sale.total_primary || 0);
                  const rawDown = sale.cxc_data.down_payment_primary ?? sale.cxc_data.down_payment_usd ?? 0;
                  const downPaymentPrimary = Math.min(originalAmountPrimary, Math.max(0, Number(rawDown)));
                  const financedAmountPrimary = Math.max(0, Number((originalAmountPrimary - downPaymentPrimary).toFixed(2)));
                  const downPercent =
                    originalAmountPrimary > 0 ? Number(((downPaymentPrimary / originalAmountPrimary) * 100).toFixed(2)) : 0;
                  const termDays = sale.cxc_data.term_days || (sale.cxc_data.account_type === 'LAYAWAY' ? 30 : 15);
                  const custodyStatus = sale.cxc_data.account_type === 'LAYAWAY' ? 'IN_CUSTODY' : 'NOT_APPLICABLE';
                  const accountStatus = financedAmountPrimary === 0 ? 'SETTLED' : 'CURRENT';

                  if (sale.cxc_data.account_type === 'LAYAWAY') {
                    await client.query(`UPDATE orders SET status = 'CONFIRMED' WHERE id = $1`, [d.order_id]);
                  }

                  // Trigger bidireccional fn_sync_cxc_accounts_multicurrency sincroniza columnas legadas
                  const accRes = await client.query(
                    `INSERT INTO cxc_accounts (
                       account_number, order_id, customer_id, seller_id, account_type, document_type,
                       financing_provider, external_reference, custody_status,
                       original_amount_primary, down_payment_primary, down_payment_percent,
                       financed_amount_primary, balance_primary, total_paid_primary,
                       term_days, issue_date, due_date, status, notes
                     ) VALUES (
                       $1, $2, $3, $4, $5, $6, $7, $8, $9,
                       $10, $11, $12, $13, $13, $11,
                       $14, CURRENT_DATE, CURRENT_DATE + ($14 || ' days')::interval, $15, $16
                     ) RETURNING id`,
                    [
                      accountNumber,
                      d.order_id,
                      customerId,
                      sale.sales_rep_id || null,
                      sale.cxc_data.account_type,
                      sale.cxc_data.document_type || 'COMMERCIAL_NOTE',
                      sale.cxc_data.account_type === 'BNPL_FINANCING'
                        ? 'CASHEA'
                        : sale.cxc_data.financing_provider || null,
                      sale.cxc_data.external_reference || null,
                      custodyStatus,
                      originalAmountPrimary,
                      downPaymentPrimary,
                      downPercent,
                      financedAmountPrimary,
                      termDays,
                      accountStatus,
                      sale.cxc_data.notes || `Venta POS ${sale.offline_ticket_ref}`,
                    ]
                  );
                  const accountId = accRes.rows[0].id;

                  if (downPaymentPrimary > 0) {
                    const recRes = await client.query(
                      `SELECT format('REC-%s-%s', to_char(now(), 'YYYYMM'), lpad(nextval('cxc_receipt_seq')::text, 5, '0')) AS rec_num`
                    );
                    const receiptNum = recRes.rows[0].rec_num;
                    const downMethod = sale.cxc_data.down_payment_method || sale.payment.method || 'CASH_USD';
                    const rateApplied = sale.exchange_rate_applied || 1.0;
                    const downMethodConfiguredCur = methodCurrencies[downMethod];
                    const explicitCur = sale.cxc_data.down_payment_method && sale.cxc_data.down_payment_method !== sale.payment.method
                      ? downMethodConfiguredCur
                      : sale.payment.currency || downMethodConfiguredCur;
                    const downCurrency = (
                      explicitCur ||
                      (downMethod === 'PAGO_MOVIL' || downMethod === 'CASH_LOCAL' ? secondaryCurrency : primaryCurrency)
                    ).toUpperCase();
                    const isSecondary = downCurrency !== primaryCurrency;
                    const amountOriginal = isSecondary
                      ? Number((downPaymentPrimary * rateApplied).toFixed(2))
                      : downPaymentPrimary;

                    await client.query(
                      `INSERT INTO cxc_payments (
                         account_id, receipt_number, amount_primary, amount_original,
                         currency, exchange_rate_applied, payment_method, reference,
                         balance_before_primary, balance_after_primary, shift_id, is_down_payment
                       ) VALUES (
                         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true
                       )`,
                      [
                        accountId,
                        receiptNum,
                        downPaymentPrimary,
                        amountOriginal,
                        downCurrency,
                        rateApplied,
                        downMethod,
                        sale.payment.reference_number || 'INICIAL-POS',
                        originalAmountPrimary,
                        financedAmountPrimary,
                        sale.shift_id || null,
                      ]
                    );
                  }

                  if (sale.cxc_data.account_type === 'BNPL_FINANCING' && financedAmountPrimary > 0) {
                    const tranche1 = Number((financedAmountPrimary / 3).toFixed(2));
                    const tranche2 = Number((financedAmountPrimary / 3).toFixed(2));
                    const tranche3 = Number((financedAmountPrimary - tranche1 - tranche2).toFixed(2));

                    await client.query(
                      `INSERT INTO cxc_financing_tranches (
                         account_id, tranche_number, tranche_name,
                         expected_amount_primary, expected_date, status
                       ) VALUES
                         ($1, 1, 'Cuota 1 (Día 14)', $2, CURRENT_DATE + interval '14 days', 'PENDING'),
                         ($1, 2, 'Cuota 2 (Día 28)', $3, CURRENT_DATE + interval '28 days', 'PENDING'),
                         ($1, 3, 'Cuota 3 (Día 42)', $4, CURRENT_DATE + interval '42 days', 'PENDING')`,
                      [accountId, tranche1, tranche2, tranche3]
                    );
                  }
                }
              });
            }
          } catch (cxcErr) {
            console.error('Error syncing CxC accounts from POS:', cxcErr);
          }
        }

        await broadcastTenantOrderEvent(tenant_slug, {
          type: 'ORDER_CREATED',
          orderId: firstReconciled?.order_id,
          orderNumber:
            reconciledCount === 1
              ? normalizedBatch[0]?.offline_ticket_ref || 'POS'
              : `${reconciledCount} ventas POS`,
          status: 'CONFIRMED',
          totalPrimary: Number(batchTotalPrimary.toFixed(2)),
          primaryCurrency,
          customerName:
            reconciledCount === 1 ? normalizedBatch[0]?.customer_name : 'Sincronización POS',
          source: 'POS_SYNC',
          needsVerification: false,
          count: reconciledCount,
        });

        // Emisión automática configurable en Facturación ERP (Nota de Entrega / Factura Fiscal)
        const rawSaleMap = new Map(sales_batch.map((s) => [s.offline_ticket_ref, s]));
        const docEligibleDetails = details.filter(
          (d: { status?: string; order_id?: string }) => d.status === 'RECONCILED' && Boolean(d.order_id)
        );
        if (docEligibleDetails.length > 0) {
          await withTenantDb(schemaName, ctx.staffProfileId, async (client) => {
            const hasDocTable = await client.query(`SELECT to_regclass('commercial_documents') AS tbl`);
            if (!hasDocTable.rows[0]?.tbl) return;

            for (let idx = 0; idx < docEligibleDetails.length; idx++) {
              const d = docEligibleDetails[idx] as {
                offline_ref?: string;
                order_id?: string;
                fiscal_document?: Record<string, unknown>;
                fiscal_error?: string;
              };
              const rawSale = d.offline_ref ? rawSaleMap.get(d.offline_ref) : undefined;
              const normSale = normalizedBatch.find((s) => s.offline_ticket_ref === d.offline_ref);
              if (!normSale || !d.order_id) continue;

              const targetDocType = normSale.cxc_data
                ? rawSale?.fiscal_document_type && rawSale.fiscal_document_type !== 'NONE'
                  ? rawSale.fiscal_document_type
                  : normSale.cxc_data.document_type === 'FISCAL_INVOICE'
                    ? 'INVOICE'
                    : billingPolicy.credit_sale_document
                : (rawSale?.fiscal_document_type ?? billingPolicy.pos_default_document);

              if (targetDocType !== 'DELIVERY_NOTE' && targetDocType !== 'INVOICE') continue;

              const spName = `sp_pos_fiscal_${idx}`;
              await client.query(`SAVEPOINT ${spName}`);
              try {
                const rpcPayload: Record<string, unknown> = {
                  idempotency_key: deterministicFiscalUuid(`pos-auto-doc:${normSale.offline_ticket_ref}`),
                  direction: 'SALE',
                  document_type: targetDocType,
                  channel: 'POS',
                  source_order_id: d.order_id,
                  store_id: normSale.store_id,
                  party_name: normSale.customer_name,
                  party_tax_id_type: rawSale?.customer_tax_id_type || null,
                  party_tax_id_number:
                    rawSale?.customer_tax_id_number?.trim() ||
                    normSale.cxc_data?.customer_id_number ||
                    undefined,
                };
                const docRes = await client.query(
                  `SELECT platform.rpc_core_issue_document($1, $2::jsonb, $3) AS res`,
                  [schemaName, JSON.stringify(rpcPayload), ctx.staffProfileId]
                );
                await client.query(`RELEASE SAVEPOINT ${spName}`);
                const issuedDoc = docRes.rows[0]?.res?.document;
                if (issuedDoc) {
                  d.fiscal_document = {
                    id: issuedDoc.id,
                    document_number: issuedDoc.document_number,
                    document_type: issuedDoc.document_type,
                    total_primary: issuedDoc.total_primary,
                  };
                }
              } catch (docErr) {
                await client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
                d.fiscal_error = docErr instanceof Error ? docErr.message : 'Error emitiendo comprobante POS';
                console.warn('POS auto fiscal doc warning:', d.fiscal_error);
              }
            }
          });
        }
      }
    }

    const shiftMovementsResults: Array<Record<string, unknown>> = [];
    if (shift_movements_batch.length > 0) {
      await withTenantDb(schemaName, ctx.staffProfileId, async (client) => {
        for (let idx = 0; idx < shift_movements_batch.length; idx++) {
          const mov = shift_movements_batch[idx];
          const spName = `sp_csm_${idx}`;
          await client.query(`SAVEPOINT ${spName}`);
          try {
            const shiftRes = await client.query(
              `SELECT cr.store_id
               FROM cash_shifts cs
               JOIN cash_registers cr ON cr.id = cs.register_id
               WHERE cs.id = $1 LIMIT 1`,
              [mov.shift_id]
            );
            if (shiftRes.rowCount === 0) {
              throw new Error('Turno de caja no encontrado');
            }
            await resolveOperationalStoreId(ctx, shiftRes.rows[0].store_id);

            const methodUpper = mov.method.toUpperCase();
            const rate = Math.max(Number(mov.exchange_rate_applied || defaultRate || 1), 0.0001);
            const cur = (
              mov.currency || (methodUpper === 'CASH_LOCAL' || methodUpper === 'PAGO_MOVIL' ? secondaryCurrency : primaryCurrency)
            ).toUpperCase();
            const amountOriginal = Number(mov.amount_original.toFixed(2));
            const isSecondary = cur !== primaryCurrency && secondaryCurrency !== primaryCurrency;
            const amountPrimary = Number(
              (mov.amount_primary ?? (isSecondary && rate > 0 ? amountOriginal / rate : amountOriginal)).toFixed(2)
            );
            const amountSecondary = Number(
              (mov.amount_secondary ?? (isSecondary ? amountOriginal : amountPrimary * rate)).toFixed(2)
            );

            const rpcRes = await client.query(
              `SELECT platform.rpc_core_record_shift_movement($1::text, $2::jsonb, $3::uuid, $4::text, $5::text) AS res`,
              [
                schemaName,
                JSON.stringify({
                  ...mov,
                  method: methodUpper,
                  currency: cur,
                  amount_original: amountOriginal,
                  amount_primary: amountPrimary,
                  amount_secondary: amountSecondary,
                  exchange_rate_applied: rate,
                  is_offline_sync: true,
                }),
                ctx.staffProfileId,
                ctx.staff.full_name,
                ctx.staff.role,
              ]
            );
            await client.query(`RELEASE SAVEPOINT ${spName}`);
            shiftMovementsResults.push({
              client_movement_id: mov.client_movement_id,
              ...(rpcRes.rows[0]?.res || { status: 'RECORDED' }),
            });
          } catch (movErr) {
            await client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
            shiftMovementsResults.push({
              client_movement_id: mov.client_movement_id,
              status: 'FAILED',
              error: movErr instanceof Error ? movErr.message : 'Error sincronizando movimiento',
            });
          }
        }
      });
    }

    return NextResponse.json({
      ...syncResult,
      shift_movements_results: shiftMovementsResults,
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Sync error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    );
  }
}
