import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.AUTH_SESSION_SECRET = 'test-secret-key-minimum-32-chars-for-marketos-security-audit';

import {
  isValidTenantProofUrl,
  signPrivateMediaUrl,
  verifyPrivateMediaSignature,
} from '@/lib/r2';
import {
  createOrderAccessToken,
  verifyOrderAccessToken,
} from '@/lib/auth/session';
import {
  deriveTenantRealtimeChannelName,
  maskRealtimeCustomerName,
} from '@/lib/realtime/channel-auth';

test('SEC-01: isValidTenantProofUrl confina comprobantes a proofs del propio tenant', () => {
  assert.equal(isValidTenantProofUrl('/api/media/tienda-a/proofs/123-pago.webp', 'tienda-a'), true);
  assert.equal(isValidTenantProofUrl('/api/media/tienda-a/payment-proofs/recibo.png', 'tienda-a'), true);

  assert.equal(isValidTenantProofUrl('/api/media/tienda-b/proofs/123.webp', 'tienda-a'), false);
  assert.equal(isValidTenantProofUrl('/api/media/tienda-a/payroll/nomina.pdf', 'tienda-a'), false);
  assert.equal(isValidTenantProofUrl('/api/media/tienda-a/fiscal/factura.xml', 'tienda-a'), false);
  assert.equal(isValidTenantProofUrl('/api/media/tienda-a/proofs/../fiscal/a.xml', 'tienda-a'), false);
  assert.equal(isValidTenantProofUrl('https://evil.example/proof.jpg', 'tienda-a'), false);
});

test('SEC-01: signPrivateMediaUrl rechaza cruces de tenant/carpeta y aísla firma por tenant', () => {
  assert.equal(
    signPrivateMediaUrl('/api/media/tienda-b/proofs/recibo.webp', { expectedSlug: 'tienda-a' }),
    null
  );
  assert.equal(
    signPrivateMediaUrl('/api/media/tienda-a/payroll/recibo.pdf', { expectedSlug: 'tienda-a' }),
    null
  );
  assert.equal(
    signPrivateMediaUrl('/api/media/tienda-a/fiscal/factura.xml', { expectedSlug: 'tienda-a' }),
    null
  );

  const signed = signPrivateMediaUrl('/api/media/tienda-a/proofs/recibo.webp', {
    expectedSlug: 'tienda-a',
  });
  assert.ok(signed && signed.includes('?exp=') && signed.includes('&sig='));
  const parsed = new URL(`https://local.test${signed}`);
  const exp = parsed.searchParams.get('exp');
  const sig = parsed.searchParams.get('sig');

  assert.equal(verifyPrivateMediaSignature('tienda-a/proofs/recibo.webp', exp, sig), true);
  // Firma de tienda-a no sirve para misma ruta bajo tienda-b ni para carpeta payroll
  assert.equal(verifyPrivateMediaSignature('tienda-b/proofs/recibo.webp', exp, sig), false);
  assert.equal(verifyPrivateMediaSignature('tienda-a/payroll/recibo.webp', exp, sig), false);
});

test('SEC-01: order-success capability token enlaza slug y orderId estrictamente', () => {
  const orderId = '11111111-1111-4111-8111-111111111111';
  const token = createOrderAccessToken('tienda-a', orderId, 600);

  assert.equal(verifyOrderAccessToken(token, 'tienda-a', orderId), true);
  assert.equal(verifyOrderAccessToken(undefined, 'tienda-a', orderId), false);
  assert.equal(verifyOrderAccessToken(token, 'tienda-b', orderId), false);
  assert.equal(verifyOrderAccessToken(token, 'tienda-a', '22222222-2222-4222-8222-222222222222'), false);
  assert.equal(verifyOrderAccessToken(createOrderAccessToken('tienda-a', orderId, -10), 'tienda-a', orderId), false);
});

test('SEC-01: canales Realtime son opacos, unificados y enmascaran apellido', () => {
  const ordA = deriveTenantRealtimeChannelName('tienda-a', 'orders');
  const ordB = deriveTenantRealtimeChannelName('tienda-b', 'orders');
  const apptA = deriveTenantRealtimeChannelName('tienda-a', 'appointments');

  assert.match(ordA, /^rt_[0-9a-f]{32}$/);
  assert.notEqual(ordA, 'tenant:tienda-a:orders');
  assert.notEqual(ordA, ordB);
  assert.notEqual(ordA, apptA);

  assert.equal(maskRealtimeCustomerName('María Fernanda Pérez'), 'María F.');
  assert.equal(maskRealtimeCustomerName('Carlos'), 'Carlos');

  const ordersLines = fs
    .readFileSync(path.resolve(process.cwd(), 'lib/realtime/tenant-orders-channel.ts'), 'utf8')
    .split('\n').length;
  const apptsLines = fs
    .readFileSync(path.resolve(process.cwd(), 'lib/realtime/tenant-appointments-channel.ts'), 'utf8')
    .split('\n').length;
  assert.ok(ordersLines <= 36, `tenant-orders-channel.ts tiene ${ordersLines} líneas`);
  assert.ok(apptsLines <= 36, `tenant-appointments-channel.ts tiene ${apptsLines} líneas`);
});
