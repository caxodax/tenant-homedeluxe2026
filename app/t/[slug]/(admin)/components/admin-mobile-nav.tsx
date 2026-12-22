'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ChevronDown,
  X,
  Store,
  Monitor,
  ExternalLink,
  ChevronRight,
  Search,
  Volume2,
  VolumeX,
  Clock,
} from 'lucide-react';
import { ThemeToggle } from '@/components/theme-toggle';
import { LogoutButton } from '@/components/auth/logout-button';
import { cn } from '@/lib/utils';
import { hasPermission } from '@/lib/auth/rbac';
import { IconBadge } from '@/components/ui/icon-badge';
import { ModalPortal } from '@/components/ui/modal-portal';
import {
  ADMIN_SOUND_MUTED_EVENT,
  ADMIN_SOUND_MUTED_STORAGE_KEY,
  filterNavItems,
  isNavItemActive,
  OPEN_ADMIN_DRAWER_EVENT,
  OPEN_COMMAND_PALETTE_EVENT,
} from '@/lib/admin/admin-shell-logic';
import {
  getNavBadgeMeta,
  getVisibleNavSections,
  useAdminNavBadges,
} from './admin-nav-shared';

interface AdminMobileNavProps {
  slug: string;
  storeName: string;
  staffName?: string;
  role: string;
  logoUrl?: string | null;
  storefrontEnabled?: boolean;
  activePlugins?: string[];
  hiddenModules?: string[];
  customPermissions?: string[] | null;
  tablesEnabled?: boolean;
  canManageStores?: boolean;
  canManageTransfers?: boolean;
  canManageTreasury?: boolean;
}

const MOBILE_COLLAPSED_STORAGE_KEY = 'marketos_admin_mobile_nav_collapsed';
const RECENT_NAV_STORAGE_PREFIX = 'marketos_admin_recent_nav:';

