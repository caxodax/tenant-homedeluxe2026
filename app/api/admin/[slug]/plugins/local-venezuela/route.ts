import { NextRequest, NextResponse } from 'next/server';
import { pool, withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import {
  assertCanManageTenantPlugin,
  assertGlobalStoreAccess,
<<<<<<< ours
=======
  isGlobalStoreAccess,
>>>>>>> theirs
  readPersistedAdminStoreId,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';
import { formatIsoDateInTimeZone } from '@/lib/reports/date-range';
import { FISCAL_PERIOD_REGEX } from '@/lib/security/http-sanitize';
<<<<<<< ours
=======
import { buildAccountingBridgeXlsx, buildArt177InventoryXlsx } from '@/lib/fiscal/xlsx-lite';
>>>>>>> theirs
import {
  fetchOfficialBcvRate,
  generateAccountingBridgeCsv,
  generateFxVarianceCsv,
  generateInventoryArt177Csv,
  generateLedgerCsvFromCommercialDocs,
  generateSeniatIvaWithholdingTxt,
  generateSeniatIslrWithholdingXml,
  calculateEffectiveRate,
  getCaracasIsoDate,
<<<<<<< ours
=======
  type AccountingBridgeResult,
>>>>>>> theirs
  type BcvRegimeMode,
  type CommercialDocForLedger,
  type InventoryValuationLedgerResult,
  type WithholdingExportLine,
} from '@/lib/plugins/local-venezuela';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const format = request.nextUrl.searchParams.get('format')?.trim() || null;

    // 1. Exportaciones regulatorias en streaming desde núcleo universal commercial_documents & tax_withholding_vouchers (CLI-08)
    if (format) {
      const ctx = await requireTenantStaffApi(slug, undefined, 'local_venezuela');
      const canExportBooks =
        ctx.isSuperAdmin ||
        hasPermission(ctx.staff.role, 'reports', ctx.staff.custom_permissions) ||
        hasPermission(ctx.staff.role, 'settings', ctx.staff.custom_permissions) ||
        hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions);
      if (!canExportBooks) {
        throw new TenantAuthError('Sin permisos para exportar libros fiscales.', 403);
      }

      const supportedFormats = new Set([
        'csv',
        'sales_csv',
        'purchases_csv',
        'iva_txt',
        'islr_xml',
        'art177_xlsx',
        'inventory_art177_xlsx',
        'art177_csv',
        'inventory_art177_csv',
        'accounting_xlsx',
        'accounting_csv',
        'fx_variance_csv',
      ]);
      if (!supportedFormats.has(format)) {
        return NextResponse.json({ error: 'Formato de exportación fiscal inválido.' }, { status: 400 });
      }

      const { tenant } = ctx;
      const schema = tenant.db_schema_name;
      const requestedPeriod = request.nextUrl.searchParams.get('period')?.trim() || '';
      if (requestedPeriod && !FISCAL_PERIOD_REGEX.test(requestedPeriod)) {
        return NextResponse.json(
          { error: 'Período fiscal inválido. Usa el formato YYYY-MM.' },
          { status: 400 }
        );
      }

      const explicitStoreParam = request.nextUrl.searchParams.get('store_id')?.trim() || null;
      if (explicitStoreParam?.toUpperCase() === 'ALL' && !isGlobalStoreAccess(ctx)) {
        throw new TenantAuthError('Solo acceso global puede exportar libros consolidados (store_id=ALL).', 403);
      }

      const requestedStoreId = await readPersistedAdminStoreId(ctx, explicitStoreParam);
      const scope = await resolveAccessibleStoreScope(ctx, requestedStoreId, { allowConsolidated: true });
      const includeInactive = ['1', 'true'].includes(
        (request.nextUrl.searchParams.get('include_inactive') || '').toLowerCase()
      );
      const reqWhtDirection = request.nextUrl.searchParams.get('direction')?.trim().toUpperCase() || '';
      let whtDirectionFilter: 'OUTBOUND_PURCHASE' | 'INBOUND_SALE' | 'ALL' = 'OUTBOUND_PURCHASE';
      if (reqWhtDirection) {
        if (reqWhtDirection === 'INBOUND_SALE' || reqWhtDirection === 'SALE') {
          whtDirectionFilter = 'INBOUND_SALE';
        } else if (reqWhtDirection === 'OUTBOUND_PURCHASE' || reqWhtDirection === 'PURCHASE') {
          whtDirectionFilter = 'OUTBOUND_PURCHASE';
        } else if (reqWhtDirection === 'ALL') {
          whtDirectionFilter = 'ALL';
        } else {
          return NextResponse.json({ error: 'Parámetro direction inválido.' }, { status: 400 });
        }
      }

      const resolvedData = await withTenantDb(schema, null, async (client) => {
        let resolvedPeriod = requestedPeriod;
        if (!resolvedPeriod) {
          const tzRes = await client.query<{ timezone: string | null }>(
            scope.storeIds !== null
              ? `SELECT timezone FROM stores WHERE is_active = true AND id = ANY($1::uuid[]) ORDER BY is_default DESC, created_at ASC LIMIT 1`
              : `SELECT timezone FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`,
            scope.storeIds !== null ? [scope.storeIds] : []
          );
          resolvedPeriod = formatIsoDateInTimeZone(new Date(), tzRes.rows[0]?.timezone).slice(0, 7);
        }

        if (
          format === 'art177_xlsx' ||
          format === 'inventory_art177_xlsx' ||
          format === 'art177_csv' ||
          format === 'inventory_art177_csv'
        ) {
          const ledgerRes = await client.query<{ ledger: InventoryValuationLedgerResult }>(
            `SELECT platform.rpc_core_inventory_valuation_ledger($1, $2, $3::uuid[], $4) AS ledger`,
            [schema, resolvedPeriod, scope.storeIds, includeInactive]
          );
          return {
            kind: 'ART177' as const,
            period: resolvedPeriod,
            ledger: ledgerRes.rows[0].ledger,
          };
        }

        if (
          format === 'accounting_xlsx' ||
          format === 'accounting_csv' ||
          format === 'fx_variance_csv'
        ) {
          const accRes = await client.query<{ bridge: AccountingBridgeResult }>(
            `SELECT platform.rpc_core_accounting_bridge_entries($1, $2, $3::uuid[]) AS bridge`,
            [schema, resolvedPeriod, scope.storeIds]
          );
          return {
            kind: 'ACCOUNTING' as const,
            period: resolvedPeriod,
            bridge: accRes.rows[0].bridge,
          };
        }

<<<<<<< ours
    // 1. Exportaciones regulatorias en streaming desde núcleo universal commercial_documents & tax_withholding_vouchers
    const requestedPeriod = request.nextUrl.searchParams.get('period')?.trim() || '';
    if (format === 'csv' || format === 'sales_csv' || format === 'purchases_csv' || format === 'iva_txt' || format === 'islr_xml') {
      if (requestedPeriod && !FISCAL_PERIOD_REGEX.test(requestedPeriod)) {
        return NextResponse.json(
          { error: 'Período fiscal inválido. Usa el formato YYYY-MM.' },
          { status: 400 }
        );
      }
      const requestedStoreId = await readPersistedAdminStoreId(
        ctx,
        request.nextUrl.searchParams.get('store_id')
      );
      const scope = await resolveAccessibleStoreScope(ctx, requestedStoreId);
      const resolvedData = await withTenantDb(schema, null, async (client) => {
        let resolvedPeriod = requestedPeriod;
        if (!resolvedPeriod) {
          const tzRes = await client.query<{ timezone: string | null }>(
            scope.storeIds !== null
              ? `SELECT timezone FROM stores WHERE is_active = true AND id = ANY($1::uuid[]) ORDER BY is_default DESC, created_at ASC LIMIT 1`
              : `SELECT timezone FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`,
            scope.storeIds !== null ? [scope.storeIds] : []
          );
          resolvedPeriod = formatIsoDateInTimeZone(new Date(), tzRes.rows[0]?.timezone).slice(0, 7);
        }

=======
>>>>>>> theirs
        const sRes = await client.query(`SELECT business_name, value FROM settings WHERE key = 'general' LIMIT 1`);
        const emitterRif = sRes.rows[0]?.value?.fiscal_rif || 'J-50123456-7';
        const emitterName = sRes.rows[0]?.business_name || tenant.name;

        if (format === 'iva_txt' || format === 'islr_xml') {
          const taxCat = format === 'iva_txt' ? 'INDIRECT_TAX' : 'INCOME_TAX';
          const wParams: unknown[] = [taxCat, resolvedPeriod];
<<<<<<< ours
          const wStoreFilter = scope.storeIds !== null ? (wParams.push(scope.storeIds), 'AND v.store_id = ANY($3::uuid[])') : '';
=======
          let wDirClause = '';
          if (whtDirectionFilter !== 'ALL') {
            wParams.push(whtDirectionFilter);
            wDirClause = `AND v.direction = $${wParams.length}`;
          }
          let wStoreFilter = '';
          if (scope.storeIds !== null) {
            wParams.push(scope.storeIds);
            wStoreFilter = `AND v.store_id = ANY($${wParams.length}::uuid[])`;
          }
>>>>>>> theirs
          const wRes = await client.query(
            `SELECT v.direction, v.certificate_number, v.tax_period, v.issued_at, v.party_tax_id_type, v.party_tax_id_number,
                    v.exchange_rate_applied, l.referenced_doc_type, l.referenced_doc_sequence,
                    l.referenced_doc_control_code, l.referenced_doc_date, l.doc_total_primary,
                    l.doc_exempt_primary, l.taxable_base_primary, l.doc_tax_rate_percent,
                    l.doc_tax_amount_primary, l.withholding_rate_percent, l.withheld_amount_primary,
                    l.external_concept_code
             FROM tax_withholding_vouchers v
             JOIN tax_withholding_lines l ON l.voucher_id = v.id
             WHERE v.status = 'POSTED'
               AND v.tax_category = $1
               AND v.tax_period = $2
<<<<<<< ours
=======
               ${wDirClause}
>>>>>>> theirs
               ${wStoreFilter}
             ORDER BY v.issued_at ASC, v.certificate_number ASC`,
            wParams
          );
<<<<<<< ours
          return { emitterRif, emitterName, rows: wRes.rows, period: resolvedPeriod };
=======
          return { kind: 'LEDGER' as const, emitterRif, emitterName, rows: wRes.rows, period: resolvedPeriod };
>>>>>>> theirs
        }

        const dir = format === 'purchases_csv' ? 'PURCHASE' : 'SALE';
        const dParams: unknown[] = [dir, resolvedPeriod];
        const dStoreFilter = scope.storeIds !== null ? (dParams.push(scope.storeIds), 'AND d.store_id = ANY($3::uuid[])') : '';
        const dRes = await client.query(
          `SELECT d.id, d.direction, d.document_type, d.document_number, d.control_code,
                  orig.document_number AS origin_document_number, d.issue_date, d.status,
                  d.party_name, d.party_tax_id_type, d.party_tax_id_number, d.party_tax_regime,
                  d.operation_scope, d.is_contingency, d.exchange_rate_applied,
                  d.subtotal_exempt_primary, d.subtotal_taxable_primary, d.line_tax_total_primary,
                  d.payment_surcharge_base_primary, d.payment_surcharge_tax_primary,
                  d.tax_breakdown, d.total_primary, d.total_secondary,
                  wht.withheld_vat_primary, wht.withholding_voucher_number, wht.withholding_voucher_date
           FROM commercial_documents d
           LEFT JOIN commercial_documents orig ON orig.id = d.origin_document_id
           LEFT JOIN LATERAL (
             SELECT
               COALESCE(SUM(l.withheld_amount_primary), 0.00) AS withheld_vat_primary,
               (ARRAY_AGG(v.certificate_number ORDER BY v.issued_at DESC, v.created_at DESC))[1] AS withholding_voucher_number,
               (ARRAY_AGG(v.issued_at ORDER BY v.issued_at DESC, v.created_at DESC))[1] AS withholding_voucher_date
             FROM tax_withholding_lines l
             JOIN tax_withholding_vouchers v ON v.id = l.voucher_id
             WHERE l.document_id = d.id
               AND v.status = 'POSTED'
               AND v.tax_category = 'INDIRECT_TAX'
           ) wht ON true
           WHERE d.direction = $1
             AND d.document_type IN ('INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE')
             AND d.issue_date >= ($2 || '-01')::date
             AND d.issue_date < (($2 || '-01')::date + interval '1 month')::date
             ${dStoreFilter}
           ORDER BY d.issue_date ASC, d.sequence_number ASC`,
          dParams
        );
<<<<<<< ours
        return { emitterRif, emitterName, rows: dRes.rows, period: resolvedPeriod };
      });
      const exportPeriod = resolvedData.period;
=======
        return { kind: 'LEDGER' as const, emitterRif, emitterName, rows: dRes.rows, period: resolvedPeriod };
      });

      const exportPeriod = resolvedData.period;
      if (resolvedData.kind === 'ART177') {
        if (format === 'art177_xlsx' || format === 'inventory_art177_xlsx') {
          const xlsxBuf = buildArt177InventoryXlsx(resolvedData.ledger);
          return new NextResponse(new Uint8Array(xlsxBuf), {
            status: 200,
            headers: {
              'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'Content-Disposition': `attachment; filename="Libro_Inventario_Art177_${slug}_${exportPeriod}.xlsx"`,
              'Cache-Control': 'private, no-store',
              'X-Content-Type-Options': 'nosniff',
              'Content-Security-Policy': "sandbox; default-src 'none'",
            },
          });
        }
        const csvStr = generateInventoryArt177Csv(resolvedData.ledger);
        return new NextResponse(csvStr, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="Libro_Inventario_Art177_${slug}_${exportPeriod}.csv"`,
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "sandbox; default-src 'none'",
          },
        });
      }

      if (resolvedData.kind === 'ACCOUNTING') {
        if (format === 'accounting_xlsx') {
          const xlsxBuf = buildAccountingBridgeXlsx(resolvedData.bridge);
          return new NextResponse(new Uint8Array(xlsxBuf), {
            status: 200,
            headers: {
              'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'Content-Disposition': `attachment; filename="Asientos_VEN_NIF_${slug}_${exportPeriod}.xlsx"`,
              'Cache-Control': 'private, no-store',
              'X-Content-Type-Options': 'nosniff',
              'Content-Security-Policy': "sandbox; default-src 'none'",
            },
          });
        }
        const isFx = format === 'fx_variance_csv';
        const csvStr = isFx
          ? generateFxVarianceCsv(resolvedData.bridge)
          : generateAccountingBridgeCsv(resolvedData.bridge);
        const fname = isFx
          ? `Diferencial_Cambiario_${slug}_${exportPeriod}.csv`
          : `Asientos_Contables_${slug}_${exportPeriod}.csv`;
        return new NextResponse(csvStr, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${fname}"`,
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "sandbox; default-src 'none'",
          },
        });
      }

>>>>>>> theirs
      const data = resolvedData;
      let content = '';
      let contentType = 'text/csv; charset=utf-8';
      let filename = '';

      if (format === 'iva_txt') {
        content = generateSeniatIvaWithholdingTxt({
          agentRif: data.emitterRif,
          lines: data.rows as WithholdingExportLine[],
        });
        contentType = 'text/plain; charset=utf-8';
        filename = `Retenciones_IVA_${exportPeriod}.txt`;
      } else if (format === 'islr_xml') {
        content = generateSeniatIslrWithholdingXml({
          agentRif: data.emitterRif,
          periodYYYYMM: exportPeriod.replace('-', ''),
          lines: data.rows as WithholdingExportLine[],
        });
        contentType = 'application/xml; charset=utf-8';
        filename = `Retenciones_ISLR_${exportPeriod}.xml`;
      } else {
        const dir = format === 'purchases_csv' ? 'PURCHASE' : 'SALE';
        content = generateLedgerCsvFromCommercialDocs({
          direction: dir,
          docs: data.rows as CommercialDocForLedger[],
          businessName: data.emitterName,
          rif: data.emitterRif,
          periodLabel: `PERIODO ${exportPeriod}`,
        });
        filename = dir === 'PURCHASE' ? `Libro_Compras_${exportPeriod}.csv` : `Libro_Ventas_${exportPeriod}.csv`;
      }

      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(content));
          controller.close();
        },
      });

      return new NextResponse(stream, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "sandbox; default-src 'none'",
        },
      });
    }

    const ctx = await requireTenantStaffApi(slug, 'settings', 'local_venezuela');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;

    // 2. Información bimonetaria completa en una única conexión transaccional (DB-06)
    const { settingsRow, historyRows, pluginConfigRow } = await withTenantDb(schema, null, async (client) => {
      const s = await client.query(
        `SELECT exchange_rate, secondary_currency, primary_currency, value FROM settings WHERE key = 'general' LIMIT 1`
      );
      const h = await client.query(`
        SELECT id, date_rate, rate_ves_usd, rate_eur_usd, rate_usdt, source, created_at
        FROM exchange_rate_history
        ORDER BY date_rate DESC
        LIMIT 50
      `);
      const p = await client.query(
        `SELECT is_active, config FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'local_venezuela'`,
        [tenant.id]
      );
      return {
        settingsRow: s.rows[0],
        historyRows: h.rows,
        pluginConfigRow: p.rows[0] || null,
      };
    });

    const liveBcv = await fetchOfficialBcvRate();
    const isPluginActive = Boolean(pluginConfigRow?.is_active);
    const pluginConfig = pluginConfigRow?.config || {};
    const primaryCurrency = settingsRow?.primary_currency || 'USD';
    const fallbackRate = primaryCurrency === 'EUR' ? (liveBcv.eurRate || liveBcv.usdRate) : liveBcv.usdRate;

    // Calcular variación día contra día para el historial inmutable
    const historyWithVariation = historyRows.map(
      (row: { rate_ves_usd: string } & Record<string, unknown>, idx: number, arr: Array<{ rate_ves_usd: string }>) => {
      const prev = arr[idx + 1];
      let variation = 0;
      if (prev && parseFloat(prev.rate_ves_usd) > 0) {
        const curr = parseFloat(row.rate_ves_usd);
        const p = parseFloat(prev.rate_ves_usd);
        variation = Number((((curr - p) / p) * 100).toFixed(2));
      }
      return {
        ...row,
        variation,
      };
    });

    const bcvRegime = settingsRow?.value?.bcv_regime || {
      mode: 'bcv_direct',
      customRate: null,
    };

    return NextResponse.json({
      isPluginActive,
      primaryCurrency,
      activeRate: Number(settingsRow?.exchange_rate || fallbackRate),
      secondaryCurrency: settingsRow?.secondary_currency || 'VES',
      liveBcv,
      bcvRegime,
      igtfEnabled: Boolean(pluginConfig.igtf_enabled ?? true),
      fiscalRif: settingsRow?.value?.fiscal_rif || '',
      history: historyWithVariation,
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('[plugins/local-venezuela] GET error:', error);
    return NextResponse.json({ error: 'Error al consultar módulo de tasas' }, { status: 500 });
  }
}

