'use client';

import { useAdminNavBadges } from '@/app/t/[slug]/(admin)/components/admin-nav-shared';

/**
 * Lee el conteo de comandas activas KDS desde el proveedor central `/nav-badges`
 * (sin descargas completas del endpoint KDS ni timers independientes).
 */
export function useKdsActiveCountBadge(slug: string, isActive = false): number {
  void slug;
  const { kdsCount } = useAdminNavBadges();
  return isActive ? kdsCount : 0;
}

/**
 * Lee el conteo de despachos pendientes Delivery desde el proveedor central `/nav-badges`.
 */
export function useDeliveryPendingCountBadge(slug: string, isActive = false): number {
  void slug;
  const { deliveryCount } = useAdminNavBadges();
  return isActive ? deliveryCount : 0;
}
