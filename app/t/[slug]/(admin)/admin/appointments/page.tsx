import { Suspense } from 'react';
import { requireTenantStaff } from '@/lib/auth/tenant-guard';
import { canManageAppointmentsCatalog } from '@/lib/plugins/appointments-server';
import { deriveTenantRealtimeChannelName } from '@/lib/realtime/channel-auth';
import { AppointmentsConsole } from './appointments-console';

export default async function AppointmentsAdminPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const ctx = await requireTenantStaff(slug, 'appointments', 'appointments_booking');
  const appointmentsChannelName = deriveTenantRealtimeChannelName(ctx.tenant.slug, 'appointments');

  return (
    <Suspense fallback={null}>
      <AppointmentsConsole
        slug={ctx.tenant.slug}
        role={ctx.staff.role}
        isSuperAdmin={Boolean(ctx.isSuperAdmin)}
        canManageCatalog={canManageAppointmentsCatalog(ctx)}
        realtimeChannelName={appointmentsChannelName}
      />
    </Suspense>
  );
}
