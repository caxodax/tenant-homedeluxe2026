import { createClient as createSupabaseJsClient, type SupabaseClient } from '@supabase/supabase-js';
import { createClient as createBrowserSupabaseClient } from '@/lib/supabase/client';

let cachedServerClient: { key: string; client: SupabaseClient } | null = null;

function getServerRealtimeClient(url: string, key: string): SupabaseClient {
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

export async function broadcastTenantChannel<T extends { slug: string; timestamp: string }>(
  channelName: string,
  eventName: string,
  payload: T
): Promise<boolean> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey || !channelName || !payload.slug) {
    return false;
  }

  const client = getServerRealtimeClient(supabaseUrl, supabaseKey);
  const channel = client.channel(channelName);

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  try {
    const sendPromise = channel.httpSend(eventName, payload, { timeout: 2500 });
    const timeoutPromise = new Promise<{ success: false }>((resolve) => {
      timeoutHandle = setTimeout(() => resolve({ success: false }), 2800);
      if (typeof timeoutHandle.unref === 'function') timeoutHandle.unref();
    });
    const result = await Promise.race([sendPromise, timeoutPromise]);
    return Boolean(result && 'success' in result && result.success);
  } catch (err) {
    console.warn(`[Realtime:${eventName}] No se pudo emitir evento para ${payload.slug}:`, err);
    return false;
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    await client.removeChannel(channel).catch(() => {});
  }
}

export function subscribeToTenantChannel<T extends { slug: string }>(
  slug: string,
  channelName: string | undefined | null,
  eventName: string,
  callbacks: {
    onEvent: (event: T) => void;
    onStatusChange?: (status: string) => void;
  }
): () => void {
  if (
    typeof window === 'undefined' ||
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    !slug ||
    !channelName
  ) {
    callbacks.onStatusChange?.('UNAVAILABLE');
    return () => {};
  }

  const supabase = createBrowserSupabaseClient();
  const channel = supabase
    .channel(channelName)
    .on('broadcast', { event: eventName }, (msg) => {
      const payload = msg?.payload as T | undefined;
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
