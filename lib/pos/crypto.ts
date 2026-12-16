import type { OfflineSale } from './offline-db';

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort();
    for (const k of keys) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) {
        out[k] = canonicalizeValue(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * Genera un hash SHA-256 determinista para un lote de ventas offline.
 * Incluye campos multimoneda (*_primary), descuentos, pagos, CxC, variant_id y modificadores.
 */
export async function generateBatchHash(
  sales: OfflineSale[]
): Promise<string> {
  const sorted = [...sales].sort(
    (a, b) =>
      a.offline_timestamp - b.offline_timestamp ||
      a.offline_ticket_ref.localeCompare(b.offline_ticket_ref)
  );

  const canonical = sorted.map((s) => ({
    ref: s.offline_ticket_ref,
    ts: s.offline_timestamp,
    store: s.store_id,
    subtotal_primary: s.subtotal_primary ?? s.subtotal_usd ?? 0,
    discount_primary: s.discount_primary ?? s.discount_usd ?? 0,
    tax_primary: s.tax_primary ?? s.tax_usd ?? 0,
    shipping_primary: s.shipping_primary ?? s.shipping_usd ?? 0,
    total_primary: s.total_primary ?? s.total_usd ?? 0,
    exchange_rate_applied: s.exchange_rate_applied ?? 1,
    discounts_applied: s.discounts_applied ?? [],
    payment: s.payment,
    cxc_data: s.cxc_data ?? null,
    items: (s.items || []).map((i) => ({
      pid: i.product_id,
      qty: i.quantity,
      unit_price_primary: i.unit_price_primary ?? i.unit_price_usd ?? 0,
      variant_id: (i.metadata?.variant_id as string | undefined) ?? null,
      modifiers: i.metadata?.modifiers ?? null,
    })),
  }));

  const payload = JSON.stringify(canonicalizeValue(canonical));
  const data = new TextEncoder().encode(payload);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
