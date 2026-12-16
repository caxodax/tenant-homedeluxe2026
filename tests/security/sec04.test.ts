import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type https from 'node:https';
import type { IncomingMessage } from 'node:http';

import {
  SafeFetchError,
  assertSafeExternalUrl,
  isBlockedIpAddress,
  safeExternalFetch,
} from '@/lib/security/safe-fetch';
import { decryptEdiSecret, encryptEdiSecret } from '@/lib/fiscal/crypto';

test('SEC-04: isBlockedIpAddress bloquea rangos privados/reservados IPv4 e IPv6 y permite IPs públicas', () => {
  // IPv4 bloqueadas
  assert.equal(isBlockedIpAddress('127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('10.0.0.5'), true);
  assert.equal(isBlockedIpAddress('172.16.0.1'), true);
  assert.equal(isBlockedIpAddress('172.31.255.254'), true);
  assert.equal(isBlockedIpAddress('192.168.1.10'), true);
  assert.equal(isBlockedIpAddress('169.254.169.254'), true); // Cloud metadata
  assert.equal(isBlockedIpAddress('100.64.12.1'), true); // CGNAT
  assert.equal(isBlockedIpAddress('0.0.0.0'), true);
  assert.equal(isBlockedIpAddress('224.0.0.1'), true); // Multicast

  // IPv6 bloqueadas (incluyendo mapeadas y NAT64)
  assert.equal(isBlockedIpAddress('::1'), true);
  assert.equal(isBlockedIpAddress('::'), true);
  assert.equal(isBlockedIpAddress('fc00::1'), true);
  assert.equal(isBlockedIpAddress('fd12:3456:789a::1'), true);
  assert.equal(isBlockedIpAddress('fe80::1'), true);
  assert.equal(isBlockedIpAddress('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('::ffff:7f00:1'), true);
  assert.equal(isBlockedIpAddress('::ffff:169.254.169.254'), true);
  assert.equal(isBlockedIpAddress('64:ff9b::10.0.0.1'), true);

  // IPs públicas permitidas
  assert.equal(isBlockedIpAddress('1.1.1.1'), false);
  assert.equal(isBlockedIpAddress('8.8.8.8'), false);
  assert.equal(isBlockedIpAddress('172.32.0.1'), false);
  assert.equal(isBlockedIpAddress('2606:4700:4700::1111'), false);
});

test('SEC-04: assertSafeExternalUrl rechaza HTTP, credenciales embebidas, hosts locales y DNS rebinding', async () => {
  await assert.rejects(
    () => assertSafeExternalUrl('http://api.example.com/edi'),
    (err: unknown) => err instanceof SafeFetchError && err.statusCode === 400
  );

  await assert.rejects(
    () => assertSafeExternalUrl('https://user:pass@api.example.com/edi'),
    SafeFetchError
  );

  await assert.rejects(
    () => assertSafeExternalUrl('https://localhost:8443/health'),
    SafeFetchError
  );

  await assert.rejects(
    () => assertSafeExternalUrl('https://redis.internal/ping'),
    SafeFetchError
  );

  await assert.rejects(
    () => assertSafeExternalUrl('https://169.254.169.254/latest/meta-data/'),
    SafeFetchError
  );

  // DNS devolviendo IP privada
  await assert.rejects(
    () =>
      assertSafeExternalUrl('https://evil.example.com/webhook', {
        lookup: async () => [{ address: '127.0.0.1', family: 4 }],
      }),
    SafeFetchError
  );

  // DNS dual (pública + privada): debe fallar todo si cualquiera es privada
  await assert.rejects(
    () =>
      assertSafeExternalUrl('https://mixed.example.com/webhook', {
        lookup: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '10.0.0.4', family: 4 },
        ],
      }),
    SafeFetchError
  );

  // DNS devolviendo IPv4 pública válida
  const safe = await assertSafeExternalUrl('https://edi.example.com/v1/dispatch', {
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
  });
  assert.equal(safe.address, '93.184.216.34');
  assert.equal(safe.family, 4);
  assert.equal(safe.url.hostname, 'edi.example.com');
});

test('SEC-04: encryptEdiSecret / decryptEdiSecret falla cerrado sin secreto >= 32 chars y hace roundtrip válido', () => {
  const prevEdi = process.env.EDI_CONFIG_SECRET;
  const prevAuth = process.env.AUTH_SESSION_SECRET;

  try {
    delete process.env.EDI_CONFIG_SECRET;
    delete process.env.AUTH_SESSION_SECRET;
    assert.throws(() => encryptEdiSecret('secret-token'), /32 caracteres/);

    process.env.EDI_CONFIG_SECRET = 'demasiado-corto';
    assert.throws(() => encryptEdiSecret('secret-token'), /32 caracteres/);

    process.env.EDI_CONFIG_SECRET = '0123456789abcdef0123456789abcdef-edi-key';
    const cipher = encryptEdiSecret('edi-live-token-9988');
    assert.notEqual(cipher, 'edi-live-token-9988');
    assert.equal(cipher.split(':').length, 3);
    assert.equal(decryptEdiSecret(cipher), 'edi-live-token-9988');
  } finally {
    if (prevEdi === undefined) delete process.env.EDI_CONFIG_SECRET;
    else process.env.EDI_CONFIG_SECRET = prevEdi;

    if (prevAuth === undefined) delete process.env.AUTH_SESSION_SECRET;
    else process.env.AUTH_SESSION_SECRET = prevAuth;
  }
});

test('SEC-04: safeExternalFetch rechaza respuestas 302 redirect hacia red interna', async () => {
  const fakeRequest = ((
    _opts: unknown,
    cb?: (res: IncomingMessage) => void
  ) => {
    const req = new EventEmitter() as EventEmitter & {
      setTimeout: (ms: number, fn: () => void) => void;
      destroy: (err?: Error) => void;
      write: (chunk: unknown) => void;
      end: () => void;
    };
    req.setTimeout = () => {};
    req.destroy = () => {};
    req.write = () => {};
    req.end = () => {
      const res = new EventEmitter() as EventEmitter & {
        statusCode?: number;
        headers: Record<string, string>;
        resume: () => void;
        destroy: () => void;
      };
      res.statusCode = 302;
      res.headers = { location: 'http://169.254.169.254/latest/meta-data/' };
      res.resume = () => {};
      res.destroy = () => {};
      cb?.(res as unknown as IncomingMessage);
    };
    return req;
  }) as unknown as typeof https.request;

  await assert.rejects(
    () =>
      safeExternalFetch(
        'https://edi.example.com/redirect',
        { method: 'GET' },
        {
          lookup: async () => [{ address: '93.184.216.34', family: 4 }],
          request: fakeRequest,
        }
      ),
    (err: unknown) =>
      err instanceof SafeFetchError &&
      err.statusCode === 400 &&
      /Redirecciones HTTP/i.test(err.message)
  );
});
