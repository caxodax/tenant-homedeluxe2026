'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Download, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'marketos_pwa_prompt_dismissed';

export function PwaRegister() {
  const pathname = usePathname();
  const isOperationalRoute = /^\/t\/[^/]+\/(admin|pos)(\/|$)/.test(pathname || '');
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // En desarrollo local, desregistrar cualquier Service Worker previo en localhost para evitar bucles de recarga
    if (process.env.NODE_ENV !== 'production') {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations().then((registrations) => {
          for (const registration of registrations) {
            registration.unregister();
          }
        });
      }
      return;
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .catch(() => {
          // Non-blocking fallback when SW is disabled
        });
    }

    if (isOperationalRoute) return;

    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true;

    if (isStandalone) return;

    const handleBeforeInstall = (e: Event) => {
      if (sessionStorage.getItem(DISMISS_KEY) === '1') return;
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleInstalled = () => {
      setDeferredPrompt(null);
      setDismissed(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, [isOperationalRoute]);

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setDeferredPrompt(null);
    }
  };

  const handleDismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  if (isOperationalRoute || !deferredPrompt || dismissed) return null;

  return (
    <div className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] sm:bottom-6 left-4 z-40 max-w-[calc(100vw-2rem)] flex items-center gap-1 rounded-2xl bg-zinc-950/95 text-white border border-zinc-800 pl-3.5 pr-1 py-1 shadow-xl backdrop-blur">
      <button
        type="button"
        onClick={handleInstall}
        className="flex items-center gap-2 min-h-11 text-xs font-bold hover:text-lime-400 transition-colors cursor-pointer"
      >
        <Download className="w-4 h-4 text-lime-400" />
        <span>Instalar App en Móvil</span>
      </button>
      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Cerrar sugerencia de instalación"
        className="min-w-11 min-h-11 flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
