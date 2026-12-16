import { notFound, redirect } from 'next/navigation';
import { LoginCard } from '@/components/auth/login-card';
import type { Metadata } from 'next';
import { getCachedTenantShell, getTenantRecordRaw } from '@/lib/tenant';
import { resolveTenantContext } from '@/lib/auth/tenant-guard';
import { sanitizeNextPath } from '@/lib/auth/safe-redirect';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const normalizedSlug = slug.toLowerCase().trim();
  const shell = await getCachedTenantShell(normalizedSlug);
  const name = shell?.settings.business_name || shell?.tenant.name || 'MarketOS';
  const logo = shell?.settings.logo_url || '/icons/icon-192.png';

  return {
    title: `${name} · Iniciar Sesión`,
    description: `Acceso al sistema y terminal de ${name}`,
    manifest: `/t/${normalizedSlug}/manifest.webmanifest`,
    icons: {
      icon: logo,
      apple: logo,
    },
    appleWebApp: {
      capable: true,
      title: name,
      statusBarStyle: 'black-translucent',
    },
  };
}

export default async function TenantLoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ next?: string }>;
}) {
  const { slug } = await params;
  const sp = searchParams ? await searchParams : {};
  const normalizedSlug = slug.toLowerCase().trim();
  const tenant = await getTenantRecordRaw(normalizedSlug);

  if (!tenant) {
    notFound();
  }

  if (tenant.status !== 'active' && tenant.status !== 'trial') {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-gray-950 text-white p-6">
        <div className="max-w-md w-full rounded-2xl border border-white/10 bg-gray-900/80 p-8 text-center space-y-3">
          <h1 className="text-xl font-semibold">Comercio temporalmente suspendido</h1>
          <p className="text-sm text-gray-400">
            El acceso administrativo para este comercio se encuentra deshabilitado en este momento.
          </p>
        </div>
      </div>
    );
  }

  const nextPath = sanitizeNextPath(
    sp.next,
    `/t/${normalizedSlug}/admin`,
    `/t/${normalizedSlug}/`
  );
  const authRes = await resolveTenantContext(normalizedSlug);
  if (authRes.ok) {
    redirect(nextPath);
  }

  const shell = await getCachedTenantShell(normalizedSlug);

  return (
    <LoginCard
      slug={tenant.slug}
      businessName={shell?.settings.business_name || tenant.name}
      logoUrl={shell?.settings.logo_url || null}
      primaryColor={shell?.settings.primary_color || '#18181b'}
      nextPath={nextPath}
    />
  );
}
