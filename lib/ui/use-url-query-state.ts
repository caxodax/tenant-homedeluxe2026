'use client';

import { useEffect } from 'react';

export function parsePositiveIntParam(
  raw: string | null | undefined,
  fallback = 1
): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return fallback;
  return n;
}

export function parseEnumParam<T extends string>(
  raw: string | null | undefined,
  allowed: readonly T[],
  fallback: T
): T {
  if (!raw) return fallback;
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

export function buildNextUrlWithParams(
  pathname: string,
  currentSearch: string,
  entries: Record<string, string | number | null | undefined>,
  defaults: Record<string, string | number>
): string {
  const params = new URLSearchParams(currentSearch);
  for (const [key, val] of Object.entries(entries)) {
    const str = val == null ? '' : String(val);
    const def = defaults[key] == null ? '' : String(defaults[key]);
    if (str === '' || str === def) {
      params.delete(key);
    } else {
      params.set(key, str);
    }
  }
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export function useUrlQuerySync(
  entries: Record<string, string | number | null | undefined>,
  defaults: Record<string, string | number>
): void {
  const entriesSignature = JSON.stringify(entries);
  const defaultsSignature = JSON.stringify(defaults);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const parsedEntries = JSON.parse(entriesSignature) as Record<
      string,
      string | number | null | undefined
    >;
    const parsedDefaults = JSON.parse(defaultsSignature) as Record<string, string | number>;
    const nextUrl = buildNextUrlWithParams(
      window.location.pathname,
      window.location.search,
      parsedEntries,
      parsedDefaults
    );
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, [entriesSignature, defaultsSignature]);
}
