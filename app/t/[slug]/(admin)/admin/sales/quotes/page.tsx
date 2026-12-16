import { Suspense } from 'react';
import { requireTenantStaff } from '@/lib/auth/tenant-guard';
import { withTenantDb } from '@/lib/db';
import { QuotesManager } from './quotes-manager';

export const dynamic = 'force-dynamic';

export default async function SalesQuotesPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { tenant, staff, activePlugins } = await requireTenantStaff(slug, 'quotes', 'sales_team');
  const isPluginActive = activePlugins.includes('sales_team');
  const defaultSecondary = activePlugins.includes('local_venezuela') ? 'VES' : '';

  const { reps, businessName, primaryCurrency, secondaryCurrency, exchangeRate } =
    await withTenantDb(tenant.db_schema_name, null, async (client) => {
      // Lazy check de quotes expiradas
      await client.query(`
        UPDATE ${tenant.db_schema_name}.sales_quotes
        SET status = 'EXPIRED', updated_at = now()
        WHERE status IN ('DRAFT', 'SENT')
          AND expires_at IS NOT NULL
          AND expires_at < now()
      `);

      // Cargar lista de vendedores para filtros
      const repsRes = await client.query(`
        SELECT id, full_name, email, role FROM ${tenant.db_schema_name}.staff_profiles
        WHERE role = 'SALES_REP' OR role IN ('OWNER', 'MANAGER')
        ORDER BY full_name ASC
      `);

      // Configuración de monedas y marca
      const sRes = await client.query(`
        SELECT business_name, primary_currency, secondary_currency, exchange_rate 
        FROM ${tenant.db_schema_name}.settings 
        WHERE key = 'general' LIMIT 1
      `);
      const s = sRes.rows[0];

      return {
        reps: repsRes.rows,
        businessName: s?.business_name || tenant.name || 'Nuestro comercio',
        primaryCurrency: s?.primary_currency || 'USD',
        secondaryCurrency: s?.secondary_currency || defaultSecondary,
        exchangeRate: s?.exchange_rate ? parseFloat(s.exchange_rate) : 0,
      };
    });

  return (
    <div className="space-y-6">
      <Suspense fallback={null}>
        <QuotesManager
          slug={slug}
          currentUser={staff}
          isPluginActive={isPluginActive}
          salesReps={reps}
          businessName={businessName}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          exchangeRate={exchangeRate}
        />
      </Suspense>
    </div>
  );
}
