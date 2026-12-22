'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft, Search } from 'lucide-react';
import {
  OPEN_COMMAND_PALETTE_EVENT,
  resolveAdminHeaderMeta,
} from '@/lib/admin/admin-shell-logic';
import { getVisibleNavSections } from './admin-nav-shared';

export function AdminHeaderTitle({
  slug,
  storeName,
  logoUrl,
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
  storeName: string;
  logoUrl?: string | null;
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
  const visibleItems = getVisibleNavSections({
    role,
    customPermissions,
    activePlugins,
    hiddenModules,
    tablesEnabled,
    canManageStores,
    canManageTransfers,
    canManageTreasury,
  }).flatMap((s) => s.items);

  const { title, parentHref } = resolveAdminHeaderMeta(pathname, basePath, visibleItems);
  const parentItem =
    parentHref && parentHref !== basePath
      ? visibleItems.find((item) => item.href !== '' && `${basePath}${item.href}` === parentHref)
      : undefined;

  return (
    <div className="flex items-center gap-2 min-w-0 flex-1">
      {/* Móvil: botón atrás en subrutas o logo compacto + título de sección actual */}
      <div className="flex md:hidden items-center gap-2 min-w-0">
        {parentHref ? (
          <Link
            href={parentHref}
            aria-label="Volver a la sección anterior"
            className="inline-flex items-center justify-center min-w-11 min-h-11 w-11 h-11 rounded-xl bg-stone-100 dark:bg-zinc-800 border border-stone-200/80 dark:border-zinc-700/80 text-stone-800 dark:text-zinc-200 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
        ) : logoUrl ? (
          <Link
            href={basePath}
            className="min-w-11 min-h-11 px-1 flex items-center justify-center shrink-0 hover:opacity-80 transition-opacity"
            aria-label={storeName}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logoUrl} alt={storeName} className="max-h-7 max-w-[32px] object-contain rounded" />
          </Link>
        ) : null}

        <span className="text-sm font-extrabold text-stone-950 dark:text-white truncate">
          {title}
        </span>
      </div>

      {/* Desktop: breadcrumb tienda / módulo + disparador rápido Cmd+K */}
      <nav aria-label="Ruta de navegación" className="hidden md:flex items-center gap-2 min-w-0">
        <Link
          href={basePath}
          className="px-2 py-0.5 rounded text-[11px] uppercase tracking-wider bg-stone-100 dark:bg-zinc-800 border border-stone-300 dark:border-zinc-700 text-stone-900 dark:text-zinc-100 font-mono font-extrabold truncate max-w-[220px] hover:border-amber-500/60 dark:hover:border-amber-400/60 transition-colors"
        >
          {storeName}
        </Link>
        {parentHref && parentItem && (
          <>
            <span className="text-stone-400 dark:text-zinc-600">/</span>
            <Link
              href={parentHref}
              className="text-xs text-stone-600 dark:text-zinc-400 hover:text-stone-950 dark:hover:text-white font-bold truncate transition-colors"
            >
              {parentItem.label}
            </Link>
          </>
        )}
        <span className="text-stone-400 dark:text-zinc-600">/</span>
        <span aria-current="page" className="text-xs text-stone-900 dark:text-zinc-100 font-extrabold truncate">
          {title}
        </span>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT))}
<<<<<<< ours
          aria-label="Buscar módulo rápido (Cmd+K)"
          className="hidden lg:inline-flex items-center gap-1.5 ml-2 px-2.5 py-1 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50/80 dark:bg-zinc-900/70 hover:bg-stone-100 dark:hover:bg-zinc-800 text-[11px] font-semibold text-stone-500 dark:text-zinc-400 transition cursor-pointer shrink-0"
        >
          <Search className="w-3 h-3" />
          <span>Ir a...</span>
          <kbd className="px-1 py-0.2 rounded bg-white dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 font-mono text-[10px]">
            ⌘K
=======
          aria-label="Buscar módulo rápido (Ctrl+K)"
          className="hidden lg:inline-flex items-center gap-2.5 ml-3 h-9 px-3.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-stone-100/80 dark:bg-zinc-900 hover:bg-white dark:hover:bg-zinc-800 hover:border-stone-400 dark:hover:border-zinc-600 text-xs font-semibold text-stone-700 dark:text-zinc-200 shadow-2xs transition cursor-pointer shrink-0"
        >
          <Search className="w-3.5 h-3.5 text-stone-500 dark:text-zinc-400 shrink-0" />
          <span>Buscar módulo...</span>
          <kbd className="px-1.5 py-0.5 rounded-md bg-white dark:bg-zinc-800 border border-stone-300 dark:border-zinc-600 font-mono text-[11px] font-bold text-stone-700 dark:text-zinc-200 shadow-2xs">
            Ctrl K
>>>>>>> theirs
          </kbd>
        </button>
      </nav>
    </div>
  );
}
