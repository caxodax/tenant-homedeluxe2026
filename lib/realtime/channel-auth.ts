import crypto from 'crypto';
import { getSessionSecret } from '../auth/session';

/**
 * Deriva un nombre de canal opaco de 128 bits por tenant y tópico usando HMAC-SHA256.
 * Impide suscripciones anónimas por nombre predecible (`tenant:${slug}:orders`) usando la ANON_KEY.
 */
export function deriveTenantRealtimeChannelName(
  slug: string,
  topic: 'orders' | 'appointments' | 'kds'
): string {
  const normalizedSlug = slug.toLowerCase().trim();
  const digest = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`realtime-ch:v1:${normalizedSlug}:${topic}`)
    .digest('hex')
    .slice(0, 32);
  return `rt_${digest}`;
}

/**
 * Enmascara apellidos en payloads Broadcast para evitar fuga de PII completa en tránsito Realtime.
 */
export function maskRealtimeCustomerName(fullName?: string | null): string | undefined {
  const clean = String(fullName || '').trim();
  if (!clean) return undefined;
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[1][0]}.`;
}
