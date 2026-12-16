import { Suspense } from 'react';
import { requireTenantStaff } from '@/lib/auth/tenant-guard';
import { StaffManager } from './staff-manager';

export default async function AdminStaffPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { staff, activePlugins } = await requireTenantStaff(slug, 'staff');

  return (
    <Suspense fallback={null}>
      <StaffManager
        slug={slug}
        currentStaffId={staff.id}
        initialActivePlugins={activePlugins}
      />
    </Suspense>
  );
}
