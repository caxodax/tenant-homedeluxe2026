import { notFound, redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import {
  getCachedStorefrontCatalog,
  getCachedStorefrontStores,
  getCachedTenantShell,
} from '@/lib/tenant';
import { LazyPublicBookingPortal } from './book/lazy-booking-portal';
import { StorefrontCatalog } from './components/storefront-catalog';

export const dynamic = 'force-dynamic';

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

  if (shell.appointmentsMode === 'BOOKING') {
    return <LazyPublicBookingPortal slug={slug} />;
  }

  const isFoodServiceActive = shell.activePlugins.includes('food_service');

  const [catalog, stores] = await Promise.all([
    getCachedStorefrontCatalog(
      slug,
      shell.tenant.db_schema_name,
      shell.bufferUnits
    ),
    getCachedStorefrontStores(slug, shell.tenant.db_schema_name),
  ]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6">
      <StorefrontCatalog
        products={catalog.products}
        initialTotalProducts={catalog.totalProducts}
        initialHasMore={catalog.hasMore}
        categories={catalog.categories}
        stores={stores}
        isFoodServiceActive={isFoodServiceActive}
        businessName={shell.settings.business_name || shell.tenant.name}
        logoUrl={shell.settings.logo_url}
        bannerUrl={shell.settings.banner_url}
        bannerStyle={shell.settings.features?.banner_style || 'clean'}
        exchangeRate={shell.settings.exchange_rate}
        primaryCurrency={shell.settings.primary_currency || 'USD'}
        secondaryCurrency={shell.settings.secondary_currency || null}
        isLocalVenezuela={shell.activePlugins.includes('local_venezuela')}
        slug={slug}
      />
    </div>
  );
}
