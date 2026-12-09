import { notFound, redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { getCachedStorefrontCatalog, getCachedTenantShell } from '@/lib/tenant';
import { pool, withTenantDb } from '@/lib/db';
import { StorefrontCatalog } from './components/storefront-catalog';
import { PublicBookingPortal } from './book/public-booking-portal';
import { normalizeAppointmentsConfig } from '@/lib/plugins/appointments-booking';

export const revalidate = 60;
export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

export default async function StorefrontPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const shell = await getCachedTenantShell(slug);

  if (!shell) notFound();

  if (shell.tenant.storefront_enabled === false) {
    const cookieStore = await cookies();
    if (cookieStore.has('marketos_staff_session')) {
      redirect(`/t/${slug}/admin`);
    }
    redirect(`/t/${slug}/login`);
  }

  const pluginsRes = await pool
    .query(
      `SELECT plugin_id, config FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id IN ('food_service', 'appointments_booking') AND is_active = true`,
      [shell.tenant.id]
    )
    .catch(() => null);

  const pluginRows = pluginsRes?.rows || [];
  const apptRow = pluginRows.find((r: { plugin_id: string }) => r.plugin_id === 'appointments_booking');
  if (apptRow && normalizeAppointmentsConfig(apptRow.config).public_landing_mode === 'BOOKING') {
    return <PublicBookingPortal slug={slug} />;
  }

  const isFoodServiceActive = pluginRows.some((r: { plugin_id: string }) => r.plugin_id === 'food_service');

  const [catalog, stores] = await Promise.all([
    getCachedStorefrontCatalog(
      slug,
      shell.tenant.db_schema_name,
      shell.bufferUnits
    ),
    withTenantDb(shell.tenant.db_schema_name, null, async (client) => {
      const res = await client.query(
        `SELECT id, name, address, is_default, store_type, is_public_pickup
         FROM stores
         WHERE is_active = true AND store_type <> 'WAREHOUSE_HUB'
         ORDER BY is_public_pickup DESC, is_default DESC, created_at ASC`
      );
      const rows = res.rows as Array<{
        id: string;
        name: string;
        address: string;
        is_default: boolean;
        store_type: string;
        is_public_pickup: boolean;
      }>;
      const pickupStores = rows.filter((s) => s.is_public_pickup !== false);
      return (pickupStores.length > 0 ? pickupStores : rows).map(({ id, name, address, is_default }) => ({
        id,
        name,
        address,
        is_default,
      }));
    }),
  ]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6">
      <StorefrontCatalog
        products={catalog.products}
        categories={catalog.categories}
        stores={stores}
        isFoodServiceActive={isFoodServiceActive}
        businessName={shell.settings.business_name || shell.tenant.name}
        logoUrl={shell.settings.logo_url}
        bannerUrl={shell.settings.banner_url}
        bannerStyle={shell.settings.features?.banner_style || 'clean'}
        exchangeRate={shell.settings.exchange_rate}
        primaryCurrency={shell.settings.primary_currency || 'USD'}
        slug={slug}
      />
    </div>
  );
}
