import { notFound } from 'next/navigation';
import { resolvePublicAppointmentsTenant } from '@/lib/plugins/appointments-server';
import { createProofUploadToken } from '@/lib/auth/session';
import { PublicBookingPortal } from './public-booking-portal';

export const dynamic = 'force-dynamic';

export default async function PublicBookPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tab?: string; specialty?: string; service?: string; store?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const apptCtx = await resolvePublicAppointmentsTenant(slug);
  if (!apptCtx) {
    notFound();
  }

  return (
    <PublicBookingPortal
      slug={apptCtx.slug}
      initialTab={sp.tab === 'lookup' ? 'lookup' : 'book'}
      initialSpecialtySlug={sp.specialty}
      initialServiceSlug={sp.service}
      initialStoreId={sp.store}
      proofUploadToken={createProofUploadToken(apptCtx.slug)}
    />
  );
}
