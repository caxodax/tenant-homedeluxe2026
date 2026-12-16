'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { LogOut } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  countPendingPosOfflineRecords,
  purgeClientSessionOnLogout,
} from '@/lib/pos/offline-purge';
import { processSyncQueue } from '@/lib/pos/sync-queue';

export function LogoutButton({
  slug,
  className,
  onLoggedOut,
}: {
  slug?: string;
  className?: string;
  onLoggedOut?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [pendingWarningCount, setPendingWarningCount] = useState<number | null>(null);

  async function executeLogout() {
    setBusy(true);
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
      }).catch(() => undefined);
      const summary = await purgeClientSessionOnLogout(slug);

      setPendingWarningCount(null);
      if (summary.remainingPending.total > 0) {
        toast.warning(
          `Sesión cerrada. Se resguardaron ${summary.remainingPending.total} operaciones offline pendientes para sincronizar al reconectar.`
        );
      } else {
        toast.success('Sesión cerrada y cachés locales purgados');
      }
      onLoggedOut?.();
      router.push(slug ? `/t/${slug}/login` : '/login');
      router.refresh();
    } catch {
      toast.error('No se pudo cerrar la sesión');
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    if (busy) return;
    setBusy(true);
    try {
      let pending = await countPendingPosOfflineRecords(slug || undefined);
      if (pending.total > 0 && slug && typeof navigator !== 'undefined' && navigator.onLine) {
        await processSyncQueue(slug).catch(() => undefined);
        pending = await countPendingPosOfflineRecords(slug || undefined);
      }
      if (pending.total > 0) {
        setPendingWarningCount(pending.total);
        setBusy(false);
        return;
      }
      await executeLogout();
    } catch {
      await executeLogout();
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={handleLogout}
        disabled={busy}
        className={cn(
          'flex items-center gap-2.5 w-full px-3.5 py-2.5 rounded-xl text-sm text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 transition-colors font-semibold cursor-pointer',
          className
        )}
      >
        <LogOut className="w-4 h-4 shrink-0" />
        <span>{busy ? 'Cerrando...' : 'Cerrar Sesión'}</span>
      </button>

      <ConfirmDialog
        isOpen={pendingWarningCount !== null}
        variant="danger"
        busy={busy}
        title="Ventas offline pendientes de sincronizar"
        description={`Hay ${pendingWarningCount ?? 0} operación(es) offline pendientes en este equipo. Al cerrar sesión se purgarán todos los datos ya sincronizados y la caché de sesión, resguardando únicamente la cola pendiente hasta reconectar.`}
        confirmLabel="Cerrar sesión y resguardar cola"
        cancelLabel="Cancelar"
        onConfirm={() => void executeLogout()}
        onCancel={() => setPendingWarningCount(null)}
      />
    </>
  );
}
