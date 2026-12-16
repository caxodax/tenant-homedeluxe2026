export interface HistoricalOrderAmountFields {
  total_primary?: string | number | null;
  total_secondary?: string | number | null;
  exchange_rate_applied?: string | number | null;
}

/**
 * Conserva intactos los importes y tasa histórica congelados en el pedido.
 * Jamás sobreescribe `exchange_rate_applied` ni `total_secondary` con la tasa actual de `settings`.
 * Solo calcula `total_secondary` si vino ausente (`null`/`''`) y el propio pedido tiene tasa > 0.
 */
export function preserveHistoricalOrderAmounts<T extends HistoricalOrderAmountFields>(order: T): T {
  const hasPersistedSecondary =
    order.total_secondary !== null &&
    order.total_secondary !== undefined &&
    String(order.total_secondary).trim() !== '';

  if (hasPersistedSecondary) {
    return order;
  }

  const appliedRate = Number(order.exchange_rate_applied);
  const totalPrimary = Number(order.total_primary);
  if (!Number.isFinite(appliedRate) || appliedRate <= 0 || !Number.isFinite(totalPrimary)) {
    return order;
  }

  return {
    ...order,
    total_secondary: (totalPrimary * appliedRate).toFixed(2),
  };
}
