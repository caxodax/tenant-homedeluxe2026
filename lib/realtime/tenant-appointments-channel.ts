import { subscribeToTenantChannel } from './tenant-broadcast-channel';

export const TENANT_APPT_EVENT = 'appointment_event';

export type TenantAppointmentEventType =
  | 'BOOKING_CREATED'
  | 'PAYMENT_REPORTED'
  | 'CHECKED_IN'
  | 'STATUS_CHANGED';

export interface TenantAppointmentRealtimeEvent {
  type: TenantAppointmentEventType;
  slug: string;
  bookingId?: string;
  bookingCode?: string;
  status?: string;
  storeId?: string;
  timestamp: string;
}

export function subscribeToTenantAppointments(
  slug: string,
  channelName: string | undefined | null,
  callbacks: {
    onEvent: (event: TenantAppointmentRealtimeEvent) => void;
    onStatusChange?: (status: string) => void;
  }
): () => void {
  return subscribeToTenantChannel<TenantAppointmentRealtimeEvent>(slug, channelName, TENANT_APPT_EVENT, callbacks);
}
