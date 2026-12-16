import { LoginCard } from '@/components/auth/login-card';
import { sanitizeNextPath } from '@/lib/auth/safe-redirect';

export default async function PlatformLoginPage({
  searchParams,
}: {
  searchParams?: Promise<{ next?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const nextPath = sanitizeNextPath(sp.next, '');

  return (
    <LoginCard
      businessName="MarketOS Admin"
      primaryColor="#84cc16"
      subtitle="Acceso centralizado a Comercios MarketOS"
      nextPath={nextPath || undefined}
    />
  );
}
