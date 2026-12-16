'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, Volume2, VolumeX } from 'lucide-react';
import { toast } from 'sonner';
import {
  subscribeToTenantOrders,
  TENANT_ORDERS_DOM_EVENT,
  TENANT_REALTIME_STATUS_EVENT,
} from '@/lib/realtime/tenant-orders-channel';
import { useAdminNavBadges } from '@/app/t/[slug]/(admin)/components/admin-nav-shared';
import {
  ADMIN_SOUND_MUTED_EVENT,
  ADMIN_SOUND_MUTED_STORAGE_KEY,
} from '@/lib/admin/admin-shell-logic';
import { cn, getCurrencySymbol } from '@/lib/utils';

const SOUND_MUTE_STORAGE_KEY = ADMIN_SOUND_MUTED_STORAGE_KEY;

declare global {
  interface Window {
    __marketosRealtimeStatus?: Record<string, 'CONNECTING' | 'SUBSCRIBED' | 'DISCONNECTED'>;
  }
}

function playNewOrderChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.12, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    playTone(587.33, 0, 0.16); // D5
    playTone(880.0, 0.14, 0.28); // A5

    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 650);
  } catch {
    // El navegador bloqueó audio automático antes de interacción del usuario
  }
}

export function usePendingOrdersBadge(slug: string): number {
  void slug;
  const { pendingOrders } = useAdminNavBadges();
  return pendingOrders;
}

export function NewOrderNotification({
  slug,
  channelName,
}: {
  slug: string;
  channelName: string;
}) {
  const router = useRouter();
  const { pendingOrders: pendingCount, refreshBadges } = useAdminNavBadges();
  const [realtimeStatus, setRealtimeStatus] = useState<'CONNECTING' | 'SUBSCRIBED' | 'DISCONNECTED'>(
    'CONNECTING'
  );
  const [soundMuted, setSoundMuted] = useState<boolean>(false);
  const [pulse, setPulse] = useState<boolean>(false);
  const soundMutedRef = useRef(soundMuted);
  const refreshBadgesRef = useRef(refreshBadges);
  const routerRef = useRef(router);

  useEffect(() => {
    soundMutedRef.current = soundMuted;
  }, [soundMuted]);

  useEffect(() => {
    refreshBadgesRef.current = refreshBadges;
  }, [refreshBadges]);

  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  useEffect(() => {
    const syncMute = () => {
      try {
        setSoundMuted(window.localStorage.getItem(SOUND_MUTE_STORAGE_KEY) === '1');
      } catch {
        // ignore storage errors
      }
    };
    const t = setTimeout(syncMute, 0);
    window.addEventListener(ADMIN_SOUND_MUTED_EVENT, syncMute);
    return () => {
      clearTimeout(t);
      window.removeEventListener(ADMIN_SOUND_MUTED_EVENT, syncMute);
    };
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeToTenantOrders(slug, channelName, {
      onStatusChange: (status) => {
        const mapped =
          status === 'SUBSCRIBED'
            ? 'SUBSCRIBED'
            : status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'UNAVAILABLE'
              ? 'DISCONNECTED'
              : 'CONNECTING';
        setRealtimeStatus(mapped);
        if (typeof window !== 'undefined') {
          window.__marketosRealtimeStatus = window.__marketosRealtimeStatus || {};
          window.__marketosRealtimeStatus[slug] = mapped;
        }
        window.dispatchEvent(
          new CustomEvent(TENANT_REALTIME_STATUS_EVENT, {
            detail: { slug, status: mapped },
          })
        );
      },
      onEvent: (event) => {
        // PERF-03: Despachar una sola vez por evento Realtime y refrescar badges vía proveedor central
        window.dispatchEvent(
          new CustomEvent(TENANT_ORDERS_DOM_EVENT, {
            detail: { slug, event },
          })
        );
        void refreshBadgesRef.current();

        if (event.type === 'ORDER_CREATED') {
          setPulse(true);
          setTimeout(() => setPulse(false), 4500);

          if (!soundMutedRef.current) {
            playNewOrderChime();
          }

          const title =
            event.source === 'POS_SYNC'
              ? 'Nueva venta POS sincronizada'
              : 'Nuevo pedido web recibido';
          const curr = (event.primaryCurrency || 'USD').toUpperCase();
          const sym = getCurrencySymbol(curr);
          const detailParts = [
            event.orderNumber,
            `${sym}${Number(event.totalPrimary || 0).toFixed(2)} ${curr}`,
          ];
          if (event.customerName) detailParts.push(event.customerName);
          if (event.needsVerification) detailParts.push('Verificar pago');

          toast.success(title, {
            description: detailParts.join(' · '),
            duration: 8000,
            action: {
              label: 'Ver Pedido',
              onClick: () => {
                routerRef.current.push(
                  event.orderId
                    ? `/t/${slug}/admin/orders/${event.orderId}`
                    : `/t/${slug}/admin/orders`
                );
              },
            },
          });
        }
      },
    });

    return () => {
      unsubscribe();
    };
  }, [slug, channelName]);

  const toggleMute = () => {
    setSoundMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SOUND_MUTE_STORAGE_KEY, next ? '1' : '0');
        window.dispatchEvent(new CustomEvent(ADMIN_SOUND_MUTED_EVENT));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  return (
    <div className="flex items-center gap-1.5">
      <Link
        href={`/t/${slug}/admin/orders`}
        title={
          realtimeStatus === 'SUBSCRIBED'
            ? `Pedidos en tiempo real activos (${pendingCount} pendientes)`
            : `Pedidos (${pendingCount} pendientes)`
        }
        aria-label={`Ver pedidos, ${pendingCount} pendientes`}
        className={cn(
          'relative inline-flex items-center justify-center gap-2 min-w-11 min-h-11 sm:min-w-0 sm:min-h-9 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all',
          pendingCount > 0
            ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300 hover:bg-rose-500/15'
            : 'bg-slate-100 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-200 hover:bg-slate-200/70 dark:hover:bg-zinc-800',
          pulse && 'ring-2 ring-lime-500 ring-offset-2 ring-offset-white dark:ring-offset-[#0f0f11]'
        )}
      >
        <span className="relative flex items-center justify-center">
          <Bell className={cn('w-4 h-4', pulse && 'animate-bounce text-lime-600 dark:text-lime-400')} />
          <span
            className={cn(
              'absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full border border-white dark:border-zinc-900',
              realtimeStatus === 'SUBSCRIBED'
                ? 'bg-emerald-500'
                : realtimeStatus === 'CONNECTING'
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-zinc-400'
            )}
          />
        </span>

        <span className="hidden lg:inline">
          {pendingCount > 0 ? 'Pendientes' : realtimeStatus === 'SUBSCRIBED' ? 'En vivo' : 'Pedidos'}
        </span>

        {pendingCount > 0 && (
          <span className="inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-black leading-none shadow-xs">
            {pendingCount > 99 ? '99+' : pendingCount}
          </span>
        )}
      </Link>

      <button
        type="button"
        onClick={toggleMute}
        title={soundMuted ? 'Activar sonido de nuevos pedidos' : 'Silenciar alerta sonora'}
        aria-label={soundMuted ? 'Activar sonido de nuevos pedidos' : 'Silenciar alerta sonora'}
        className="hidden md:inline-flex p-1.5 rounded-xl bg-slate-100 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white transition cursor-pointer"
      >
        {soundMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
      </button>
    </div>
  );
}
