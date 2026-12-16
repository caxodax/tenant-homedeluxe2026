export interface SalesChartTrendItem {
  day: string;
  revenue: number;
  orders: number;
}

export type SalesChartDisplayCurrency = 'PRIMARY' | 'SECONDARY';

/**
 * Convierte la serie base (`primaryCurrency`) una sola vez cuando el modo visual es `SECONDARY`.
 */
export function buildSalesChartSeries(
  data: SalesChartTrendItem[],
  displayCurrency: SalesChartDisplayCurrency,
  exchangeRate: number
): SalesChartTrendItem[] {
  if (displayCurrency !== 'SECONDARY' || exchangeRate <= 0) {
    return data;
  }

  return data.map((item) => ({
    ...item,
    revenue: Number((item.revenue * exchangeRate).toFixed(2)),
  }));
}

/**
 * Construye la URL de rango personalizado preservando `store_id` activo si existe.
 */
export function buildCustomRangeUrl(
  pathname: string,
  from: string,
  to?: string,
  activeStoreId?: string | null
): string {
  const qp = new URLSearchParams();
  qp.set('preset', 'custom');
  qp.set('from', from);
  if (to) qp.set('to', to);
  if (activeStoreId && activeStoreId.trim().length > 0) {
    qp.set('store_id', activeStoreId);
  }
  return `${pathname}?${qp.toString()}`;
}
