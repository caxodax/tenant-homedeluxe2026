import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-perf03-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

async function buildStaffCookieForTenant(slug: string, schemaName: string): Promise<string> {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');

  const res = await pool.query<{
    id: string;
    role: string;
    full_name: string;
    email: string;
    token_version: number;
  }>(
    `SELECT id, role, full_name, email, COALESCE(token_version, 1)::int AS token_version
     FROM "${schemaName}".staff_profiles
     WHERE is_active = true
     ORDER BY CASE WHEN role = 'OWNER' THEN 0 ELSE 1 END, created_at ASC
     LIMIT 1`
  );
  const staff = res.rows[0];
  assert.ok(staff, `Debe existir personal activo en ${schemaName}`);

  const token = createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: staff.id,
    email: staff.email,
    fullName: staff.full_name,
    role: staff.role,
    tenantSlug: slug,
    schemaName,
    ver: Number(staff.token_version || 1),
  });
  return `${STAFF_SESSION_COOKIE}=${token}`;
}

function extractSql(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg && typeof (arg as { text?: unknown }).text === 'string') {
    return (arg as { text: string }).text;
  }
  return '';
}

test('PERF-03: GET /api/admin/[slug]/nav-badges consulta badges en <= 1 SQL tenant y respeta plugins/RBAC', async () => {
  const pgMod = await import('pg');
  const ClientProto = pgMod.default.Client.prototype as unknown as {
    query: (...args: unknown[]) => unknown;
  };
  const { pool, withTenantDb } = await import('@/lib/db');
  const { fetchAdminNavBadges } = await import('@/lib/admin/nav-badges');
  const { GET: navBadgesGet } = await import('@/app/api/admin/[slug]/nav-badges/route');

  const shopCookie = await buildStaffCookieForTenant('shopmarket', 'tenant_shopmarket');
  const homeCookie = await buildStaffCookieForTenant('homedeluxe2026', 'tenant_homedeluxe2026');

  const captured: string[] = [];
  let inTenantTx = false;
  const origClientQuery = ClientProto.query;

  ClientProto.query = function (...args: unknown[]) {
    const sql = extractSql(args[0]).trim();
    if (/^SET LOCAL search_path/i.test(sql)) {
      inTenantTx = true;
    } else if (/^(COMMIT|ROLLBACK)\b/i.test(sql)) {
      inTenantTx = false;
    } else if (inTenantTx && sql && !/^(BEGIN|SAVEPOINT|RELEASE SAVEPOINT)\b/i.test(sql)) {
      captured.push(sql);
    }
    return origClientQuery.apply(this, args);
  };

  try {
    const reqShop = new NextRequest('http://localhost/api/admin/shopmarket/nav-badges');
    const resShop = await withNextRequestCookies(
      shopCookie,
      () => navBadgesGet(reqShop, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/admin/shopmarket/nav-badges'
    );
    assert.equal(resShop.status, 200);
    assert.equal(resShop.headers.get('cache-control'), 'no-store');
    const shopBody = (await resShop.json()) as {
      pendingOrders: number;
      lowStockCount: number;
      kdsActiveCount: number;
      deliveryPendingCount: number;
    };
    assert.equal(typeof shopBody.pendingOrders, 'number');
    assert.equal(typeof shopBody.lowStockCount, 'number');
    assert.equal(typeof shopBody.kdsActiveCount, 'number');
    assert.equal(typeof shopBody.deliveryPendingCount, 'number');
    assert.equal(
      captured.length,
      1,
      `/nav-badges debe ejecutar exactamente 1 SQL dentro del esquema tenant, ejecutó ${captured.length}`
    );

    // Sin permisos -> 0 SQLs dentro de fetchAdminNavBadges
    captured.length = 0;
    const none = await withTenantDb('tenant_shopmarket', null, (client) =>
      fetchAdminNavBadges(client, {
        canOrders: false,
        canInventory: false,
        canKds: false,
        canDelivery: false,
        storeIds: null,
      })
    );
    assert.deepEqual(none, {
      pendingOrders: 0,
      lowStockCount: 0,
      kdsActiveCount: 0,
      deliveryPendingCount: 0,
    });
    assert.equal(captured.length, 0, 'Con permisos denegados no debe emitir SQL de conteo');

    // Tenant sin food_service ni delivery_fleet devuelve kds=0 y delivery=0 sin error
    captured.length = 0;
    const reqHome = new NextRequest('http://localhost/api/admin/homedeluxe2026/nav-badges');
    const resHome = await withNextRequestCookies(
      homeCookie,
      () => navBadgesGet(reqHome, { params: Promise.resolve({ slug: 'homedeluxe2026' }) }),
      '/api/admin/homedeluxe2026/nav-badges'
    );
    assert.equal(resHome.status, 200);
    const homeBody = (await resHome.json()) as {
      kdsActiveCount: number;
      deliveryPendingCount: number;
    };
    assert.equal(homeBody.kdsActiveCount, 0);
    assert.equal(homeBody.deliveryPendingCount, 0);
  } finally {
    ClientProto.query = origClientQuery;
  }

  // Asegurar que el pool sigue sano tras restaurar el prototype
  const ping = await pool.query('SELECT 1 AS ok');
  assert.equal(ping.rows[0]?.ok, 1);
});

test('PERF-03: consolida polling en AdminNavBadgesProvider, elimina duplicados y evita doble TENANT_ORDERS_DOM_EVENT', async () => {
  const navSharedSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/components/admin-nav-shared.tsx'),
    'utf8'
  );
  assert.match(navSharedSrc, /\/api\/admin\/\$\{slug\}\/nav-badges/);
  assert.match(navSharedSrc, /NAV_BADGES_COOLDOWN_MS = 15_000/);
  assert.match(navSharedSrc, /document\.visibilityState === 'visible'/);
  assert.equal(navSharedSrc.includes('useKdsActiveCountBadge'), false);
  assert.equal(navSharedSrc.includes('useDeliveryPendingCountBadge'), false);

  const moduleBadgesSrc = fs.readFileSync(
    path.join(ROOT, 'components/admin/module-badges.tsx'),
    'utf8'
  );
  assert.equal(moduleBadgesSrc.includes('fetch('), false);
  assert.equal(moduleBadgesSrc.includes('setInterval('), false);
  assert.match(moduleBadgesSrc, /useAdminNavBadges/);

  const lowStockSrc = fs.readFileSync(
    path.join(ROOT, 'components/admin/low-stock-notification.tsx'),
    'utf8'
  );
  assert.equal(lowStockSrc.includes('setInterval('), false);
  assert.equal(lowStockSrc.includes("addEventListener('focus'"), false);
  assert.match(lowStockSrc, /if \(nextOpen\) void fetchAlerts\(\)/);
  assert.match(lowStockSrc, /useAdminNavBadges/);

  const newOrderSrc = fs.readFileSync(
    path.join(ROOT, 'components/admin/new-order-notification.tsx'),
    'utf8'
  );
  const dispatchMatches = newOrderSrc.match(/new CustomEvent\(TENANT_ORDERS_DOM_EVENT/g) || [];
  assert.equal(
    dispatchMatches.length,
    1,
    `NewOrderNotification debe despachar TENANT_ORDERS_DOM_EVENT exactamente 1 vez (encontradas: ${dispatchMatches.length})`
  );
  assert.equal(newOrderSrc.includes('orders?summary=1'), false);
});

test('PERF-03: KDS resuelve schema real con guiones, agrupa ráfagas Realtime y Citas desacopla catalog + ref', async () => {
  const { resolveKdsRealtimeSchema, createDebouncedInvoker, getKdsTimeStatus } = await import(
    '@/lib/plugins/food-service-shared'
  );

  // Esquema Realtime real incluso con slug con guion
  assert.equal(resolveKdsRealtimeSchema('tenant_mi_cafe', 'mi-cafe'), 'tenant_mi_cafe');
  assert.equal(resolveKdsRealtimeSchema(null, 'mi-cafe'), 'tenant_mi_cafe');

  const nowMs = Date.UTC(2026, 11, 10, 12, 20, 0);
  const firedAt = new Date(nowMs - 19 * 60_000).toISOString();
  assert.deepEqual(getKdsTimeStatus(firedAt, 12, null, nowMs), {
    elapsedMinutes: 19,
    level: 'DANGER',
  });

  // Debounce: 5 inserciones rápidas => 1 ejecución
  let calls = 0;
  const debounced = createDebouncedInvoker(() => {
    calls += 1;
  }, 40);
  for (let i = 0; i < 5; i += 1) {
    debounced.trigger();
  }
  await new Promise((r) => setTimeout(r, 95));
  assert.equal(calls, 1, '5 disparos consecutivos deben agruparse en exactamente 1 refetch');

  debounced.trigger();
  debounced.cancel();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(calls, 1, 'cancel() debe abortar ejecución pendiente');

  // Verificar Server Component -> Client Component en KDS con Broadcast HMAC y estabilidad de deps
  const kdsPageSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/kds/page.tsx'),
    'utf8'
  );
  assert.match(kdsPageSrc, /dbSchemaName=\{ctx\.tenant\.db_schema_name\}/);
  assert.match(kdsPageSrc, /deriveTenantRealtimeChannelName\(ctx\.tenant\.slug,\s*'kds'\)/);
  assert.match(kdsPageSrc, /KitchenDisplayClient/);

  const kdsClientSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/kds/kds-client.tsx'),
    'utf8'
  );
  assert.equal(kdsClientSrc.includes('postgres_changes'), false);
  assert.match(kdsClientSrc, /subscribeToTenantKds/);
  assert.match(kdsClientSrc, /createDebouncedInvoker/);
  assert.match(kdsClientSrc, /\}, \[slug, realtimeChannelName, initialStoreId\]\);/);
  assert.match(kdsClientSrc, /audioCtxRef\.current\.close\(\)/);

  // Verificar appointments-console.tsx: catalog único + loadBookings sin catalog + ref en Realtime
  const apptSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/appointments/appointments-console.tsx'),
    'utf8'
  );
  assert.match(apptSrc, /\/appointments\/catalog[\s\S]*?\}, \[slug\]\);/);
  assert.match(
    apptSrc,
    /const loadBookings = useCallback[\s\S]*?\}, \[slug, storeFilter, statusFilter, dateFilter, debouncedSearchQ\]\);/
  );
  assert.match(
    apptSrc,
    /subscribeToTenantAppointments\([\s\S]*?loadBookingsRef\.current\(\)[\s\S]*?\}, \[slug, realtimeChannelName\]\);/
  );
});
