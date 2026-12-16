'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutGrid } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  getMobileBottomNavItems,
  isNavItemActive,
  OPEN_ADMIN_DRAWER_EVENT,
} from '@/lib/admin/admin-shell-logic';
import {
  getNavBadgeMeta,
  getVisibleNavSections,
  useAdminNavBadges,
} from './admin-nav-shared';

export function AdminBottomNav({
  slug,
  role = 'OWNER',
  activePlugins,
  hiddenModules,
  customPermissions,
  tablesEnabled = true,
  canManageStores = false,
  canManageTransfers = false,
  canManageTreasury = false,
}: {
  slug: string;
  role?: string;
  activePlugins?: string[];
  hiddenModules?: string[];
  customPermissions?: string[] | null;
  tablesEnabled?: boolean;
  canManageStores?: boolean;
  canManageTransfers?: boolean;
  canManageTreasury?: boolean;
}) {
  const pathname = usePathname() || '';
  const basePath = `/t/${slug}/admin`;
  const badges = useAdminNavBadges();

  const sections = getVisibleNavSections({
    role,
    customPermissions,
    activePlugins,
    hiddenModules,
    tablesEnabled,
    canManageStores,
    canManageTransfers,
    canManageTreasury,
  });

  const visibleItems = sections.flatMap((s) => s.items);
  const allVisibleHrefs = visibleItems.map((i) => i.href);
  const bottomItems = getMobileBottomNavItems(visibleItems, { role, activePlugins });
  const bottomHrefSet = new Set(bottomItems.map((i) => i.href));
  const hiddenBadgeCount = visibleItems.reduce((sum, item) => {
    if (bottomHrefSet.has(item.href)) return sum;
    const meta = getNavBadgeMeta(item.href, badges);
    return sum + (meta ? meta.count : 0);
  }, 0);

  const isAnyPrimaryActive = bottomItems.some((item) =>
    isNavItemActive(pathname, basePath, item.href, allVisibleHrefs)
  );
  const isMoreActive = Boolean(pathname) && !isAnyPrimaryActive;

  return (
    <nav
      aria-label="Navegación inferior"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-[#141416]/95 backdrop-blur-md border-t border-stone-200/80 dark:border-zinc-800/80 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_-6px_rgba(0,0,0,0.08)] print:hidden"
    >
      <div className="grid grid-flow-col auto-cols-fr items-stretch px-1.5">
        {bottomItems.map((item) => {
          const itemPath = item.href === '/pos' ? `/t/${slug}/pos` : `${basePath}${item.href}`;
          const isActive = isNavItemActive(pathname, basePath, item.href, allVisibleHrefs);
          const Icon = item.icon;
          const badge = getNavBadgeMeta(item.href, badges);

          return (
            <Link
              key={item.href || 'dashboard'}
              href={itemPath}
              className={cn(
                'relative flex flex-col items-center justify-center gap-0.5 min-h-[56px] px-1 py-1.5 rounded-xl transition-colors',
                isActive
                  ? 'text-emerald-700 dark:text-emerald-400 font-extrabold'
                  : 'text-stone-600 dark:text-zinc-400 hover:text-stone-950 dark:hover:text-zinc-100 font-semibold'
              )}
            >
              <span
                className={cn(
                  'relative flex items-center justify-center w-8 h-6 rounded-lg transition-colors',
                  isActive && 'bg-emerald-500/12 dark:bg-emerald-500/15'
                )}
              >
                <Icon className="w-4 h-4" />
                {badge && (
                  <span
                    className={cn(
                      'absolute -top-1 -right-2 inline-flex items-center justify-center min-w-[1rem] h-4 px-1 rounded-full text-white text-[9px] font-black leading-none shadow-xs',
                      badge.colorClass
                    )}
                  >
                    {badge.count > 99 ? '99+' : badge.count}
                  </span>
                )}
              </span>
              <span className="text-[10px] leading-tight truncate max-w-full">
                {item.shortLabel}
              </span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={() => {
            window.dispatchEvent(new CustomEvent(OPEN_ADMIN_DRAWER_EVENT));
          }}
          aria-label="Más módulos del panel"
          aria-current={isMoreActive ? 'page' : undefined}
          className={cn(
            'flex flex-col items-center justify-center gap-0.5 min-h-[56px] px-1 py-1.5 rounded-xl transition-colors cursor-pointer',
            isMoreActive
              ? 'text-emerald-700 dark:text-emerald-400 font-extrabold'
              : 'text-stone-600 dark:text-zinc-400 hover:text-stone-950 dark:hover:text-zinc-100 font-semibold'
          )}
        >
          <span
            className={cn(
              'relative flex items-center justify-center w-8 h-6 rounded-lg transition-colors',
              isMoreActive && 'bg-emerald-500/12 dark:bg-emerald-500/15'
            )}
          >
            <LayoutGrid className="w-4 h-4" />
            {hiddenBadgeCount > 0 && (
              <span
                aria-label={`${hiddenBadgeCount} alertas pendientes en otros módulos`}
                className="absolute -top-1 -right-2 inline-flex items-center justify-center min-w-[1rem] h-4 px-1 rounded-full bg-amber-500 text-white text-[9px] font-black leading-none shadow-xs"
              >
                {hiddenBadgeCount > 99 ? '99+' : hiddenBadgeCount}
              </span>
            )}
          </span>
          <span className="text-[10px] leading-tight">Más</span>
        </button>
      </div>
    </nav>
  );
}
