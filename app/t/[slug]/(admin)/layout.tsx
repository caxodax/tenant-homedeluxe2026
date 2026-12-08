import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireTenantStaff } from '@/lib/auth/tenant-guard';
import { pool, withTenantDb } from '@/lib/db';
import type { Metadata } from 'next';
import { Monitor, ExternalLink, Store } from 'lucide-react';
import Link from 'next/link';
import { ThemeToggle } from '@/components/theme-toggle';
import { SidebarNav } from './components/sidebar-nav';
import { AdminMobileNav } from './components/admin-mobile-nav';
import { AdminNavBadgesProvider } from './components/admin-nav-shared';
import { TenantThemeInjector } from '@/components/tenant-theme-injector';
import { LogoutButton } from '@/components/auth/logout-button';
import { getDefaultLandingPath, hasPermission, type CoreModuleId } from '@/lib/auth/rbac';
import type { PluginId } from '@/lib/plugins/registry';
import { TENANT_DEFAULTS } from '@/lib/tenant/defaults';
import { NewOrderNotification } from '@/components/admin/new-order-notification';
import { LowStockNotification } from '@/components/admin/low-stock-notification';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const tRes = await pool.query(
    `SELECT name, db_schema_name FROM platform.tenants WHERE slug = $1 AND status IN ('active', 'trial') LIMIT 1`,
    [slug]
  );
  let titleName = tRes.rows[0]?.name || 'MarketOS';
  let logoUrl: string | null = null;
  if (tRes.rows[0]?.db_schema_name) {
    try {
      const biz = await withTenantDb(tRes.rows[0].db_schema_name, null, async (c) => {
        const r = await c.query(`SELECT business_name, logo_url FROM settings WHERE key = 'general' LIMIT 1`);
        return r.rows[0] || null;
      });
      if (biz?.business_name) titleName = biz.business_name;
      if (biz?.logo_url) logoUrl = biz.logo_url;
    } catch {
      // fallback
    }
  }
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
  const { tenant, staff, activePlugins } = await requireTenantStaff(slug);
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
  
  const [planRes, tenantData] = await Promise.all([
    pool.query(
      `SELECT COALESCE(sp.max_stores, 1)::int AS max_stores
       FROM platform.subscription_plans sp
       WHERE sp.id = $1
       LIMIT 1`,
      [tenant.plan_id]
    ),
    withTenantDb(tenant.db_schema_name, null, async (client) => {
      const [sRes, storesCountRes, treasuryRes] = await Promise.all([
        client.query(`
          SELECT business_name, logo_url, primary_color, secondary_color, accent_color, value
          FROM settings 
          WHERE key = 'general' 
          LIMIT 1
        `),
        client.query(`SELECT COUNT(*)::int AS cnt FROM stores WHERE is_active = true`),
        client.query(
          `SELECT (EXISTS (SELECT 1 FROM cxp_payment_accounts WHERE is_active = true)
                   OR EXISTS (SELECT 1 FROM treasury_internal_transfers)) AS has_treasury`
        ),
      ]);
      return {
        settings: sRes.rows[0] ?? null,
        activeStoresCount: Number(storesCountRes.rows[0]?.cnt || 0),
        hasTreasury: Boolean(treasuryRes.rows[0]?.has_treasury),
      };
    }),
  ]);

  const settings = tenantData.settings;
  const maxStores = Number(planRes.rows[0]?.max_stores ?? 1);
  const storeName = settings?.business_name || tenant.name;
  const logoUrl = settings?.logo_url || null;
  const primaryColor = settings?.primary_color || TENANT_DEFAULTS.PRIMARY_COLOR;
  const tablesEnabled = settings?.value?.features?.tables_enabled !== false;
  const canManageStores = maxStores > 1;
  const canManageTransfers = tenantData.activeStoresCount >= 2;
  const canManageTreasury =
    canManageTransfers ||
    tenantData.hasTreasury ||
    activePlugins.includes('payables_cxp') ||
    activePlugins.includes('payroll_hr');
  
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
        
        {/* Navegación Reactiva con Secciones estructuradas (Opción A) */}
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
              <span>Ver vitrina digital ↗</span>
            </Link>
          )}
          <LogoutButton slug={slug} className="w-full text-xs" />
        </div>
      </aside>
      
      {/* Contenido Principal */}
      <div className="flex-1 md:ml-64 flex flex-col min-h-screen min-w-0 print:ml-0 print:min-h-0 print:block">
        {/* Header superior */}
        <header
          className="h-16 border-b border-stone-200/80 dark:border-zinc-800/80 bg-white/90 dark:bg-[#141416]/90 backdrop-blur-md px-4 md:px-8 flex items-center justify-between gap-4 sticky top-0 z-10 print:hidden"
          style={{ borderTop: `3px solid ${primaryColor}` }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {logoUrl && (
              <Link href={`/t/${slug}/admin`} className="h-7 max-w-[100px] flex items-center shrink-0 md:hidden hover:opacity-80 transition-opacity">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={logoUrl} alt={storeName} className="max-h-7 max-w-full object-contain" />
              </Link>
            )}
            <span className="px-2 py-0.5 rounded text-[11px] uppercase tracking-wider bg-stone-100 dark:bg-zinc-800 border border-stone-300 dark:border-zinc-700 text-stone-900 dark:text-zinc-100 font-mono font-extrabold truncate">
              {storeName}
            </span>
            <span className="text-stone-400 dark:text-zinc-600 hidden sm:inline">/</span>
            <span className="text-xs text-stone-800 dark:text-zinc-200 font-bold hidden sm:inline truncate">
              Panel Administrativo
            </span>
          </div>

          {/* Notificaciones Realtime + Alertas de Stock + Controles Desktop y Móvil */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <LowStockNotification slug={slug} />

            {hasPermission(staff.role, 'orders', staff.custom_permissions) && (
              <NewOrderNotification slug={slug} />
            )}

            <div className="hidden md:flex items-center gap-3">
              <ThemeToggle />
            </div>

            <AdminMobileNav 
              slug={slug} 
              storeName={storeName} 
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

        {/* Área de trabajo */}
        <main className="flex-1 p-4 sm:p-5 md:p-8 max-w-7xl w-full mx-auto min-w-0 overflow-x-hidden print:p-0 print:m-0 print:max-w-none print:overflow-visible">
          {children}
        </main>
      </div>
    </div>
    </AdminNavBadgesProvider>
  );
}
