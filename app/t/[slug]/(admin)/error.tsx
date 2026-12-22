'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertTriangle, Home, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function AdminSectionError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const params = useParams() as { slug?: string };
  const slug = params?.slug;

  useEffect(() => {
    console.error('[AdminSectionError]', error);
  }, [error]);

  return (
    <div
      role="alert"
      className="min-h-[55vh] flex items-center justify-center p-4 sm:p-6"
    >
      <div className="w-full max-w-md rounded-3xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] p-6 sm:p-8 text-center shadow-sm space-y-5">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>

        <div className="space-y-1.5">
          <h2 className="text-lg font-extrabold text-stone-900 dark:text-white tracking-tight">
            Ocurrió un error en esta sección
          </h2>
          <p className="text-xs text-stone-500 dark:text-zinc-400 leading-relaxed">
            No pudimos completar la carga de la vista administrativa. Puedes reintentar ahora o volver al inicio del panel.
          </p>
          {error.digest && (
            <p className="text-[10px] font-mono text-stone-400 dark:text-zinc-500 pt-1">
              Ref: {error.digest}
            </p>
          )}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
          <Button
            type="button"
            onClick={() => reset()}
            className="min-h-11 sm:min-h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Reintentar</span>
          </Button>

          {slug && (
            <Link href={`/t/${slug}/admin`} className="inline-flex">
              <Button
                type="button"
                variant="outline"
                className="w-full min-h-11 sm:min-h-10 px-4 rounded-xl text-xs font-semibold gap-2 cursor-pointer"
              >
                <Home className="w-4 h-4" />
                <span>Ir al Panel</span>
              </Button>
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
