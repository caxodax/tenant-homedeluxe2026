import { Suspense } from 'react';
import { requireTenantStaff, resolveOperationalStoreId } from '@/lib/auth/tenant-guard';
import { deriveTenantRealtimeChannelName } from '@/lib/realtime/channel-auth';
import { KitchenDisplayClient } from './kds-client';

export default async function KitchenDisplayPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const ctx = await requireTenantStaff(slug, 'orders', 'food_service');
  const initialStoreId = await resolveOperationalStoreId(ctx, null);
  const realtimeChannelName = deriveTenantRealtimeChannelName(ctx.tenant.slug, 'kds');

  return (
    <Suspense fallback={null}>
      <KitchenDisplayClient
        slug={ctx.tenant.slug}
        dbSchemaName={ctx.tenant.db_schema_name}
        initialStoreId={initialStoreId}
        realtimeChannelName={realtimeChannelName}
      />
    </Suspense>
  );
}
