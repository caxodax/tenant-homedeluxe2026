import { notFound } from 'next/navigation';
import { getCachedTenantShell } from '@/lib/tenant';
import { CartView } from './cart-view';

export const dynamic = 'force-dynamic';

export default async function CartPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const shell = await getCachedTenantShell(slug);
  if (!shell) notFound();

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-6">
      <CartView
        slug={slug}
        pickupAddress={shell.settings.address || 'Dirección física de mostrador'}
        exchangeRate={shell.settings.exchange_rate}
        primaryCurrency={shell.settings.primary_currency || 'USD'}
        secondaryCurrency={shell.settings.secondary_currency || null}
        isLocalVenezuela={shell.activePlugins.includes('local_venezuela')}
      />
    </div>
  );
}
