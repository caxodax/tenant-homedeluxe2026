import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import {
  readPersistedAdminStoreId,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { fetchAdminNavBadges } from '@/lib/admin/nav-badges';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug);
    const effectiveStoreParam = await readPersistedAdminStoreId(
      ctx,
      request.nextUrl.searchParams.get('store_id')
    );
    const scope = await resolveAccessibleStoreScope(ctx, effectiveStoreParam, {
      allowConsolidated: true,
    });

    const canOrders =
      Boolean(ctx.isSuperAdmin) ||
      hasPermission(ctx.staff.role, 'orders', ctx.staff.custom_permissions);
    const canInventory =
      Boolean(ctx.isSuperAdmin) ||
      hasPermission(ctx.staff.role, 'inventory', ctx.staff.custom_permissions);
    const canKds = canOrders && ctx.activePlugins.includes('food_service');
    const canDelivery = canOrders && ctx.activePlugins.includes('delivery_fleet');

    const badges = await withTenantDb(ctx.tenant.db_schema_name, null, (client) =>
      fetchAdminNavBadges(client, {
        canOrders,
        canInventory,
        canKds,
        canDelivery,
        storeIds: scope.storeIds,
      })
    );

    return NextResponse.json(badges, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching nav badges:', error);
    return NextResponse.json({ error: 'Error al consultar indicadores' }, { status: 500 });
  }
}
