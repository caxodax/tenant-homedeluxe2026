import { subscribeToTenantChannel } from './tenant-broadcast-channel';

export const TENANT_ORDERS_EVENT = 'order_event';
export const TENANT_ORDERS_DOM_EVENT = 'marketos:order-realtime';
export const TENANT_REALTIME_STATUS_EVENT = 'marketos:order-realtime-status';

export type TenantOrderRealtimeEventType = 'ORDER_CREATED' | 'ORDER_UPDATED';

export interface TenantOrderRealtimeEvent {
  type: TenantOrderRealtimeEventType;
  slug: string;
  orderId?: string;
  orderNumber: string;
  status: string;
  totalPrimary: number;
  primaryCurrency?: string;
  customerName?: string;
  paymentMethodName?: string;
  source?: 'STOREFRONT' | 'POS_SYNC' | 'ADMIN';
  needsVerification?: boolean;
  hasProof?: boolean;
  count?: number;
  timestamp: string;
}

export function subscribeToTenantOrders(
  slug: string,
  channelName: string | undefined | null,
  callbacks: {
    onEvent: (event: TenantOrderRealtimeEvent) => void;
    onStatusChange?: (status: string) => void;
  }
): () => void {
  return subscribeToTenantChannel<TenantOrderRealtimeEvent>(slug, channelName, TENANT_ORDERS_EVENT, callbacks);
}
