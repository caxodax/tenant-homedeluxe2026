import { requireTenantStaff } from '@/lib/auth/tenant-guard';
import { canManageAppointmentsCatalog } from '@/lib/plugins/appointments-server';
import { AppointmentsConsole } from './appointments-console';

export default async function AppointmentsAdminPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const ctx = await requireTenantStaff(slug, 'appointments', 'appointments_booking');

  return (
    <AppointmentsConsole
      slug={ctx.tenant.slug}
      role={ctx.staff.role}
      isSuperAdmin={Boolean(ctx.isSuperAdmin)}
      canManageCatalog={canManageAppointmentsCatalog(ctx)}
    />
  );
}
