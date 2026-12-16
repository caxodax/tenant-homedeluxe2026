import { cache } from 'react';
import { withTenantDb } from '@/lib/db';
import { getCachedTenantShell } from '@/lib/tenant';
import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { requireTenantStaff, resolveOperationalStoreId } from '@/lib/auth/tenant-guard';
import { getDefaultLandingPath } from '@/lib/auth/rbac';
import { TenantThemeInjector } from '@/components/tenant-theme-injector';
import { PosBrandProvider } from './components/pos-brand-provider';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const data = await getTenantPosLayoutData(slug);
  const name = data?.settings?.business_name || data?.tenant?.name || 'MarketOS';
  return {
    title: `${name} · POS Mostrador`,
    description: `Terminal de Punto de Venta Offline-First para ${name}`,
    manifest: `/t/${slug}/manifest.webmanifest?entry=pos`,
    icons: {
      icon: [
        { url: `/api/tenant/${slug}/icon?size=192`, sizes: '192x192', type: 'image/png' },
        { url: `/api/tenant/${slug}/icon?size=512`, sizes: '512x512', type: 'image/png' },
      ],
      apple: [
        { url: `/api/tenant/${slug}/icon?size=180&purpose=apple`, sizes: '180x180', type: 'image/png' },
      ],
    },
    appleWebApp: {
      capable: true,
      title: `${name} POS`,
      statusBarStyle: 'black-translucent',
    },
  };
}

const getTenantPosLayoutData = cache(async function getTenantPosLayoutData(slug: string) {
  return getCachedTenantShell(slug);
});

export default async function PosLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const ctx = await requireTenantStaff(slug, 'pos');
  const { staff, tenant } = ctx;
  if (tenant.hidden_modules?.includes('pos')) {
    redirect(getDefaultLandingPath(slug, staff.role, tenant.hidden_modules));
  }
  const [data, operationalStoreId] = await Promise.all([
    getTenantPosLayoutData(slug),
    resolveOperationalStoreId(ctx),
  ]);

  if (!data) notFound();

  const fallbackStoreId =
    operationalStoreId ||
    (await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const storeRes = await client.query<{ id: string }>(
        `SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
      );
      return storeRes.rows[0]?.id || null;
    }));

  const brandInfo = {
    business_name: data.settings.business_name || data.tenant.name || 'Comercio',
    store_id: fallbackStoreId,
    logo_url: data.settings.logo_url || null,
    primary_color: data.settings.primary_color || null,
    secondary_color: data.settings.secondary_color || null,
    accent_color: data.settings.accent_color || null,
    staff: null,
  };

  return (
    <PosBrandProvider initialBrand={brandInfo}>
      <TenantThemeInjector
        primaryColor={brandInfo.primary_color}
        secondaryColor={brandInfo.secondary_color}
        accentColor={brandInfo.accent_color}
      />
      {children}
    </PosBrandProvider>
  );
}
