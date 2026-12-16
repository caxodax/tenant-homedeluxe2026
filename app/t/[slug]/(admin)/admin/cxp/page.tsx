import { Suspense } from 'react';
import { requireTenantStaff } from '@/lib/auth/tenant-guard';
import { queryOptionalWithSavepoint, withTenantDb } from '@/lib/db';
import { getCachedTenantShell } from '@/lib/tenant';
import { CxpManager } from './cxp-manager';

export const dynamic = 'force-dynamic';

export default async function CxpPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { tenant, staff, activePlugins } = await requireTenantStaff(slug, 'finance', 'payables_cxp');
  const shell = await getCachedTenantShell(slug);
  const pluginSet = new Set<string>(activePlugins);
  const isCxpActive = pluginSet.has('payables_cxp') || pluginSet.has('supplier_cxp');
  const isBatchesActive = pluginSet.has('inventory_batches');
  const isLocalVenezuela = pluginSet.has('local_venezuela');

  const {
    isPluginActive,
    isInventoryBatchesActive,
    suppliers,
    paymentAccounts,
    stores,
    products,
    withholdingConcepts,
    primaryCurrency,
    secondaryCurrency,
    exchangeRate,
  } = await withTenantDb(tenant.db_schema_name, null, async (client) => {
    // 1. Proveedores activos (acotado inicialmente)
    const suppRes = await client.query(`
      SELECT id, name, category, default_currency, payment_terms_days, phone, whatsapp
      FROM ${tenant.db_schema_name}.cxp_suppliers
      WHERE is_active = true
      ORDER BY name ASC
      LIMIT 200;
    `);

    // 3. Cuentas de egreso / Tesorería activas
    const accRes = await client.query(`
      SELECT id, name, type, details, is_default
      FROM ${tenant.db_schema_name}.cxp_payment_accounts
      WHERE is_active = true
      ORDER BY is_default DESC, sort_order ASC, name ASC;
    `);

    // 4. Sucursales activas
    const storesRes = await client.query(`
      SELECT id, name
      FROM ${tenant.db_schema_name}.stores
      WHERE is_active = true
      ORDER BY name ASC;
    `);

    // 5. Muestra inicial acotada de productos (búsqueda completa vía API asíncrona)
    const prodRes = await client.query(`
      SELECT p.id, p.name, p.sku, p.price_primary, p.cost_price, p.current_stock${isBatchesActive ? `,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object('id', pv.id, 'name', pv.name, 'sku', pv.sku) ORDER BY pv.name ASC)
               FROM ${tenant.db_schema_name}.product_variants pv
               WHERE pv.product_id = p.id AND pv.is_active = true
             ), '[]'::jsonb) AS variants` : ''}
      FROM ${tenant.db_schema_name}.products p
      WHERE p.is_active = true AND p.deleted_at IS NULL
      ORDER BY p.name ASC
      LIMIT 100;
    `);

    // 5. Monedas y Tasa Oficial BCV (settings cacheados vía shell)
    let bcvRate = Number(shell?.settings.exchange_rate || 1.0);
    if (isLocalVenezuela) {
      const rateRes = await queryOptionalWithSavepoint<{ rate: unknown }>(
        client,
        'sp_cxp_page_rate',
        `SELECT rate FROM ${tenant.db_schema_name}.exchange_rates 
         WHERE target_currency = 'VES' AND is_active = true 
         ORDER BY updated_at DESC LIMIT 1;`
      );
      if (rateRes && rateRes.rows.length > 0 && Number(rateRes.rows[0].rate) > 0) {
        bcvRate = Number(rateRes.rows[0].rate);
      }
    }

    const whRes = await queryOptionalWithSavepoint<{
      id: string;
      name: string;
      rate_percent: string | number;
    }>(
      client,
      'sp_cxp_withholding_concepts',
      `SELECT id, name, rate_percent
       FROM ${tenant.db_schema_name}.withholding_concepts
       WHERE is_active = true
       ORDER BY tax_category ASC, rate_percent ASC
       LIMIT 200;`
    );

    return {
      isPluginActive: isCxpActive,
      isInventoryBatchesActive: isBatchesActive,
      suppliers: suppRes.rows,
      paymentAccounts: accRes.rows,
      stores: storesRes.rows,
      products: prodRes.rows,
      withholdingConcepts: whRes?.rows || [],
      primaryCurrency: shell?.settings.primary_currency || 'USD',
      secondaryCurrency: shell?.settings.secondary_currency || (isLocalVenezuela ? 'VES' : ''),
      exchangeRate: bcvRate,
    };
  });

  return (
    <Suspense fallback={null}>
      <CxpManager
        slug={slug}
        isPluginActive={isPluginActive}
        isInventoryBatchesActive={isInventoryBatchesActive}
        isLocalVenezuela={isLocalVenezuela}
        staffRole={staff.role}
        suppliers={suppliers}
        paymentAccounts={paymentAccounts}
        stores={stores}
        products={products}
        withholdingConcepts={withholdingConcepts}
        primaryCurrency={primaryCurrency}
        secondaryCurrency={secondaryCurrency}
        exchangeRate={exchangeRate}
      />
    </Suspense>
  );
}
