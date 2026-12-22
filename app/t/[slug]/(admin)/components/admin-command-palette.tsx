'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ExternalLink, Monitor, Search, ArrowRight, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { hasPermission } from '@/lib/auth/rbac';
import { ModalPortal } from '@/components/ui/modal-portal';
import { IconBadge, type IconBadgeColor } from '@/components/ui/icon-badge';
import {
  filterNavItems,
  OPEN_COMMAND_PALETTE_EVENT,
  type NavRouteMeta,
} from '@/lib/admin/admin-shell-logic';
import { getVisibleNavSections } from './admin-nav-shared';

interface PaletteAction extends NavRouteMeta {
  id: string;
  section: string;
  icon: typeof Monitor;
  badgeColor: IconBadgeColor;
  external?: boolean;
  fullPath: string;
}

export function AdminCommandPalette({
  slug,
  role = 'OWNER',
  storefrontEnabled = true,
  activePlugins,
  hiddenModules = [],
  customPermissions,
  tablesEnabled = true,
  canManageStores = false,
  canManageTransfers = false,
  canManageTreasury = false,
}: {
  slug: string;
  role?: string;
  storefrontEnabled?: boolean;
  activePlugins?: string[];
  hiddenModules?: string[];
  customPermissions?: string[] | null;
  tablesEnabled?: boolean;
  canManageStores?: boolean;
  canManageTransfers?: boolean;
  canManageTreasury?: boolean;
}) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const basePath = `/t/${slug}/admin`;

  const allActions = useMemo<PaletteAction[]>(() => {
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

    const items: PaletteAction[] = sections.flatMap((section) =>
      section.items.map((item) => ({
        id: `nav:${item.href || 'dashboard'}`,
        label: item.label,
        href: item.href,
        section: section.title,
        icon: item.icon,
        badgeColor: item.badgeColor,
        fullPath: `${basePath}${item.href}`,
      }))
    );

    if (!hiddenModules.includes('pos') && hasPermission(role, 'pos', customPermissions)) {
      items.push({
        id: 'quick:pos',
        label: 'Abrir Caja (Terminal POS)',
        href: '/pos',
        keywords: ['pos', 'caja', 'cobrar', 'mostrador', 'turno'],
        section: 'ACCIONES RÁPIDAS',
        icon: Monitor,
        badgeColor: 'emerald',
        fullPath: `/t/${slug}/pos`,
      });
    }

    if (storefrontEnabled) {
      items.push({
        id: 'quick:storefront',
<<<<<<< ours
        label: 'Ver Vitrina Digital Pública',
=======
        label: 'Ver Catálogo Digital Público',
>>>>>>> theirs
        href: '/storefront',
        keywords: ['vitrina', 'tienda', 'catalogo', 'web', 'publica'],
        section: 'ACCIONES RÁPIDAS',
        icon: ExternalLink,
        badgeColor: 'stone',
        external: true,
        fullPath: `/t/${slug}`,
      });
    }

    return items;
  }, [
    role,
    customPermissions,
    activePlugins,
    hiddenModules,
    tablesEnabled,
    canManageStores,
    canManageTransfers,
    canManageTreasury,
    storefrontEnabled,
    slug,
    basePath,
  ]);

  const filtered = useMemo(() => filterNavItems(allActions, query), [allActions, query]);

  const closePalette = useCallback(() => {
    setIsOpen(false);
  }, []);

  const navigateAction = useCallback(
    (action: PaletteAction | undefined) => {
      if (!action) return;
      setIsOpen(false);
      if (action.external) {
        window.open(action.fullPath, '_blank', 'noopener,noreferrer');
      } else {
        router.push(action.fullPath);
      }
    },
    [router]
  );

  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen((prev) => {
          const next = !prev;
          if (next) {
            setQuery('');
            setActiveIndex(0);
          }
          return next;
        });
      }
    };

    const handleOpenEvent = () => {
      setQuery('');
      setActiveIndex(0);
      setIsOpen(true);
    };

    window.addEventListener('keydown', handleGlobalKey);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, handleOpenEvent);
    return () => {
      window.removeEventListener('keydown', handleGlobalKey);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, handleOpenEvent);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(() => inputRef.current?.focus(), 15);
    return () => clearTimeout(t);
  }, [isOpen]);

  const safeActiveIndex = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : 0;

  return (
    <ModalPortal
      isOpen={isOpen}
      onClose={closePalette}
      mobileSheet={false}
      ariaLabel="Buscador rápido de módulos"
      backdropClassName="bg-stone-950/60 backdrop-blur-xs"
      containerClassName="p-3 sm:p-6 pt-[calc(2.5rem+env(safe-area-inset-top))]"
    >
      <div className="w-full max-w-lg my-0 sm:my-auto rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-stone-200/80 dark:border-zinc-800">
          <Search className="w-4 h-4 text-stone-400 shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (filtered.length > 0) {
                  setActiveIndex((prev) => (prev + 1) % filtered.length);
                }
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (filtered.length > 0) {
                  setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
                }
              } else if (e.key === 'Enter') {
                e.preventDefault();
                navigateAction(filtered[safeActiveIndex]);
              }
            }}
            placeholder="Ir a un módulo... (ej. Pedidos, Caja, Lotes)"
            aria-label="Buscar módulo o acción"
            className="flex-1 min-h-11 sm:min-h-0 bg-transparent text-base sm:text-sm text-stone-950 dark:text-white placeholder:text-stone-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={closePalette}
            aria-label="Cerrar buscador rápido"
            className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg text-stone-400 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-zinc-800 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[60dvh] overflow-y-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-stone-500 dark:text-zinc-400">
              No se encontraron módulos para &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filtered.map((action, idx) => {
              const Icon = action.icon;
              const isSelected = idx === safeActiveIndex;
              return (
                <button
                  key={action.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => navigateAction(action)}
                  className={cn(
                    'w-full min-h-11 flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer',
                    isSelected
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-stone-950 dark:text-white'
                      : 'text-stone-700 dark:text-zinc-300 hover:bg-stone-100 dark:hover:bg-zinc-800/60'
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <IconBadge color={isSelected ? action.badgeColor : 'stone'} size="sm">
                      <Icon className="w-3.5 h-3.5" />
                    </IconBadge>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{action.label}</p>
                      <p className="text-[10px] text-stone-500 dark:text-zinc-400 uppercase tracking-wider truncate">
                        {action.section}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className={cn('w-3.5 h-3.5 shrink-0', isSelected ? 'text-emerald-600' : 'opacity-30')} />
                </button>
              );
            })
          )}
        </div>

        <div className="hidden sm:flex items-center justify-between px-4 py-2 border-t border-stone-100 dark:border-zinc-800 bg-stone-50/70 dark:bg-zinc-900/40 text-[11px] text-stone-500 dark:text-zinc-400">
          <span>↑↓ Navegar · ↵ Abrir módulo</span>
          <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 font-mono text-[10px]">
            ESC
          </kbd>
        </div>
      </div>
    </ModalPortal>
  );
}
