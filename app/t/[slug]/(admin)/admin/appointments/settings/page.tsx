import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { requireTenantStaff } from '@/lib/auth/tenant-guard';
import { canManageAppointmentsCatalog } from '@/lib/plugins/appointments-server';
import { AppointmentsSettingsClient } from './appointments-settings';

export default async function AppointmentsSettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const ctx = await requireTenantStaff(slug, 'appointments', 'appointments_booking');
  if (!canManageAppointmentsCatalog(ctx)) {
    redirect(`/t/${slug}/admin/appointments`);
  }

  return (
    <Suspense fallback={null}>
      <AppointmentsSettingsClient slug={ctx.tenant.slug} />
    </Suspense>
  );
}
