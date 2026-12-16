import { withTenantDb } from '@/lib/db';
import { getCachedTenantShell } from '@/lib/tenant';
import { notFound } from 'next/navigation';
import { fetchTenantPaymentMethods } from '@/lib/payment-methods';
import { DisabledStorefrontNotice } from '@/components/storefront/disabled-storefront-notice';
import { createProofUploadToken } from '@/lib/auth/session';
import { CheckoutForm } from './checkout-form';

export const dynamic = 'force-dynamic';

async function getCheckoutData(slug: string) {
  const shell = await getCachedTenantShell(slug);
  if (!shell) return null;

  const { tenant, settings, activePlugins } = shell;
  const isDeliveryFleetActive = activePlugins.includes('delivery_fleet');
  const lvCfg = tenant.local_venezuela_config as { igtf_enabled?: boolean } | null | undefined;
  const igtfEnabled = Boolean(lvCfg?.igtf_enabled ?? true);

  const [paymentMethods, deliveryZones, stores] = await withTenantDb(tenant.db_schema_name, null, async (client) => {
    const pMethods = await fetchTenantPaymentMethods(client, {
      activePlugins,
      onlyActive: true,
      channel: 'storefront',
    });
    const storesRes = await client.query(
      `SELECT id, name, address, is_default FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC`
    );

    let zones: Array<{
      id: string;
      name: string;
      description: string | null;
      center_lat: number | null;
      center_lng: number | null;
      radius_km: number;
      rate_primary: number;
      estimated_time: string;
    }> = [];
    if (isDeliveryFleetActive) {
      const zRes = await client.query(
        `SELECT id, name, description, center_lat, center_lng, radius_km, rate_primary, estimated_time, sort_order 
         FROM df_zones WHERE is_active = true ORDER BY sort_order ASC, name ASC`
      );
      zones = zRes.rows;
    }

    return [pMethods, zones, storesRes.rows];
  });

  return {
    storefrontEnabled: tenant.storefront_enabled !== false,
    storeName: settings.business_name || tenant.name,
    address: settings.address || 'Sede Principal del Comercio',
    paymentMethods,
    deliveryZones,
    stores,
    isDeliveryFleetActive,
    exchangeRate: settings.exchange_rate,
    primaryCurrency: settings.primary_currency || 'USD',
    secondaryCurrency: settings.secondary_currency || null,
    isLocalVenezuela: activePlugins.includes('local_venezuela'),
    igtfEnabled,
    taxEnabled: settings.tax_enabled ?? true,
    taxRate: typeof settings.tax_rate === 'number' ? settings.tax_rate : 16.0,
    pricesIncludeTax: settings.prices_include_tax ?? false,
  };
}

export default async function CheckoutPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const data = await getCheckoutData(slug);
  if (!data) notFound();

  if (!data.storefrontEnabled) {
    return <DisabledStorefrontNotice slug={slug} businessName={data.storeName} />;
  }

  const proofUploadToken = createProofUploadToken(slug);

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 pt-4 sm:pt-6 w-full max-w-full overflow-x-hidden">
      <CheckoutForm
        slug={slug}
        storeName={data.storeName}
        pickupAddress={data.address}
        paymentMethods={data.paymentMethods}
        deliveryZones={data.deliveryZones}
        stores={data.stores}
        isDeliveryFleetActive={data.isDeliveryFleetActive}
        exchangeRate={data.exchangeRate}
        primaryCurrency={data.primaryCurrency}
        secondaryCurrency={data.secondaryCurrency}
        isLocalVenezuela={data.isLocalVenezuela}
        igtfEnabled={data.igtfEnabled}
        taxEnabled={data.taxEnabled}
        taxRate={data.taxRate}
        pricesIncludeTax={data.pricesIncludeTax}
        proofUploadToken={proofUploadToken}
      />
    </div>
  );
}
