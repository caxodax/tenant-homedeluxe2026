'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertCircle, RefreshCw, Store } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function StorefrontSectionError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const params = useParams() as { slug?: string };
  const slug = params?.slug;

  useEffect(() => {
    console.error('[StorefrontSectionError]', error);
  }, [error]);

  return (
    <div
      role="alert"
      className="min-h-[60vh] flex items-center justify-center p-4 sm:p-6"
    >
      <div className="w-full max-w-md rounded-3xl border border-stone-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 sm:p-8 text-center shadow-lg space-y-5">
        <div
          className="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto text-white shadow-xs"
          style={{ backgroundColor: 'var(--tenant-primary, #ea580c)' }}
        >
          <AlertCircle className="w-6 h-6" />
        </div>

        <div className="space-y-1.5">
          <h2 className="text-lg font-extrabold text-stone-900 dark:text-white tracking-tight">
            No pudimos cargar esta página
          </h2>
          <p className="text-xs text-stone-500 dark:text-zinc-400 leading-relaxed">
            Ocurrió un inconveniente temporal al mostrar la tienda. Intenta nuevamente en unos segundos.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
          <Button
            type="button"
            onClick={() => reset()}
            className="min-h-11 px-5 rounded-xl text-white font-bold text-xs gap-2 cursor-pointer"
            style={{ backgroundColor: 'var(--tenant-primary, #ea580c)' }}
          >
            <RefreshCw className="w-4 h-4" />
            <span>Reintentar</span>
          </Button>

          {slug && (
            <Link href={`/t/${slug}`} className="inline-flex">
              <Button
                type="button"
                variant="outline"
                className="w-full min-h-11 px-4 rounded-xl text-xs font-semibold gap-2 cursor-pointer"
              >
                <Store className="w-4 h-4" />
                <span>Ir a la Tienda</span>
              </Button>
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
