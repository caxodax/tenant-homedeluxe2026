import { NextRequest, NextResponse } from 'next/server';
import type { PoolClient } from 'pg';
import { withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import {
  assertQuoteStoreScope,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { scheduleTenantOrderBroadcast } from '@/lib/realtime/server-broadcast';
import { invalidateTenantCache } from '@/lib/tenant';
import { deterministicFiscalUuid } from '@/lib/fiscal/crypto';
import { DEFAULT_BILLING_POLICY, type TenantBillingPolicy } from '@/lib/fiscal/types';
import {
  computeAuthoritativePosSaleTotals,
  preloadCatalogForItems,
  resolveAuthoritativePosDocType,
  resolveServerCatalogPrices,
  type PreloadedCatalogMaps,
} from '@/lib/orders/authoritative-pricing';
import { computeAuthoritativeShiftMovementAmount } from '@/lib/security/rbac-policy';
import {
  convertCurrencyAmount,
  fetchLatestCrossRates,
  resolveCashMethodCurrency,
  resolveTenantSecondaryCurrency,
} from '@/lib/currency';
import { insertBnplTranches } from '@/lib/plugins/cxc-bnpl';
import { addDaysToIsoDate, formatIsoDateInTimeZone } from '@/lib/reports/date-range';
import { isValidTenantScopedMediaRef } from '@/lib/r2';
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

interface PosSyncMeta {
  defaultStoreId: string | null;
  defaultStoreTz: string | null;
  storeTzMap: Map<string, string | null>;
  primaryCurrency: string;
  secondaryCurrency: string;
  defaultRate: number;
  settingsValue: Record<string, unknown>;
  billingPolicy: TenantBillingPolicy;
  methodCurrencies: Record<string, string>;
  igtfEnabled: boolean;
}

async function loadPosSyncMeta(
  client: PoolClient,
  isLocalVenezuela: boolean,
  lvConfig: unknown
): Promise<PosSyncMeta> {
  const stRes = await client.query<{ id: string; timezone: string | null }>(
    `SELECT id, timezone FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC`
  );
  const setRes = await client.query(
    `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
            NULLIF(upper(trim(secondary_currency)), '') AS secondary_currency,
            COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate,
            value
     FROM settings WHERE key = 'general' LIMIT 1`
  );
  const pmRes = await client.query(`SELECT code, currency FROM payment_methods`);

  const pCur = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
  const sCur = resolveTenantSecondaryCurrency(
    setRes.rows[0]?.secondary_currency,
    pCur,
    isLocalVenezuela
  );
  const defaultRate = Math.max(Number(setRes.rows[0]?.exchange_rate || 1), 0.0001);
  const settingsValue = (setRes.rows[0]?.value || {}) as Record<string, unknown>;
  const billingPolicy: TenantBillingPolicy = {
    ...DEFAULT_BILLING_POLICY,
    ...((settingsValue?.billing_policy as Partial<TenantBillingPolicy> | undefined) || {}),
  };
  const methodCurrencies: Record<string, string> = {};
  for (const r of pmRes.rows) {
    const raw = String(r.currency || pCur).toUpperCase();
    methodCurrencies[String(r.code)] = raw === 'LOCAL' ? sCur : raw;
  }
  const lvObj = lvConfig as { igtf_enabled?: boolean } | null | undefined;
  const igtfEnabled = isLocalVenezuela ? Boolean(lvObj?.igtf_enabled ?? true) : false;
  const storeTzMap = new Map(stRes.rows.map((r) => [String(r.id), r.timezone ?? null]));
  return {
    defaultStoreId: stRes.rows[0]?.id || null,
    defaultStoreTz: stRes.rows[0]?.timezone || null,
    storeTzMap,
    primaryCurrency: pCur,
    secondaryCurrency: sCur,
    defaultRate,
    settingsValue,
    billingPolicy,
    methodCurrencies,
    igtfEnabled,
  };
}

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

    // S-02 / SEC-06: Autenticación obligatoria de personal con permiso POS y aislamiento estricto de sede
    const ctx = await requireTenantStaffApi(tenant_slug, 'pos');
    const schemaName = ctx.tenant.db_schema_name;
    const canOverridePrices =
      Boolean(ctx.isSuperAdmin) ||
      hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions);
    const hasCxcPermission =
      Boolean(ctx.isSuperAdmin) ||
      hasPermission(ctx.staff.role, 'cxc', ctx.staff.custom_permissions);

    const isLocalVenezuela = ctx.activePlugins.includes('local_venezuela');
    const isCxcActive = ctx.activePlugins.includes('credit_cxc');

    let syncResult: Record<string, unknown> = {
      success: true,
      reconciled_count: 0,
      details: [],
    };
<<<<<<< ours
=======
    let preFailedStatus: number | null = null;
>>>>>>> theirs
    let metaInfo: PosSyncMeta;

    if (sales_batch.length > 0) {
      if (sales_batch.some((s) => Boolean(s.cxc_data)) && !hasCxcPermission) {
        throw new TenantAuthError('Sin permisos para registrar ventas a crédito o apartados (CxC).', 403);
      }

      const rawSaleMap = new Map(sales_batch.map((s) => [s.offline_ticket_ref, s]));

      const txOutcome = await withTenantDb(schemaName, ctx.staffProfileId, async (client) => {
        const loadedMeta = await loadPosSyncMeta(
          client,
          isLocalVenezuela,
          ctx.tenant.local_venezuela_config
        );
        const {
          defaultStoreId,
          primaryCurrency,
          secondaryCurrency,
          defaultRate,
          settingsValue,
          billingPolicy,
          methodCurrencies,
          igtfEnabled,
          storeTzMap,
          defaultStoreTz,
        } = loadedMeta;

        const resolvedStoreCache = new Map<string, string | null>();
        for (const sale of sales_batch) {
          const candidateStore = UUID_REGEX.test(sale.store_id)
            ? sale.store_id
            : defaultStoreId || sale.store_id;
          const cacheKey = String(candidateStore || '');
          if (!resolvedStoreCache.has(cacheKey)) {
            resolvedStoreCache.set(
              cacheKey,
              await resolveOperationalStoreId(ctx, candidateStore, { client })
            );
          }
        }

        const normalizedBatchTemplate = sales_batch.map((sale) => {
          const candidateStore = UUID_REGEX.test(sale.store_id)
            ? sale.store_id
            : defaultStoreId || sale.store_id;
          const resolvedStoreId = resolvedStoreCache.get(String(candidateStore || '')) ?? null;
          const phone = sale.customer_phone?.trim();
          const resolvedPhone = phone && phone.length >= 7 ? phone : '0000000000';
          const totalPrimary = sale.total_primary ?? sale.total_usd ?? 0;
          const subtotalPrimary = sale.subtotal_primary ?? sale.subtotal_usd ?? totalPrimary;
          const discountPrimary = sale.discount_primary ?? sale.discount_usd ?? 0;
          const taxPrimary = sale.tax_primary ?? sale.tax_usd ?? 0;
          const shippingPrimary = sale.shipping_primary ?? sale.shipping_usd ?? 0;
          const resolvedPayCur = (
            sale.payment.currency ||
            resolveCashMethodCurrency(
              sale.payment.method,
              primaryCurrency,
              secondaryCurrency,
              methodCurrencies[sale.payment.method]
            )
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

        // SEC-06 / R2-02 / R3-04 / R4-03 / R4-04: validar shift_id -> sucursal (y reasignar turno cerrado), quote_id y aislar con SAVEPOINT
        const actorScope = await resolveAccessibleStoreScope(ctx, undefined, { client });
        const crossRates = await fetchLatestCrossRates(client);

        // R4-14: Precarga en lote de turnos, cotizaciones y catálogo por sucursal (cero Promise.all sobre client)
        const batchShiftIds = Array.from(
          new Set(normalizedBatchTemplate.map((s) => s.shift_id).filter((id): id is string => Boolean(id)))
        );
        const shiftMap = new Map<string, { id: string; store_id: string; status: string }>();
        if (batchShiftIds.length > 0) {
          const shiftsRes = await client.query<{ id: string; store_id: string; status: string }>(
            `SELECT cs.id, cr.store_id, cs.status
             FROM cash_shifts cs
             JOIN cash_registers cr ON cr.id = cs.register_id
             WHERE cs.id = ANY($1::uuid[])
             ORDER BY cs.id ASC
             FOR SHARE OF cs`,
            [batchShiftIds]
          );
          for (const row of shiftsRes.rows) {
            shiftMap.set(String(row.id), row);
          }
        }
<<<<<<< ours

        const isSalesTeamActive = ctx.activePlugins.includes('sales_team');
        const batchQuoteIds = isSalesTeamActive
          ? Array.from(
              new Set(normalizedBatchTemplate.map((s) => s.quote_id).filter((id): id is string => Boolean(id)))
            )
          : [];
        type PreloadedQuoteRow = {
          id: string;
          status: string;
          expires_at: string | null;
          sales_rep_id: string | null;
          converted_order_id: string | null;
          discount_primary: string | number;
          additional_services_primary: string | number;
          additional_services_note: string | null;
        };
        type PreloadedQuoteItemRow = {
          quote_id: string;
          product_id: string;
          product_name: string;
          quantity: string | number;
          unit_price_primary: string | number;
          is_tax_exempt: boolean;
        };
        const quoteMap = new Map<string, PreloadedQuoteRow>();
        const quoteItemsMap = new Map<string, PreloadedQuoteItemRow[]>();
        let extraSvcProduct: { id: string; is_tax_exempt: boolean } | null = null;
        if (batchQuoteIds.length > 0) {
          const quotesRes = await client.query<PreloadedQuoteRow>(
            `SELECT id, status, expires_at, sales_rep_id, converted_order_id,
                    COALESCE(discount_primary, 0) AS discount_primary,
                    COALESCE(additional_services_primary, 0) AS additional_services_primary,
                    additional_services_note
             FROM sales_quotes
             WHERE id = ANY($1::uuid[])
             ORDER BY id ASC
             FOR UPDATE`,
            [batchQuoteIds]
          );
          let needsExtraSvc = false;
          for (const row of quotesRes.rows) {
            quoteMap.set(String(row.id), row);
            if (Number(row.additional_services_primary || 0) > 0) needsExtraSvc = true;
          }
          const qItemsAllRes = await client.query<PreloadedQuoteItemRow>(
            `SELECT qi.quote_id, qi.product_id, qi.product_name, qi.quantity, qi.unit_price_primary,
                    COALESCE(p.is_tax_exempt, false) AS is_tax_exempt
             FROM sales_quote_items qi
             LEFT JOIN products p ON p.id = qi.product_id
             WHERE qi.quote_id = ANY($1::uuid[])
             ORDER BY qi.quote_id ASC, qi.sort_order ASC`,
            [batchQuoteIds]
          );
          for (const row of qItemsAllRes.rows) {
            const qid = String(row.quote_id);
            const list = quoteItemsMap.get(qid) || [];
            list.push(row);
            quoteItemsMap.set(qid, list);
          }
          if (needsExtraSvc) {
            const extraRes = await client.query<{ id: string; is_tax_exempt: boolean }>(
              `SELECT id, COALESCE(is_tax_exempt, false) AS is_tax_exempt
               FROM products
               WHERE slug = 'servicios-adicionales-st' AND deleted_at IS NULL
               LIMIT 1`
            );
            extraSvcProduct = extraRes.rows[0] ?? null;
          }
        }

        const preloadedCatalogByStore = new Map<string, PreloadedCatalogMaps>();
        if (!canOverridePrices) {
=======

        const isSalesTeamActive = ctx.activePlugins.includes('sales_team');
        const batchQuoteIds = isSalesTeamActive
          ? Array.from(
              new Set(normalizedBatchTemplate.map((s) => s.quote_id).filter((id): id is string => Boolean(id)))
            )
          : [];
        type PreloadedQuoteRow = {
          id: string;
          status: string;
          expires_at: string | null;
          sales_rep_id: string | null;
          converted_order_id: string | null;
          discount_primary: string | number;
          additional_services_primary: string | number;
          additional_services_note: string | null;
        };
        type PreloadedQuoteItemRow = {
          quote_id: string;
          product_id: string;
          product_name: string;
          quantity: string | number;
          unit_price_primary: string | number;
          is_tax_exempt: boolean;
        };
        const quoteMap = new Map<string, PreloadedQuoteRow>();
        const quoteItemsMap = new Map<string, PreloadedQuoteItemRow[]>();
        let extraSvcProduct: { id: string; is_tax_exempt: boolean } | null = null;
        if (batchQuoteIds.length > 0) {
          const quotesRes = await client.query<PreloadedQuoteRow>(
            `SELECT id, status, expires_at, sales_rep_id, converted_order_id,
                    COALESCE(discount_primary, 0) AS discount_primary,
                    COALESCE(additional_services_primary, 0) AS additional_services_primary,
                    additional_services_note
             FROM sales_quotes
             WHERE id = ANY($1::uuid[])
             ORDER BY id ASC
             FOR UPDATE`,
            [batchQuoteIds]
          );
          let needsExtraSvc = false;
          for (const row of quotesRes.rows) {
            quoteMap.set(String(row.id), row);
            if (Number(row.additional_services_primary || 0) > 0) needsExtraSvc = true;
          }
          const qItemsAllRes = await client.query<PreloadedQuoteItemRow>(
            `SELECT qi.quote_id, qi.product_id, qi.product_name, qi.quantity, qi.unit_price_primary,
                    COALESCE(p.is_tax_exempt, false) AS is_tax_exempt
             FROM sales_quote_items qi
             LEFT JOIN products p ON p.id = qi.product_id
             WHERE qi.quote_id = ANY($1::uuid[])
             ORDER BY qi.quote_id ASC, qi.sort_order ASC`,
            [batchQuoteIds]
          );
          for (const row of qItemsAllRes.rows) {
            const qid = String(row.quote_id);
            const list = quoteItemsMap.get(qid) || [];
            list.push(row);
            quoteItemsMap.set(qid, list);
          }
          if (needsExtraSvc) {
            const extraRes = await client.query<{ id: string; is_tax_exempt: boolean }>(
              `SELECT id, COALESCE(is_tax_exempt, false) AS is_tax_exempt
               FROM products
               WHERE slug = 'servicios-adicionales-st' AND deleted_at IS NULL
               LIMIT 1`
            );
            extraSvcProduct = extraRes.rows[0] ?? null;
          }
        }

        const preloadedCatalogByStore = new Map<string, PreloadedCatalogMaps>();
        {
>>>>>>> theirs
          const itemsByStore = new Map<string, typeof normalizedBatchTemplate[number]['items']>();
          for (const sale of normalizedBatchTemplate) {
            if (sale.quote_id || !sale.store_id) continue;
            const list = itemsByStore.get(sale.store_id) || [];
            for (const it of sale.items) {
              if (UUID_REGEX.test(it.product_id)) {
                list.push(it);
              }
            }
            if (list.length > 0) itemsByStore.set(sale.store_id, list);
          }
          for (const [sid, storeItems] of itemsByStore.entries()) {
            preloadedCatalogByStore.set(sid, await preloadCatalogForItems(client, sid, storeItems));
          }
        }
<<<<<<< ours

        const normalizedBatch: typeof normalizedBatchTemplate = [];
        const preFailedDetails: Array<{ offline_ref?: string; status: 'FAILED'; error: string }> = [];
        let firstSaleError: unknown = null;

=======

        const normalizedBatch: typeof normalizedBatchTemplate = [];
        const preFailedDetails: Array<{ offline_ref?: string; status: 'FAILED'; error: string }> = [];
        let firstSaleError: unknown = null;

>>>>>>> theirs
        for (let saleIdx = 0; saleIdx < normalizedBatchTemplate.length; saleIdx++) {
          const sale = normalizedBatchTemplate[saleIdx];
          const rawSale = rawSaleMap.get(sale.offline_ticket_ref);
          const preSp = `sp_pos_pre_${saleIdx}`;
          await client.query(`SAVEPOINT ${preSp}`);
          try {
          let effectiveShiftId = sale.shift_id || null;
          let preparedSale = sale;
          if (effectiveShiftId) {
            const shiftRow = shiftMap.get(effectiveShiftId);
            if (!shiftRow) {
              throw new TenantAuthError('El turno de caja indicado no existe.', 404);
            }
            if (sale.store_id && shiftRow.store_id !== sale.store_id) {
              throw new TenantAuthError('El turno de caja no corresponde a la sucursal de la venta.', 403);
            }
            if (shiftRow.status !== 'OPEN') {
              const existingOrderCheck = await client.query<{ id: string }>(
                `SELECT id FROM orders WHERE offline_ticket_ref = $1 LIMIT 1`,
                [sale.offline_ticket_ref]
              );
              if ((existingOrderCheck.rowCount || 0) === 0) {
                const targetStore = sale.store_id || shiftRow.store_id;
                const openRes = await client.query<{ id: string }>(
                  `SELECT cs.id
                   FROM cash_shifts cs
                   JOIN cash_registers cr ON cr.id = cs.register_id
                   WHERE cr.store_id = $1 AND cs.status = 'OPEN'
                   ORDER BY cs.opened_at DESC
                   LIMIT 2
                   FOR SHARE OF cs`,
                  [targetStore]
                );
                const closedShiftId = effectiveShiftId;
                effectiveShiftId = openRes.rowCount === 1 ? openRes.rows[0].id : null;
                const auditNote = `[SHIFT_REASSIGNED_FROM:${closedShiftId}]`;
                preparedSale = {
                  ...sale,
                  shift_id: effectiveShiftId,
                  internal_notes: sale.internal_notes
                    ? `${sale.internal_notes} ${auditNote}`
                    : auditNote,
                };
                await client.query(
                  `INSERT INTO audit_logs (actor_id, actor_name, actor_role, action, entity, entity_id, new_data)
                   VALUES ($1, $2, $3, 'POS_OFFLINE_CLOSED_SHIFT_REASSIGNED', 'order_sync', $4, $5::jsonb)`,
                  [
                    ctx.staffProfileId,
                    ctx.staff.full_name,
                    ctx.staff.role,
                    sale.offline_ticket_ref,
                    JSON.stringify({
                      offline_ticket_ref: sale.offline_ticket_ref,
                      closed_shift_id: closedShiftId,
                      reassigned_shift_id: effectiveShiftId,
                      store_id: targetStore,
                    }),
                  ]
                );
              }
            }
          }

          type QuoteAuthoritativePayload = {
            discountPrimary: number;
            items: Array<{
              product_id: string;
              product_name: string;
              quantity: number;
              unit_price_primary: number;
              total_price_primary: number;
              is_tax_exempt: boolean;
              metadata?: Record<string, unknown>;
            }>;
          };
          let quoteAuthoritative: QuoteAuthoritativePayload | null = null;

          if (sale.quote_id) {
            if (!isSalesTeamActive) {
              throw new TenantAuthError('El módulo de cotizaciones no está activo en este comercio.', 400);
            }
            const q = quoteMap.get(sale.quote_id);
            if (
              !q ||
              (q.status !== 'SENT' && q.status !== 'ACCEPTED') ||
              (q.expires_at !== null && new Date(q.expires_at).getTime() < Date.now())
            ) {
              throw new TenantAuthError('La cotización no está vigente o ya fue procesada.', 400);
            }
            await assertQuoteStoreScope(client, actorScope, q);

            const qItemsRows = quoteItemsMap.get(sale.quote_id) || [];
            const expectedQtyByProd = new Map<string, number>();
            const quoteItemByProd = new Map<
              string,
              { product_id: string; product_name: string; unit_price_primary: number; is_tax_exempt: boolean }
            >();
            for (const qi of qItemsRows) {
              const pid = String(qi.product_id);
              const qty = Number(qi.quantity || 0);
              expectedQtyByProd.set(pid, (expectedQtyByProd.get(pid) ?? 0) + qty);
              quoteItemByProd.set(pid, {
                product_id: pid,
                product_name: String(qi.product_name),
                unit_price_primary: Number(Number(qi.unit_price_primary || 0).toFixed(2)),
                is_tax_exempt: Boolean(qi.is_tax_exempt),
              });
            }

            const extraPrimary = Number(q.additional_services_primary || 0);
            let extraProdId: string | null = null;
            if (extraPrimary > 0 && extraSvcProduct) {
              extraProdId = extraSvcProduct.id;
              expectedQtyByProd.set(extraProdId, (expectedQtyByProd.get(extraProdId) ?? 0) + 1);
              quoteItemByProd.set(extraProdId, {
                product_id: extraProdId,
                product_name: q.additional_services_note?.trim() || 'Servicios Adicionales',
                unit_price_primary: Number(extraPrimary.toFixed(2)),
                is_tax_exempt: Boolean(extraSvcProduct.is_tax_exempt),
              });
            }

            if (!canOverridePrices) {
              const saleQtyByProd = new Map<string, number>();
              const resolvedQuoteItems: QuoteAuthoritativePayload['items'] = [];

              for (const it of sale.items) {
                const resolvedPid =
                  it.product_id === 'servicios-adicionales-st' && extraProdId
                    ? extraProdId
                    : it.product_id;
                const authLine = quoteItemByProd.get(resolvedPid);
                if (!authLine) {
                  throw new TenantAuthError(
                    'Los ítems de la venta no coinciden con la cotización autorizada.',
                    400
                  );
                }
                if (Math.abs(it.unit_price_primary - authLine.unit_price_primary) > 0.01) {
                  throw new TenantAuthError(
                    'Los precios de la venta no coinciden con la cotización autorizada.',
                    400
                  );
                }
                saleQtyByProd.set(resolvedPid, (saleQtyByProd.get(resolvedPid) ?? 0) + Number(it.quantity));
                const sanitizedMeta = it.metadata ? { ...it.metadata } : {};
                delete sanitizedMeta.is_custom_quote;
                resolvedQuoteItems.push({
                  product_id: resolvedPid,
                  product_name: authLine.product_name,
                  quantity: it.quantity,
                  unit_price_primary: authLine.unit_price_primary,
                  total_price_primary: Number((authLine.unit_price_primary * it.quantity).toFixed(2)),
                  is_tax_exempt: authLine.is_tax_exempt,
                  metadata: sanitizedMeta,
                });
              }

              if (saleQtyByProd.size !== expectedQtyByProd.size) {
                throw new TenantAuthError(
                  'Los ítems de la venta no coinciden con la cotización autorizada.',
                  400
                );
              }
              for (const [pid, expQty] of expectedQtyByProd.entries()) {
                if (Math.abs((saleQtyByProd.get(pid) ?? 0) - expQty) > 0.001) {
                  throw new TenantAuthError(
                    'Las cantidades de la venta no coinciden con la cotización autorizada.',
                    400
                  );
                }
              }

              quoteAuthoritative = {
                discountPrimary: Number(q.discount_primary || 0),
                items: resolvedQuoteItems,
              };
            }
          }

          if (!canOverridePrices && quoteAuthoritative) {
            const totals = computeAuthoritativePosSaleTotals({
              lines: quoteAuthoritative.items,
              settingsValue,
              billingPolicy,
              defaultRate,
              primaryCurrency,
              secondaryCurrency,
              rateVesUsd: crossRates?.rateVesUsd,
              rateEurUsd: crossRates?.rateEurUsd,
              paymentMethod: sale.payment.method,
              paymentCurrency: sale.payment.currency,
              shippingPrimary: sale.shipping_primary,
              fiscalDocumentType: rawSale?.fiscal_document_type,
              cxcData: sale.cxc_data,
              discountsApplied: sale.discounts_applied,
              quoteDiscountPrimary: quoteAuthoritative.discountPrimary,
              isLocalVenezuela,
              igtfEnabled,
            });
            normalizedBatch.push({
              ...preparedSale,
              subtotal_primary: totals.subtotalPrimary,
              discount_primary: totals.discountPrimary,
              discounts_applied: totals.sanitizedDiscountsApplied,
              tax_primary: totals.taxPrimary,
              shipping_primary: totals.shippingPrimary,
              total_primary: totals.totalPrimary,
              total_secondary: totals.totalSecondary,
              exchange_rate_applied: totals.exchangeRateApplied,
              payment: {
                ...sale.payment,
                amount: totals.paymentAmount,
              },
              items: quoteAuthoritative.items.map((line) => ({
                product_id: line.product_id,
                product_name: line.product_name,
                quantity: line.quantity,
                unit_price_primary: line.unit_price_primary,
                total_price_primary: line.total_price_primary,
                metadata: line.metadata,
              })),
            });
          } else if (!canOverridePrices && sale.store_id) {
            for (const it of sale.items) {
              if (!UUID_REGEX.test(it.product_id)) {
                throw new TenantAuthError(`ID de producto inválido en venta offline: ${it.product_id}`, 400);
              }
            }
            const pricedLines = await resolveServerCatalogPrices(client, sale.store_id, sale.items, {
              allowInactiveForOffline: true,
              preloaded: preloadedCatalogByStore.get(sale.store_id),
            });
            const normalizedLines = sale.items.map((it, idx) => {
              const sanitizedMeta = it.metadata ? { ...it.metadata } : {};
              delete sanitizedMeta.is_custom_quote;
              return {
                ...it,
                product_name: pricedLines[idx].product_name,
                unit_price_primary: pricedLines[idx].unit_price_primary,
                total_price_primary: pricedLines[idx].total_price_primary,
                is_tax_exempt: pricedLines[idx].is_tax_exempt,
                metadata: sanitizedMeta,
              };
            });
            const totals = computeAuthoritativePosSaleTotals({
              lines: normalizedLines,
              settingsValue,
              billingPolicy,
              defaultRate,
              primaryCurrency,
              secondaryCurrency,
              rateVesUsd: crossRates?.rateVesUsd,
              rateEurUsd: crossRates?.rateEurUsd,
              paymentMethod: sale.payment.method,
              paymentCurrency: sale.payment.currency,
              shippingPrimary: sale.shipping_primary,
              fiscalDocumentType: rawSale?.fiscal_document_type,
              cxcData: sale.cxc_data,
              discountsApplied: sale.discounts_applied,
              quoteDiscountPrimary: null,
              isLocalVenezuela,
              igtfEnabled,
            });
            normalizedBatch.push({
              ...preparedSale,
              quote_id: null,
              subtotal_primary: totals.subtotalPrimary,
              discount_primary: totals.discountPrimary,
              discounts_applied: totals.sanitizedDiscountsApplied,
              tax_primary: totals.taxPrimary,
              shipping_primary: totals.shippingPrimary,
              total_primary: totals.totalPrimary,
              total_secondary: totals.totalSecondary,
              exchange_rate_applied: totals.exchangeRateApplied,
              payment: {
                ...sale.payment,
                amount: totals.paymentAmount,
              },
              items: normalizedLines.map((line) => ({
                product_id: line.product_id,
                product_name: line.product_name,
                quantity: line.quantity,
                unit_price_primary: line.unit_price_primary,
                total_price_primary: line.total_price_primary,
                metadata: line.metadata,
              })),
            });
          } else {
<<<<<<< ours
            normalizedBatch.push(preparedSale);
=======
            const storeCatalog = sale.store_id ? preloadedCatalogByStore.get(sale.store_id) : undefined;
            const overrideLines = sale.items.map((it) => {
              const catalogProd = UUID_REGEX.test(it.product_id) ? storeCatalog?.prodMap.get(it.product_id) : undefined;
              const unitPrice = Number(Number(it.unit_price_primary || 0).toFixed(2));
              return {
                product_id: it.product_id,
                product_name: it.product_name || catalogProd?.name || 'Producto',
                quantity: it.quantity,
                unit_price_primary: unitPrice,
                total_price_primary: Number((unitPrice * it.quantity).toFixed(2)),
                is_tax_exempt: Boolean(catalogProd?.is_tax_exempt),
                metadata: it.metadata,
              };
            });
            const hasPresetDiscounts = Array.isArray(sale.discounts_applied) && sale.discounts_applied.length > 0;
            const totals = computeAuthoritativePosSaleTotals({
              lines: overrideLines,
              settingsValue,
              billingPolicy,
              defaultRate,
              primaryCurrency,
              secondaryCurrency,
              rateVesUsd: crossRates?.rateVesUsd,
              rateEurUsd: crossRates?.rateEurUsd,
              paymentMethod: sale.payment.method,
              paymentCurrency: sale.payment.currency,
              shippingPrimary: sale.shipping_primary,
              fiscalDocumentType: rawSale?.fiscal_document_type,
              cxcData: sale.cxc_data,
              discountsApplied: sale.discounts_applied,
              quoteDiscountPrimary:
                !hasPresetDiscounts && Number(sale.discount_primary || 0) > 0
                  ? Number(sale.discount_primary)
                  : null,
              isLocalVenezuela,
              igtfEnabled,
            });
            normalizedBatch.push({
              ...preparedSale,
              subtotal_primary: totals.subtotalPrimary,
              discount_primary: totals.discountPrimary,
              discounts_applied: totals.sanitizedDiscountsApplied,
              tax_primary: totals.taxPrimary,
              shipping_primary: totals.shippingPrimary,
              total_primary: totals.totalPrimary,
              total_secondary: totals.totalSecondary,
              exchange_rate_applied: totals.exchangeRateApplied,
              payment: {
                ...sale.payment,
                amount: totals.paymentAmount,
              },
              items: overrideLines.map((line) => ({
                product_id: line.product_id,
                product_name: line.product_name,
                quantity: line.quantity,
                unit_price_primary: line.unit_price_primary,
                total_price_primary: line.total_price_primary,
                metadata: line.metadata,
              })),
            });
>>>>>>> theirs
          }
          await client.query(`RELEASE SAVEPOINT ${preSp}`);
          } catch (saleErr) {
            await client.query(`ROLLBACK TO SAVEPOINT ${preSp}`).catch(() => {});
            await client.query(`RELEASE SAVEPOINT ${preSp}`).catch(() => {});
            if (!firstSaleError) firstSaleError = saleErr;
            preFailedDetails.push({
              offline_ref: sale.offline_ticket_ref,
              status: 'FAILED',
              error: saleErr instanceof TenantAuthError ? saleErr.message : 'Error validando venta offline.',
            });
          }
        }

        if (normalizedBatch.length === 0) {
          if (firstSaleError) {
<<<<<<< ours
            throw firstSaleError;
          }
          return {
            metaInfo: loadedMeta,
            syncResult: {
              success: preFailedDetails.length === 0,
=======
            if (
              !(firstSaleError instanceof TenantAuthError) ||
              firstSaleError.statusCode === 401 ||
              firstSaleError.statusCode === 403
            ) {
              throw firstSaleError;
            }
          }
          return {
            metaInfo: loadedMeta,
            preFailedStatus: firstSaleError instanceof TenantAuthError ? firstSaleError.statusCode : 400,
            syncResult: {
              success: preFailedDetails.length === 0,
              ...(firstSaleError instanceof TenantAuthError ? { error: firstSaleError.message } : {}),
>>>>>>> theirs
              reconciled_count: 0,
              failed_count: preFailedDetails.length,
              details: preFailedDetails,
            },
            reconciledCount: 0,
            firstReconciled: undefined,
            batchTotalPrimary: 0,
            firstSale: null,
            syncedStoreIds: [] as string[],
          };
        }

        const result = await client.query(
          `SELECT platform.rpc_core_reconcile_offline_sales($1, $2::jsonb, $3, $4::uuid, $5::boolean)`,
          [
            schemaName,
            JSON.stringify(normalizedBatch),
            batch_hash,
            normalizedBatch[0]?.store_id ?? null,
            preFailedDetails.length === 0,
          ]
        );

        const nextSyncResult: Record<string, unknown> =
          result.rows[0]?.rpc_core_reconcile_offline_sales || syncResult;
        const reconciledCount = Number(nextSyncResult?.reconciled_count || 0);
        const details = Array.isArray(nextSyncResult?.details)
          ? (nextSyncResult.details as Array<{
              offline_ref?: string;
              status?: string;
              order_id?: string;
              fiscal_document?: Record<string, unknown>;
              fiscal_error?: string;
            }>)
          : [];

        const firstReconciled = details.find((d) => d.status === 'RECONCILED');
        const batchTotalPrimary = normalizedBatch.reduce(
          (sum, sale) => sum + Number(sale.total_primary || 0),
          0
        );

        // Registro atómico de Cuentas por Cobrar (CxC) dentro de la misma transacción:
        // ante cualquier fallo revierte la orden y offline_batches_processed (cero split-brain).
        const salesWithCxc = details.filter((d) => {
          if (!d.order_id || (d.status !== 'RECONCILED' && d.status !== 'IDEMPOTENT_SKIP')) return false;
          const sale = normalizedBatch.find((s) => s.offline_ticket_ref === d.offline_ref);
          return Boolean(sale?.cxc_data);
        });

        if (salesWithCxc.length > 0) {
          if (!isCxcActive) {
            throw new TenantAuthError(
              'El módulo Cuentas por Cobrar (credit_cxc) no está activo para ventas a crédito.',
              400
            );
          }
          const checkTbl = await client.query(`SELECT to_regclass('cxc_accounts') AS tbl`);
          if (!checkTbl.rows[0]?.tbl) {
            throw new Error('La tabla cxc_accounts no existe en el comercio; transacción revertida.');
          }

          const cxcOrderIds = salesWithCxc.map((d) => d.order_id!).filter(Boolean);
          const cxcIdempKeys = cxcOrderIds.map((id) => `pos:${id}`);
          const existingCxcRes = await client.query<{ order_id: string | null; idempotency_key: string | null }>(
            `SELECT order_id, idempotency_key
             FROM cxc_accounts
             WHERE (order_id = ANY($1::uuid[]) AND status <> 'CANCELLED')
                OR idempotency_key = ANY($2::text[])`,
            [cxcOrderIds, cxcIdempKeys]
          );
          const existingCxcOrderIds = new Set(
            existingCxcRes.rows.map((r) => r.order_id).filter((v): v is string => Boolean(v))
          );
          const existingCxcKeys = new Set(
            existingCxcRes.rows.map((r) => r.idempotency_key).filter((v): v is string => Boolean(v))
          );

          for (const d of salesWithCxc) {
            const sale = normalizedBatch.find((s) => s.offline_ticket_ref === d.offline_ref);
            if (!sale || !sale.cxc_data || !d.order_id) continue;

            const cxcIdempKey = `pos:${d.order_id}`;
            if (existingCxcOrderIds.has(d.order_id) || existingCxcKeys.has(cxcIdempKey)) continue;

            const storeTimezone = (sale.store_id ? storeTzMap.get(sale.store_id) : undefined) ?? defaultStoreTz;
            const localTodayIso = formatIsoDateInTimeZone(new Date(), storeTimezone);
            const yyyymm = localTodayIso.slice(0, 7).replace('-', '');

            const cleanIdNumber = sale.cxc_data.customer_id_number?.trim() || null;
            const rawPhone = (sale.customer_phone || '').trim();
            const hasRealPhone = rawPhone.length >= 7 && rawPhone !== '0000000000';

            let customerId: string | null = null;
            if (!hasRealPhone && cleanIdNumber) {
              const existingById = await client.query<{ id: string }>(
                `SELECT id FROM customers WHERE id_number = $1 LIMIT 1`,
                [cleanIdNumber]
              );
              if ((existingById.rowCount || 0) > 0) {
                customerId = existingById.rows[0].id;
              }
            }

            if (!customerId) {
              const phoneKey = hasRealPhone
                ? rawPhone
                : `SIN-TEL-${cleanIdNumber || sale.offline_ticket_ref}`;
              const custRes = await client.query<{ id: string }>(
                `INSERT INTO customers (name, phone, id_number)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (phone) DO UPDATE
                 SET name = EXCLUDED.name,
                     id_number = COALESCE(EXCLUDED.id_number, customers.id_number)
                 RETURNING id`,
                [sale.customer_name, phoneKey, cleanIdNumber]
              );
              customerId = custRes.rows[0].id;
            }

            await client.query(
              `UPDATE orders SET customer_id = $1 WHERE id = $2 AND customer_id IS DISTINCT FROM $1`,
              [customerId, d.order_id]
            );

            const seqRes = await client.query(
              `SELECT format('CXC-%s-%s', $1::text, lpad(nextval('cxc_account_seq')::text, 5, '0')) AS acc_num`,
              [yyyymm]
            );
            const accountNumber = seqRes.rows[0].acc_num;

            const originalAmountPrimary = Number(sale.total_primary || 0);
            const rawDown = sale.cxc_data.down_payment_primary ?? sale.cxc_data.down_payment_usd ?? 0;
            const downPaymentPrimary = Math.min(originalAmountPrimary, Math.max(0, Number(rawDown)));
            const financedAmountPrimary = Math.max(0, Number((originalAmountPrimary - downPaymentPrimary).toFixed(2)));
            const downPercent =
              originalAmountPrimary > 0 ? Number(((downPaymentPrimary / originalAmountPrimary) * 100).toFixed(2)) : 0;
            const termDays =
              sale.cxc_data.term_days ||
              (sale.cxc_data.account_type === 'BNPL_FINANCING' ? 42 : sale.cxc_data.account_type === 'LAYAWAY' ? 30 : 15);
            const dueDateIso = addDaysToIsoDate(localTodayIso, termDays);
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
                 term_days, issue_date, due_date, status, notes, idempotency_key
               ) VALUES (
                 $1, $2, $3, $4, $5, $6, $7, $8, $9,
                 $10, $11, $12, $13, $13, $11,
                 $14, $15::date, $16::date, $17, $18, $19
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
                localTodayIso,
                dueDateIso,
                accountStatus,
                sale.cxc_data.notes || `Venta POS ${sale.offline_ticket_ref}`,
                cxcIdempKey,
              ]
            );
            const accountId = accRes.rows[0].id;
            existingCxcOrderIds.add(d.order_id);
            existingCxcKeys.add(cxcIdempKey);

            if (downPaymentPrimary > 0) {
              const recRes = await client.query(
                `SELECT format('REC-%s-%s', $1::text, lpad(nextval('cxc_receipt_seq')::text, 5, '0')) AS rec_num`,
                [yyyymm]
              );
              const receiptNum = recRes.rows[0].rec_num;
              const downMethod = sale.cxc_data.down_payment_method || sale.payment.method || 'CASH_USD';
              const rateApplied = sale.exchange_rate_applied || 1.0;
              const downMethodConfiguredCur = methodCurrencies[downMethod];
              const explicitCur = sale.cxc_data.down_payment_method && sale.cxc_data.down_payment_method !== sale.payment.method
                ? downMethodConfiguredCur
                : sale.payment.currency || downMethodConfiguredCur;
              const downCurrency = resolveCashMethodCurrency(
                downMethod,
                primaryCurrency,
                secondaryCurrency,
                explicitCur
              ).toUpperCase();
              let amountOriginal = downPaymentPrimary;
              if (downCurrency === secondaryCurrency && secondaryCurrency !== primaryCurrency) {
                amountOriginal = Number((downPaymentPrimary * rateApplied).toFixed(2));
              } else if (downCurrency !== primaryCurrency) {
                try {
                  amountOriginal = convertCurrencyAmount({
                    amount: downPaymentPrimary,
                    fromCurrency: primaryCurrency,
                    toCurrency: downCurrency,
                    primaryCurrency,
                    secondaryCurrency,
                    exchangeRate: rateApplied,
                    rateVesUsd: crossRates?.rateVesUsd,
                    rateEurUsd: crossRates?.rateEurUsd,
                    strict: true,
                  });
                } catch {
                  throw new TenantAuthError(
                    `No existe tasa cruzada BCV autorizada para convertir ${primaryCurrency} a ${downCurrency}.`,
                    400
                  );
                }
              }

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
              await insertBnplTranches(client, accountId, financedAmountPrimary, localTodayIso);
            }
          }
        }

        // Emisión automática configurable en Facturación ERP dentro de la misma TX usando SAVEPOINT
        const docEligibleDetails = details.filter(
          (d) => d.status === 'RECONCILED' && Boolean(d.order_id)
        );
        if (docEligibleDetails.length > 0) {
          const hasDocTable = await client.query(`SELECT to_regclass('commercial_documents') AS tbl`);
          if (hasDocTable.rows[0]?.tbl) {
            for (let idx = 0; idx < docEligibleDetails.length; idx++) {
              const d = docEligibleDetails[idx];
              const rawSale = d.offline_ref ? rawSaleMap.get(d.offline_ref) : undefined;
              const normSale = normalizedBatch.find((s) => s.offline_ticket_ref === d.offline_ref);
              if (!normSale || !d.order_id) continue;

              const targetDocType = resolveAuthoritativePosDocType({
                requestedDocType: rawSale?.fiscal_document_type,
                billingPolicy,
                cxcData: normSale.cxc_data,
              });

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
                await client.query(`RELEASE SAVEPOINT ${spName}`);
                console.warn('POS auto fiscal doc warning:', docErr instanceof Error ? docErr.message : docErr);
                d.fiscal_error =
                  docErr instanceof TenantAuthError
                    ? docErr.message
                    : 'No se pudo emitir el documento fiscal asociado.';
              }
            }
          }
        }

        const mergedSyncResult =
          preFailedDetails.length > 0
            ? {
                ...nextSyncResult,
                success: false,
                failed_count: Number(nextSyncResult?.failed_count || 0) + preFailedDetails.length,
                details: [...details, ...preFailedDetails],
              }
            : nextSyncResult;

        return {
          metaInfo: loadedMeta,
<<<<<<< ours
=======
          preFailedStatus: null as number | null,
>>>>>>> theirs
          syncResult: mergedSyncResult,
          reconciledCount,
          firstReconciled,
          batchTotalPrimary,
          firstSale: normalizedBatch[0] ?? null,
          syncedStoreIds: Array.from(
            new Set(normalizedBatch.map((s) => String(s.store_id || '')).filter(Boolean))
          ),
        };
      });

      metaInfo = txOutcome.metaInfo;
      syncResult = txOutcome.syncResult;
<<<<<<< ours
=======
      preFailedStatus = txOutcome.preFailedStatus;
>>>>>>> theirs
      if (txOutcome.reconciledCount > 0) {
        invalidateTenantCache(tenant_slug, 'overlay', 'swr', txOutcome.syncedStoreIds);
        scheduleTenantOrderBroadcast(tenant_slug, {
          type: 'ORDER_CREATED',
          orderId: txOutcome.firstReconciled?.order_id,
          orderNumber:
            txOutcome.reconciledCount === 1
              ? txOutcome.firstSale?.offline_ticket_ref || 'POS'
              : `${txOutcome.reconciledCount} ventas POS`,
          status: 'CONFIRMED',
          totalPrimary: Number(txOutcome.batchTotalPrimary.toFixed(2)),
          primaryCurrency: metaInfo.primaryCurrency,
          customerName:
            txOutcome.reconciledCount === 1 ? txOutcome.firstSale?.customer_name : 'Sincronización POS',
          source: 'POS_SYNC',
          needsVerification: false,
          count: txOutcome.reconciledCount,
        });
      }
    } else {
      metaInfo = await withTenantDb(schemaName, ctx.staffProfileId, (client) =>
        loadPosSyncMeta(client, isLocalVenezuela, ctx.tenant.local_venezuela_config)
      );
    }

    const { primaryCurrency, secondaryCurrency, defaultRate, methodCurrencies } = metaInfo;

    const shiftMovementsResults: Array<Record<string, unknown>> = [];
    if (shift_movements_batch.length > 0) {
      await withTenantDb(schemaName, ctx.staffProfileId, async (client) => {
        const shiftFx = await fetchLatestCrossRates(client);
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
            await resolveOperationalStoreId(ctx, shiftRes.rows[0].store_id, { client });
            if (
              mov.proof_image_url &&
              !isValidTenantScopedMediaRef(mov.proof_image_url, ctx.tenant.slug, [
                'treasury',
                'proofs',
                'payment-proofs',
              ])
            ) {
              throw new TenantAuthError(
                'URL de comprobante inválida para movimientos de caja.',
                400
              );
            }

            const methodUpper = mov.method.toUpperCase();
            const cur = resolveCashMethodCurrency(
              methodUpper,
              primaryCurrency,
              secondaryCurrency,
              methodCurrencies[methodUpper] ?? mov.currency
            ).toUpperCase();
            const amountOriginal = Number(mov.amount_original.toFixed(2));
            const { amountPrimary, exchangeRateApplied } = computeAuthoritativeShiftMovementAmount({
              amountOriginal,
              currency: cur,
              primaryCurrency,
              secondaryCurrency,
              serverExchangeRate: defaultRate,
              rateVesUsd: shiftFx?.rateVesUsd,
              rateEurUsd: shiftFx?.rateEurUsd,
            });
            const amountSecondary = convertCurrencyAmount({
              amount: amountPrimary,
              fromCurrency: primaryCurrency,
              toCurrency: secondaryCurrency,
              primaryCurrency,
              secondaryCurrency,
              exchangeRate: defaultRate,
              rateVesUsd: shiftFx?.rateVesUsd,
              rateEurUsd: shiftFx?.rateEurUsd,
            });

            const rpcRes = await client.query(
              `SELECT platform.rpc_core_record_shift_movement($1::text, $2::jsonb, $3::uuid, $4::text, $5::text) AS res`,
              [
                schemaName,
                JSON.stringify({
                  client_movement_id: mov.client_movement_id,
                  shift_id: mov.shift_id,
                  movement_type: mov.movement_type,
                  method: methodUpper,
                  currency: cur,
                  amount_original: amountOriginal,
                  amount_primary: amountPrimary,
                  amount_secondary: amountSecondary,
                  exchange_rate_applied: exchangeRateApplied,
                  reason_category: mov.reason_category,
                  notes: mov.notes,
                  proof_image_url: mov.proof_image_url || null,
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

    return NextResponse.json(
      {
        ...syncResult,
        shift_movements_results: shiftMovementsResults,
      },
      {
        status: preFailedStatus && shift_movements_batch.length === 0 ? preFailedStatus : 200,
      }
    );
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Sync error:', error);
    return NextResponse.json(
      { error: 'Error interno al procesar la sincronización POS.' },
      { status: 500 }
    );
  }
}