const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('set_base_currency'),
    currency: z.enum(['USD', 'EUR']),
  }),
  z.object({
    action: z.literal('set_regime'),
    mode: z.enum(['bcv_direct', 'bcv_average', 'bcv_cross_eur', 'custom_spread']),
    customRate: z.number().positive().optional().nullable(),
  }),
  z.object({
    action: z.literal('toggle_plugin'),
    active: z.boolean(),
  }),
  z.object({
    action: z.literal('sync'),
  }),
  z.object({
    action: z.literal('manual'),
    rate: z.number().positive('La tasa debe ser mayor a cero'),
  }),
  z.object({
    action: z.literal('toggle_igtf'),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal('fiscal_info'),
    fiscalRif: z.string().min(6),
  }),
]);

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'settings');
    assertGlobalStoreAccess(ctx, 'configuración monetaria y fiscal');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;

    const body = await request.json();
    const parsed = actionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Parámetros inválidos', details: parsed.error.format() },
        { status: 400 }
      );
    }

    const payload = parsed.data;
    if (payload.action !== 'toggle_plugin' && !ctx.activePlugins.includes('local_venezuela')) {
      throw new TenantAuthError(
        'El módulo "Localización Venezuela" (local_venezuela) no está activo en este comercio.',
        403,
        'PLUGIN_INACTIVE'
      );
    }
    const today = getCaracasIsoDate();

    if (payload.action === 'set_base_currency') {
      const selectedCurr = payload.currency;
      const liveBcv = await fetchOfficialBcvRate();
      let newEffectiveRate = 0;

      await withTenantDb(schema, null, async (client) => {
        const sRes = await client.query(`SELECT value FROM settings WHERE key = 'general' LIMIT 1`);
        const regime = sRes.rows[0]?.value?.bcv_regime || { mode: 'bcv_direct' };
        newEffectiveRate = calculateEffectiveRate(regime, liveBcv, selectedCurr);

        if (selectedCurr === 'EUR') {
          await client.query(`
            INSERT INTO payment_methods (code, name, currency, is_active, plugin_id)
            VALUES ('CASH_EUR', 'Efectivo Euros (€)', 'EUR', true, 'local_venezuela')
            ON CONFLICT (code) DO UPDATE SET is_active = true, name = 'Efectivo Euros (€)', currency = 'EUR';
          `);
        } else {
          await client.query(`
            UPDATE payment_methods SET is_active = false WHERE code = 'CASH_EUR';
          `);
        }

        await client.query(`
          UPDATE settings
          SET primary_currency = $1, exchange_rate = $2, secondary_currency = 'VES', updated_at = now()
          WHERE key = 'general'
        `, [selectedCurr, newEffectiveRate]);
      });

      await invalidateTenantCache(slug);

      return NextResponse.json({
        success: true,
        primaryCurrency: selectedCurr,
        activeRate: newEffectiveRate,
        message: `Moneda base cambiada a ${selectedCurr === 'EUR' ? 'Euros (€)' : 'Dólares ($)'} con tasa oficial correspondiente.`,
      });
    }

    if (payload.action === 'set_regime') {
      const liveBcv = await fetchOfficialBcvRate();
      let effectiveRate = 0;
      const regimeObj = {
        mode: payload.mode as BcvRegimeMode,
        customRate: payload.customRate || null,
        updated_at: new Date().toISOString(),
      };

      await withTenantDb(schema, null, async (client) => {
        const sRes = await client.query(`SELECT primary_currency FROM settings WHERE key = 'general' LIMIT 1`);
        const primaryCurrency = sRes.rows[0]?.primary_currency || 'USD';
        effectiveRate = calculateEffectiveRate(
          { mode: payload.mode as BcvRegimeMode, customRate: payload.customRate || undefined },
          liveBcv,
          primaryCurrency
        );

        await client.query(
          `UPDATE settings
           SET exchange_rate = $1,
               value = jsonb_set(COALESCE(value, '{}'::jsonb), '{bcv_regime}', $2::jsonb),
               updated_at = now()
           WHERE key = 'general'`,
          [effectiveRate, JSON.stringify(regimeObj)]
        );
      });

      await invalidateTenantCache(slug);

      return NextResponse.json({
        success: true,
        message: 'Régimen de conversión a Bolívares actualizado exitosamente',
        effectiveRate,
        regime: regimeObj,
      });
    }

    if (payload.action === 'toggle_plugin') {
      const gate = await assertCanManageTenantPlugin(ctx, 'local_venezuela', payload.active);
      await pool.query(
        `SELECT platform.rpc_toggle_tenant_plugin($1, 'local_venezuela', $2, $3::jsonb, $4, $5)`,
        [
          tenant.id,
          gate.targetActive,
          JSON.stringify({ igtf_enabled: true, auto_bcv_sync: true }),
          gate.adminActorId,
          `${ctx.staff.role}: ${ctx.staff.full_name}`,
        ]
      );

      await withTenantDb(schema, null, async (client) => {
        await client.query(
          `UPDATE payment_methods SET is_active = $1 WHERE plugin_id = 'local_venezuela'`,
          [payload.active]
        );

        if (!payload.active) {
          await client.query(`
            UPDATE settings
            SET exchange_rate = NULL, secondary_currency = NULL, updated_at = now()
            WHERE key = 'general'
          `);
        } else {
          const lastRateRes = await client.query(`
            SELECT rate_ves_usd FROM exchange_rate_history ORDER BY date_rate DESC LIMIT 1
          `);
          const restoredRate = Number(lastRateRes.rows[0]?.rate_ves_usd || 904.4485);
          await client.query(`
            UPDATE settings
            SET exchange_rate = $1,
                secondary_currency = CASE
                  WHEN COALESCE(NULLIF(UPPER(TRIM(primary_currency)), ''), 'USD') = 'VES'
                    THEN secondary_currency
                  ELSE 'VES'
                END,
                updated_at = now()
            WHERE key = 'general'
          `, [restoredRate]);
        }
      });

      await invalidateTenantCache(slug);

      return NextResponse.json({
        success: true,
        isPluginActive: payload.active,
        message: payload.active
          ? 'Plugin Local Venezuela activado exitosamente'
          : 'Plugin Local Venezuela desactivado. El comercio opera en modo agnóstico USD base',
      });
    }

    if (payload.action === 'sync') {
      const rateInfo = await fetchOfficialBcvRate();
      if (!rateInfo.usdRate || rateInfo.usdRate <= 0) {
        return NextResponse.json({ error: 'No se pudo obtener la tasa oficial' }, { status: 502 });
      }

      let effectiveRate = rateInfo.usdRate;

      await withTenantDb(schema, null, async (client) => {
        await client.query(`
          INSERT INTO exchange_rate_history (date_rate, rate_ves_usd, rate_eur_usd, rate_usdt, source)
          VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (date_rate) DO UPDATE
          SET rate_ves_usd = EXCLUDED.rate_ves_usd,
              rate_eur_usd = EXCLUDED.rate_eur_usd,
              rate_usdt = EXCLUDED.rate_usdt,
              source = EXCLUDED.source,
              created_at = now()
        `, [today, rateInfo.usdRate, rateInfo.eurRate || null, rateInfo.usdtRate || null, rateInfo.source]);

        const sRes = await client.query(`SELECT primary_currency, value FROM settings WHERE key = 'general' LIMIT 1`);
        const baseCurr = sRes.rows[0]?.primary_currency || 'USD';
        const regime = sRes.rows[0]?.value?.bcv_regime || { mode: 'bcv_direct' };
        effectiveRate = calculateEffectiveRate(regime, rateInfo, baseCurr);

        await client.query(`
          UPDATE settings
          SET exchange_rate = $1,
              secondary_currency = CASE
                WHEN COALESCE(NULLIF(UPPER(TRIM(primary_currency)), ''), 'USD') = 'VES'
                  THEN secondary_currency
                ELSE 'VES'
              END,
              updated_at = now()
          WHERE key = 'general'
        `, [effectiveRate]);
      });

      await invalidateTenantCache(slug);

      return NextResponse.json({
        success: true,
        message: 'Tasa oficial BCV sincronizada exitosamente',
        rateInfo,
        effectiveRate,
      });
    }

    if (payload.action === 'manual') {
      const manualRate = Number(payload.rate.toFixed(4));
      const regimeObj = {
        mode: 'custom_spread',
        customRate: manualRate,
        updated_at: new Date().toISOString(),
      };

      await withTenantDb(schema, null, async (client) => {
        await client.query(`
          INSERT INTO exchange_rate_history (date_rate, rate_ves_usd, rate_eur_usd, source)
          VALUES ($1, $2, null, 'MANUAL_CONTINGENCIA')
          ON CONFLICT (date_rate) DO UPDATE
          SET rate_ves_usd = EXCLUDED.rate_ves_usd,
              source = EXCLUDED.source,
              created_at = now()
        `, [today, manualRate]);

        await client.query(`
          UPDATE settings
          SET exchange_rate = $1,
              secondary_currency = CASE
                WHEN COALESCE(NULLIF(UPPER(TRIM(primary_currency)), ''), 'USD') = 'VES'
                  THEN secondary_currency
                ELSE 'VES'
              END,
              value = jsonb_set(COALESCE(value, '{}'::jsonb), '{bcv_regime}', $2::jsonb),
              updated_at = now()
          WHERE key = 'general'
        `, [manualRate, JSON.stringify(regimeObj)]);
      });

      await invalidateTenantCache(slug);

      return NextResponse.json({
        success: true,
        message: 'Tasa manual de contingencia fijada exitosamente',
        rate: manualRate,
      });
    }

    if (payload.action === 'toggle_igtf') {
      await pool.query(
        `SELECT platform.rpc_tenant_merge_plugin_config($1, 'local_venezuela', jsonb_build_object('igtf_enabled', $2::boolean))`,
        [schema, payload.enabled]
      );

      await invalidateTenantCache(slug);

      return NextResponse.json({
        success: true,
        message: payload.enabled ? 'Régimen IGTF 3% activado' : 'Régimen IGTF 3% desactivado',
        igtfEnabled: payload.enabled,
      });
    }

    if (payload.action === 'fiscal_info') {
      await withTenantDb(schema, null, async (client) => {
        await client.query(`
          UPDATE settings
          SET value = jsonb_set(COALESCE(value, '{}'::jsonb), '{fiscal_rif}', $1::jsonb),
              updated_at = now()
          WHERE key = 'general'
        `, [JSON.stringify(payload.fiscalRif.toUpperCase())]);
      });

      await invalidateTenantCache(slug);

      return NextResponse.json({
        success: true,
        message: 'RIF de facturación guardado',
      });
    }

    return NextResponse.json({ error: 'Acción desconocida' }, { status: 400 });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('[plugins/local-venezuela] POST error:', error);
    return NextResponse.json({ error: 'Error al procesar acción' }, { status: 500 });
  }
}
