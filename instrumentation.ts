export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { validateCriticalEnvVars } = await import('@/lib/tenant/defaults');
    const { valid, missingRequired, missingRecommended } = validateCriticalEnvVars();
    if (!valid) {
      console.error(`[MarketOS] Variables de entorno obligatorias faltantes: ${missingRequired.join(', ')}`);
    }
    if (process.env.NODE_ENV === 'production' && missingRecommended.length > 0) {
      console.warn(`[MarketOS] Variables recomendadas para producción no configuradas: ${missingRecommended.join(', ')}`);
    }
  }
}
