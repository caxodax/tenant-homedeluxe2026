import { Suspense } from 'react';
import { unstable_cache } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  readPersistedAdminStoreId,
  requireTenantStaff,
} from '@/lib/auth/tenant-guard';
import { withTenantDb } from '@/lib/db';
import { getCachedTenantShell } from '@/lib/tenant';
import type { Metadata } from 'next';
import { Monitor, ExternalLink, Store } from 'lucide-react';
import Link from 'next/link';
import { ThemeToggle } from '@/components/theme-toggle';
import { SidebarNav } from './components/sidebar-nav';
import { AdminMobileNav } from './components/admin-mobile-nav';
import { AdminBottomNav } from './components/admin-bottom-nav';
import { AdminCommandPalette } from './components/admin-command-palette';
import { AdminHeaderTitle } from './components/admin-header-title';
import { AdminBranchSelector, type AdminBranchOption } from './components/admin-branch-selector';
import { AdminNavBadgesProvider } from './components/admin-nav-shared';
import { TenantThemeInjector } from '@/components/tenant-theme-injector';
import { LogoutButton } from '@/components/auth/logout-button';
import { getDefaultLandingPath, hasPermission, type CoreModuleId } from '@/lib/auth/rbac';
import type { PluginId } from '@/lib/plugins/registry';
import { TENANT_DEFAULTS } from '@/lib/tenant/defaults';
import { NewOrderNotification } from '@/components/admin/new-order-notification';
import { LowStockNotification } from '@/components/admin/low-stock-notification';
import { deriveTenantRealtimeChannelName } from '@/lib/realtime/channel-auth';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const shell = await getCachedTenantShell(slug);
  const titleName = shell?.settings.business_name || shell?.tenant.name || 'MarketOS';
  const logoUrl = shell?.settings.logo_url || null;
  return {
    title: `${titleName} · Panel Admin`,
    description: `Panel administrativo multi-tenant para ${titleName}`,
    manifest: `/t/${slug}/manifest.webmanifest`,
    icons: {
      icon: logoUrl || '/icons/icon-192.png',
      apple: logoUrl || '/icons/apple-touch-icon.png',
    },
    appleWebApp: {
      capable: true,
      title: `${titleName} Admin`,
      statusBarStyle: 'black-translucent',
    },
  };
}

const ADMIN_ROUTE_PLUGIN_GATES: Array<[string, PluginId]> = [
  ['/admin/delivery', 'delivery_fleet'],
  ['/admin/food-service', 'food_service'],
  ['/admin/kds', 'food_service'],
  ['/admin/rates', 'local_venezuela'],
  ['/admin/cxc', 'credit_cxc'],
  ['/admin/cxp', 'payables_cxp'],
  ['/admin/payroll', 'payroll_hr'],
  ['/admin/sales', 'sales_team'],
  ['/admin/inventory/batches', 'inventory_batches'],
];

const ADMIN_ROUTE_CORE_GATES: Array<[string, CoreModuleId]> = [
  ['/admin/pos', 'pos'],
  ['/admin/reports', 'reports'],
  ['/admin/customers', 'customers'],
];

