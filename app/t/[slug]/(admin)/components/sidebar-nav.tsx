'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IconBadge } from '@/components/ui/icon-badge';
import {
  isNavItemActive,
  OPEN_COMMAND_PALETTE_EVENT,
} from '@/lib/admin/admin-shell-logic';
import {
  getNavBadgeMeta,
  getVisibleNavSections,
  useAdminNavBadges,
} from './admin-nav-shared';

const COLLAPSED_STORAGE_KEY = 'marketos_admin_nav_collapsed';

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
  const basePath = `/t/${slug}/admin`;
  const badges = useAdminNavBadges();
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(COLLAPSED_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, boolean>;
          if (parsed && typeof parsed === 'object') {
            setCollapsedSections(parsed);
          }
        }
      } catch {
        // ignore storage errors
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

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
  const allVisibleHrefs = sections.flatMap((s) => s.items.map((i) => i.href));

  function toggleSection(title: string) {
    setCollapsedSections((prev) => {
      const next = { ...prev, [title]: !prev[title] };
      try {
        window.localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  return (
    <nav className="flex-1 px-3 py-3 space-y-3 overflow-y-auto">
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT))}
        aria-label="Buscar módulo (Cmd+K)"
        className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-stone-200/90 dark:border-zinc-800 bg-stone-50/80 dark:bg-zinc-900/50 hover:bg-stone-100 dark:hover:bg-zinc-800/80 text-xs font-semibold text-stone-500 dark:text-zinc-400 transition cursor-pointer"
      >
        <span className="flex items-center gap-2 min-w-0">
          <Search className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Buscar módulo...</span>
        </span>
        <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 font-mono text-[10px] shrink-0">
          ⌘K
        </kbd>
      </button>

      <div className="space-y-4">
        {sections.map((section) => {
          const visibleItems = section.items;
<<<<<<< ours
          const hasActiveChild = visibleItems.some((item) =>
            isNavItemActive(pathname, basePath, item.href, allVisibleHrefs)
          );
          const isExpanded = !collapsedSections[section.title] || hasActiveChild;
=======
          const isExpanded = !collapsedSections[section.title];
>>>>>>> theirs

          return (
            <div key={section.title} className="space-y-1">
              <button
                type="button"
                onClick={() => toggleSection(section.title)}
                aria-expanded={isExpanded}
                className="w-full flex items-center justify-between px-3 py-1 rounded-lg text-[10px] font-extrabold uppercase tracking-wider text-stone-700 dark:text-zinc-300 hover:bg-stone-100/70 dark:hover:bg-zinc-800/40 transition cursor-pointer"
              >
                <span>{section.title}</span>
                <ChevronDown
                  className={cn(
                    'w-3 h-3 text-stone-400 transition-transform duration-150',
                    !isExpanded && '-rotate-90'
                  )}
                />
              </button>

              {isExpanded && (
                <div className="space-y-0.5 pt-0.5">
                  {visibleItems.map((item) => {
                    const itemPath = `${basePath}${item.href}`;
                    const isActive = isNavItemActive(
                      pathname,
                      basePath,
                      item.href,
                      allVisibleHrefs
                    );
                    const Icon = item.icon;
                    const badge = getNavBadgeMeta(item.href, badges);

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
                          {badge && (
                            <span
                              title={badge.title}
                              className={cn(
                                'inline-flex items-center justify-center min-w-[1.25rem] h-4.5 px-1.5 rounded-full text-white text-[10px] font-black leading-none shadow-xs',
                                badge.colorClass
                              )}
                            >
                              {badge.count > 99 ? '99+' : badge.count}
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
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
}
