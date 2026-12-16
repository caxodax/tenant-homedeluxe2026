import { Suspense } from 'react';
import { requireTenantStaff } from '@/lib/auth/tenant-guard';
import { queryOptionalWithSavepoint, withTenantDb } from '@/lib/db';
import { getCachedTenantShell } from '@/lib/tenant';
import { CxcManager } from './cxc-manager';

export const dynamic = 'force-dynamic';

export default async function CxcPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { tenant, staff, activePlugins } = await requireTenantStaff(slug, 'cxc', 'credit_cxc');
  const shell = await getCachedTenantShell(slug);
  const isPluginActive = activePlugins.includes('credit_cxc');
  const isLocalVenezuela = activePlugins.includes('local_venezuela');
  const pluginConfig =
    (shell?.tenant.cxc_config as {
      layaway_validity_days?: number;
      default_penalty_percent?: number;
      standard_term_days?: number;
    } | null | undefined) || {
      layaway_validity_days: 30,
      default_penalty_percent: 15,
      standard_term_days: 15,
    };
  const businessName = shell?.settings.business_name || tenant.name || 'Nuestro comercio';
  const primaryCurrency = shell?.settings.primary_currency || 'USD';
  const secondaryCurrency = shell?.settings.secondary_currency || (isLocalVenezuela ? 'VES' : '');

  const { sellers, exchangeRate } =
    await withTenantDb(tenant.db_schema_name, null, async (client) => {
      // 1. Vendedores / Personal comercial (sin UPDATE en GET SSR; el vencimiento es calculado en lectura)
      const sellersRes = await client.query(`
        SELECT id, full_name, email, role 
        FROM ${tenant.db_schema_name}.staff_profiles
        WHERE is_active = true
        ORDER BY full_name ASC
      `);

      // 2. Tasa BCV si está activa la tabla de tasas
      let bcvRate = Number(shell?.settings.exchange_rate || 1.0);
      if (isLocalVenezuela) {
        const rateRes = await queryOptionalWithSavepoint<{ rate: unknown }>(
          client,
          'sp_cxc_page_rate',
          `SELECT rate FROM ${tenant.db_schema_name}.exchange_rates 
           WHERE target_currency = 'VES' AND is_active = true 
           ORDER BY updated_at DESC LIMIT 1`
        );
        if (rateRes && rateRes.rows.length > 0 && Number(rateRes.rows[0].rate) > 0) {
          bcvRate = Number(rateRes.rows[0].rate);
        }
      }

      return {
        sellers: sellersRes.rows,
        exchangeRate: bcvRate,
      };
    });

  return (
    <Suspense fallback={null}>
      <CxcManager
        slug={slug}
        isPluginActive={isPluginActive}
        isLocalVenezuela={isLocalVenezuela}
        staffRole={staff.role}
        sellers={sellers}
        businessName={businessName}
        primaryCurrency={primaryCurrency}
        secondaryCurrency={secondaryCurrency}
        exchangeRate={exchangeRate}
        pluginConfig={{
          layaway_validity_days: Number(pluginConfig.layaway_validity_days ?? 30),
          default_penalty_percent: Number(pluginConfig.default_penalty_percent ?? 15),
          standard_term_days: Number(pluginConfig.standard_term_days ?? 15),
        }}
      />
    </Suspense>
  );
}
