'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IconBadge } from '@/components/ui/icon-badge';
import { getVisibleNavSections, useAdminNavBadges } from './admin-nav-shared';

export function SidebarNav({ 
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
  const cleanPath =
    pathname.endsWith('/') && pathname.length > 1 ? pathname.slice(0, -1) : pathname;
  const basePath = `/t/${slug}/admin`;
  const { pendingOrders, lowStockCount, kdsCount, deliveryCount, isFoodServiceActive, isDeliveryActive } =
    useAdminNavBadges();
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

  return (
    <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
      {sections.map((section) => {
        const visibleItems = section.items;

        return (
          <div key={section.title} className="space-y-1">
            <h3 className="px-3 text-[10px] font-extrabold uppercase tracking-wider text-stone-700 dark:text-zinc-300">
              {section.title}
            </h3>
            <div className="space-y-0.5 pt-1">
              {visibleItems.map((item) => {
                const itemPath = `${basePath}${item.href}`;
                const isActive =
                  item.href === '' ? cleanPath === basePath : cleanPath.startsWith(itemPath);
                const Icon = item.icon;

                // Segregación estricta de badges por proceso y ruta
                const showPendingOrdersBadge = item.href === '/orders' && pendingOrders > 0;
                const showLowStockBadge = item.href === '/inventory' && lowStockCount > 0;
                const showKdsBadge = item.href === '/kds' && isFoodServiceActive && kdsCount > 0;
                const showDeliveryBadge = item.href === '/delivery' && isDeliveryActive && deliveryCount > 0;

                return (
                  <Link
                    key={item.label}
                    href={itemPath}
                    className={cn(
                      'group flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition-all duration-150',
                      isActive
                        ? 'bg-stone-200/80 dark:bg-zinc-800/90 text-stone-950 dark:text-white font-bold shadow-xs'
                        : 'text-stone-700 dark:text-zinc-300 hover:text-stone-950 dark:hover:text-white hover:bg-stone-100/80 dark:hover:bg-zinc-800/40'
                    )}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <IconBadge
                        color={isActive ? item.badgeColor : 'stone'}
                        size="sm"
                        className={cn(
                          'transition-colors',
                          isActive ? 'scale-105' : 'opacity-80 group-hover:opacity-100'
                        )}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </IconBadge>
                      <span className="truncate">{item.label}</span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {showPendingOrdersBadge && (
                        <span 
                          title={`${pendingOrders} pedidos pendientes de verificación`}
                          className="inline-flex items-center justify-center min-w-[1.25rem] h-4.5 px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-black leading-none"
                        >
                          {pendingOrders > 99 ? '99+' : pendingOrders}
                        </span>
                      )}
                      {showLowStockBadge && (
                        <span 
                          title={`${lowStockCount} productos con stock crítico`}
                          className="inline-flex items-center justify-center min-w-[1.25rem] h-4.5 px-1.5 rounded-full bg-amber-500 text-white text-[10px] font-black leading-none shadow-xs"
                        >
                          {lowStockCount > 99 ? '99+' : lowStockCount}
                        </span>
                      )}
                      {showKdsBadge && (
                        <span 
                          title={`${kdsCount} comandas en cocina`}
                          className="inline-flex items-center justify-center min-w-[1.25rem] h-4.5 px-1.5 rounded-full bg-amber-500 text-white text-[10px] font-black leading-none shadow-xs"
                        >
                          {kdsCount > 99 ? '99+' : kdsCount}
                        </span>
                      )}
                      {showDeliveryBadge && (
                        <span 
                          title={`${deliveryCount} envíos pendientes de asignación`}
                          className="inline-flex items-center justify-center min-w-[1.25rem] h-4.5 px-1.5 rounded-full bg-emerald-600 text-white text-[10px] font-black leading-none shadow-xs"
                        >
                          {deliveryCount > 99 ? '99+' : deliveryCount}
                        </span>
                      )}
                      <ChevronRight
                        className={cn(
                          'w-3.5 h-3.5 transition-transform',
                          isActive
                            ? 'text-stone-900 dark:text-white opacity-100 translate-x-0.5'
                            : 'text-stone-400 dark:text-zinc-600 opacity-0 group-hover:opacity-100'
                        )}
                      />
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        );
      })}
    </nav>
  );
}
