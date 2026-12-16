import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  requireTenantStaffApi,
} from '@/lib/auth/tenant-guard';
import { formatIsoDateInTimeZone } from '@/lib/reports/date-range';
import { FISCAL_PERIOD_REGEX, safeApiErrorResponse } from '@/lib/security/http-sanitize';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'finance', 'payables_cxp');
    assertGlobalStoreAccess(ctx, 'estado de antigüedad corporativa CxP');
    const { tenant } = ctx;
    const { searchParams } = new URL(request.url);

    const requestedMonth = searchParams.get('month')?.trim() || '';
    if (requestedMonth && !FISCAL_PERIOD_REGEX.test(requestedMonth)) {
      return NextResponse.json({ error: 'Formato de mes inválido (YYYY-MM).' }, { status: 400 });
    }

    return await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const tzRes = await client.query<{ timezone: string | null }>(
        `SELECT timezone FROM ${tenant.db_schema_name}.stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
      );
      const storeTz = tzRes.rows[0]?.timezone || 'America/Caracas';
      const yearMonth = requestedMonth || formatIsoDateInTimeZone(new Date(), storeTz).slice(0, 7);
      const startOfMonth = `${yearMonth}-01`;

      // 1. Resumen por Proveedor / Taller (Saldo Inicial + Compras Mes - Abonos Mes = Saldo Final)
      const ledgerQuery = `
        WITH
        month_bounds AS (
          SELECT
            $1::date AS m_start,
            ($1::date + interval '1 month')::date AS m_end,
            (($1::date)::timestamp AT TIME ZONE platform.fn_resolve_timezone($2)) AS m_start_ts,
            ((($1::date + interval '1 month')::date)::timestamp AT TIME ZONE platform.fn_resolve_timezone($2)) AS m_end_ts
        ),
        -- Deuda previa al inicio del mes
        prev_purchases AS (
          SELECT b.supplier_id, COALESCE(SUM(COALESCE(b.total_primary, b.total_usd)), 0.00) as prev_total
          FROM ${tenant.db_schema_name}.cxp_bills b, month_bounds mb
          WHERE b.issue_date < mb.m_start AND b.status <> 'VOID'
          GROUP BY b.supplier_id
        ),
        prev_payments_raw AS (
          SELECT b.supplier_id, COALESCE(p.amount_primary, p.amount_usd) as amt
          FROM ${tenant.db_schema_name}.cxp_payments p
          JOIN ${tenant.db_schema_name}.cxp_bills b ON b.id = p.bill_id
          CROSS JOIN month_bounds mb
          WHERE b.status <> 'VOID' AND p.paid_at < mb.m_start_ts

          UNION ALL

          SELECT b.supplier_id, COALESCE(app.amount_primary, app.amount_usd) as amt
          FROM ${tenant.db_schema_name}.cxp_advance_applications app
          JOIN ${tenant.db_schema_name}.cxp_bills b ON b.id = app.bill_id
          CROSS JOIN month_bounds mb
          WHERE b.status <> 'VOID' AND app.applied_at < mb.m_start_ts

          UNION ALL

          SELECT b.supplier_id, twl.withheld_amount_primary as amt
          FROM ${tenant.db_schema_name}.tax_withholding_lines twl
          JOIN ${tenant.db_schema_name}.tax_withholding_vouchers twv ON twv.id = twl.voucher_id
          JOIN ${tenant.db_schema_name}.commercial_documents cd ON cd.id = twl.document_id
          JOIN ${tenant.db_schema_name}.cxp_bills b ON b.id = cd.source_cxp_bill_id
          CROSS JOIN month_bounds mb
          WHERE twv.direction = 'OUTBOUND_PURCHASE'
            AND twv.status = 'POSTED'
            AND b.status <> 'VOID'
            AND twv.issued_at < mb.m_start

          UNION ALL

          SELECT b.supplier_id, COALESCE(c.amount_primary, c.amount_usd) as amt
          FROM ${tenant.db_schema_name}.cxp_compensations c
          JOIN ${tenant.db_schema_name}.cxp_bills b ON b.id = c.from_bill_id
          CROSS JOIN month_bounds mb
          WHERE b.status <> 'VOID' AND c.created_at < mb.m_start_ts
        ),
        prev_payments AS (
          SELECT supplier_id, COALESCE(SUM(amt), 0.00) as prev_paid
          FROM prev_payments_raw
          GROUP BY supplier_id
        ),
        -- Compras del mes actual
        cur_purchases AS (
          SELECT b.supplier_id, COALESCE(SUM(COALESCE(b.total_primary, b.total_usd)), 0.00) as month_total
          FROM ${tenant.db_schema_name}.cxp_bills b, month_bounds mb
          WHERE b.issue_date >= mb.m_start AND b.issue_date < mb.m_end AND b.status <> 'VOID'
          GROUP BY b.supplier_id
        ),
        -- Abonos, anticipos aplicados, retenciones y compensaciones del mes actual
        cur_payments_raw AS (
          SELECT b.supplier_id, COALESCE(p.amount_primary, p.amount_usd) as amt
          FROM ${tenant.db_schema_name}.cxp_payments p
          JOIN ${tenant.db_schema_name}.cxp_bills b ON b.id = p.bill_id
          CROSS JOIN month_bounds mb
          WHERE b.status <> 'VOID' AND p.paid_at >= mb.m_start_ts AND p.paid_at < mb.m_end_ts

          UNION ALL

          SELECT b.supplier_id, COALESCE(app.amount_primary, app.amount_usd) as amt
          FROM ${tenant.db_schema_name}.cxp_advance_applications app
          JOIN ${tenant.db_schema_name}.cxp_bills b ON b.id = app.bill_id
          CROSS JOIN month_bounds mb
          WHERE b.status <> 'VOID' AND app.applied_at >= mb.m_start_ts AND app.applied_at < mb.m_end_ts

          UNION ALL

          SELECT b.supplier_id, twl.withheld_amount_primary as amt
          FROM ${tenant.db_schema_name}.tax_withholding_lines twl
          JOIN ${tenant.db_schema_name}.tax_withholding_vouchers twv ON twv.id = twl.voucher_id
          JOIN ${tenant.db_schema_name}.commercial_documents cd ON cd.id = twl.document_id
          JOIN ${tenant.db_schema_name}.cxp_bills b ON b.id = cd.source_cxp_bill_id
          CROSS JOIN month_bounds mb
          WHERE twv.direction = 'OUTBOUND_PURCHASE'
            AND twv.status = 'POSTED'
            AND b.status <> 'VOID'
            AND twv.issued_at >= mb.m_start AND twv.issued_at < mb.m_end

          UNION ALL

          SELECT b.supplier_id, COALESCE(c.amount_primary, c.amount_usd) as amt
          FROM ${tenant.db_schema_name}.cxp_compensations c
          JOIN ${tenant.db_schema_name}.cxp_bills b ON b.id = c.from_bill_id
          CROSS JOIN month_bounds mb
          WHERE b.status <> 'VOID' AND c.created_at >= mb.m_start_ts AND c.created_at < mb.m_end_ts
        ),
        cur_payments AS (
          SELECT supplier_id, COALESCE(SUM(amt), 0.00) as month_paid
          FROM cur_payments_raw
          GROUP BY supplier_id
        )
        SELECT 
          s.id as supplier_id,
          s.name as supplier_name,
          s.category as supplier_category,
          ROUND(COALESCE(pp.prev_total, 0.00) - COALESCE(py.prev_paid, 0.00), 2) as initial_balance_primary,
          ROUND(COALESCE(cp.month_total, 0.00), 2) as month_purchases_primary,
          ROUND(COALESCE(cy.month_paid, 0.00), 2) as month_payments_primary,
          ROUND(
            (COALESCE(pp.prev_total, 0.00) - COALESCE(py.prev_paid, 0.00))
            + COALESCE(cp.month_total, 0.00)
            - COALESCE(cy.month_paid, 0.00),
            2
          ) as final_balance_primary
        FROM ${tenant.db_schema_name}.cxp_suppliers s
        LEFT JOIN prev_purchases pp ON pp.supplier_id = s.id
        LEFT JOIN prev_payments py ON py.supplier_id = s.id
        LEFT JOIN cur_purchases cp ON cp.supplier_id = s.id
        LEFT JOIN cur_payments cy ON cy.supplier_id = s.id
        WHERE s.is_active = true
        ORDER BY final_balance_primary DESC, s.name ASC;
      `;

      const ledgerRes = await client.query(ledgerQuery, [startOfMonth, storeTz]);

      // 2. Resumen de Egresos por Método de Pago / Cuenta en el mes
      const methodsQuery = `
        SELECT 
          pa.type as account_type,
          pa.name as account_name,
          COUNT(p.id) as payments_count,
          COALESCE(SUM(COALESCE(p.amount_primary, p.amount_usd)), 0.00) as total_primary,
          p.currency,
          COALESCE(SUM(p.original_amount), 0.00) as total_original
        FROM ${tenant.db_schema_name}.cxp_payments p
        JOIN ${tenant.db_schema_name}.cxp_bills b ON b.id = p.bill_id
        JOIN ${tenant.db_schema_name}.cxp_payment_accounts pa ON pa.id = p.account_id
        WHERE b.status <> 'VOID'
          AND p.paid_at >= (($1::date)::timestamp AT TIME ZONE platform.fn_resolve_timezone($2))
          AND p.paid_at < ((($1::date + interval '1 month')::date)::timestamp AT TIME ZONE platform.fn_resolve_timezone($2))
        GROUP BY pa.type, pa.name, p.currency
        ORDER BY total_primary DESC;
      `;
      const methodsRes = await client.query(methodsQuery, [startOfMonth, storeTz]);

      // 3. Totales globales del período en centavos enteros (sin deriva flotante)
      let totalInitialCents = 0;
      let totalPurchasesCents = 0;
      let totalPaymentsCents = 0;
      let totalFinalCents = 0;

      const suppliersLedger = ledgerRes.rows.map((row) => {
        const initCents = Math.round((parseFloat(row.initial_balance_primary) || 0) * 100);
        const purchCents = Math.round((parseFloat(row.month_purchases_primary) || 0) * 100);
        const payCents = Math.round((parseFloat(row.month_payments_primary) || 0) * 100);
        const finCents = Math.round((parseFloat(row.final_balance_primary) || 0) * 100);

        totalInitialCents += initCents;
        totalPurchasesCents += purchCents;
        totalPaymentsCents += payCents;
        totalFinalCents += finCents;

        const init = Number((initCents / 100).toFixed(2));
        const purch = Number((purchCents / 100).toFixed(2));
        const pay = Number((payCents / 100).toFixed(2));
        const fin = Number((finCents / 100).toFixed(2));

        return {
          supplier_id: row.supplier_id,
          supplier_name: row.supplier_name,
          supplier_category: row.supplier_category,
          initial_balance_primary: init,
          initial_balance_usd: init,
          month_purchases_primary: purch,
          month_purchases_usd: purch,
          month_payments_primary: pay,
          month_payments_usd: pay,
          final_balance_primary: fin,
          final_balance_usd: fin,
        };
      });

      const totalInitial = Number((totalInitialCents / 100).toFixed(2));
      const totalPurchases = Number((totalPurchasesCents / 100).toFixed(2));
      const totalPayments = Number((totalPaymentsCents / 100).toFixed(2));
      const totalFinal = Number((totalFinalCents / 100).toFixed(2));

      return NextResponse.json({
        success: true,
        month: yearMonth,
        totals: {
          initial_balance_primary: totalInitial,
          initial_balance_usd: totalInitial,
          month_purchases_primary: totalPurchases,
          month_purchases_usd: totalPurchases,
          month_payments_primary: totalPayments,
          month_payments_usd: totalPayments,
          final_balance_primary: totalFinal,
          final_balance_usd: totalFinal,
        },
        suppliers_ledger: suppliersLedger,
        payments_by_method: methodsRes.rows.map((m) => {
          const tot = parseFloat(m.total_primary) || 0;
          return {
            ...m,
            total_primary: tot,
            total_usd: tot,
            total_original: parseFloat(m.total_original) || 0,
            payments_count: parseInt(m.payments_count, 10) || 0,
          };
        }),
      });
    });
  } catch (err: unknown) {
    return safeApiErrorResponse(err, 'Error al obtener reporte aging / mayor', {
      defaultStatus: 500,
      logLabel: '[cxp/aging GET]',
    });
  }
}
