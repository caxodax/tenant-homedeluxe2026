import { createClient as createSupabaseJsClient, type SupabaseClient } from '@supabase/supabase-js';
import { createClient as createBrowserSupabaseClient } from '@/lib/supabase/client';

let cachedServerClient: { key: string; client: SupabaseClient } | null = null;

function getServerClient(url: string, key: string): SupabaseClient {
  const cacheKey = `${url}::${key}`;
  if (!cachedServerClient || cachedServerClient.key !== cacheKey) {
    cachedServerClient = {
      key: cacheKey,
      client: createSupabaseJsClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
      }),
    };
  }
  return cachedServerClient.client;
}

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

export function getTenantAppointmentsChannelName(slug: string): string {
  return `tenant:${slug}:appointments`;
}

export async function broadcastTenantAppointmentEvent(
  slug: string,
  event: Omit<TenantAppointmentRealtimeEvent, 'slug' | 'timestamp'>
): Promise<boolean> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey || !slug) return false;

  const client = getServerClient(supabaseUrl, supabaseKey);
  const channel = client.channel(getTenantAppointmentsChannelName(slug));
  const payload: TenantAppointmentRealtimeEvent = {
    ...event,
    slug,
    timestamp: new Date().toISOString(),
  };

  try {
    const sendPromise = channel.httpSend(TENANT_APPT_EVENT, payload, { timeout: 2500 });
    const timeoutPromise = new Promise<{ success: false }>((resolve) =>
      setTimeout(() => resolve({ success: false }), 2800)
    );
    const result = await Promise.race([sendPromise, timeoutPromise]);
    return Boolean(result && 'success' in result && result.success);
  } catch (err) {
    console.warn(`[Realtime Appointments] Error emitiendo evento para ${slug}:`, err);
    return false;
  } finally {
    await client.removeChannel(channel).catch(() => {});
  }
}

export function subscribeToTenantAppointments(
  slug: string,
  callbacks: {
    onEvent: (event: TenantAppointmentRealtimeEvent) => void;
    onStatusChange?: (status: string) => void;
  }
): () => void {
  if (
    typeof window === 'undefined' ||
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    !slug
  ) {
    callbacks.onStatusChange?.('UNAVAILABLE');
    return () => {};
  }

  const supabase = createBrowserSupabaseClient();
  const channel = supabase
    .channel(getTenantAppointmentsChannelName(slug))
    .on('broadcast', { event: TENANT_APPT_EVENT }, (msg) => {
      const payload = msg?.payload as TenantAppointmentRealtimeEvent | undefined;
      if (payload && payload.slug === slug) {
        callbacks.onEvent(payload);
      }
    })
    .subscribe((status) => {
      callbacks.onStatusChange?.(status);
    });

  return () => {
    void supabase.removeChannel(channel);
  };
}
