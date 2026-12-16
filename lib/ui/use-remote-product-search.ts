'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

/**
 * Búsqueda asíncrona debounced contra `/api/admin/[slug]/products` para selectores
 * que inician acotados (LIMIT SQL) y necesitan localizar cualquier SKU en catálogos >1,000 SKUs.
 */
export function useRemoteProductSearch<T extends { id: string }>(
  slug: string,
  query: string,
  initialProducts: T[],
  limit = 25,
  enabled = true
): T[] {
  const [remoteState, setRemoteState] = useState<{ slug: string; items: T[] }>({
    slug,
    items: [],
  });
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (!enabled || !slug || !trimmed) return;

    const timer = window.setTimeout(() => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const qs = new URLSearchParams({
        q: trimmed,
        status: 'active',
        limit: String(limit),
        skip_meta: '1',
      });
      fetch(`/api/admin/${slug}/products?${qs.toString()}`, { signal: controller.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (controller.signal.aborted || !data || !Array.isArray(data.products)) return;
          const incoming = data.products as T[];
          setRemoteState((prev) => {
            const byId = new Map<string, T>();
            if (prev.slug === slug) {
              for (const p of prev.items) byId.set(p.id, p);
            }
            for (const p of incoming) byId.set(p.id, p);
            return { slug, items: Array.from(byId.values()) };
          });
        })
        .catch(() => {});
    }, 250);

    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [slug, query, limit, enabled]);

  return useMemo(() => {
    const extras = remoteState.slug === slug ? remoteState.items : [];
    if (extras.length === 0) return initialProducts;
    const byId = new Map<string, T>();
    for (const p of extras) byId.set(p.id, p);
    for (const p of initialProducts) {
      if (!byId.has(p.id)) byId.set(p.id, p);
    }
    return Array.from(byId.values());
  }, [slug, initialProducts, remoteState]);
}
