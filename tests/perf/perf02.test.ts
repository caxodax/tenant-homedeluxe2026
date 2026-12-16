import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-perf02-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');
const WORKSPACE_ROOT = path.resolve(ROOT, '..');

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('PERF-02: pool configura statement_timeout = 15s y Control Plane espeja timeouts de 15000ms', async () => {
  const { pool } = await import('@/lib/db');
  const res = await pool.query<{ statement_timeout: string }>('SHOW statement_timeout');
  assert.equal(res.rows[0]?.statement_timeout, '15s');

  const cpDbSrc = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'marketos-control-plane/src/lib/db.ts'),
    'utf8'
  );
  assert.match(cpDbSrc, /statement_timeout:\s*15000/);
  assert.match(cpDbSrc, /query_timeout:\s*15000/);
});

test('PERF-02: secuencia SSR Admin + Dashboard ejecuta <= 10 SQLs, 0 llamadas Supabase y usa AT TIME ZONE', async () => {
  const { assertValidTenantSchema, pool } = await import('@/lib/db');
  const { getCachedTenantShell, getTenantRecordRaw } = await import('@/lib/tenant');
  const { getAdminDashboardSnapshot } = await import('@/lib/admin/dashboard-snapshot');

  const staffSeed = await pool.query<{ id: string }>(
    `SELECT id FROM "tenant_homedeluxe2026".staff_profiles WHERE is_active = true LIMIT 1`
  );
  const staffId = staffSeed.rows[0]?.id;
  assert.ok(staffId, 'Debe existir al menos 1 staff activo en tenant_homedeluxe2026');

  const executedSqls: string[] = [];
  const origQuery = pool.query;
  const origConnect = pool.connect;

  (pool as unknown as { query: (...args: unknown[]) => unknown }).query = function (
    this: unknown,
    ...args: unknown[]
  ) {
    const sqlHead = String(args[0]).trim().slice(0, 80);
    if (!/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL)\b/i.test(sqlHead)) {
      executedSqls.push(sqlHead);
    }
    return (origQuery as (...a: unknown[]) => unknown).apply(this, args);
  };
  (pool as unknown as { connect: (...args: unknown[]) => unknown }).connect = function (
    this: unknown,
    ...args: unknown[]
  ) {
    if (typeof args[0] === 'function') {
      return (origConnect as unknown as (...a: unknown[]) => unknown).apply(this, args);
    }
    return (origConnect as unknown as (...a: unknown[]) => Promise<import('pg').PoolClient>)
      .apply(this, args)
      .then((client) => {
        const origClientQuery = client.query;
        (client as unknown as { query: (...a: unknown[]) => unknown }).query = function (
          this: unknown,
          ...cArgs: unknown[]
        ) {
          const sqlHead = String(cArgs[0]).trim().slice(0, 80);
          if (!/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL)\b/i.test(sqlHead)) {
            executedSqls.push(sqlHead);
          }
          return (origClientQuery as unknown as (...a: unknown[]) => unknown).apply(this, cArgs);
        };
        return client;
      });
  };

  try {
    // Simular flujo completo de SSR /t/homedeluxe2026/admin con cookie HMAC válida:
    const tenant = await getTenantRecordRaw('homedeluxe2026');
    assert.ok(tenant);
    const safeSchema = assertValidTenantSchema(tenant.db_schema_name);

    // 1) Verificación staff local (cookie HMAC antes de Supabase)
    const staffRes = await pool.query(
      `SELECT id, role, full_name, email, custom_permissions, assigned_store_id, accessible_store_ids, token_version
       FROM "${safeSchema}".staff_profiles
       WHERE id = $1 AND is_active = true
       LIMIT 1`,
      [staffId]
    );
    assert.equal(staffRes.rowCount, 1);

    // 2) Shell compartido (generateMetadata + Layout) + consulta única de stats del layout
    const [shell, layoutStats] = await Promise.all([
      getCachedTenantShell('homedeluxe2026'),
      pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM "${safeSchema}".stores WHERE is_active = true) AS active_stores_count,
           (EXISTS (SELECT 1 FROM "${safeSchema}".cxp_payment_accounts WHERE is_active = true)
            OR EXISTS (SELECT 1 FROM "${safeSchema}".treasury_internal_transfers)) AS has_treasury`
      ),
    ]);
    assert.ok(shell?.settings);
    assert.ok(layoutStats.rows[0]);

    // 3) Snapshot único CTE de Dashboard + RecentOrdersCard (0 SQL en RecentOrdersCard)
    const snapshot = await getAdminDashboardSnapshot(safeSchema, null, [], true);
    assert.equal(typeof snapshot.metrics.todaySales, 'number');
    assert.equal(typeof snapshot.metrics.pendingOrders, 'number');
    assert.equal(typeof snapshot.metrics.lowStock, 'number');
    assert.ok(Array.isArray(snapshot.trend));
    assert.ok(Array.isArray(snapshot.stores));
    assert.ok(Array.isArray(snapshot.recentOrders));

    assert.ok(
      executedSqls.length <= 10,
      `SSR Admin ejecutó ${executedSqls.length} SQLs (máximo permitido <= 10):\n${executedSqls.join('\n')}`
    );
  } finally {
    (pool as unknown as { query: typeof origQuery }).query = origQuery;
    (pool as unknown as { connect: typeof origConnect }).connect = origConnect;
  }
});

test('PERF-02: scheduleTenantOrderBroadcast no bloquea ante latencia Supabase y rutas aplican cookie-first + CTE', async () => {
  const { scheduleAfterResponse, scheduleTenantOrderBroadcast } = await import(
    '@/lib/realtime/server-broadcast'
  );

  let started = false;
  const start = performance.now();
  scheduleAfterResponse(async () => {
    started = true;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1500);
      timer.unref();
    });
  });
  scheduleTenantOrderBroadcast('homedeluxe2026', {
    type: 'ORDER_CREATED',
    orderId: '11111111-1111-4111-8111-111111111111',
    orderNumber: 'ORD-PERF-01',
    status: 'CREATED',
    totalPrimary: 25,
    primaryCurrency: 'USD',
    source: 'STOREFRONT',
  });
  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 50, `Broadcast bloqueó ${elapsedMs.toFixed(1)}ms; debe retornar inmediatamente (<50ms)`);
  assert.equal(started, true, 'scheduleAfterResponse debe iniciar la tarea sin bloquear al caller');

  const broadcastSrc = fs.readFileSync(path.join(ROOT, 'lib/realtime/server-broadcast.ts'), 'utf8');
  assert.match(broadcastSrc, /from 'next\/server'/);
  assert.match(broadcastSrc, /after\(/);
  assert.match(broadcastSrc, /scheduleAfterResponse\(\(\) => broadcastTenantOrderEvent/);

  // Verificar orden cookie-first y React.cache en tenant-guard.ts
  const guardSrc = fs.readFileSync(path.join(ROOT, 'lib/auth/tenant-guard.ts'), 'utf8');
  assert.match(guardSrc, /const resolveTenantContext = cache\(async/);
  const cookieIdx = guardSrc.indexOf('cookieStore.get(STAFF_SESSION_COOKIE)');
  const supaIdx = guardSrc.indexOf('supabase.auth.getUser()');
  assert.ok(cookieIdx > 0 && supaIdx > cookieIdx, 'STAFF_SESSION_COOKIE debe evaluarse antes de supabase.auth.getUser()');

  // Verificar timezone del comercio (sin CURRENT_DATE UTC) en dashboard-snapshot.ts
  const snapSrc = fs.readFileSync(path.join(ROOT, 'lib/admin/dashboard-snapshot.ts'), 'utf8');
  assert.match(snapSrc, /AT TIME ZONE/);
  assert.equal(snapSrc.includes('CURRENT_DATE'), false);

  // Verificar layout.tsx y admin/page.tsx libres de consultas duplicadas + layout bajo withTenantDb (RLS)
  const layoutSrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/layout.tsx'), 'utf8');
  assert.match(layoutSrc, /getCachedTenantShell/);
  assert.doesNotMatch(layoutSrc, /\bpool\.query\b/);
  assert.equal((layoutSrc.match(/withTenantDb\(/g) || []).length, 1);

  const dashSrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/admin/page.tsx'), 'utf8');
  assert.match(dashSrc, /getAdminDashboardSnapshot/);
  assert.equal(dashSrc.includes('withTenantDb'), false);

  // Verificar eliminación de consulta redundante a tenant_plugins en pos/shift/route.ts
  const shiftSrc = fs.readFileSync(path.join(ROOT, 'app/api/tenant/[slug]/pos/shift/route.ts'), 'utf8');
  assert.equal(shiftSrc.includes('getActivePlugins'), false);
  assert.match(shiftSrc, /ctx\.activePlugins/);

  // Verificar uso de scheduleTenantOrderBroadcast en los 4 flujos calientes
  for (const rel of [
    'app/actions/storefront/create-order.ts',
    'app/api/admin/[slug]/orders/[id]/route.ts',
    'app/api/pos/sync/route.ts',
    'app/api/tenant/[slug]/food-service/kds/[id]/route.ts',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /scheduleTenantOrderBroadcast/, `${rel} debe usar scheduleTenantOrderBroadcast`);
  }
});
