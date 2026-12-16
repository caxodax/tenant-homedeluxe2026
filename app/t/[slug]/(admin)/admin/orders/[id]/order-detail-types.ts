export interface OrderDetail {
  id: string;
  order_number: string;
  store_id: string | null;
  store_name: string | null;
  customer_name: string;
  customer_phone: string;
  status: string;
  delivery_type: string;
  delivery_address: string | null;
  subtotal_usd: string;
  subtotal_primary?: string | null;
  discount_usd: string;
  discount_primary?: string | null;
  tax_usd: string;
  tax_primary?: string | null;
  shipping_usd: string;
  shipping_primary?: string | null;
  total_usd: string;
  total_primary?: string | null;
  total_secondary?: string | null;
  exchange_rate_applied?: string | null;
  is_offline_sale: boolean;
  offline_ticket_ref: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrderItemRow {
  id: string;
  product_id: string;
  product_name: string;
  sku: string | null;
  image_url: string | null;
  quantity: number;
  unit_price_usd: string;
  total_price_usd: string;
  metadata?: {
    modifiers?: Array<{
      id?: string;
      name?: string;
      option_name?: string;
      group_name?: string;
      price?: number;
    }>;
    variant_name?: string;
  } | null;
}

export interface PaymentRow {
  id: string;
  method: string;
  amount: string;
  currency: string;
  reference_number: string | null;
  proof_file_hash: string | null;
  proof_image_url: string | null;
  status: 'PENDING' | 'VERIFIED' | 'REJECTED';
  verified_by: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  rejection_reason: string | null;
  created_at: string;
}

export interface AuditLogRow {
  id: string;
  actor_name: string | null;
  actor_role: string | null;
  action: string;
  entity: string;
  entity_id: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  created_at: string;
}

export interface InventoryMovementRow {
  id: string;
  product_id: string;
  product_name: string | null;
  quantity_change: number;
  previous_quantity: number;
  new_quantity: number;
  movement_type: string;
  notes: string | null;
  created_at: string;
}

export interface TenantPaymentMethod {
  code: string;
  name: string;
  is_active: boolean;
}

export interface DispatchInfo {
  id: string;
  driver_id: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  driver_plate: string | null;
  driver_vehicle: string | null;
  status: string;
}

export interface DriverOption {
  id: string;
  full_name: string;
  phone: string;
  vehicle_type: string;
  is_active: boolean;
}

export interface TenantOrderSettings {
  business_name?: string | null;
  tax_id?: string | null;
  primary_currency?: string | null;
  secondary_currency?: string | null;
  exchange_rate?: string | number | null;
  address?: string | null;
  phone?: string | null;
}

export interface OrderDetailPayload {
  order: OrderDetail;
  items: OrderItemRow[];
  payments: PaymentRow[];
  audit_logs: AuditLogRow[];
  inventory_movements: InventoryMovementRow[];
  dispatch?: DispatchInfo | null;
  settings?: TenantOrderSettings | null;
}

export const ORDER_STATUS_META: Record<string, { label: string; className: string }> = {
  CREATED: {
    label: 'Recibido',
    className:
      'bg-slate-200/80 dark:bg-zinc-800 text-slate-900 dark:text-zinc-200 border-slate-300 dark:border-zinc-700',
  },
  PREORDER_PENDING_REVIEW: {
    label: 'Pre-orden',
    className: 'bg-violet-500/15 text-violet-800 dark:text-violet-300 border-violet-500/30',
  },
  PENDING_PAYMENT_VERIFICATION: {
    label: 'Pago por verificar',
    className: 'bg-amber-500/15 text-amber-900 dark:text-amber-300 border-amber-500/30',
  },
  CONFIRMED: {
    label: 'Confirmado',
    className: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30',
  },
  PREPARING: {
    label: 'Preparando',
    className: 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500/30',
  },
  READY_FOR_PICKUP: {
    label: 'Listo para retirar',
    className: 'bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 border-cyan-500/30',
  },
  EN_ROUTE: {
    label: 'En camino',
    className: 'bg-blue-500/15 text-blue-800 dark:text-blue-300 border-blue-500/30',
  },
  DELIVERED: {
    label: 'Entregado',
    className: 'bg-emerald-600/20 text-emerald-900 dark:text-emerald-200 border-emerald-600/40',
  },
  CANCELLED: {
    label: 'Cancelado',
    className: 'bg-red-500/15 text-red-800 dark:text-red-300 border-red-500/30',
  },
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  ORDER_CREATED: 'Pedido Creado',
  ORDER_STATUS_UPDATED: 'Cambio de Estado',
  PAYMENT_VERIFIED: 'Pago Verificado',
  PAYMENT_REJECTED: 'Pago Rechazado',
  PAYMENT_PROOF_ATTACHED: 'Comprobante Adjuntado',
};

export const STATUS_OPTIONS = [
  { value: 'CREATED', label: 'Recibido' },
  { value: 'PENDING_PAYMENT_VERIFICATION', label: 'Pago por verificar' },
  { value: 'CONFIRMED', label: 'Confirmado' },
  { value: 'PREPARING', label: 'Preparando' },
  { value: 'READY_FOR_PICKUP', label: 'Listo para retirar (Pick-up)' },
  { value: 'EN_ROUTE', label: 'En camino (Delivery)' },
  { value: 'DELIVERED', label: 'Entregado' },
  { value: 'CANCELLED', label: 'Cancelado' },
];

export async function computeFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatAuditPayload(data: Record<string, unknown> | null): string[] {
  if (!data) return [];
  return Object.entries(data)
    .filter(([, val]) => val !== undefined && val !== null && val !== '')
    .map(([k, val]) => `${k}: ${typeof val === 'object' ? JSON.stringify(val) : String(val)}`);
}
