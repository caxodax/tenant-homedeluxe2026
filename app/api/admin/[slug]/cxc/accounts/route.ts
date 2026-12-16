import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertQuoteStoreScope,
  isGlobalStoreAccess,
  readPersistedAdminStoreId,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { addDaysToIsoDate, formatIsoDateInTimeZone } from '@/lib/reports/date-range';
import { insertBnplTranches } from '@/lib/plugins/cxc-bnpl';
import {
  convertCurrencyAmount,
  fetchLatestCrossRates,
  resolveTenantSecondaryCurrency,
} from '@/lib/currency';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const createAccountSchema = z.object({
  customer_id: z.string().uuid().optional().nullable(),
  customer_name: z.string().trim().min(2, 'Nombre de cliente requerido'),
  customer_phone: z.string().trim().min(7, 'Teléfono requerido (mínimo 7 dígitos)'),
  customer_id_number: z.string().trim().optional().nullable(),
  order_id: z.string().uuid().optional().nullable(),
  shift_id: z.string().uuid().optional().nullable(),
  seller_id: z.string().uuid().optional().nullable(),
  account_type: z.enum(['DIRECT_CREDIT', 'LAYAWAY', 'BNPL_FINANCING']).default('DIRECT_CREDIT'),
  document_type: z.enum(['FISCAL_INVOICE', 'COMMERCIAL_NOTE']).default('COMMERCIAL_NOTE'),
  financing_provider: z.string().trim().optional().nullable(),
  external_reference: z.string().trim().optional().nullable(),
  original_amount_primary: z.number().positive('El monto total debe ser mayor a 0').optional(),
  original_amount_usd: z.number().positive('El monto total debe ser mayor a 0').optional(),
  down_payment_primary: z.number().min(0, 'La inicial no puede ser negativa').optional(),
  down_payment_usd: z.number().min(0, 'La inicial no puede ser negativa').optional(),
  term_days: z.number().int().min(1, 'El plazo debe ser de al menos 1 día').default(15),
  notes: z.string().trim().optional().nullable(),
  idempotency_key: z.string().trim().max(120).optional().nullable(),
  down_payment_method: z.string().trim().optional().nullable(),
  down_payment_currency: z.string().trim().optional(),
  down_payment_exchange_rate: z.number().positive().default(1.0),
  down_payment_reference: z.string().trim().optional().nullable(),
}).refine((d) => (d.original_amount_primary ?? d.original_amount_usd) !== undefined, {
  message: 'El monto total es obligatorio',
  path: ['original_amount_primary'],
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'cxc', 'credit_cxc');
    const { tenant } = ctx;
    const { searchParams } = new URL(request.url);
    const effectiveStore = await readPersistedAdminStoreId(ctx, searchParams.get('store_id'));
    const scope = await resolveAccessibleStoreScope(ctx, effectiveStore);

    const status = searchParams.get('status') || 'ALL';
    const accountType = searchParams.get('account_type') || 'ALL';
    const custodyStatus = searchParams.get('custody_status') || 'ALL';
    const search = searchParams.get('search') || '';
    const sortBy = (searchParams.get('sort_by') || '').trim().toLowerCase();
    const sortDir = searchParams.get('sort_dir') === 'desc' ? 'DESC' : 'ASC';
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') || '25', 10)));
    const offset = (page - 1) * pageSize;

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const tzRes = await client.query<{ local_today: string; month_start_utc: string }>(
        scope.storeIds !== null
          ? `SELECT to_char(platform.fn_store_local_date(s.tz), 'YYYY-MM-DD') AS local_today,
                    (date_trunc('month', platform.fn_store_local_date(s.tz))::timestamp AT TIME ZONE s.tz) AS month_start_utc
             FROM (SELECT platform.fn_resolve_timezone((SELECT timezone FROM ${tenant.db_schema_name}.stores WHERE is_active = true AND id = ANY($1::uuid[]) ORDER BY is_default DESC, created_at ASC LIMIT 1)) AS tz) s`
          : `SELECT to_char(platform.fn_store_local_date(s.tz), 'YYYY-MM-DD') AS local_today,
                    (date_trunc('month', platform.fn_store_local_date(s.tz))::timestamp AT TIME ZONE s.tz) AS month_start_utc
             FROM (SELECT platform.fn_resolve_timezone((SELECT timezone FROM ${tenant.db_schema_name}.stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1)) AS tz) s`,
        scope.storeIds !== null ? [scope.storeIds] : []
      );
      const localToday = tzRes.rows[0].local_today;
      const monthStartUtc = tzRes.rows[0].month_start_utc;

      // PERF-04 / R3-09: Lectura pura sin mutar en GET (estado OVERDUE calculado con fecha local de sede)
      const effectiveStatusExpr = `(CASE WHEN a.status = 'CURRENT' AND a.due_date < '${localToday}'::date AND COALESCE(a.balance_primary, a.balance_usd, 0) > 0.00 THEN 'OVERDUE' ELSE a.status END)`;

      // Query con filtros
      const conditions: string[] = ['1=1'];
      const values: unknown[] = [];
      let paramIdx = 1;
      const scopedJoin =
        scope.storeIds !== null
          ? `LEFT JOIN ${tenant.db_schema_name}.orders ord_sc ON ord_sc.id = a.order_id LEFT JOIN ${tenant.db_schema_name}.staff_profiles sp_sc ON sp_sc.id = COALESCE(a.seller_id, a.opened_by)`
          : '';
      if (scope.storeIds !== null) {
        conditions.push(`COALESCE(ord_sc.store_id, sp_sc.assigned_store_id) = ANY($${paramIdx++}::uuid[])`);
        values.push(scope.storeIds);
      }

      if (status !== 'ALL') {
        conditions.push(`${effectiveStatusExpr} = $${paramIdx++}`);
        values.push(status);
      }

      if (accountType !== 'ALL') {
        conditions.push(`a.account_type = $${paramIdx++}`);
        values.push(accountType);
      }

      if (custodyStatus !== 'ALL') {
        conditions.push(`a.custody_status = $${paramIdx++}`);
        values.push(custodyStatus);
      }

      if (search.trim()) {
        conditions.push(`(
          a.account_number ILIKE $${paramIdx} OR
          a.external_reference ILIKE $${paramIdx} OR
          a.customer_id IN (
            SELECT c_src.id
            FROM ${tenant.db_schema_name}.customers c_src
            WHERE c_src.name ILIKE $${paramIdx}
               OR c_src.phone ILIKE $${paramIdx}
               OR c_src.id_number ILIKE $${paramIdx}
          )
        )`);
        values.push(`%${search.trim()}%`);
        paramIdx++;
      }

      const whereClause = conditions.join(' AND ');

      // Total count
      const countRes = await client.query(`
        SELECT count(*)::int as total
        FROM ${tenant.db_schema_name}.cxc_accounts a
        JOIN ${tenant.db_schema_name}.customers c ON c.id = a.customer_id
        ${scopedJoin}
        WHERE ${whereClause}
      `, values);
      const totalCount = countRes.rows[0]?.total || 0;

      const localTodayIdx = paramIdx++;
      const cxcOrderMap: Record<string, string> = {
        account: `a.account_number ${sortDir}, a.id ${sortDir}`,
        customer: `c.name ${sortDir}, a.account_number ASC, a.id ASC`,
        type: `a.account_type ${sortDir}, a.due_date ASC, a.id ASC`,
        original: `COALESCE(a.original_amount_primary, a.original_amount_usd, 0) ${sortDir}, a.id ASC`,
        paid: `COALESCE(a.total_paid_primary, a.total_paid_usd, 0) ${sortDir}, a.id ASC`,
        balance: `COALESCE(a.balance_primary, a.balance_usd, 0) ${sortDir}, a.id ASC`,
        progress: `(CASE WHEN COALESCE(a.original_amount_primary, a.original_amount_usd, 0) > 0 THEN COALESCE(a.total_paid_primary, a.total_paid_usd, 0) / COALESCE(a.original_amount_primary, a.original_amount_usd, 0) ELSE 1 END) ${sortDir}, a.id ASC`,
        due: `(CASE WHEN ${effectiveStatusExpr} = 'SETTLED' THEN 2147483647 ELSE (a.due_date - $${localTodayIdx}::date) END) ${sortDir}, a.due_date ${sortDir}, a.id ASC`,
      };
      const cxcOrderBy =
        cxcOrderMap[sortBy] ||
        `CASE WHEN ${effectiveStatusExpr} = 'OVERDUE' THEN 1 WHEN ${effectiveStatusExpr} = 'CURRENT' THEN 2 ELSE 3 END,
          a.due_date ASC,
          a.created_at DESC`;

      // Accounts list (paginación estricta antes de agregar tramos y conteo de pagos)
      const listQuery = `
        WITH paged_accounts AS (
          SELECT
            a.id,
            a.account_number,
            a.order_id,
            a.customer_id,
            c.name as customer_name,
            c.phone as customer_phone,
            c.id_number as customer_id_number,
            a.seller_id,
            sp.full_name as seller_name,
            a.account_type,
            a.document_type,
            a.financing_provider,
            a.external_reference,
            a.custody_status,
            a.original_amount_primary,
            a.original_amount_usd,
            a.down_payment_primary,
            a.down_payment_usd,
            a.down_payment_percent,
            a.financed_amount_primary,
            a.financed_amount_usd,
            a.balance_primary,
            a.balance_usd,
            a.total_paid_primary,
            a.total_paid_usd,
            a.term_days,
            a.issue_date,
            a.due_date,
            ${effectiveStatusExpr} as status,
            a.notes,
            a.created_at,
            (a.due_date - $${localTodayIdx}::date) as days_remaining,
            ROW_NUMBER() OVER (ORDER BY ${cxcOrderBy})::int AS _sort_pos
          FROM ${tenant.db_schema_name}.cxc_accounts a
          JOIN ${tenant.db_schema_name}.customers c ON c.id = a.customer_id
          LEFT JOIN ${tenant.db_schema_name}.staff_profiles sp ON sp.id = a.seller_id
          ${scopedJoin}
          WHERE ${whereClause}
          ORDER BY ${cxcOrderBy}
          LIMIT $${paramIdx++} OFFSET $${paramIdx++}
        )
        SELECT
          pa.id,
          pa.account_number,
          pa.order_id,
          pa.customer_id,
          pa.customer_name,
          pa.customer_phone,
          pa.customer_id_number,
          pa.seller_id,
          pa.seller_name,
          pa.account_type,
          pa.document_type,
          pa.financing_provider,
          pa.external_reference,
          pa.custody_status,
          pa.original_amount_primary,
          pa.original_amount_usd,
          pa.down_payment_primary,
          pa.down_payment_usd,
          pa.down_payment_percent,
          pa.financed_amount_primary,
          pa.financed_amount_usd,
          pa.balance_primary,
          pa.balance_usd,
          pa.total_paid_primary,
          pa.total_paid_usd,
          pa.term_days,
          pa.issue_date,
          pa.due_date,
          pa.status,
          pa.notes,
          pa.created_at,
          pa.days_remaining,
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', t.id,
                'tranche_number', t.tranche_number,
                'tranche_name', t.tranche_name,
                'expected_amount_primary', t.expected_amount_primary,
                'expected_amount_usd', t.expected_amount_usd,
                'settled_amount_primary', t.settled_amount_primary,
                'settled_amount_usd', t.settled_amount_usd,
                'fee_amount_primary', t.fee_amount_primary,
                'fee_amount_usd', t.fee_amount_usd,
                'expected_date', t.expected_date,
                'settled_date', t.settled_date,
                'status', t.status
              ) ORDER BY t.tranche_number ASC
            )
            FROM ${tenant.db_schema_name}.cxc_financing_tranches t
            WHERE t.account_id = pa.id
          ) as tranches,
          (
            SELECT count(*)::int
            FROM ${tenant.db_schema_name}.cxc_payments p
            WHERE p.account_id = pa.id
          ) as payments_count
        FROM paged_accounts pa
        ORDER BY pa._sort_pos ASC
      `;

      const listValues = [...values, localToday, pageSize, offset];
      const listRes = await client.query(listQuery, listValues);

      // KPI Aggregates (Estándar multimoneda _primary con alias de compatibilidad)
      const kpiParams: unknown[] = [monthStartUtc];
      if (scope.storeIds !== null) kpiParams.push(scope.storeIds);
      const kpiPaymentScopeSql =
        scope.storeIds !== null
          ? `JOIN ${tenant.db_schema_name}.cxc_accounts a2 ON a2.id = cp.account_id
             LEFT JOIN ${tenant.db_schema_name}.orders o2 ON o2.id = a2.order_id
             LEFT JOIN ${tenant.db_schema_name}.staff_profiles sp2 ON sp2.id = COALESCE(a2.seller_id, a2.opened_by)`
          : '';
      const kpiPaymentFilter =
        scope.storeIds !== null ? `AND COALESCE(o2.store_id, sp2.assigned_store_id) = ANY($2::uuid[])` : '';
      const kpisRes = await client.query(`
        SELECT 
          COALESCE(sum(CASE WHEN ${effectiveStatusExpr} IN ('CURRENT', 'OVERDUE') THEN a.balance_primary ELSE 0 END), 0.00)::numeric(12,2) as total_receivable_primary,
          COALESCE(sum(CASE WHEN ${effectiveStatusExpr} IN ('CURRENT', 'OVERDUE') THEN a.balance_primary ELSE 0 END), 0.00)::numeric(12,2) as total_receivable_usd,
          COALESCE(sum(CASE WHEN ${effectiveStatusExpr} = 'OVERDUE' THEN a.balance_primary ELSE 0 END), 0.00)::numeric(12,2) as overdue_amount_primary,
          COALESCE(sum(CASE WHEN ${effectiveStatusExpr} = 'OVERDUE' THEN a.balance_primary ELSE 0 END), 0.00)::numeric(12,2) as overdue_amount_usd,
          count(CASE WHEN a.account_type = 'LAYAWAY' AND a.custody_status = 'IN_CUSTODY' THEN 1 END)::int as layaways_in_custody_count,
          COALESCE(sum(CASE WHEN a.account_type = 'LAYAWAY' AND a.custody_status = 'IN_CUSTODY' THEN a.balance_primary ELSE 0 END), 0.00)::numeric(12,2) as layaways_in_custody_balance_primary,
          COALESCE(sum(CASE WHEN a.account_type = 'LAYAWAY' AND a.custody_status = 'IN_CUSTODY' THEN a.balance_primary ELSE 0 END), 0.00)::numeric(12,2) as layaways_in_custody_balance_usd,
          COALESCE(sum(CASE WHEN a.account_type = 'BNPL_FINANCING' AND ${effectiveStatusExpr} IN ('CURRENT', 'OVERDUE') THEN a.balance_primary ELSE 0 END), 0.00)::numeric(12,2) as cashea_pending_primary,
          COALESCE(sum(CASE WHEN a.account_type = 'BNPL_FINANCING' AND ${effectiveStatusExpr} IN ('CURRENT', 'OVERDUE') THEN a.balance_primary ELSE 0 END), 0.00)::numeric(12,2) as cashea_pending_usd,
          (
            SELECT COALESCE(sum(cp.amount_primary), 0.00)::numeric(12,2)
            FROM ${tenant.db_schema_name}.cxc_payments cp
            ${kpiPaymentScopeSql}
            WHERE cp.created_at >= $1::timestamptz ${kpiPaymentFilter}
          ) as month_collected_primary,
          (
            SELECT COALESCE(sum(cp.amount_primary), 0.00)::numeric(12,2)
            FROM ${tenant.db_schema_name}.cxc_payments cp
            ${kpiPaymentScopeSql}
            WHERE cp.created_at >= $1::timestamptz ${kpiPaymentFilter}
          ) as month_collected_usd
        FROM ${tenant.db_schema_name}.cxc_accounts a
        ${scopedJoin}
        ${scope.storeIds !== null ? 'WHERE COALESCE(ord_sc.store_id, sp_sc.assigned_store_id) = ANY($2::uuid[])' : ''}
      `, kpiParams);

      return NextResponse.json({
        success: true,
        accounts: listRes.rows,
        total: totalCount,
        page,
        pageSize,
        totalPages: Math.ceil(totalCount / pageSize),
        kpis: kpisRes.rows[0] || {
          total_receivable_primary: 0,
          total_receivable_usd: 0,
          overdue_amount_primary: 0,
          overdue_amount_usd: 0,
          layaways_in_custody_count: 0,
          layaways_in_custody_balance_primary: 0,
          layaways_in_custody_balance_usd: 0,
          cashea_pending_primary: 0,
          cashea_pending_usd: 0,
          month_collected_primary: 0,
          month_collected_usd: 0,
        },
      });
    });
  } catch (error) {
    return safeApiErrorResponse(error, 'Error al obtener cartera CxC', {
      defaultStatus: 500,
      logLabel: '[cxc/accounts GET]',
    });
  }
}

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
    const headerIdempKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const parsed = createAccountSchema.safeParse({
      ...body,
      idempotency_key: headerIdempKey ?? body?.idempotency_key ?? null,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const idempKey = data.idempotency_key || headerIdempKey || null;

    return await withTenantDb(tenant.db_schema_name, staffProfileId, async (client) => {
      if (idempKey) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('cxc_acc:' || $1))`, [idempKey]);
        const exRes = await client.query(
          `SELECT * FROM cxc_accounts WHERE idempotency_key = $1 LIMIT 1`,
          [idempKey]
        );
        if ((exRes.rowCount || 0) > 0) {
          return NextResponse.json({
            success: true,
            idempotent_replay: true,
            account: exRes.rows[0],
          });
        }
      }

      let resolvedStoreId: string | null = null;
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
        resolvedStoreId = await resolveOperationalStoreId(ctx, shiftRes.rows[0].store_id, { client });
      }

      const scope = await resolveAccessibleStoreScope(ctx, undefined, { client });
      const setRes = await client.query(
        `SELECT COALESCE(primary_currency, 'USD') AS primary_currency,
                NULLIF(upper(trim(secondary_currency)), '') AS secondary_currency,
                COALESCE(NULLIF(exchange_rate, 0), 1.0)::numeric AS exchange_rate
         FROM settings WHERE key = 'general' LIMIT 1`
      );
      const primaryCurrency = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
      const secondaryCurrency = resolveTenantSecondaryCurrency(
        setRes.rows[0]?.secondary_currency,
        primaryCurrency,
        ctx.activePlugins.includes('local_venezuela')
      );
      const settingsRate = Number(setRes.rows[0]?.exchange_rate || 1.0);

      let authoritativeOriginal: number | null = null;
      let authoritativeRate = Number(data.down_payment_exchange_rate || settingsRate || 1.0);
      if (data.order_id) {
        const ordRes = await client.query(
          `SELECT id, store_id, status, total_primary, exchange_rate_applied
           FROM orders WHERE id = $1 FOR UPDATE`,
          [data.order_id]
        );
        if (ordRes.rowCount === 0) {
          throw new TenantAuthError('La orden asociada no existe.', 404);
        }
        const ord = ordRes.rows[0];
        if (String(ord.status || '').toUpperCase() === 'CANCELLED') {
          throw new TenantAuthError('No se puede abrir CxC para una orden anulada.', 400);
        }
        assertStoreInScope(scope, ord.store_id, 'orden de venta', { allowNullForGlobalOnly: true });
        resolvedStoreId = ord.store_id || resolvedStoreId;

        const dupOrdAcc = await client.query(
          `SELECT * FROM cxc_accounts WHERE order_id = $1 AND status <> 'CANCELLED' LIMIT 1`,
          [data.order_id]
        );
        if ((dupOrdAcc.rowCount || 0) > 0) {
          if (idempKey && dupOrdAcc.rows[0].idempotency_key === idempKey) {
            return NextResponse.json({
              success: true,
              idempotent_replay: true,
              account: dupOrdAcc.rows[0],
            });
          }
          throw new TenantAuthError('La orden ya posee una cuenta CxC activa.', 409);
        }

        authoritativeOriginal = Number(ord.total_primary ?? 0);
        authoritativeRate = Number(ord.exchange_rate_applied || settingsRate || 1.0);
      } else {
        if (!data.shift_id) {
          resolvedStoreId = await resolveOperationalStoreId(ctx, null, { client });
        }
        if (data.seller_id) {
          await assertQuoteStoreScope(client, scope, { sales_rep_id: data.seller_id });
        }
        if (!isGlobalStoreAccess(ctx)) {
          authoritativeRate = settingsRate;
        }
      }
      const effectiveSellerId = data.seller_id || (!isGlobalStoreAccess(ctx) ? staffProfileId : null);

      const tzRes = await client.query<{ timezone: string | null }>(
        resolvedStoreId
          ? `SELECT timezone FROM stores WHERE id = $1 LIMIT 1`
          : `SELECT timezone FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`,
        resolvedStoreId ? [resolvedStoreId] : []
      );
      const localTodayIso = formatIsoDateInTimeZone(new Date(), tzRes.rows[0]?.timezone);
      const dueDateIso = addDaysToIsoDate(localTodayIso, data.term_days);

      // 1. Obtener o crear cliente
      let customerId = data.customer_id;
      if (!customerId) {
        const findCust = await client.query(
          `SELECT id FROM customers WHERE phone = $1 LIMIT 1`,
          [data.customer_phone]
        );

        if (findCust.rows.length > 0) {
          customerId = findCust.rows[0].id;
        } else {
          const newCust = await client.query(
            `INSERT INTO customers (name, phone, id_number)
             VALUES ($1, $2, $3)
             RETURNING id`,
            [data.customer_name, data.customer_phone, data.customer_id_number || null]
          );
          customerId = newCust.rows[0].id;
        }
      }

      // 2. Correlativo de cuenta CXC-YYYYMM-XXXXX
      const seqRes = await client.query(
        `SELECT nextval($1) AS seq`,
        [`"${tenant.db_schema_name}".cxc_account_seq`]
      );
      const seqNumber = String(seqRes.rows[0].seq).padStart(5, '0');
      const yyyymm = localTodayIso.slice(0, 7).replace('-', '');
      const accountNumber = `CXC-${yyyymm}-${seqNumber}`;

      // 3. Montos y plazos en estándar _primary
      const rawOriginal =
        authoritativeOriginal !== null
          ? authoritativeOriginal
          : (data.original_amount_primary ?? data.original_amount_usd ?? 0);
      const rawDown = data.down_payment_primary ?? data.down_payment_usd ?? 0;
      const originalAmountPrimary = Number(rawOriginal.toFixed(2));
      const downPaymentPrimary = Number(rawDown.toFixed(2));
      if (downPaymentPrimary > originalAmountPrimary + 0.005) {
        throw new TenantAuthError('El abono inicial no puede superar el monto total de la cuenta.', 400);
      }
      const financedAmountPrimary = Number(Math.max(0, originalAmountPrimary - downPaymentPrimary).toFixed(2));
      const downPercent =
        originalAmountPrimary > 0
          ? Number(((downPaymentPrimary / originalAmountPrimary) * 100).toFixed(2))
          : 0;
      const balancePrimary = financedAmountPrimary;
      const initialStatus = balancePrimary <= 0.0 ? 'SETTLED' : 'CURRENT';
      const custodyStatus = data.account_type === 'LAYAWAY' ? 'IN_CUSTODY' : 'NOT_APPLICABLE';

      // 4. Insertar cuenta CxC (Estándar multimoneda _primary + idempotencia R3-10)
      const insertAccRes = await client.query(
        `INSERT INTO cxc_accounts (
          account_number,
          order_id,
          customer_id,
          seller_id,
          account_type,
          document_type,
          financing_provider,
          external_reference,
          custody_status,
          original_amount_primary,
          original_amount_usd,
          down_payment_primary,
          down_payment_usd,
          down_payment_percent,
          financed_amount_primary,
          financed_amount_usd,
          balance_primary,
          balance_usd,
          total_paid_primary,
          total_paid_usd,
          term_days,
          issue_date,
          due_date,
          status,
          notes,
          opened_by,
          idempotency_key
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
          $10, $11, $11, $12, $13, $13, $14, $14, 0.00, 0.00,
          $15::int, $16::date, $17::date,
          $18, $19, $20, $21
        ) RETURNING *`,
        [
          accountNumber,
          data.order_id || null,
          customerId,
          effectiveSellerId,
          data.account_type,
          data.document_type,
          data.financing_provider || (data.account_type === 'BNPL_FINANCING' ? 'Cashea' : null),
          data.external_reference || null,
          custodyStatus,
          originalAmountPrimary,
          downPaymentPrimary,
          downPercent,
          financedAmountPrimary,
          balancePrimary,
          data.term_days,
          localTodayIso,
          dueDateIso,
          initialStatus,
          data.notes || null,
          staffProfileId,
          idempKey,
        ]
      );

      const newAccount = insertAccRes.rows[0];

      // 5. Si es BNPL (Cashea / Krece), crear 3 cuotas quincenales canónicas
      if (data.account_type === 'BNPL_FINANCING' && financedAmountPrimary > 0) {
        await insertBnplTranches(client, newAccount.id, financedAmountPrimary, localTodayIso);
      }

      // 6. Si hubo inicial inmediata, registrar el abono
      if (downPaymentPrimary > 0 && data.down_payment_method) {
        const recSeqRes = await client.query(
          `SELECT nextval($1) AS seq`,
          [`"${tenant.db_schema_name}".cxc_receipt_seq`]
        );
        const recNumber = `REC-${yyyymm}-${String(recSeqRes.rows[0].seq).padStart(5, '0')}`;
        const exRate = Math.max(authoritativeRate || 1, 0.0001);
        const downCurrency = String(data.down_payment_currency || primaryCurrency).toUpperCase();
        const crossRates =
          ctx.activePlugins.includes('local_venezuela') &&
          downCurrency !== primaryCurrency &&
          downCurrency !== secondaryCurrency
            ? await fetchLatestCrossRates(client)
            : null;
        const origAmt = convertCurrencyAmount({
          amount: downPaymentPrimary,
          fromCurrency: primaryCurrency,
          toCurrency: downCurrency,
          primaryCurrency,
          secondaryCurrency,
          exchangeRate: exRate,
          rateVesUsd: crossRates?.rateVesUsd,
          rateEurUsd: crossRates?.rateEurUsd,
          strict: true,
        });

        await client.query(
          `INSERT INTO cxc_payments (
            receipt_number,
            account_id,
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
            $1, $2, $3, $3, $4, $5, $6, $7, $8, $9, $9, $10, $10, $11, $12, $13, $14
          )`,
          [
            recNumber,
            newAccount.id,
            downPaymentPrimary,
            origAmt,
            downCurrency,
            exRate,
            data.down_payment_method,
            data.down_payment_reference || 'Inicial en apertura',
            originalAmountPrimary,
            financedAmountPrimary,
            staffProfileId,
            'Abono inicial en mostrador',
            data.shift_id || null,
            Boolean(data.order_id || !data.shift_id),
          ]
        );

        await client.query(
          `UPDATE cxc_accounts
           SET total_paid_primary = $1, total_paid_usd = $1
           WHERE id = $2`,
          [downPaymentPrimary, newAccount.id]
        );
      }

      return NextResponse.json({
        success: true,
        account: newAccount,
      });
    });
  } catch (error) {
    return safeApiErrorResponse(error, 'Error al crear cuenta CxC', {
      defaultStatus: 500,
      logLabel: '[cxc/accounts POST]',
    });
  }
}
