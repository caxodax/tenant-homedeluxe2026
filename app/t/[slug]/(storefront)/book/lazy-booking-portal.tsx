'use client';

import dynamic from 'next/dynamic';

// CA-02 / PERF-05: Boundary cliente para emitir PublicBookingPortal en chunk asíncrono (0 KB en CATALOG/HYBRID)
export const LazyPublicBookingPortal = dynamic(
  () => import('./public-booking-portal').then((m) => m.PublicBookingPortal),
  {
    ssr: false,
    loading: () => (
      <div className="min-h-[320px] flex items-center justify-center text-sm text-stone-400">
        Cargando agenda...
      </div>
    ),
  }
);