export default async function TenantAdminLayout({ 
  children, 
  params 
}: { 
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const ctx = await requireTenantStaff(slug);
  const { tenant, staff, activePlugins } = ctx;
  const hiddenModules = tenant.hidden_modules ?? [];

  const reqHeaders = await headers();
  const pathname = reqHeaders.get('x-pathname') || '';
  for (const [segment, pluginId] of ADMIN_ROUTE_PLUGIN_GATES) {
    if ((pathname.endsWith(segment) || pathname.includes(`${segment}/`)) && !activePlugins.includes(pluginId)) {
      redirect(getDefaultLandingPath(slug, staff.role, hiddenModules));
    }
  }
  for (const [segment, moduleId] of ADMIN_ROUTE_CORE_GATES) {
    if ((pathname.endsWith(segment) || pathname.includes(`${segment}/`)) && hiddenModules.includes(moduleId)) {
      redirect(getDefaultLandingPath(slug, staff.role, hiddenModules));
    }
  }
  
  const normalizedSlug = slug.toLowerCase().trim();
  const fetchLayoutStats = () =>
    withTenantDb(tenant.db_schema_name, null, async (client) => {
      const res = await client.query<{
        active_stores: AdminBranchOption[];
        has_treasury: boolean;
      }>(
        `SELECT
           COALESCE((
             SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) ORDER BY s.is_default DESC, s.name ASC)
             FROM stores s
             WHERE s.is_active = true
           ), '[]'::jsonb) AS active_stores,
           (EXISTS (SELECT 1 FROM cxp_payment_accounts WHERE is_active = true)
            OR EXISTS (SELECT 1 FROM treasury_internal_transfers)) AS has_treasury`
      );
      return res.rows[0] ?? { active_stores: [], has_treasury: false };
    });

  const [shell, layoutStats, persistedStoreId] = await Promise.all([
    getCachedTenantShell(slug),
    unstable_cache(fetchLayoutStats, ['admin-layout-stats', normalizedSlug], {
      tags: [`tenant-${normalizedSlug}`, `tenant-settings-${normalizedSlug}`],
      revalidate: 60,
    })().catch(() => fetchLayoutStats()),
    readPersistedAdminStoreId(ctx),
  ]);

  const settings = shell?.settings;
  const maxStores = Number(tenant.max_stores ?? 1);
  const storeName = settings?.business_name || tenant.name;
  const logoUrl = settings?.logo_url || null;
  const primaryColor = settings?.primary_color || TENANT_DEFAULTS.PRIMARY_COLOR;
  const tablesEnabled = settings?.features?.tables_enabled !== false;
  const allActiveStores = Array.isArray(layoutStats.active_stores)
    ? layoutStats.active_stores
    : [];
  const allowedIds = getStaffAllowedStoreIds(ctx);
  const isGlobal = isGlobalStoreAccess(ctx, allowedIds);
  const visibleStores = !isGlobal && allowedIds.length > 0
    ? allActiveStores.filter((st) => allowedIds.includes(st.id))
    : allActiveStores;
  const activeStoresCount = allActiveStores.length;
  const canSelectBranch = visibleStores.length > 1;
  const initialSelectedStoreId =
    persistedStoreId &&
    (persistedStoreId === 'ALL' || visibleStores.some((st) => st.id === persistedStoreId))
      ? persistedStoreId
      : 'ALL';
  const hasTreasury = Boolean(layoutStats.has_treasury);
  const canManageStores = maxStores > 1;
  const canManageTransfers = activeStoresCount >= 2;
  const canManageTreasury =
    canManageTransfers ||
    hasTreasury ||
    activePlugins.includes('payables_cxp') ||
    activePlugins.includes('payroll_hr');
  const hasOrdersPermission = hasPermission(staff.role, 'orders', staff.custom_permissions);
  
  return (
    <AdminNavBadgesProvider slug={slug} activePlugins={activePlugins}>
      <TenantThemeInjector
        primaryColor={primaryColor}
        secondaryColor={settings?.secondary_color}
        accentColor={settings?.accent_color}
      />
      <div className="flex min-h-screen bg-[#FAF8F5] dark:bg-[#0D0D0E] text-stone-900 dark:text-zinc-100 font-sans overflow-x-clip print:block print:min-h-0 print:overflow-visible print:bg-white print:text-black">
      {/* Sidebar Izquierdo Fijo con Metodología Visual Limpia */}
      <aside className="hidden md:flex w-64 border-r border-stone-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#141416] flex-col fixed h-screen z-20 print:hidden">
        <div
          className="p-4 border-b border-stone-200/80 dark:border-zinc-800/80"
          style={{ borderTop: `3px solid ${primaryColor}` }}
        >
          <Link href={`/t/${slug}/admin`} className="flex items-center gap-3 group">
            {logoUrl ? (
              <div className="h-12 max-w-[140px] flex items-center shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={logoUrl}
                  alt={storeName}
                  className="max-h-12 max-w-full object-contain drop-shadow-xs group-hover:opacity-80 transition-opacity"
                />
              </div>
            ) : (
              <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200/60 flex items-center justify-center shrink-0 group-hover:bg-emerald-100 dark:group-hover:bg-emerald-950/60 transition-colors">
                <Store className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <h1 className="font-extrabold text-sm leading-tight text-stone-950 dark:text-white truncate group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors">
                {storeName}
              </h1>
              <p className="text-[11px] text-stone-500 dark:text-zinc-400 font-medium truncate mt-0.5">
                {staff.full_name}
              </p>
            </div>
          </Link>
        </div>
        
        {/* Navegación Reactiva con Secciones colapsables y coincidencia exacta */}
        <SidebarNav slug={slug} role={staff.role} activePlugins={activePlugins} hiddenModules={hiddenModules} customPermissions={staff.custom_permissions} tablesEnabled={tablesEnabled} canManageStores={canManageStores} canManageTransfers={canManageTransfers} canManageTreasury={canManageTreasury} />
        
        {/* Footer del Sidebar */}
        <div className="p-3 border-t border-stone-200/80 dark:border-zinc-800/80 space-y-1 bg-stone-50/50 dark:bg-zinc-900/30">
          {!hiddenModules.includes('pos') && hasPermission(staff.role, 'pos', staff.custom_permissions) && (
            <Link 
              href={`/t/${slug}/pos`}
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-stone-800 dark:text-zinc-200 hover:text-stone-950 dark:hover:text-white hover:bg-stone-200/60 dark:hover:bg-zinc-800/60 transition-all font-bold"
            >
              <Monitor className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Abrir Caja</span>
            </Link>
          )}
          {tenant.storefront_enabled && (
            <Link 
              href={`/t/${slug}`} 
              target="_blank"
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-stone-700 dark:text-zinc-300 hover:text-stone-950 dark:hover:text-white hover:bg-stone-200/60 dark:hover:bg-zinc-800/40 transition-all font-semibold"
            >
              <ExternalLink className="w-3.5 h-3.5 text-stone-500 dark:text-zinc-400" />
              <span>Ver catálogo digital ↗</span>
            </Link>
          )}
          <LogoutButton slug={slug} className="w-full text-xs" />
        </div>
      </aside>
      
      {/* Contenido Principal */}
      <div className="flex-1 md:ml-64 flex flex-col min-h-screen min-w-0 print:ml-0 print:min-h-0 print:block">
        {/* Header superior descongestionado con Safe Area */}
        <header
          className="min-h-16 pt-[env(safe-area-inset-top)] border-b border-stone-200/80 dark:border-zinc-800/80 bg-white/90 dark:bg-[#141416]/90 backdrop-blur-md px-3 sm:px-4 md:px-8 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30 print:hidden"
          style={{ borderTop: `3px solid ${primaryColor}` }}
        >
          <AdminHeaderTitle
            slug={slug}
            storeName={storeName}
            logoUrl={logoUrl}
            role={staff.role}
            activePlugins={activePlugins}
            hiddenModules={hiddenModules}
            customPermissions={staff.custom_permissions}
            tablesEnabled={tablesEnabled}
            canManageStores={canManageStores}
            canManageTransfers={canManageTransfers}
            canManageTreasury={canManageTreasury}
          />

          {/* Derecha móvil compacta + Desktop completo */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {canSelectBranch && (
              <div className="hidden sm:block">
                <Suspense fallback={null}>
                  <AdminBranchSelector
                    slug={slug}
                    stores={visibleStores}
                    initialStoreId={initialSelectedStoreId}
                  />
                </Suspense>
              </div>
            )}

            {hasPermission(staff.role, 'inventory', staff.custom_permissions) && (
              <LowStockNotification slug={slug} />
            )}

            {hasOrdersPermission && (
              <NewOrderNotification
                slug={slug}
                channelName={deriveTenantRealtimeChannelName(slug, 'orders')}
              />
            )}

            <div className="hidden md:flex items-center gap-3">
              <ThemeToggle />
            </div>

            <AdminMobileNav 
              slug={slug} 
              storeName={storeName} 
              staffName={staff.full_name}
              role={staff.role} 
              logoUrl={logoUrl}
              storefrontEnabled={tenant.storefront_enabled}
              activePlugins={activePlugins}
              hiddenModules={hiddenModules}
              customPermissions={staff.custom_permissions}
              tablesEnabled={tablesEnabled}
              canManageStores={canManageStores}
              canManageTransfers={canManageTransfers}
              canManageTreasury={canManageTreasury}
            />
          </div>
        </header>

        {canSelectBranch && (
          <div className="sm:hidden px-3 py-1.5 border-b border-stone-200/80 dark:border-zinc-800/80 bg-white/95 dark:bg-[#141416]/95 print:hidden">
            <Suspense fallback={null}>
              <AdminBranchSelector
                slug={slug}
                stores={visibleStores}
                initialStoreId={initialSelectedStoreId}
                fullWidth
              />
            </Suspense>
          </div>
        )}

        {/* Área de trabajo con margen inferior para AdminBottomNav + safe-area */}
        <main className="flex-1 p-4 sm:p-5 md:p-8 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-8 max-w-7xl w-full mx-auto min-w-0 overflow-x-clip print:p-0 print:m-0 print:max-w-none print:overflow-visible">
          {children}
        </main>
      </div>

      <AdminBottomNav
        slug={slug}
        role={staff.role}
        activePlugins={activePlugins}
        hiddenModules={hiddenModules}
        customPermissions={staff.custom_permissions}
        tablesEnabled={tablesEnabled}
        canManageStores={canManageStores}
        canManageTransfers={canManageTransfers}
        canManageTreasury={canManageTreasury}
      />
      <AdminCommandPalette
        slug={slug}
        role={staff.role}
        storefrontEnabled={tenant.storefront_enabled}
        activePlugins={activePlugins}
        hiddenModules={hiddenModules}
        customPermissions={staff.custom_permissions}
        tablesEnabled={tablesEnabled}
        canManageStores={canManageStores}
        canManageTransfers={canManageTransfers}
        canManageTreasury={canManageTreasury}
      />
    </div>
    </AdminNavBadgesProvider>
  );
}
