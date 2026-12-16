'use client';

import type { StaffRole } from '@/lib/auth/rbac';

export interface StaffRow {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  role: StaffRole;
  is_active: boolean;
  has_supabase_link: boolean;
  has_password: boolean;
  custom_permissions?: string[] | null;
  assigned_store_id?: string | null;
  accessible_store_ids?: string[] | null;
  assigned_store_name?: string | null;
  created_at: string;
}

export interface StoreOption {
  id: string;
  name: string;
  code: string;
  store_type?: 'STORE' | 'WAREHOUSE_HUB' | 'DARK_STORE';
  is_default: boolean;
}

export function toggleStoreId(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((s) => s !== id) : [...list, id];
}

export function RegionalStoresChips({
  stores,
  selectedIds,
  onToggle,
  label,
  hint,
}: {
  stores: StoreOption[];
  selectedIds: string[];
  onToggle: (storeId: string) => void;
  label: string;
  hint?: string;
}) {
  if (stores.length === 0) return null;
  return (
    <div className="sm:col-span-2 space-y-1.5">
      <label className="text-xs font-bold text-stone-800 dark:text-zinc-200 block">
        {label}
      </label>
      {hint && <p className="text-[11px] text-stone-500">{hint}</p>}
      <div className="flex flex-wrap gap-1.5 pt-0.5">
        {stores.map((st) => {
          const checked = selectedIds.includes(st.id);
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => onToggle(st.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                checked
                  ? 'border-sky-500 bg-sky-50 text-sky-900 dark:bg-sky-950/40 dark:text-sky-200'
                  : 'border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 text-stone-600 dark:text-zinc-400'
              }`}
            >
              {checked ? '✓ ' : ''}
              {st.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
