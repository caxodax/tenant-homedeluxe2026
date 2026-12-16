export const TREASURY_STATUS_LABELS: Record<string, string> = {
  IN_TRANSIT: 'En tránsito',
  CONFIRMED: 'Confirmada',
  DISCREPANCY: 'Con discrepancia',
  CANCELLED: 'Cancelada',
};

export const TREASURY_ACCOUNT_TYPE_LABELS: Record<string, string> = {
  CASH: 'Efectivo',
  BANK: 'Banco',
  ZELLE: 'Zelle',
  BINANCE: 'Binance',
  PAGO_MOVIL: 'Pago Móvil',
  OTHER: 'Otro',
};

export const TREASURY_ENTRY_TYPE_LABELS: Record<string, string> = {
  OPENING_BALANCE: 'Saldo inicial',
  MANUAL_ADJUSTMENT: 'Ajuste manual',
  TRANSFER_OUT: 'Salida por traslado',
  TRANSFER_IN: 'Entrada por traslado',
  POS_REMITTANCE: 'Remesa de caja POS',
  SHIFT_TO_VAULT: 'Remesa de caja POS',
  FX_FEE: 'Comisión / IGTF',
  SHORTAGE: 'Faltante en custodia',
  CXP_PAYMENT: 'Pago a proveedor (CxP)',
  CXC_PAYMENT: 'Cobro de cartera (CxC)',
  PAYROLL_DISBURSEMENT: 'Dispersión de nómina',
  APPT_PAYMENT: 'Cobro de cita',
  REVERSAL: 'Reverso',
};

export const BATCH_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Activo',
  QUARANTINE: 'En cuarentena',
  EXPIRED: 'Vencido',
  DEPLETED: 'Agotado',
  BLOCKED: 'Bloqueado',
};

export const BATCH_ORIGIN_LABELS: Record<string, string> = {
  PURCHASE: 'Compra',
  GOODS_RECEIPT: 'Recepción de compra',
  INITIAL: 'Inventario inicial',
  MANUAL: 'Registro manual',
  PRODUCTION: 'Producción',
  TRANSFER: 'Traslado entre sedes',
  RETURN: 'Devolución',
};

export const INVENTORY_MOVEMENT_LABELS: Record<string, string> = {
  SALE: 'Venta',
  ORDER_DEDUCTION: 'Despacho de pedido',
  CANCEL_RESTORE: 'Devolución por cancelación',
  RETURN_IN: 'Reingreso por devolución',
  INITIAL_STOCK: 'Stock inicial',
  MANUAL_ADJUSTMENT: 'Ajuste manual',
  PURCHASE_IN: 'Entrada por compra',
  TRANSFER_OUT: 'Salida por traslado',
  TRANSFER_IN: 'Entrada por traslado',
  SHRINKAGE: 'Merma',
};

export const EDI_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pendiente',
  QUEUED: 'En cola',
  SENT: 'Enviado',
  ACCEPTED: 'Aceptado',
  REJECTED: 'Rechazado',
  ERROR: 'Error',
};

export const DISPATCH_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pendiente',
  PENDING_ASSIGNMENT: 'Por asignar',
  ASSIGNED: 'Asignado',
  PICKED_UP: 'Retirado',
  EN_ROUTE: 'En ruta',
  DELIVERED: 'Entregado',
  COMPLETED: 'Completado',
  FAILED: 'Fallido',
  CANCELLED: 'Cancelado',
};

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CASH_USD: 'Efectivo USD',
  CASH_LOCAL: 'Efectivo Local',
  CASH_EUR: 'Efectivo EUR',
  PAGO_MOVIL: 'Pago Móvil',
  BANK_TRANSFER: 'Transferencia Bancaria',
  CARD: 'Punto / Tarjeta',
  ZELLE: 'Zelle',
  BINANCE: 'Binance Pay',
  CREDIT: 'Crédito / Cuotas',
  CASHEA: 'Cuotas BNPL',
  BNPL: 'Cuotas BNPL',
  OTHER: 'Otro método',
};

export const DELIVERY_TYPE_LABELS: Record<string, string> = {
  PICKUP: 'Retiro en tienda',
  DELIVERY: 'Envío a domicilio',
  POS_DESK: 'Mostrador POS',
  POS: 'Mostrador POS',
  DINE_IN: 'Consumo en mesa',
};

export const DISCREPANCY_RESOLUTION_LABELS: Record<string, string> = {
  SHRINKAGE: 'Merma registrada',
  BACKORDER: 'Pendiente por recibir',
  DAMAGED: 'Mercancía dañada',
  NONE: 'Sin discrepancia',
};

/**
 * Convierte claves enum técnicas (`UPPER_SNAKE_CASE`) en etiquetas legibles en español.
 */
export function formatAdminEnum(
  map: Record<string, string>,
  raw: unknown,
  fallback = '—'
): string {
  const str = String(raw ?? '').trim();
  if (!str) return fallback;
  const key = str.toUpperCase();
  if (key in map) return map[key];

  if (/^[A-Z0-9_]+$/.test(str)) {
    const words = str.toLowerCase().split('_').filter(Boolean);
    if (words.length === 0) return fallback;
    words[0] = words[0].charAt(0).toUpperCase() + words[0].slice(1);
    return words.join(' ');
  }

  return str;
}

/**
 * Formatea valores del eje Y del gráfico de ventas de manera compacta (`$5.0k`, `Bs.1.3M`).
 */
export function formatCompactChartTick(value: number, currencySymbol: string): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return `${currencySymbol}0`;
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    return `${sign}${currencySymbol}${(abs / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}${currencySymbol}${(abs / 1_000).toFixed(1)}k`;
  }
  return `${sign}${currencySymbol}${Math.round(abs)}`;
}
