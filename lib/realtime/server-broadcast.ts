import { after } from 'next/server';
import { deriveTenantRealtimeChannelName, maskRealtimeCustomerName } from './channel-auth';
import { broadcastTenantChannel } from './tenant-broadcast-channel';
import { TENANT_ORDERS_EVENT, type TenantOrderRealtimeEvent } from './tenant-orders-channel';
import {
  TENANT_APPT_EVENT,
  type TenantAppointmentRealtimeEvent,
} from './tenant-appointments-channel';
import {
  TENANT_KDS_EVENT,
  type TenantKdsRealtimeEvent,
} from './tenant-kds-channel';

export function scheduleAfterResponse(task: () => Promise<unknown>): void {
  try {
    after(async () => {
      await task().catch(() => {});
    });
  } catch {
    void task().catch(() => {});
  }
}

export async function broadcastTenantOrderEvent(
  slug: string,
  event: Omit<TenantOrderRealtimeEvent, 'slug' | 'timestamp'>
): Promise<boolean> {
  if (!slug) return false;
  const channelName = deriveTenantRealtimeChannelName(slug, 'orders');
  const payload: TenantOrderRealtimeEvent = {
    ...event,
    customerName: maskRealtimeCustomerName(event.customerName),
    slug,
    timestamp: new Date().toISOString(),
  };
  return broadcastTenantChannel(channelName, TENANT_ORDERS_EVENT, payload);
}

/**
 * PERF-02: Programa la difusión Realtime fuera de la ruta crítica del request (`next/server` `after()`).
 */
export function scheduleTenantOrderBroadcast(
  slug: string,
  event: Omit<TenantOrderRealtimeEvent, 'slug' | 'timestamp'>
): void {
  if (!slug) return;
  scheduleAfterResponse(() => broadcastTenantOrderEvent(slug, event));
}

export async function broadcastTenantAppointmentEvent(
  slug: string,
  event: Omit<TenantAppointmentRealtimeEvent, 'slug' | 'timestamp'>
): Promise<boolean> {
  if (!slug) return false;
  const channelName = deriveTenantRealtimeChannelName(slug, 'appointments');
  const payload: TenantAppointmentRealtimeEvent = {
    ...event,
    slug,
    timestamp: new Date().toISOString(),
  };
  return broadcastTenantChannel(channelName, TENANT_APPT_EVENT, payload);
}

export function scheduleTenantAppointmentBroadcast(
  slug: string,
  event: Omit<TenantAppointmentRealtimeEvent, 'slug' | 'timestamp'>
): void {
  if (!slug) return;
  scheduleAfterResponse(() => broadcastTenantAppointmentEvent(slug, event));
}

export async function broadcastTenantKdsEvent(
  slug: string,
  event: Omit<TenantKdsRealtimeEvent, 'slug' | 'timestamp'>
): Promise<boolean> {
  if (!slug) return false;
  const channelName = deriveTenantRealtimeChannelName(slug, 'kds');
  const payload: TenantKdsRealtimeEvent = {
    ...event,
    slug,
    timestamp: new Date().toISOString(),
  };
  return broadcastTenantChannel(channelName, TENANT_KDS_EVENT, payload);
}

export function scheduleTenantKdsBroadcast(
  slug: string,
  event: Omit<TenantKdsRealtimeEvent, 'slug' | 'timestamp'>
): void {
  if (!slug) return;
  scheduleAfterResponse(() => broadcastTenantKdsEvent(slug, event));
}
