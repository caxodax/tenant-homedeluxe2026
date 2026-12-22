'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertTriangle, LayoutDashboard, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function PosSectionError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const params = useParams() as { slug?: string };
  const slug = params?.slug;

  useEffect(() => {
    console.error('[PosSectionError]', error);
  }, [error]);

  return (
    <div
      role="alert"
      className="min-h-screen flex items-center justify-center p-6 bg-slate-900 text-slate-100"
    >
      <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-950/90 p-6 sm:p-8 text-center shadow-2xl space-y-5">
        <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>

        <div className="space-y-1.5">
          <h2 className="text-lg font-extrabold text-white tracking-tight">
            Error en la terminal POS
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            La vista de caja encontró una interrupción inesperada. Tus operaciones locales pendientes no se han eliminado.
          </p>
          {error.digest && (
            <p className="text-[10px] font-mono text-slate-500 pt-1">
              Ref: {error.digest}
            </p>
          )}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
          <Button
            type="button"
            onClick={() => reset()}
            className="min-h-11 px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Reintentar</span>
          </Button>

          {slug && (
            <Link href={`/t/${slug}/admin`} className="inline-flex">
              <Button
                type="button"
                variant="outline"
                className="w-full min-h-11 px-4 rounded-xl border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 text-xs font-semibold gap-2 cursor-pointer"
              >
                <LayoutDashboard className="w-4 h-4" />
                <span>Volver al Admin</span>
              </Button>
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
