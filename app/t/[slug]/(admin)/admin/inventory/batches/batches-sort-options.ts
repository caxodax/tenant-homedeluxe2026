export type ValuationSortKey = 'product' | 'batches' | 'sellable' | 'quarantine' | 'avgCost' | 'value';
export type AlertSortKey = 'batch' | 'product' | 'balance' | 'expires' | 'status';
export type MarginSortKey = 'product' | 'units' | 'revenue' | 'cogs' | 'margin';
export type OfflineSortKey = 'order' | 'product' | 'pending';
export type TraceSortKey = 'batch' | 'product' | 'qty';

export const VALUATION_SORT_OPTIONS: ReadonlyArray<{ value: ValuationSortKey; label: string }> = [
  { value: 'product', label: 'Producto' },
  { value: 'value', label: 'Valorizado' },
  { value: 'sellable', label: 'Stock vendible' },
  { value: 'batches', label: 'Cant. lotes' },
  { value: 'avgCost', label: 'Costo promedio' },
  { value: 'quarantine', label: 'Cuarentena' },
];

export const ALERT_SORT_OPTIONS: ReadonlyArray<{ value: AlertSortKey; label: string }> = [
  { value: 'expires', label: 'Vencimiento' },
  { value: 'status', label: 'Días restantes' },
  { value: 'product', label: 'Producto' },
  { value: 'balance', label: 'Saldo vivo' },
  { value: 'batch', label: 'N° lote' },
];

export const MARGIN_SORT_OPTIONS: ReadonlyArray<{ value: MarginSortKey; label: string }> = [
  { value: 'margin', label: 'Margen bruto' },
  { value: 'revenue', label: 'Ingreso neto' },
  { value: 'units', label: 'Unidades' },
  { value: 'cogs', label: 'Costo (COGS)' },
  { value: 'product', label: 'Producto' },
];

export const OFFLINE_SORT_OPTIONS: ReadonlyArray<{ value: OfflineSortKey; label: string }> = [
  { value: 'order', label: 'Orden offline' },
  { value: 'product', label: 'Producto' },
  { value: 'pending', label: 'Pendiente' },
];

export const TRACE_SORT_OPTIONS: ReadonlyArray<{ value: TraceSortKey; label: string }> = [
  { value: 'batch', label: 'N° lote' },
  { value: 'product', label: 'Producto' },
  { value: 'qty', label: 'Stock vivo' },
];
