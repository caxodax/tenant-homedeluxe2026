import test from 'node:test';
import assert from 'node:assert/strict';

import { isValidTenantPublicMediaUrl } from '@/lib/r2';

test('SEC-03: bloquea exfiltración cross-tenant y acceso a carpetas privadas en logo_url / banner_url', () => {
  // Válidos del propio tenant
  assert.equal(isValidTenantPublicMediaUrl('/api/media/tienda-a/logos/logo.webp', 'tienda-a', ['logos', 'branding']), true);
  assert.equal(isValidTenantPublicMediaUrl('/api/media/tienda-a/branding/sm.png', 'tienda-a', ['logos', 'branding']), true);
  assert.equal(isValidTenantPublicMediaUrl('/api/media/tienda-a/banners/hero.webp', 'tienda-a', ['banners', 'branding', 'logos']), true);
  assert.equal(isValidTenantPublicMediaUrl('https://cdn.example.com/logo.png', 'tienda-a', ['logos', 'branding']), true);

  // Cross-tenant bloqueados
  assert.equal(isValidTenantPublicMediaUrl('/api/media/tienda-b/logos/logo.webp', 'tienda-a', ['logos', 'branding']), false);
  assert.equal(isValidTenantPublicMediaUrl('/api/media/tienda-b/proofs/comprobante.webp', 'tienda-a', ['logos', 'branding']), false);

  // Carpetas privadas del propio tenant bloqueadas en logo/banner
  assert.equal(isValidTenantPublicMediaUrl('/api/media/tienda-a/proofs/comprobante.webp', 'tienda-a', ['logos', 'branding']), false);
  assert.equal(isValidTenantPublicMediaUrl('/api/media/tienda-a/payroll/recibo.png', 'tienda-a', ['logos', 'branding']), false);
  assert.equal(isValidTenantPublicMediaUrl('/api/media/tienda-a/treasury/arqueo.jpg', 'tienda-a', ['logos', 'branding']), false);
  assert.equal(isValidTenantPublicMediaUrl('/api/media/tienda-a/shrinkages/merma.jpg', 'tienda-a', ['logos', 'branding']), false);
  assert.equal(isValidTenantPublicMediaUrl('/api/media/tienda-a/fiscal/doc.pdf', 'tienda-a', ['logos', 'branding']), false);

  // Esquemas/traversal bloqueados
  assert.equal(isValidTenantPublicMediaUrl('http://cdn.example.com/logo.png', 'tienda-a', ['logos', 'branding']), false);
  assert.equal(isValidTenantPublicMediaUrl('javascript:alert(1)', 'tienda-a', ['logos', 'branding']), false);
  assert.equal(isValidTenantPublicMediaUrl('/api/media/tienda-a/logos/../proofs/x.png', 'tienda-a', ['logos', 'branding']), false);
});
