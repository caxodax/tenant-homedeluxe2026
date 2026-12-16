import { subscribeToTenantChannel } from './tenant-broadcast-channel';

export const TENANT_KDS_EVENT = 'kds_event';

export type TenantKdsRealtimeEventType = 'TICKET_CREATED' | 'TICKET_UPDATED' | 'TICKET_VOIDED';

export interface TenantKdsRealtimeEvent {
  type: TenantKdsRealtimeEventType;
  slug: string;
  ticketId?: string;
  orderId?: string;
  storeId?: string | null;
  status?: string;
  timestamp: string;
}

export function subscribeToTenantKds(
  slug: string,
  channelName: string | undefined | null,
  callbacks: {
    onEvent: (event: TenantKdsRealtimeEvent) => void;
    onStatusChange?: (status: string) => void;
  }
): () => void {
  return subscribeToTenantChannel<TenantKdsRealtimeEvent>(slug, channelName, TENANT_KDS_EVENT, callbacks);
}