export function AdminMobileNav({
  slug,
  storeName,
  staffName,
  role,
  logoUrl,
  storefrontEnabled = true,
  activePlugins,
  hiddenModules = [],
  customPermissions,
  tablesEnabled = true,
  canManageStores = false,
  canManageTransfers = false,
  canManageTreasury = false,
}: AdminMobileNavProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [soundMuted, setSoundMuted] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [recentHrefs, setRecentHrefs] = useState<string[]>([]);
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
  const filteredSections = sections
    .map((sec) => ({ ...sec, items: filterNavItems(sec.items, searchQuery) }))
    .filter((sec) => sec.items.length > 0);

  const pathname = usePathname() || '';
  const basePath = `/t/${slug}/admin`;
  const canHearOrders = hasPermission(role, 'orders', customPermissions);

  const activeRouteHref =
    visibleItems.find((item) =>
      isNavItemActive(pathname, basePath, item.href, allVisibleHrefs)
    )?.href ?? null;

  const recentItems = recentHrefs
    .map((href) => visibleItems.find((i) => i.href === href))
    .filter((i): i is (typeof visibleItems)[number] => Boolean(i));

  useEffect(() => {
    const syncPrefs = () => {
      try {
        setSoundMuted(window.localStorage.getItem(ADMIN_SOUND_MUTED_STORAGE_KEY) === '1');
        const rawCollapsed = window.localStorage.getItem(MOBILE_COLLAPSED_STORAGE_KEY);
        if (rawCollapsed) {
          const parsed = JSON.parse(rawCollapsed) as Record<string, boolean>;
          if (parsed && typeof parsed === 'object') {
            setCollapsedSections(parsed);
          }
        }
        const rawRecent = window.localStorage.getItem(`${RECENT_NAV_STORAGE_PREFIX}${slug}`);
        if (rawRecent) {
          const parsedRecent = JSON.parse(rawRecent) as unknown;
          if (Array.isArray(parsedRecent)) {
            setRecentHrefs(parsedRecent.filter((x): x is string => typeof x === 'string').slice(0, 4));
          }
        }
      } catch {
        // ignore storage errors
      }
    };
    const syncMuteOnly = () => {
      try {
        setSoundMuted(window.localStorage.getItem(ADMIN_SOUND_MUTED_STORAGE_KEY) === '1');
      } catch {
        // ignore storage errors
      }
    };
    const timer = setTimeout(syncPrefs, 0);
    const openDrawer = () => {
      setSearchQuery('');
      setIsOpen(true);
    };
    window.addEventListener(OPEN_ADMIN_DRAWER_EVENT, openDrawer);
    window.addEventListener(ADMIN_SOUND_MUTED_EVENT, syncMuteOnly);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(OPEN_ADMIN_DRAWER_EVENT, openDrawer);
      window.removeEventListener(ADMIN_SOUND_MUTED_EVENT, syncMuteOnly);
    };
  }, [slug]);

  useEffect(() => {
    if (!slug || activeRouteHref === null) return;
    const key = `${RECENT_NAV_STORAGE_PREFIX}${slug}`;
    const timer = setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(key);
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        const prev = Array.isArray(parsed)
          ? parsed.filter((x): x is string => typeof x === 'string')
          : [];
        const next = [activeRouteHref, ...prev.filter((x) => x !== activeRouteHref)].slice(0, 4);
        window.localStorage.setItem(key, JSON.stringify(next));
        setRecentHrefs(next);
      } catch {
        // ignore storage errors
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [slug, activeRouteHref]);

  function toggleSection(title: string) {
    setCollapsedSections((prev) => {
      const next = { ...prev, [title]: !prev[title] };
      try {
        window.localStorage.setItem(MOBILE_COLLAPSED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  function toggleSoundMute() {
    const next = !soundMuted;
    setSoundMuted(next);
    try {
      window.localStorage.setItem(ADMIN_SOUND_MUTED_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent(ADMIN_SOUND_MUTED_EVENT));
  }

  return (
    <div className="md:hidden flex items-center">
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT))}
        className="min-w-11 min-h-11 w-11 h-11 rounded-xl bg-stone-100 dark:bg-zinc-800 text-stone-700 dark:text-zinc-200 hover:text-stone-950 dark:hover:text-white transition cursor-pointer border border-stone-200/80 dark:border-zinc-700/80 flex items-center justify-center"
        aria-label="Buscar módulo rápido"
        title="Buscar módulo rápido"
      >
        <Search className="w-5 h-5" />
      </button>

      <ModalPortal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        mobileSheet={false}
        ariaLabel="Menú de navegación"
        backdropClassName="bg-stone-950/60 backdrop-blur-xs"
        containerClassName="justify-end p-0 sm:p-0 md:p-0 overflow-hidden"
      >
        {/* Drawer Lateral Deslizante */}
        <div className="relative ml-auto w-full max-w-xs sm:max-w-sm h-dvh bg-white dark:bg-[#141416] border-l border-stone-200 dark:border-zinc-800 flex flex-col shadow-2xl z-10 animate-in slide-in-from-right duration-200">
          {/* Header del Drawer */}
          <div
            className="p-4 pt-[calc(1rem+env(safe-area-inset-top))] border-b border-stone-200/80 dark:border-zinc-800/80 space-y-3"
            style={{ borderTop: '3px solid var(--tenant-primary)' }}
          >
            <div className="flex items-center justify-between gap-3">
              <Link href={`/t/${slug}/admin`} onClick={() => setIsOpen(false)} className="flex items-center gap-2.5 min-w-0 group">
                {logoUrl ? (
                  <div className="h-9 max-w-[120px] flex items-center shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={logoUrl} alt={storeName} className="max-h-9 max-w-full object-contain group-hover:opacity-80 transition-opacity" />
                  </div>
                ) : (
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200/50 flex items-center justify-center shrink-0 group-hover:bg-emerald-100 dark:group-hover:bg-emerald-950/60 transition-colors">
                    <Store className="w-4 h-4" />
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="font-extrabold text-sm text-stone-950 dark:text-white truncate group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors">
                    {storeName}
                  </h2>
                  {staffName && (
                    <p className="text-[11px] text-stone-500 dark:text-zinc-400 font-medium truncate mt-0.5">
                      {staffName}
                    </p>
                  )}
                </div>
              </Link>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="min-w-11 min-h-11 -mr-1.5 flex items-center justify-center rounded-xl text-stone-500 hover:text-stone-900 dark:text-zinc-400 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-zinc-800 transition cursor-pointer shrink-0"
                aria-label="Cerrar menú"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar módulo..."
                aria-label="Buscar módulo en menú móvil"
                className="w-full min-h-11 pl-9 pr-3 py-2 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 text-base sm:text-xs text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              />
            </div>
          </div>

          {/* Lista de Navegación por Secciones */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {!searchQuery.trim() && recentItems.length > 0 && (
              <div className="space-y-1 pb-2 border-b border-stone-200/70 dark:border-zinc-800/70">
                <div className="flex items-center gap-1.5 px-2 py-1 text-[10px] font-extrabold uppercase tracking-wider text-stone-600 dark:text-zinc-400">
                  <Clock className="w-3 h-3" />
                  <span>Visitados recientemente</span>
                </div>
                <div className="space-y-0.5">
                  {recentItems.map((item) => {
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
                        key={`recent-${item.label}`}
                        href={itemPath}
                        onClick={() => setIsOpen(false)}
                        className={cn(
                          'group flex items-center justify-between gap-2.5 min-h-11 px-3 py-2 rounded-xl text-xs font-semibold transition-all',
                          isActive
                            ? 'bg-stone-200/80 dark:bg-zinc-800 text-stone-950 dark:text-white font-bold shadow-xs'
                            : 'text-stone-700 dark:text-zinc-300 hover:bg-stone-100 dark:hover:bg-zinc-800/60'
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
                              'w-3.5 h-3.5 transition-transform shrink-0',
                              isActive
                                ? 'text-stone-900 dark:text-white opacity-100 translate-x-0.5'
                                : 'text-stone-400 dark:text-zinc-600 opacity-50 group-hover:opacity-100'
                            )}
                          />
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}

            {filteredSections.length === 0 ? (
              <p className="text-xs text-center text-stone-500 dark:text-zinc-400 py-8">
                Sin coincidencias para &ldquo;{searchQuery}&rdquo;
              </p>
            ) : (
              filteredSections.map((section) => {
<<<<<<< ours
                const hasActiveChild = section.items.some((item) =>
                  isNavItemActive(pathname, basePath, item.href, allVisibleHrefs)
                );
                const isExpanded =
                  Boolean(searchQuery.trim()) ||
                  hasActiveChild ||
=======
                const isExpanded =
                  Boolean(searchQuery.trim()) ||
>>>>>>> theirs
                  !collapsedSections[section.title];

                return (
                  <div key={section.title} className="space-y-1">
                    <button
                      type="button"
                      onClick={() => toggleSection(section.title)}
                      aria-expanded={isExpanded}
                      className="w-full min-h-11 flex items-center justify-between px-2 rounded-xl text-[10px] font-extrabold uppercase tracking-wider text-stone-700 dark:text-zinc-300 hover:bg-stone-100/70 dark:hover:bg-zinc-800/40 transition cursor-pointer"
                    >
                      <span>{section.title}</span>
                      <ChevronDown
                        className={cn(
                          'w-4 h-4 text-stone-400 transition-transform duration-150',
                          !isExpanded && '-rotate-90'
                        )}
                      />
                    </button>
                    {isExpanded && (
                      <div className="space-y-0.5 pt-0.5">
                        {section.items.map((item) => {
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
                              onClick={() => setIsOpen(false)}
                              className={cn(
                                'group flex items-center justify-between gap-2.5 min-h-11 px-3 py-2 rounded-xl text-xs font-semibold transition-all',
                                isActive
                                  ? 'bg-stone-200/80 dark:bg-zinc-800 text-stone-950 dark:text-white font-bold shadow-xs'
                                  : 'text-stone-700 dark:text-zinc-300 hover:bg-stone-100 dark:hover:bg-zinc-800/60'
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
                                    'w-3.5 h-3.5 transition-transform shrink-0',
                                    isActive
                                      ? 'text-stone-900 dark:text-white opacity-100 translate-x-0.5'
                                      : 'text-stone-400 dark:text-zinc-600 opacity-50 group-hover:opacity-100'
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
              })
            )}
          </div>

          {/* Preferencias (Tema + Sonido) y Footer compacto en 2 filas */}
          <div className="p-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] border-t border-stone-200/80 dark:border-zinc-800/80 space-y-2 bg-stone-50/50 dark:bg-zinc-900/30">
            <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-xl bg-white dark:bg-zinc-900 border border-stone-200/80 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-stone-600 dark:text-zinc-400">
                  Tema:
                </span>
                <ThemeToggle />
              </div>

              {canHearOrders && (
                <button
                  type="button"
                  onClick={toggleSoundMute}
                  className="inline-flex items-center justify-center gap-1.5 min-h-11 px-3 py-1 rounded-lg bg-stone-100 dark:bg-zinc-800 text-[11px] font-bold text-stone-700 dark:text-zinc-200 cursor-pointer"
                >
                  {soundMuted ? (
                    <>
                      <VolumeX className="w-3.5 h-3.5 text-rose-500" />
                      <span>Silenciado</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Alertas ON</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {!hiddenModules.includes('pos') && hasPermission(role, 'pos', customPermissions) && (
                <Link
                  href={`/t/${slug}/pos`}
                  onClick={() => setIsOpen(false)}
                  className="flex items-center justify-center gap-1.5 w-full min-h-11 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs transition"
                >
                  <Monitor className="w-4 h-4 shrink-0" />
                  <span>Abrir Caja</span>
                </Link>
              )}
              {storefrontEnabled && (
                <Link
                  href={`/t/${slug}`}
                  target="_blank"
                  onClick={() => setIsOpen(false)}
                  className="flex items-center justify-center gap-1.5 w-full min-h-11 px-3 rounded-xl bg-stone-100 hover:bg-stone-200 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 text-stone-800 dark:text-zinc-200 font-bold text-xs border border-stone-200 dark:border-zinc-700 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-stone-600 dark:text-zinc-400 shrink-0" />
<<<<<<< ours
                  <span>Vitrina ↗</span>
=======
                  <span>Catálogo ↗</span>
>>>>>>> theirs
                </Link>
              )}
              <LogoutButton
                slug={slug}
                onLoggedOut={() => setIsOpen(false)}
                className="col-span-2 justify-center border border-rose-500/20 w-full min-h-11"
              />
            </div>
          </div>
        </div>
      </ModalPortal>
    </div>
  );
}
