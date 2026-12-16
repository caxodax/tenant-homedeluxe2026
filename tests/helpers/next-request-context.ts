import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire } from 'node:module';

const g = globalThis as unknown as { AsyncLocalStorage?: typeof AsyncLocalStorage };
if (!g.AsyncLocalStorage) {
  g.AsyncLocalStorage = AsyncLocalStorage;
}

const require = createRequire(import.meta.url);
const { workAsyncStorage } = require('next/dist/server/app-render/work-async-storage.external');
const { workUnitAsyncStorage } = require('next/dist/server/app-render/work-unit-async-storage.external');
const { RequestCookies } = require('next/dist/server/web/spec-extension/cookies');
const { RequestCookiesAdapter } = require('next/dist/server/web/spec-extension/adapters/request-cookies');

/**
 * Ejecuta Route Handlers App Router protegidos con `cookies()` dentro del AsyncLocalStorage
 * de Next 16 desde Node `--test` sin alterar el código de producción.
 */
export async function withNextRequestCookies<T>(
  cookieHeader: string,
  fn: () => Promise<T>,
  route = '/api/test'
): Promise<T> {
  const sealedCookies = RequestCookiesAdapter.seal(
    new RequestCookies(new Headers(cookieHeader ? { cookie: cookieHeader } : {}))
  );
  return workAsyncStorage.run(
    { route, forceStatic: false, dynamicShouldError: false },
    () =>
      workUnitAsyncStorage.run(
        { type: 'request', phase: 'render', cookies: sealedCookies },
        fn
      )
  );
}
