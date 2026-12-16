import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
} from '@/lib/auth/tenant-guard';
import { addDaysToIsoDate, formatIsoDateInTimeZone } from '@/lib/reports/date-range';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const manualBillSchema = z.object({
  supplier_id: z.string().uuid('ID de proveedor requerido'),
  supplier_bill_number: z.string().trim().optional().nullable(),
  control_code: z.string().trim().max(64).optional().nullable(),
  issue_date: z.string().optional().nullable(),
  term_days: z.number().int().min(0).default(15),
  total_primary: z.number().positive('El monto total debe ser mayor a 0').optional(),
  total_usd: z.number().positive('El monto total debe ser mayor a 0').optional(),
  subtotal_exempt_primary: z.number().min(0).optional(),
  subtotal_taxable_primary: z.number().min(0).optional(),
  tax_rate_percent: z.number().min(0).max(100).optional(),
  notes: z.string().trim().optional().nullable(),
}).refine(data => (data.total_primary ?? data.total_usd) !== undefined, {
  message: 'El monto total es requerido',
  path: ['total_primary'],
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

    const status = searchParams.get('status') || 'ALL';
    const rawSupplierId = searchParams.get('supplier_id');
    const supplierId = rawSupplierId ? assertValidUuid(rawSupplierId, 'supplier_id') : null;
    const search = searchParams.get('search') || '';
    const sortBy = (searchParams.get('sort_by') || '').trim().toLowerCase();
    const sortDir = searchParams.get('sort_dir') === 'desc' ? 'DESC' : 'ASC';
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') || '25', 10)));
    const offset = (page - 1) * pageSize;

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const tzRes = await client.query<{
        local_today: string;
        month_start_utc: string;
      }>(
        scope.storeIds !== null
          ? `SELECT to_char(platform.fn_store_local_date(s.tz), 'YYYY-MM-DD') AS local_today,
                    (date_trunc('month', platform.fn_store_local_date(s.tz))::timestamp AT TIME ZONE s.tz) AS month_start_utc
             FROM (SELECT platform.fn_resolve_timezone((SELECT timezone FROM stores WHERE is_active = true AND id = ANY($1::uuid[]) ORDER BY is_default DESC, created_at ASC LIMIT 1)) AS tz) s`
          : `SELECT to_char(platform.fn_store_local_date(s.tz), 'YYYY-MM-DD') AS local_today,
                    (date_trunc('month', platform.fn_store_local_date(s.tz))::timestamp AT TIME ZONE s.tz) AS month_start_utc
             FROM (SELECT platform.fn_resolve_timezone((SELECT timezone FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1)) AS tz) s`,
        scope.storeIds !== null ? [scope.storeIds] : []
      );
      const localToday = tzRes.rows[0].local_today;
      const monthStartUtc = tzRes.rows[0].month_start_utc;

      const conditions: string[] = ['1=1'];
      const values: unknown[] = [];
      let paramIdx = 1;
      const storeJoin = scope.storeIds !== null
        ? `JOIN ${tenant.db_schema_name}.cxp_goods_receipts gr_sc ON gr_sc.id = b.goods_receipt_id`
        : '';
      if (scope.storeIds !== null) {
        conditions.push(`gr_sc.store_id = ANY($${paramIdx++}::uuid[])`);
        values.push(scope.storeIds);
      }

      if (status === 'PENDING') {
        conditions.push(`b.status IN ('OPEN', 'PARTIAL')`);
      } else if (status === 'OVERDUE') {
        conditions.push(`b.status IN ('OPEN', 'PARTIAL') AND b.due_date < $${paramIdx++}::date`);
        values.push(localToday);
      } else if (status === 'PAID') {
        conditions.push(`b.status = 'PAID'`);
      } else if (status !== 'ALL') {
        conditions.push(`b.status = $${paramIdx++}`);
        values.push(status);
      }

      if (supplierId) {
        conditions.push(`b.supplier_id = $${paramIdx++}`);
        values.push(supplierId);
      }

      if (search) {
        conditions.push(`(
          b.internal_number ILIKE $${paramIdx} OR
          b.supplier_bill_number ILIKE $${paramIdx} OR
          b.supplier_id IN (
            SELECT s_src.id
            FROM ${tenant.db_schema_name}.cxp_suppliers s_src
            WHERE s_src.name ILIKE $${paramIdx}
          )
        )`);
        values.push(`%${search}%`);
        paramIdx++;
      }

      // Conteo total
      const countRes = await client.query(`
        SELECT COUNT(b.id) as total
        FROM ${tenant.db_schema_name}.cxp_bills b
        JOIN ${tenant.db_schema_name}.cxp_suppliers s ON s.id = b.supplier_id
        ${storeJoin}
        WHERE ${conditions.join(' AND ')};
      `, values);
      const totalCount = parseInt(countRes.rows[0].total, 10) || 0;

      // KPIs globales de cuentas por pagar (Estándar multimoneda _primary)
      const kpiParams: unknown[] = [localToday, monthStartUtc];
      if (scope.storeIds !== null) kpiParams.push(scope.storeIds);
      const kpiRes = await client.query(`
        SELECT 
          COALESCE(SUM(b.balance_primary) FILTER (WHERE b.status IN ('OPEN', 'PARTIAL')), 0.00) as total_payable_primary,
          COALESCE(SUM(b.balance_primary) FILTER (WHERE b.status IN ('OPEN', 'PARTIAL') AND b.due_date < $1::date), 0.00) as overdue_primary,
          COALESCE(SUM(b.total_primary) FILTER (WHERE b.status = 'PAID' AND b.updated_at >= $2::timestamptz), 0.00) as paid_month_primary,
          COUNT(b.id) FILTER (WHERE b.status IN ('OPEN', 'PARTIAL') AND b.due_date < $1::date) as overdue_count
        FROM ${tenant.db_schema_name}.cxp_bills b
        ${storeJoin}
        ${scope.storeIds !== null ? 'WHERE gr_sc.store_id = ANY($3::uuid[])' : ''};
      `, kpiParams);
      const kpis = kpiRes.rows[0];

      // Anticipos abiertos
      const advRes = await client.query(`
        SELECT COALESCE(SUM(a.amount_primary - a.applied_primary), 0.00) as total_open_advances_primary
        FROM ${tenant.db_schema_name}.cxp_advances a
        ${scope.storeIds !== null ? `JOIN ${tenant.db_schema_name}.cxp_payment_accounts pa_sc ON pa_sc.id = a.account_id` : ''}
        WHERE a.status = 'OPEN' ${scope.storeIds !== null ? 'AND pa_sc.store_id = ANY($1::uuid[])' : ''};
      `, scope.storeIds !== null ? [scope.storeIds] : []);
      const openAdvances = parseFloat(advRes.rows[0]?.total_open_advances_primary) || 0;

      // Listado paginado
      values.push(localToday);
      const localTodayParamIdx = paramIdx++;
      const cxpOrderMap: Record<string, string> = {
        number: `b.internal_number ${sortDir}, b.id ${sortDir}`,
        supplier: `s.name ${sortDir}, b.internal_number ASC, b.id ASC`,
        due: `b.due_date ${sortDir}, b.id ASC`,
        total: `COALESCE(b.total_primary, b.total_usd, 0) ${sortDir}, b.id ASC`,
        balance: `COALESCE(b.balance_primary, b.balance_usd, 0) ${sortDir}, b.id ASC`,
        status: `(CASE WHEN b.status = 'PAID' THEN 'Liquidada' WHEN b.due_date < $${localTodayParamIdx}::date THEN 'Vencida' ELSE 'Por Pagar' END) ${sortDir}, b.due_date ASC, b.id ASC`,
      };
      const cxpOrderBy =
        cxpOrderMap[sortBy] ||
        `CASE WHEN b.status IN ('OPEN', 'PARTIAL') THEN 0 ELSE 1 END ASC, b.due_date ASC, b.created_at DESC`;

      const query = `
        WITH paged_bills AS (
          SELECT
            b.id,
            b.internal_number,
            b.supplier_bill_number,
            b.supplier_id,
            s.name as supplier_name,
            s.category as supplier_category,
            b.origin,
            b.goods_receipt_id,
            b.issue_date,
            b.due_date,
            b.total_primary,
            b.total_usd,
            b.balance_primary,
            b.balance_usd,
            b.status,
            b.notes,
            b.created_at,
            (b.due_date - $${localTodayParamIdx}::date) as days_remaining,
            ROW_NUMBER() OVER (ORDER BY ${cxpOrderBy})::int AS _sort_pos
          FROM ${tenant.db_schema_name}.cxp_bills b
          JOIN ${tenant.db_schema_name}.cxp_suppliers s ON s.id = b.supplier_id
          ${storeJoin}
          WHERE ${conditions.join(' AND ')}
          ORDER BY ${cxpOrderBy}
          LIMIT $${paramIdx++} OFFSET $${paramIdx++}
        )
        SELECT
          pb.id,
          pb.internal_number,
          pb.supplier_bill_number,
          pb.supplier_id,
          pb.supplier_name,
          pb.supplier_category,
          pb.origin,
          pb.goods_receipt_id,
          pb.issue_date,
          pb.due_date,
          pb.total_primary,
          pb.total_usd,
          pb.balance_primary,
          pb.balance_usd,
          pb.status,
          pb.notes,
          pb.created_at,
          pb.days_remaining,
          COALESCE(
            (SELECT json_agg(
              json_build_object(
                'id', p.id,
                'payment_number', p.payment_number,
                'amount_primary', p.amount_primary,
                'amount_usd', p.amount_usd,
                'currency', p.currency,
                'original_amount', p.original_amount,
                'exchange_rate', p.exchange_rate,
                'paid_at', p.paid_at,
                'account_name', pa.name
              ) ORDER BY p.paid_at DESC
            ) FROM ${tenant.db_schema_name}.cxp_payments p
              LEFT JOIN ${tenant.db_schema_name}.cxp_payment_accounts pa ON pa.id = p.account_id
              WHERE p.bill_id = pb.id
            ), '[]'::json
          ) as payments
        FROM paged_bills pb
        ORDER BY pb._sort_pos ASC;
      `;
      values.push(pageSize, offset);

      const res = await client.query(query, values);

      return NextResponse.json({
        success: true,
        bills: res.rows.map((row) => {
          const tot = parseFloat(row.total_primary ?? row.total_usd) || 0;
          const bal = parseFloat(row.balance_primary ?? row.balance_usd) || 0;
          return {
            ...row,
            total_primary: tot,
            total_usd: tot,
            balance_primary: bal,
            balance_usd: bal,
            days_remaining: parseInt(row.days_remaining, 10) || 0,
          };
        }),
        kpis: {
          total_payable_primary: parseFloat(kpis.total_payable_primary) || 0,
          total_payable_usd: parseFloat(kpis.total_payable_primary) || 0,
          overdue_primary: parseFloat(kpis.overdue_primary) || 0,
          overdue_usd: parseFloat(kpis.overdue_primary) || 0,
          paid_month_primary: parseFloat(kpis.paid_month_primary) || 0,
          paid_month_usd: parseFloat(kpis.paid_month_primary) || 0,
          overdue_count: parseInt(kpis.overdue_count, 10) || 0,
          open_advances_primary: openAdvances,
          open_advances_usd: openAdvances,
        },
        pagination: {
          page,
          pageSize,
          totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        },
      });
    });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al listar facturas', {
      defaultStatus: 500,
      logLabel: '[cxp/bills GET]',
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
    assertGlobalStoreAccess(ctx, 'registro manual de pasivos corporativos CxP');
    const { tenant, staffProfileId } = ctx;
    const body = await request.json();
    const data = manualBillSchema.parse(body);

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const tzRes = await client.query<{ timezone: string | null }>(
        `SELECT timezone FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
      );
      const localToday = formatIsoDateInTimeZone(new Date(), tzRes.rows[0]?.timezone);
      const issueDate = data.issue_date?.trim() || localToday;
      const dueDate = addDaysToIsoDate(issueDate, data.term_days);
      const yyyymm = issueDate.slice(0, 7).replace('-', '');

      const seqRes = await client.query(
        `SELECT format('CXP-%s-%s', $1::text, lpad(nextval('${tenant.db_schema_name}.cxp_bill_seq')::text, 6, '0')) as num;`,
        [yyyymm]
      );
      const billNumber = seqRes.rows[0].num;

      const totalAmount = data.total_primary ?? data.total_usd ?? 0;

      const res = await client.query(`
        INSERT INTO ${tenant.db_schema_name}.cxp_bills (
          internal_number, supplier_bill_number, supplier_id, origin,
          issue_date, due_date,
          total_primary, total_usd,
          balance_primary, balance_usd,
          status, notes, created_by
        ) VALUES ($1, $2, $3, 'MANUAL', $4, $5, $6, $6, $6, $6, 'OPEN', $7, $8)
        RETURNING *;
      `, [
        billNumber,
        data.supplier_bill_number || null,
        data.supplier_id,
        issueDate,
        dueDate,
        totalAmount,
        data.notes || null,
        staffProfileId,
      ]);

      const bill = res.rows[0];
      const purchaseLines: Array<Record<string, unknown>> = [];
      const exemptAmt = Number(data.subtotal_exempt_primary || 0);
      const taxableAmt = Number(data.subtotal_taxable_primary || 0);
      const taxPct = Number(data.tax_rate_percent ?? (taxableAmt > 0 ? 16 : 0));

      if (exemptAmt > 0) {
        purchaseLines.push({
          description: `Base Exenta (${data.supplier_bill_number || billNumber})`,
          quantity: 1,
          unit_price_primary: exemptAmt,
          tax_rate_percent: 0,
          tax_category: 'EXEMPT',
          is_exempt: true,
        });
      }
      if (taxableAmt > 0) {
        purchaseLines.push({
          description: `Base Gravada (${data.supplier_bill_number || billNumber})`,
          quantity: 1,
          unit_price_primary: taxableAmt,
          tax_rate_percent: taxPct,
          tax_category: 'STANDARD',
          is_exempt: false,
        });
      }
      if (purchaseLines.length === 0) {
        purchaseLines.push({
          description: `Factura Proveedor (${data.supplier_bill_number || billNumber})`,
          quantity: 1,
          unit_price_primary: totalAmount,
          tax_rate_percent: 0,
          tax_category: 'EXEMPT',
          is_exempt: true,
        });
      }

      const docRes = await client.query(
        `SELECT platform.rpc_core_issue_document($1, $2::jsonb, $3) AS res`,
        [
          tenant.db_schema_name,
          JSON.stringify({
            direction: 'PURCHASE',
            document_type: 'INVOICE',
            source_cxp_bill_id: bill.id,
            document_number: data.supplier_bill_number || billNumber,
            control_code: data.control_code || null,
            issue_date: issueDate,
            lines: purchaseLines,
          }),
          staffProfileId,
        ]
      );

      return NextResponse.json({
        success: true,
        bill,
        commercial_document: docRes.rows[0]?.res?.document || null,
      }, { status: 201 });
    });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al crear factura', {
      defaultStatus: 500,
      logLabel: '[cxp/bills POST]',
    });
  }
}
