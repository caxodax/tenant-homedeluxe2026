'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Store } from 'lucide-react';
import {
  ADMIN_STORE_COOKIE,
  ADMIN_STORE_EVENT,
  formatAdminStoreCookie,
  readClientAdminStoreCookie,
  writeClientAdminStoreCookie,
} from '@/lib/admin/admin-shell-logic';

export interface AdminBranchOption {
  id: string;
  name: string;
}

export function AdminBranchSelector({
  slug,
  stores,
  initialStoreId = 'ALL',
  fullWidth = false,
}: {
  slug: string;
  stores: AdminBranchOption[];
  initialStoreId?: string;
  fullWidth?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname() || '';
  const searchParams = useSearchParams();
  const [selectedStoreId, setSelectedStoreId] = useState(initialStoreId || 'ALL');

  const urlStoreParam = searchParams.get('store_id')?.trim() || '';
  const validUrlStore =
    urlStoreParam === 'ALL' || stores.some((s) => s.id === urlStoreParam)
      ? urlStoreParam
      : null;

  const effectiveStoreId = validUrlStore || selectedStoreId;

  useEffect(() => {
    if (!slug || !validUrlStore) return;
    if (readClientAdminStoreCookie(slug) !== validUrlStore) {
      const serialized = encodeURIComponent(formatAdminStoreCookie(slug, validUrlStore));
      document.cookie = `${ADMIN_STORE_COOKIE}=${serialized}; Path=/; Max-Age=2592000; SameSite=Lax`;
    }
  }, [slug, validUrlStore]);

  useEffect(() => {
    const handleStoreChanged = (ev: Event) => {
      const custom = ev as CustomEvent<{ slug?: string; storeId?: string }>;
      if (custom.detail?.slug === slug.toLowerCase().trim() && custom.detail?.storeId) {
        setSelectedStoreId(custom.detail.storeId);
      }
    };

    window.addEventListener(ADMIN_STORE_EVENT, handleStoreChanged);
    return () => {
      window.removeEventListener(ADMIN_STORE_EVENT, handleStoreChanged);
    };
  }, [slug]);

  if (stores.length <= 1) return null;

  function handleChange(nextValue: string) {
    setSelectedStoreId(nextValue);
    writeClientAdminStoreCookie(slug, nextValue);

    const nextParams = new URLSearchParams(searchParams.toString());
    if (nextValue === 'ALL') {
      nextParams.delete('store_id');
    } else {
      nextParams.set('store_id', nextValue);
    }
    const qs = nextParams.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    router.refresh();
  }

  return (
    <label
      className={`items-center gap-1.5 px-2.5 min-h-11 sm:min-h-0 h-11 sm:h-9 rounded-xl bg-stone-100 dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 text-stone-800 dark:text-zinc-100 font-bold ${
        fullWidth ? 'flex w-full max-w-none' : 'inline-flex max-w-[160px] sm:max-w-[190px]'
      }`}
    >
      <Store className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
      <select
        aria-label="Cambiar sucursal activa"
        value={effectiveStoreId}
        onChange={(e) => handleChange(e.target.value)}
        className="bg-stone-100 dark:bg-zinc-900 text-base sm:text-xs font-bold text-stone-800 dark:text-zinc-100 focus:outline-none truncate cursor-pointer min-w-0 flex-1"
      >
        <option value="ALL" className="bg-white dark:bg-zinc-900">
          Todas las sedes
        </option>
        {stores.map((st) => (
          <option key={st.id} value={st.id} className="bg-white dark:bg-zinc-900">
            {st.name}
          </option>
        ))}
      </select>
    </label>
  );
}
