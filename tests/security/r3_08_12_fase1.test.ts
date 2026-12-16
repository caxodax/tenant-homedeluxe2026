import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { NextRequest } from 'next/server';

const MASTER_DB_URL =
  process.env.DATABASE_URL || 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.DATABASE_URL ??= MASTER_DB_URL;
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-r308-12-app-test-key';
delete process.env.IMPERSONATION_SECRET;

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCHEMA = 'tenant_homedeluxe2026';
const SLUG = 'homedeluxe2026';
const FS_SCHEMA = 'tenant_garagechilling53';
const FS_SLUG = 'garagechilling53';

function saveEnv(keys: string[]): Record<string, string | undefined> {
  const prev: Record<string, string | undefined> = {};
  for (const k of keys) prev[k] = process.env[k];
  return prev;
}

function restoreEnv(prev: Record<string, string | undefined>): void {
  for (const [k, v] of Object.entries(prev)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

async function ensurePluginsActive(
  pool: import('pg').Pool,
  tenantId: string,
  slug: string,
  pluginIds: string[]
): Promise<() => Promise<void>> {
  const { invalidateTenantCache } = await import('@/lib/tenant');
  const prevRows = new Map<string, boolean | null>();

  for (const pid of pluginIds) {
    const r = await pool.query<{ is_active: boolean }>(
      `SELECT is_active FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = $2`,
      [tenantId, pid]
    );
    prevRows.set(pid, (r.rowCount || 0) > 0 ? Boolean(r.rows[0].is_active) : null);
    await pool.query(
      `INSERT INTO platform.tenant_plugins (tenant_id, plugin_id, is_active)
       VALUES ($1, $2, true)
       ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET is_active = true`,
      [tenantId, pid]
    );
  }
  invalidateTenantCache(slug);

  return async () => {
    for (const [pid, wasActive] of prevRows.entries()) {
      if (wasActive === null) {
        await pool.query(`DELETE FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = $2`, [
          tenantId,
          pid,
        ]);
      } else {
        await pool.query(
          `UPDATE platform.tenant_plugins SET is_active = $3 WHERE tenant_id = $1 AND plugin_id = $2`,
          [tenantId, pid, wasActive]
        );
      }
    }
    invalidateTenantCache(slug);
  };
}

async function runRolledBack<T>(
  pool: import('pg').Pool,
  fn: (client: import('pg').PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('ROLLBACK');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

test.after(async () => {
  const { closeAllRedisCacheClients } = await import('@/cache-handler.mjs');
  const { pool } = await import('@/lib/db');
  await closeAllRedisCacheClients();
  await pool.end();
});

test('R3-08: políticas RBAC sin bypass MANAGER, aislamiento multi-sucursal en catálogo/agenda/mesas/CxC/delivery', async () => {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, hashPassword, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { isFinanceOrAdmin, canTransitionOrderStatus } = await import('@/lib/security/rbac-policy');
  const { canManageAppointmentsCatalog } = await import('@/lib/plugins/appointments-server');

  const settingsRoute = await import('@/app/api/admin/[slug]/settings/route');
  const pmRoute = await import('@/app/api/admin/[slug]/payment-methods/route');
  const catsRoute = await import('@/app/api/admin/[slug]/categories/route');
  const prodIdRoute = await import('@/app/api/admin/[slug]/products/[id]/route');
  const apptCatRoute = await import('@/app/api/admin/[slug]/appointments/catalog/route');
  const apptPayRoute = await import('@/app/api/admin/[slug]/appointments/payments/route');
  const apptIcsRoute = await import('@/app/api/tenant/[slug]/appointments/ics/[code]/route');
  const fsActionsRoute = await import('@/app/api/tenant/[slug]/food-service/tables/[id]/actions/route');
  const cxcPayRoute = await import('@/app/api/admin/[slug]/cxc/payments/route');
  const dispatchAssignRoute = await import('@/app/api/tenant/[slug]/delivery/dispatches/[id]/assign/route');

  // 1. Unit RBAC policies
  assert.equal(isFinanceOrAdmin({ role: 'MANAGER', customPermissions: ['orders'] }), false);
  assert.equal(isFinanceOrAdmin({ role: 'MANAGER', customPermissions: ['finance'] }), true);
  assert.equal(isFinanceOrAdmin({ role: 'OWNER' }), true);
  assert.equal(canTransitionOrderStatus({ role: 'SPECIALIST' }, 'CREATED', 'CONFIRMED').allowed, false);
  assert.equal(
    canTransitionOrderStatus({ role: 'CASHIER', customPermissions: ['orders'] }, 'CREATED', 'CONFIRMED').allowed,
    false
  );
  assert.equal(
    canTransitionOrderStatus({ role: 'CASHIER', customPermissions: ['pos', 'orders'] }, 'CREATED', 'CONFIRMED').allowed,
    true
  );

  const mockCtxNoSettings = {
    isSuperAdmin: false,
    staff: { role: 'MANAGER', custom_permissions: ['appointments', 'orders'] },
  } as unknown as import('@/lib/auth/tenant-guard').TenantStaffContext;
  assert.equal(canManageAppointmentsCatalog(mockCtxNoSettings), false);
  const mockCtxWithSettings = {
    isSuperAdmin: false,
    staff: { role: 'MANAGER', custom_permissions: ['appointments', 'settings'] },
  } as unknown as import('@/lib/auth/tenant-guard').TenantStaffContext;
  assert.equal(canManageAppointmentsCatalog(mockCtxWithSettings), true);

  const ts = Date.now();
  const tenantRow = (
    await pool.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`, [SLUG])
  ).rows[0];
  const fsTenantRow = (
    await pool.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`, [FS_SLUG])
  ).rows[0];
  assert.ok(tenantRow?.id && fsTenantRow?.id);

  const restorePlugins = await ensurePluginsActive(pool, tenantRow.id, SLUG, [
    'appointments_booking',
    'credit_cxc',
    'delivery_fleet',
  ]);
  const restoreFsPlugins = await ensurePluginsActive(pool, fsTenantRow.id, FS_SLUG, ['food_service']);

  const storeARow = (
    await pool.query<{ id: string }>(`SELECT id FROM "${SCHEMA}".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`)
  ).rows[0];
  const fsStoreARow = (
    await pool.query<{ id: string }>(`SELECT id FROM "${FS_SCHEMA}".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`)
  ).rows[0];
  const prodRow = (
    await pool.query<{ id: string; min_stock_alert: number }>(
      `SELECT id, COALESCE(min_stock_alert, 5)::int AS min_stock_alert FROM "${SCHEMA}".products WHERE deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`
    )
  ).rows[0];
  assert.ok(storeARow?.id && fsStoreARow?.id && prodRow?.id);

  const storeAId = storeARow.id;
  const fsStoreAId = fsStoreARow.id;
  const prodId = prodRow.id;
  const origProdMinAlert = prodRow.min_stock_alert;

  let storeBId = '';
  let mgrAId = '';
  let kitchenId = '';
  let specId = '';
  let custId = '';
  let specApptId = '';
  let svcApptId = '';
  let resBId = '';
  let bookingBId = '';
  let bookingCodeB = '';
  let orderAId = '';
  let orderOtherId = '';
  let otherDocId = '';
  let cxcAId = '';
  let dispatchBId = '';
  let driverId = '';

  let fsStoreBId = '';
  let fsMgrAId = '';
  let fsWaiterAId = '';
  let fsZoneAId = '';
  let fsZoneBId = '';
  let fsTableAId = '';
  let fsTableBId = '';
  let fsTicketAId = '';

  try {
    const passHash = await hashPassword('R308Pass!2026');
    storeBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".stores (name, code, address, is_active, is_default)
         VALUES ($1, $2, 'Sede B R308', true, false) RETURNING id`,
        [`Sede B R308 ${ts}`, `SB308-${String(ts).slice(-5)}`]
      )
    ).rows[0].id;

    mgrAId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".staff_profiles
           (email, full_name, role, password_hash, is_active, custom_permissions, assigned_store_id, accessible_store_ids, token_version)
         VALUES ($1, 'Mgr A R308', 'MANAGER', $2, true, $3, $4, $5::uuid[], 1)
         RETURNING id`,
        [
          `mgr-a-r308-${ts}@test.local`,
          passHash,
          ['dashboard', 'orders', 'inventory', 'pos', 'cxc', 'appointments', 'settings'],
          storeAId,
          [storeAId],
        ]
      )
    ).rows[0].id;

    kitchenId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".staff_profiles
           (email, full_name, role, password_hash, is_active, assigned_store_id, accessible_store_ids, token_version)
         VALUES ($1, 'Kitchen R308', 'KITCHEN', $2, true, $3, $4::uuid[], 1)
         RETURNING id`,
        [`kit-r308-${ts}@test.local`, passHash, storeAId, [storeAId]]
      )
    ).rows[0].id;

    specId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".staff_profiles
           (email, full_name, role, password_hash, is_active, assigned_store_id, accessible_store_ids, token_version)
         VALUES ($1, 'Spec R308', 'SPECIALIST', $2, true, $3, $4::uuid[], 1)
         RETURNING id`,
        [`spec-r308-${ts}@test.local`, passHash, storeAId, [storeAId]]
      )
    ).rows[0].id;

    const mgrToken = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: mgrAId,
      email: `mgr-a-r308-${ts}@test.local`,
      fullName: 'Mgr A R308',
      role: 'MANAGER',
      tenantSlug: SLUG,
      schemaName: SCHEMA,
      ver: 1,
    });
    const mgrCookie = `${STAFF_SESSION_COOKIE}=${mgrToken}`;

    const kitchenToken = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: kitchenId,
      email: `kit-r308-${ts}@test.local`,
      fullName: 'Kitchen R308',
      role: 'KITCHEN',
      tenantSlug: SLUG,
      schemaName: SCHEMA,
      ver: 1,
    });
    const kitchenCookie = `${STAFF_SESSION_COOKIE}=${kitchenToken}`;

    const specToken = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: specId,
      email: `spec-r308-${ts}@test.local`,
      fullName: 'Spec R308',
      role: 'SPECIALIST',
      tenantSlug: SLUG,
      schemaName: SCHEMA,
      ver: 1,
    });
    const specCookie = `${STAFF_SESSION_COOKIE}=${specToken}`;

    // 2. Global write routes blocked (403) for branch-scoped Manager
    const getSetRes = await withNextRequestCookies(mgrCookie, () =>
      settingsRoute.GET(new NextRequest(`http://localhost/api/admin/${SLUG}/settings`), {
        params: Promise.resolve({ slug: SLUG }),
      })
    );
    assert.equal(getSetRes.status, 200);

    const patchSetRes = await withNextRequestCookies(mgrCookie, () =>
      settingsRoute.PATCH(
        new NextRequest(`http://localhost/api/admin/${SLUG}/settings`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ business_name: 'Hijack Global' }),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(patchSetRes.status, 403);

    const postPmRes = await withNextRequestCookies(mgrCookie, () =>
      pmRoute.POST(
        new NextRequest(`http://localhost/api/admin/${SLUG}/payment-methods`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code: 'FAKE_PM', name: 'Fake PM', currency: 'USD' }),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(postPmRes.status, 403);

    const postCatRes = await withNextRequestCookies(mgrCookie, () =>
      catsRoute.POST(
        new NextRequest(`http://localhost/api/admin/${SLUG}/categories`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Cat Global Bloqueada' }),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(postCatRes.status, 403);

    // products/[id]: global mutation blocked (403), Store B min_stock_alert blocked (403), Store A min_stock_alert preserves products.min_stock_alert
    const patchProdGlobal = await withNextRequestCookies(mgrCookie, () =>
      prodIdRoute.PATCH(
        new NextRequest(`http://localhost/api/admin/${SLUG}/products/${prodId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Global Hijack Name' }),
        }),
        { params: Promise.resolve({ slug: SLUG, id: prodId }) }
      )
    );
    assert.equal(patchProdGlobal.status, 403);

    const patchProdStoreB = await withNextRequestCookies(mgrCookie, () =>
      prodIdRoute.PATCH(
        new NextRequest(`http://localhost/api/admin/${SLUG}/products/${prodId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ store_id: storeBId, min_stock_alert: 9 }),
        }),
        { params: Promise.resolve({ slug: SLUG, id: prodId }) }
      )
    );
    assert.equal(patchProdStoreB.status, 403);

    const patchProdStoreA = await withNextRequestCookies(mgrCookie, () =>
      prodIdRoute.PATCH(
        new NextRequest(`http://localhost/api/admin/${SLUG}/products/${prodId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ store_id: storeAId, min_stock_alert: 17 }),
        }),
        { params: Promise.resolve({ slug: SLUG, id: prodId }) }
      )
    );
    assert.equal(patchProdStoreA.status, 200);
    const prodCheck = (
      await pool.query<{ min_stock_alert: number }>(
        `SELECT COALESCE(min_stock_alert, 5)::int AS min_stock_alert FROM "${SCHEMA}".products WHERE id = $1`,
        [prodId]
      )
    ).rows[0];
    assert.equal(prodCheck.min_stock_alert, origProdMinAlert, 'Sucursal no debe mutar products.min_stock_alert global');

    // 3. Appointments catalog/payments/ics store isolation & SPECIALIST isolation
    const postSpecialty = await withNextRequestCookies(mgrCookie, () =>
      apptCatRoute.POST(
        new NextRequest(`http://localhost/api/admin/${SLUG}/appointments/catalog`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ entity: 'specialty', name: 'Especialidad Global Bloqueada' }),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(postSpecialty.status, 403);

    const postResourceB = await withNextRequestCookies(mgrCookie, () =>
      apptCatRoute.POST(
        new NextRequest(`http://localhost/api/admin/${SLUG}/appointments/catalog`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            entity: 'resource',
            resource_type: 'ROOM',
            primary_store_id: storeBId,
            display_name: 'Sala Sede B Bloqueada',
          }),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(postResourceB.status, 403);

    specApptId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".appt_specialties (name, slug) VALUES ('Spec R308', $1) RETURNING id`,
        [`spec-r308-${ts}`]
      )
    ).rows[0].id;
    svcApptId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".appt_services (specialty_id, name, slug, duration_minutes, price_primary)
         VALUES ($1, 'Svc R308', $2, 30, 40.00) RETURNING id`,
        [specApptId, `svc-r308-${ts}`]
      )
    ).rows[0].id;
    resBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".appt_resources (resource_type, primary_store_id, display_name)
         VALUES ('ROOM', $1, 'Sala B R308') RETURNING id`,
        [storeBId]
      )
    ).rows[0].id;
    bookingCodeB = `CIT-B-${String(ts).slice(-6)}`;
    bookingBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".appt_bookings (
           booking_code, store_id, specialty_id, service_id, primary_resource_id,
           customer_name, customer_phone, customer_phone_digits, customer_id_number_raw, customer_id_digits,
           starts_at, ends_at, resource_blocked_from, resource_blocked_until
         ) VALUES (
           $1, $2, $3, $4, $5,
           'Paciente B', '04141110000', '04141110000', 'V-11223344', '11223344',
           now() + interval '1 day', now() + interval '1 day 30 minutes',
           now() + interval '1 day', now() + interval '1 day 30 minutes'
         ) RETURNING id`,
        [bookingCodeB, storeBId, specApptId, svcApptId, resBId]
      )
    ).rows[0].id;

    const payBRes = await withNextRequestCookies(mgrCookie, () =>
      apptPayRoute.POST(
        new NextRequest(`http://localhost/api/admin/${SLUG}/appointments/payments`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            booking_id: bookingBId,
            method: 'ZELLE',
            currency: 'USD',
            amount_original: 40,
            reference_number: 'Z123',
          }),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(payBRes.status, 403);

    const icsMgrB = await withNextRequestCookies(mgrCookie, () =>
      apptIcsRoute.GET(new NextRequest(`http://localhost/api/tenant/${SLUG}/appointments/ics/${bookingCodeB}`), {
        params: Promise.resolve({ slug: SLUG, code: bookingCodeB }),
      })
    );
    assert.equal(icsMgrB.status, 403);

    // Move booking to Store A temporarily so SPECIALIST (assigned Store A, not primary_resource_id) still gets 403 on ICS
    await pool.query(`UPDATE "${SCHEMA}".appt_bookings SET store_id = $1 WHERE id = $2`, [storeAId, bookingBId]);
    const icsSpecUnassigned = await withNextRequestCookies(specCookie, () =>
      apptIcsRoute.GET(new NextRequest(`http://localhost/api/tenant/${SLUG}/appointments/ics/${bookingCodeB}`), {
        params: Promise.resolve({ slug: SLUG, code: bookingCodeB }),
      })
    );
    assert.equal(icsSpecUnassigned.status, 403);

    // 4. Food service multi-branch & open-ticket protection (on tenant_garagechilling53)
    fsStoreBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${FS_SCHEMA}".stores (name, code, address, is_active, is_default)
         VALUES ($1, $2, 'Sede B FS R308', true, false) RETURNING id`,
        [`FS Sede B ${ts}`, `FSB-${String(ts).slice(-5)}`]
      )
    ).rows[0].id;
    fsMgrAId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${FS_SCHEMA}".staff_profiles
           (email, full_name, role, password_hash, is_active, custom_permissions, assigned_store_id, accessible_store_ids, token_version)
         VALUES ($1, 'FS Mgr A', 'MANAGER', $2, true, $3, $4, $5::uuid[], 1) RETURNING id`,
        [`fs-mgr-a-${ts}@test.local`, passHash, ['pos', 'orders'], fsStoreAId, [fsStoreAId]]
      )
    ).rows[0].id;
    fsWaiterAId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${FS_SCHEMA}".staff_profiles
           (email, full_name, role, password_hash, is_active, assigned_store_id, accessible_store_ids, token_version)
         VALUES ($1, 'FS Waiter A', 'WAITER', $2, true, $3, $4::uuid[], 1) RETURNING id`,
        [`fs-waiter-a-${ts}@test.local`, passHash, fsStoreAId, [fsStoreAId]]
      )
    ).rows[0].id;

    fsZoneAId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${FS_SCHEMA}".fs_zones (name, store_id) VALUES ('Zona A R308', $1) RETURNING id`,
        [fsStoreAId]
      )
    ).rows[0].id;
    fsZoneBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${FS_SCHEMA}".fs_zones (name, store_id) VALUES ('Zona B R308', $1) RETURNING id`,
        [fsStoreBId]
      )
    ).rows[0].id;
    fsTableAId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${FS_SCHEMA}".fs_tables (label, zone_id, store_id, status)
         VALUES ('M-A-R308', $1, $2, 'OCCUPIED') RETURNING id`,
        [fsZoneAId, fsStoreAId]
      )
    ).rows[0].id;
    fsTableBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${FS_SCHEMA}".fs_tables (label, zone_id, store_id, status)
         VALUES ('M-B-R308', $1, $2, 'FREE') RETURNING id`,
        [fsZoneBId, fsStoreBId]
      )
    ).rows[0].id;
    fsTicketAId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${FS_SCHEMA}".fs_table_tickets (table_id, covers, status) VALUES ($1, 2, 'OPEN') RETURNING id`,
        [fsTableAId]
      )
    ).rows[0].id;

    const fsMgrCookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: fsMgrAId,
      email: `fs-mgr-a-${ts}@test.local`,
      fullName: 'FS Mgr A',
      role: 'MANAGER',
      tenantSlug: FS_SLUG,
      schemaName: FS_SCHEMA,
      ver: 1,
    })}`;
    const fsWaiterCookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: fsWaiterAId,
      email: `fs-waiter-a-${ts}@test.local`,
      fullName: 'FS Waiter A',
      role: 'WAITER',
      tenantSlug: FS_SLUG,
      schemaName: FS_SCHEMA,
      ver: 1,
    })}`;

    const fsCrossBranch = await withNextRequestCookies(fsMgrCookie, () =>
      fsActionsRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${FS_SLUG}/food-service/tables/${fsTableBId}/actions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'SET_STATUS', status: 'CLEANING' }),
        }),
        { params: Promise.resolve({ slug: FS_SLUG, id: fsTableBId }) }
      )
    );
    assert.equal(fsCrossBranch.status, 403);

    const fsOpenWaiter = await withNextRequestCookies(fsWaiterCookie, () =>
      fsActionsRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${FS_SLUG}/food-service/tables/${fsTableAId}/actions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'SET_STATUS', status: 'FREE' }),
        }),
        { params: Promise.resolve({ slug: FS_SLUG, id: fsTableAId }) }
      )
    );
    assert.equal(fsOpenWaiter.status, 403);

    const fsOpenMgr = await withNextRequestCookies(fsMgrCookie, () =>
      fsActionsRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${FS_SLUG}/food-service/tables/${fsTableAId}/actions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'SET_STATUS', status: 'FREE' }),
        }),
        { params: Promise.resolve({ slug: FS_SLUG, id: fsTableAId }) }
      )
    );
    assert.equal(fsOpenMgr.status, 409);

    // 5. CxC WITHHOLDING_CERT cross-order document IDOR blocked (403) + delivery/dispatches assign RBAC/store scope
    custId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".customers (name, phone) VALUES ('Cli R308', $1) RETURNING id`,
        [`0414${String(ts).slice(-7)}`]
      )
    ).rows[0].id;
    orderAId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".orders (order_number, store_id, customer_id, customer_name, customer_phone, status, subtotal_primary, total_primary)
         VALUES ($1, $2, $3, 'Cli A R308', '04141111111', 'CONFIRMED', 100.00, 100.00) RETURNING id`,
        [`ORD-A-308-${ts}`, storeAId, custId]
      )
    ).rows[0].id;
    orderOtherId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".orders (order_number, store_id, customer_id, customer_name, customer_phone, status, subtotal_primary, total_primary)
         VALUES ($1, $2, $3, 'Cli Other R308', '04142222222', 'CONFIRMED', 100.00, 100.00) RETURNING id`,
        [`ORD-O-308-${ts}`, storeAId, custId]
      )
    ).rows[0].id;
    otherDocId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".commercial_documents (
           store_id, direction, document_type, series_code, sequence_number, document_number, issue_date, status,
           source_order_id, party_name, party_tax_id_number, currency, subtotal_exempt_primary, total_primary
         ) VALUES ($1, 'SALE', 'INVOICE', 'F', $2, $3, CURRENT_DATE, 'ISSUED', $4, 'Cli Other', 'J-123456789', 'USD', 100.00, 100.00) RETURNING id`,
        [storeAId, 900000 + (ts % 90000), `F-308-${ts}`, orderOtherId]
      )
    ).rows[0].id;
    cxcAId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxc_accounts (
           account_number, order_id, customer_id, seller_id, opened_by, account_type, document_type,
           original_amount_primary, original_amount_usd, financed_amount_primary, financed_amount_usd,
           balance_primary, balance_usd, due_date, status
         ) VALUES ($1, $2, $3, $4, $4, 'DIRECT_CREDIT', 'FISCAL_INVOICE', 100.00, 100.00, 100.00, 100.00, 100.00, 100.00, CURRENT_DATE + 10, 'CURRENT')
         RETURNING id`,
        [`CXC-308-${ts}`, orderAId, custId, mgrAId]
      )
    ).rows[0].id;

    const cxcWhtCrossOrder = await withNextRequestCookies(mgrCookie, () =>
      cxcPayRoute.POST(
        new NextRequest(`http://localhost/api/admin/${SLUG}/cxc/payments`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            account_id: cxcAId,
            amount_primary: 16,
            payment_method: 'WITHHOLDING_CERT',
            withholding: {
              certificate_number: `2026120000${String(ts).slice(-4)}`,
              document_id: otherDocId,
            },
          }),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(cxcWhtCrossOrder.status, 403);

    driverId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".df_drivers (full_name, id_document, license_plate, phone) VALUES ('Chofer R308', 'V-9999308', 'PLT-308', '04145550000') RETURNING id`
      )
    ).rows[0].id;
    const orderBDelId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".orders (order_number, store_id, customer_id, customer_name, customer_phone, status, delivery_type, subtotal_primary, total_primary)
         VALUES ($1, $2, $3, 'Cli Del B', '04143334455', 'CONFIRMED', 'DELIVERY', 50.00, 50.00) RETURNING id`,
        [`ORD-B-DEL-${ts}`, storeBId, custId]
      )
    ).rows[0].id;
    dispatchBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".df_dispatch_routes (order_id, zone_rate_snapshot_primary, delivery_address, customer_name, customer_phone, status)
         VALUES ($1, 5.00, 'Av B', 'Cli Del B', '04143334455', 'PENDING') RETURNING id`,
        [orderBDelId]
      )
    ).rows[0].id;

    const assignKitchen = await withNextRequestCookies(kitchenCookie, () =>
      dispatchAssignRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${SLUG}/delivery/dispatches/${dispatchBId}/assign`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ driver_id: driverId }),
        }),
        { params: Promise.resolve({ slug: SLUG, id: dispatchBId }) }
      )
    );
    assert.equal(assignKitchen.status, 403);

    const assignCrossStore = await withNextRequestCookies(mgrCookie, () =>
      dispatchAssignRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${SLUG}/delivery/dispatches/${dispatchBId}/assign`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ driver_id: driverId }),
        }),
        { params: Promise.resolve({ slug: SLUG, id: dispatchBId }) }
      )
    );
    assert.equal(assignCrossStore.status, 403);
  } finally {
    if (dispatchBId) await pool.query(`DELETE FROM "${SCHEMA}".df_dispatch_routes WHERE id = $1`, [dispatchBId]).catch(() => {});
    if (driverId) await pool.query(`DELETE FROM "${SCHEMA}".df_drivers WHERE id = $1`, [driverId]).catch(() => {});
    if (cxcAId) await pool.query(`DELETE FROM "${SCHEMA}".cxc_accounts WHERE id = $1`, [cxcAId]).catch(() => {});
    if (otherDocId) await pool.query(`DELETE FROM "${SCHEMA}".commercial_documents WHERE id = $1`, [otherDocId]).catch(() => {});
    if (storeBId) await pool.query(`DELETE FROM "${SCHEMA}".orders WHERE store_id = $1`, [storeBId]).catch(() => {});
    for (const oid of [orderAId, orderOtherId].filter(Boolean)) {
      await pool.query(`DELETE FROM "${SCHEMA}".orders WHERE id = $1`, [oid]).catch(() => {});
    }
    if (custId) await pool.query(`DELETE FROM "${SCHEMA}".customers WHERE id = $1`, [custId]).catch(() => {});
    if (bookingBId) await pool.query(`DELETE FROM "${SCHEMA}".appt_bookings WHERE id = $1`, [bookingBId]).catch(() => {});
    if (resBId) await pool.query(`DELETE FROM "${SCHEMA}".appt_resources WHERE id = $1`, [resBId]).catch(() => {});
    if (svcApptId) await pool.query(`DELETE FROM "${SCHEMA}".appt_services WHERE id = $1`, [svcApptId]).catch(() => {});
    if (specApptId) await pool.query(`DELETE FROM "${SCHEMA}".appt_specialties WHERE id = $1`, [specApptId]).catch(() => {});
    for (const sid of [mgrAId, kitchenId, specId].filter(Boolean)) {
      await pool.query(`DELETE FROM "${SCHEMA}".staff_profiles WHERE id = $1`, [sid]).catch(() => {});
    }
    if (storeBId) await pool.query(`DELETE FROM "${SCHEMA}".stores WHERE id = $1`, [storeBId]).catch(() => {});

    if (fsTicketAId) await pool.query(`DELETE FROM "${FS_SCHEMA}".fs_table_tickets WHERE id = $1`, [fsTicketAId]).catch(() => {});
    for (const tid of [fsTableAId, fsTableBId].filter(Boolean)) {
      await pool.query(`DELETE FROM "${FS_SCHEMA}".fs_tables WHERE id = $1`, [tid]).catch(() => {});
    }
    for (const zid of [fsZoneAId, fsZoneBId].filter(Boolean)) {
      await pool.query(`DELETE FROM "${FS_SCHEMA}".fs_zones WHERE id = $1`, [zid]).catch(() => {});
    }
    for (const sid of [fsMgrAId, fsWaiterAId].filter(Boolean)) {
      await pool.query(`DELETE FROM "${FS_SCHEMA}".staff_profiles WHERE id = $1`, [sid]).catch(() => {});
    }
    if (fsStoreBId) await pool.query(`DELETE FROM "${FS_SCHEMA}".stores WHERE id = $1`, [fsStoreBId]).catch(() => {});

    await restorePlugins().catch(() => {});
    await restoreFsPlugins().catch(() => {});
  }
});

test('R3-09: paridad zona horaria 22:30 local (UTC+1 día) en rpc_core_issue_document, rpc_core_void_document, rpc_core_record_withholding y FEFO batches', async () => {
  const { pool } = await import('@/lib/db');

  // 1. Quincena SENIAT en América/Caracas: 22:30 VET día 15 (= 02:30Z día 16) -> quincena 1; 22:30 VET día 16 (= 02:30Z día 17) -> quincena 2
  const whtBoundaryRes = await pool.query<{ d15: string; q15: number; d16: string; q16: number }>(
    `SELECT
       platform.fn_store_local_date('America/Caracas', '2026-12-16T02:30:00Z'::timestamptz)::text AS d15,
       CASE WHEN EXTRACT(DAY FROM platform.fn_store_local_date('America/Caracas', '2026-12-16T02:30:00Z'::timestamptz)) <= 15 THEN 1 ELSE 2 END AS q15,
       platform.fn_store_local_date('America/Caracas', '2026-12-17T02:30:00Z'::timestamptz)::text AS d16,
       CASE WHEN EXTRACT(DAY FROM platform.fn_store_local_date('America/Caracas', '2026-12-17T02:30:00Z'::timestamptz)) <= 15 THEN 1 ELSE 2 END AS q16`
  );
  assert.equal(whtBoundaryRes.rows[0].d15, '2026-12-15');
  assert.equal(whtBoundaryRes.rows[0].q15, 1);
  assert.equal(whtBoundaryRes.rows[0].d16, '2026-12-16');
  assert.equal(whtBoundaryRes.rows[0].q16, 2);

  // 2. rpc_core_issue_document, rpc_core_void_document y rpc_core_record_withholding con sesión DB en UTC+14 y sede en UTC-12
  await runRolledBack(pool, async (client) => {
    await client.query(`SET LOCAL TIME ZONE 'Etc/GMT-14'`);
    const stRes = await client.query<{ id: string }>(
      `SELECT id FROM "${SCHEMA}".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
    );
    const staffRes = await client.query<{ id: string }>(
      `SELECT id FROM "${SCHEMA}".staff_profiles WHERE is_active = true LIMIT 1`
    );
    const storeId = stRes.rows[0]?.id;
    const staffId = staffRes.rows[0]?.id;
    assert.ok(storeId && staffId);

    await client.query(`UPDATE "${SCHEMA}".stores SET timezone = 'Etc/GMT+12' WHERE id = $1`, [storeId]);
    const dates = (
      await client.query<{ store_today: string; session_today: string }>(
        `SELECT platform.fn_store_local_date('Etc/GMT+12')::text AS store_today, CURRENT_DATE::text AS session_today`
      )
    ).rows[0];
    assert.ok(dates.store_today < dates.session_today);

    const docVoidRes = await client.query<{ doc: { document: { id: string; issue_date: string } } }>(
      `SELECT platform.rpc_core_issue_document($1, $2::jsonb, $3) AS doc`,
      [
        SCHEMA,
        JSON.stringify({
          direction: 'SALE',
          document_type: 'INVOICE',
          store_id: storeId,
          party_name: 'Cliente Nocturno Void R309',
          deduct_stock: false,
          lines: [{ description: 'Item Void R309', quantity: 1, unit_price_primary: 50, is_exempt: true }],
        }),
        staffId,
      ]
    );
    const docVoid = docVoidRes.rows[0].doc.document;
    assert.equal(docVoid.issue_date, dates.store_today);

    const voidRes = await client.query<{ res: { success: boolean; document: { status: string } } }>(
      `SELECT platform.rpc_core_void_document($1, $2, 'Anulación mismo día local R309', $3) AS res`,
      [SCHEMA, docVoid.id, staffId]
    );
    assert.equal(voidRes.rows[0].res.success, true);
    assert.equal(voidRes.rows[0].res.document.status, 'VOIDED');

    const docRes = await client.query<{ doc: { document: { id: string; issue_date: string } } }>(
      `SELECT platform.rpc_core_issue_document($1, $2::jsonb, $3) AS doc`,
      [
        SCHEMA,
        JSON.stringify({
          direction: 'SALE',
          document_type: 'INVOICE',
          store_id: storeId,
          party_name: 'Cliente Nocturno R309',
          deduct_stock: false,
          lines: [{ description: 'Item R309', quantity: 1, unit_price_primary: 100, is_exempt: false, tax_rate_percent: 16 }],
        }),
        staffId,
      ]
    );
    const doc = docRes.rows[0].doc.document;
    assert.equal(doc.issue_date, dates.store_today);

    const whtRes = await client.query<{
      res: { success: boolean; voucher: { issued_at: string; tax_period: string; tax_period_half: number } };
    }>(
      `SELECT platform.rpc_core_record_withholding($1, $2::jsonb, $3) AS res`,
      [
        SCHEMA,
        JSON.stringify({
          direction: 'INBOUND_SALE',
          document_id: doc.id,
          certificate_number: `R309-WHT-${Date.now()}`,
          tax_category: 'INDIRECT_TAX',
          withholding_rate_percent: 75,
        }),
        staffId,
      ]
    );
    const voucher = whtRes.rows[0].res.voucher;
    assert.equal(voucher.issued_at, dates.store_today);
    assert.equal(voucher.tax_period, dates.store_today.slice(0, 7));
    const expectedHalf = Number(dates.store_today.slice(8, 10)) <= 15 ? 1 : 2;
    assert.equal(voucher.tax_period_half, expectedHalf);
  });

  // 3. rpc_ib_valuation_report y _fn_ib_allocate_batches respetan expiración en hora local de sede
  await runRolledBack(pool, async (client) => {
    await client.query(`SET LOCAL TIME ZONE 'Etc/GMT-14'`);
    const stRes = await client.query<{ id: string }>(
      `SELECT id FROM "${FS_SCHEMA}".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
    );
    const prodRes = await client.query<{ id: string }>(
      `SELECT id FROM "${FS_SCHEMA}".products WHERE deleted_at IS NULL LIMIT 1`
    );
    const storeId = stRes.rows[0]?.id;
    const prodId = prodRes.rows[0]?.id;
    assert.ok(storeId && prodId);

    await client.query(`UPDATE "${FS_SCHEMA}".stores SET timezone = 'Etc/GMT+12' WHERE id = $1`, [storeId]);
    const dates = (
      await client.query<{ store_today: string; session_today: string }>(
        `SELECT platform.fn_store_local_date('Etc/GMT+12')::text AS store_today, CURRENT_DATE::text AS session_today`
      )
    ).rows[0];
    assert.ok(dates.store_today < dates.session_today);

    await client.query(
      `INSERT INTO "${FS_SCHEMA}".ib_product_settings (product_id, is_batch_tracked, dispatch_strategy, block_expired_sales)
       VALUES ($1, true, 'FEFO', true)
       ON CONFLICT (product_id) DO UPDATE SET is_batch_tracked = true, dispatch_strategy = 'FEFO', block_expired_sales = true`,
      [prodId]
    );

    const batchId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${FS_SCHEMA}".inventory_batches
           (batch_number, store_id, product_id, origin_type, initial_quantity, current_quantity, expiration_date, status)
         VALUES ($1, $2, $3, 'MANUAL', 10, 10, $4::date, 'ACTIVE')
         RETURNING id`,
        [`LOT-R309-${Date.now()}`, storeId, prodId, dates.store_today]
      )
    ).rows[0].id;

    const allocRes = await client.query<{ res: { allocated_quantity?: number } }>(
      `SELECT platform._fn_ib_allocate_batches($1, $2, $3, NULL, 2, $4, false, NULL, NULL, NULL, NULL, false, NULL) AS res`,
      [FS_SCHEMA, storeId, prodId, batchId]
    );
    assert.ok(Number(allocRes.rows[0].res?.allocated_quantity ?? 2) >= 2, 'Lote con expiración = store_today debe poder asignarse');

    const valRes = await client.query<{ res: { summary?: { total_batches?: number } } }>(
      `SELECT platform.rpc_ib_valuation_report($1, $2, $3::date, $3::date, NULL) AS res`,
      [FS_SCHEMA, storeId, dates.store_today]
    );
    assert.ok(valRes.rows[0]?.res !== null);
  });
});

test('R3-10: BNPL 3 cuotas (+céntimos), replay idempotente CxC/CxP/Batches, sobrepago/OVERDUE, comisiones por sede, nómina SETTLED y aging negativo', async () => {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, hashPassword, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { buildBnplTranches } = await import('@/lib/plugins/cxc-bnpl');

  const cxcAccRoute = await import('@/app/api/admin/[slug]/cxc/accounts/route');
  const cxcTrancheRoute = await import('@/app/api/admin/[slug]/cxc/tranches/[id]/route');
  const cxpRecRoute = await import('@/app/api/admin/[slug]/cxp/receipts/route');
  const cxpAgingRoute = await import('@/app/api/admin/[slug]/cxp/aging/route');
  const invBatchesRoute = await import('@/app/api/tenant/[slug]/inventory/batches/route');
  const salesRepRoute = await import('@/app/api/admin/[slug]/sales/reports/route');

  // 1. buildBnplTranches 3 cuotas + casos borde < $0.03
  const t100 = buildBnplTranches(100.0, '2026-12-01');
  assert.equal(t100.length, 3);
  assert.deepEqual(
    t100.map((t) => t.dueDateIso),
    ['2026-12-15', '2026-12-29', '2027-01-12']
  );
  assert.equal(Number(t100.reduce((s, t) => s + t.amount, 0).toFixed(2)), 100.0);

  for (const edgeAmt of [0.01, 0.02, 0.03]) {
    const tEdge = buildBnplTranches(edgeAmt, '2026-12-01');
    assert.ok(tEdge.every((t) => t.amount > 0), `Todas las cuotas > 0 para $${edgeAmt}`);
    assert.equal(Number(tEdge.reduce((s, t) => s + t.amount, 0).toFixed(2)), edgeAmt);
  }

  // 2. Dead SENIAT function removed
  const lvSrc = fs.readFileSync(path.join(ROOT, 'lib/plugins/local-venezuela.ts'), 'utf8');
  assert.equal(lvSrc.includes('generateSeniatSalesBookCsv'), false);
  assert.equal(lvSrc.includes('buildSeniatSalesBookEntries'), false);

  const ts = Date.now();
  const tenantRow = (await pool.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`, [SLUG])).rows[0];
  const fsTenantRow = (await pool.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`, [FS_SLUG])).rows[0];

  const restoreMain = await ensurePluginsActive(pool, tenantRow.id, SLUG, ['credit_cxc', 'payables_cxp', 'sales_team']);
  const restoreFs = await ensurePluginsActive(pool, fsTenantRow.id, FS_SLUG, ['inventory_batches']);

  const storeARow = (
    await pool.query<{ id: string }>(`SELECT id FROM "${SCHEMA}".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`)
  ).rows[0];
  const prodRow = (
    await pool.query<{ id: string }>(`SELECT id FROM "${SCHEMA}".products WHERE deleted_at IS NULL LIMIT 1`)
  ).rows[0];
  const fsStoreRow = (
    await pool.query<{ id: string }>(`SELECT id FROM "${FS_SCHEMA}".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`)
  ).rows[0];
  const fsProdRow = (
    await pool.query<{ id: string }>(`SELECT id FROM "${FS_SCHEMA}".products WHERE deleted_at IS NULL LIMIT 1`)
  ).rows[0];

  const storeAId = storeARow.id;
  let ownerStaffId = '';
  let mgrAId = '';
  let storeBId = '';
  let custId = '';
  let supId = '';
  let createdCxcId = '';
  let overdueCxcId = '';
  let overdueTrancheId = '';
  let createdReceiptId = '';
  let negSupId = '';
  let negBillId = '';
  let negPayId = '';
  let repBId = '';
  let ordBId = '';
  let commBId = '';
  let fsOwnerId = '';
  let fsBatchId = '';

  try {
    const passHash = await hashPassword('R310Pass!2026');
    storeBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".stores (name, code, address, is_active, is_default)
         VALUES ($1, $2, 'Sede B R310', true, false) RETURNING id`,
        [`Sede B R310 ${ts}`, `SB310-${String(ts).slice(-5)}`]
      )
    ).rows[0].id;

    ownerStaffId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".staff_profiles (email, full_name, role, password_hash, is_active, token_version)
         VALUES ($1, 'Owner R310', 'OWNER', $2, true, 1) RETURNING id`,
        [`owner-r310-${ts}@test.local`, passHash]
      )
    ).rows[0].id;

    mgrAId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".staff_profiles
           (email, full_name, role, password_hash, is_active, custom_permissions, assigned_store_id, accessible_store_ids, token_version)
         VALUES ($1, 'Mgr A R310', 'MANAGER', $2, true, $3, $4, $5::uuid[], 1) RETURNING id`,
        [`mgr-r310-${ts}@test.local`, passHash, ['reports', 'sales_team'], storeAId, [storeAId]]
      )
    ).rows[0].id;

    fsOwnerId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${FS_SCHEMA}".staff_profiles (email, full_name, role, password_hash, is_active, token_version)
         VALUES ($1, 'FS Owner R310', 'OWNER', $2, true, 1) RETURNING id`,
        [`fs-owner-r310-${ts}@test.local`, passHash]
      )
    ).rows[0].id;

    const ownerCookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: ownerStaffId,
      email: `owner-r310-${ts}@test.local`,
      fullName: 'Owner R310',
      role: 'OWNER',
      tenantSlug: SLUG,
      schemaName: SCHEMA,
      ver: 1,
    })}`;
    const mgrCookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: mgrAId,
      email: `mgr-r310-${ts}@test.local`,
      fullName: 'Mgr A R310',
      role: 'MANAGER',
      tenantSlug: SLUG,
      schemaName: SCHEMA,
      ver: 1,
    })}`;
    const fsOwnerCookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: fsOwnerId,
      email: `fs-owner-r310-${ts}@test.local`,
      fullName: 'FS Owner R310',
      role: 'OWNER',
      tenantSlug: FS_SLUG,
      schemaName: FS_SCHEMA,
      ver: 1,
    })}`;

    // 3. Idempotent replay CxC accounts
    const cxcIdempKey = crypto.randomUUID();
    const cxcPayload = {
      customer_name: 'Cliente Idemp R310',
      customer_phone: `0414${String(ts).slice(-7)}`,
      account_type: 'BNPL_FINANCING',
      original_amount_primary: 90,
      down_payment_primary: 0,
      term_days: 42,
    };
    const cxcRes1 = await withNextRequestCookies(ownerCookie, () =>
      cxcAccRoute.POST(
        new NextRequest(`http://localhost/api/admin/${SLUG}/cxc/accounts`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': cxcIdempKey },
          body: JSON.stringify(cxcPayload),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(cxcRes1.status, 200);
    const cxcJson1 = (await cxcRes1.json()) as { account: { id: string } };
    createdCxcId = cxcJson1.account.id;
    assert.ok(createdCxcId);

    const cxcRes2 = await withNextRequestCookies(ownerCookie, () =>
      cxcAccRoute.POST(
        new NextRequest(`http://localhost/api/admin/${SLUG}/cxc/accounts`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': cxcIdempKey },
          body: JSON.stringify(cxcPayload),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(cxcRes2.status, 200);
    const cxcJson2 = (await cxcRes2.json()) as { idempotent_replay?: boolean; account: { id: string } };
    assert.equal(cxcJson2.idempotent_replay, true);
    assert.equal(cxcJson2.account.id, createdCxcId);

    const cxcCountRes = await pool.query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM "${SCHEMA}".cxc_accounts WHERE idempotency_key = $1`,
      [cxcIdempKey]
    );
    assert.equal(cxcCountRes.rows[0].c, 1);

    // 4. Tranche overpayment (409) & OVERDUE status preserved after partial tranche payment
    custId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".customers (name, phone) VALUES ('Cli Overdue R310', $1) RETURNING id`,
        [`0412${String(ts).slice(-7)}`]
      )
    ).rows[0].id;
    overdueCxcId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxc_accounts (
           account_number, customer_id, seller_id, opened_by, account_type, document_type,
           original_amount_primary, original_amount_usd, financed_amount_primary, financed_amount_usd,
           balance_primary, balance_usd, due_date, status
         ) VALUES ($1, $2, $3, $3, 'BNPL_FINANCING', 'COMMERCIAL_NOTE', 100.00, 100.00, 100.00, 100.00, 100.00, 100.00, CURRENT_DATE - 5, 'OVERDUE')
         RETURNING id`,
        [`CXC-OD-${ts}`, custId, ownerStaffId]
      )
    ).rows[0].id;
    overdueTrancheId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxc_financing_tranches (
           account_id, tranche_number, tranche_name, expected_amount_primary, expected_amount_usd, expected_date, status
         ) VALUES ($1, 1, 'Cuota 1 OD', 50.00, 50.00, CURRENT_DATE - 5, 'PENDING') RETURNING id`,
        [overdueCxcId]
      )
    ).rows[0].id;

    const overPayRes = await withNextRequestCookies(ownerCookie, () =>
      cxcTrancheRoute.PATCH(
        new NextRequest(`http://localhost/api/admin/${SLUG}/cxc/tranches/${overdueTrancheId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ settled_amount_primary: 80.0, settlement_reference: 'OVER-80' }),
        }),
        { params: Promise.resolve({ slug: SLUG, id: overdueTrancheId }) }
      )
    );
    assert.equal(overPayRes.status, 409);

    const partialPayRes = await withNextRequestCookies(ownerCookie, () =>
      cxcTrancheRoute.PATCH(
        new NextRequest(`http://localhost/api/admin/${SLUG}/cxc/tranches/${overdueTrancheId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ settled_amount_primary: 50.0, settlement_reference: 'PART-50' }),
        }),
        { params: Promise.resolve({ slug: SLUG, id: overdueTrancheId }) }
      )
    );
    assert.equal(partialPayRes.status, 200);
    const accAfterPartial = (
      await pool.query<{ status: string; balance_primary: string }>(
        `SELECT status, balance_primary FROM "${SCHEMA}".cxc_accounts WHERE id = $1`,
        [overdueCxcId]
      )
    ).rows[0];
    assert.equal(accAfterPartial.status, 'OVERDUE', 'Pago parcial sobre cuenta vencida debe preservar status OVERDUE');
    assert.equal(Number(accAfterPartial.balance_primary), 50.0);

    // 5. Idempotent replay CxP receipts + Inventory batches
    supId = (
      await pool.query<{ id: string }>(`INSERT INTO "${SCHEMA}".cxp_suppliers (name) VALUES ('Prov R310') RETURNING id`)
    ).rows[0].id;
    const recKey = crypto.randomUUID();
    const recPayload = {
      supplier_id: supId,
      store_id: storeAId,
      auto_confirm: false,
      with_stock_entry: false,
      items: [{ product_id: prodRow.id, quantity: 3, unit_cost_primary: 12 }],
    };
    const rec1 = await withNextRequestCookies(ownerCookie, () =>
      cxpRecRoute.POST(
        new NextRequest(`http://localhost/api/admin/${SLUG}/cxp/receipts`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': recKey },
          body: JSON.stringify(recPayload),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(rec1.status, 201);
    const recJson1 = (await rec1.json()) as { receipt_id: string };
    createdReceiptId = recJson1.receipt_id;

    const rec2 = await withNextRequestCookies(ownerCookie, () =>
      cxpRecRoute.POST(
        new NextRequest(`http://localhost/api/admin/${SLUG}/cxp/receipts`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': recKey },
          body: JSON.stringify(recPayload),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(rec2.status, 200);
    const recJson2 = (await rec2.json()) as { idempotent_replay?: boolean; receipt_id: string };
    assert.equal(recJson2.idempotent_replay, true);
    assert.equal(recJson2.receipt_id, createdReceiptId);

    const batchKey = crypto.randomUUID();
    const batchPayload = {
      product_id: fsProdRow.id,
      store_id: fsStoreRow.id,
      batch_number: `B-310-${ts}`,
      quantity: 5,
      cost_primary: 4.5,
    };
    const batch1 = await withNextRequestCookies(fsOwnerCookie, () =>
      invBatchesRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${FS_SLUG}/inventory/batches`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': batchKey },
          body: JSON.stringify(batchPayload),
        }),
        { params: Promise.resolve({ slug: FS_SLUG }) }
      )
    );
    assert.equal(batch1.status, 201);
    const bJson1 = (await batch1.json()) as { batch?: { id: string } };
    fsBatchId = bJson1.batch?.id || '';

    const batch2 = await withNextRequestCookies(fsOwnerCookie, () =>
      invBatchesRoute.POST(
        new NextRequest(`http://localhost/api/tenant/${FS_SLUG}/inventory/batches`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': batchKey },
          body: JSON.stringify(batchPayload),
        }),
        { params: Promise.resolve({ slug: FS_SLUG }) }
      )
    );
    assert.equal(batch2.status, 200);
    const bJson2 = (await batch2.json()) as { idempotent_replay?: boolean };
    assert.equal(bJson2.idempotent_replay, true);

    // 6. sales/reports Store A manager excludes Store B commissions
    repBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".staff_profiles (email, full_name, role, is_active, assigned_store_id)
         VALUES ($1, 'Rep B Isolate', 'SALES_REP', true, $2) RETURNING id`,
        [`rep-b-310-${ts}@test.local`, storeBId]
      )
    ).rows[0].id;
    ordBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".orders (order_number, store_id, customer_name, customer_phone, status, subtotal_primary, total_primary, sales_rep_id)
         VALUES ($1, $2, 'Cli Rep B', '04148889900', 'DELIVERED', 500.00, 500.00, $3) RETURNING id`,
        [`ORD-REPB-${ts}`, storeBId, repBId]
      )
    ).rows[0].id;
    commBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".sales_commissions (order_id, rep_id, sale_total_primary, commission_rate_percent, commission_amount_primary, status)
         VALUES ($1, $2, 500.00, 10.00, 50.00, 'PENDING') RETURNING id`,
        [ordBId, repBId]
      )
    ).rows[0].id;

    const repRes = await withNextRequestCookies(mgrCookie, () =>
      salesRepRoute.GET(new NextRequest(`http://localhost/api/admin/${SLUG}/sales/reports`), {
        params: Promise.resolve({ slug: SLUG }),
      })
    );
    assert.equal(repRes.status, 200);
    const repJson = (await repRes.json()) as {
      report: Array<{ rep_id?: string; total_commissions_earned?: number | string }>;
    };
    const leakedRow = (repJson.report || []).find((r) => r.rep_id === repBId);
    assert.equal(Number(leakedRow?.total_commissions_earned || 0), 0, 'Mgr Sede A no debe ver comisiones de Sede B');

    // 7. rpc_pay_import_sales_commissions + rpc_pay_disburse_run transitions commission PENDING -> SETTLED
    await runRolledBack(pool, async (client) => {
      const repStaffId = (
        await client.query<{ id: string }>(
          `INSERT INTO "${SCHEMA}".staff_profiles (full_name, email, role, is_active, assigned_store_id)
           VALUES ('Rep Disburse R310', $1, 'SALES_REP', true, $2) RETURNING id`,
          [`rep-disb-${ts}@test.local`, storeAId]
        )
      ).rows[0].id;
      await client.query(
        `INSERT INTO "${SCHEMA}".sales_rep_profiles (staff_id, default_commission_percent, is_active) VALUES ($1, 10.00, true)`,
        [repStaffId]
      );
      const empId = (
        await client.query<{ id: string }>(
          `INSERT INTO "${SCHEMA}".pay_employees (staff_id, first_name, last_name, id_document, job_title, base_salary_primary, base_salary_secondary)
           VALUES ($1, 'Luis', 'Disburse', 'V-8831011', 'Vendedor', 100.00, 5000.00) RETURNING id`,
          [repStaffId]
        )
      ).rows[0].id;
      const periodId = (
        await client.query<{ id: string }>(
          `INSERT INTO "${SCHEMA}".pay_periods (period_code, start_date, end_date, status)
           VALUES ('PER-DISB-310', '2026-12-01', '2026-12-31', 'DRAFT') RETURNING id`
        )
      ).rows[0].id;
      const runId = (
        await client.query<{ id: string }>(
          `INSERT INTO "${SCHEMA}".pay_runs (run_number, period_id, exchange_rate_snapshot, status, total_net_primary, total_net_secondary)
           VALUES ('RUN-DISB-310', $1, 50.0000, 'CALCULATED', 110.00, 5500.00) RETURNING id`,
          [periodId]
        )
      ).rows[0].id;
      await client.query(
        `INSERT INTO "${SCHEMA}".pay_run_lines (run_id, employee_id, base_salary_primary, net_salary_primary, exchange_rate_snapshot, net_salary_secondary)
         VALUES ($1, $2, 100.00, 100.00, 50.0000, 5000.00)`,
        [runId, empId]
      );
      const ordId = (
        await client.query<{ id: string }>(
          `INSERT INTO "${SCHEMA}".orders (order_number, store_id, customer_name, customer_phone, status, subtotal_primary, total_primary, sales_rep_id, created_at)
           VALUES ('ORD-DISB-310', $1, 'Cli', '04141110000', 'DELIVERED', 100.00, 100.00, $2, '2026-12-10T15:00:00Z'::timestamptz) RETURNING id`,
          [storeAId, repStaffId]
        )
      ).rows[0].id;
      const scId = (
        await client.query<{ id: string }>(
          `INSERT INTO "${SCHEMA}".sales_commissions (order_id, rep_id, sale_total_primary, commission_rate_percent, commission_amount_primary, status)
           VALUES ($1, $2, 100.00, 10.00, 10.00, 'PENDING') RETURNING id`,
          [ordId, repStaffId]
        )
      ).rows[0].id;
      const bankAccId = (
        await client.query<{ id: string }>(
          `INSERT INTO "${SCHEMA}".cxp_payment_accounts (name, type, account_scope, currency, is_active, current_balance_primary)
           VALUES ('Banco Disb R310', 'BANK', 'CORPORATE_BANK', 'USD', true, 10000.00) RETURNING id`
        )
      ).rows[0].id;

      await client.query(`SELECT platform.rpc_pay_import_sales_commissions($1, $2, $3)`, [SCHEMA, runId, ownerStaffId]);
      const scAfterImport = (
        await client.query<{ status: string }>(`SELECT status FROM "${SCHEMA}".sales_commissions WHERE id = $1`, [scId])
      ).rows[0];
      assert.equal(scAfterImport.status, 'PENDING');

      await client.query(`UPDATE "${SCHEMA}".pay_runs SET status = 'APPROVED' WHERE id = $1`, [runId]);
      await client.query(
        `SELECT platform.rpc_pay_disburse_run($1, $2, $3, 'TRANSFER', 'REF-310', $4, NULL, $5)`,
        [SCHEMA, runId, bankAccId, ownerStaffId, `disb-${ts}`]
      );
      const scAfterDisb = (
        await client.query<{ status: string }>(`SELECT status FROM "${SCHEMA}".sales_commissions WHERE id = $1`, [scId])
      ).rows[0];
      assert.equal(scAfterDisb.status, 'SETTLED', 'Dispersar nómina debe liquidar sales_commissions a SETTLED');
    });

    // 8. cxp/aging preserves negative credit balance instead of clamping with GREATEST(0, ...)
    negSupId = (
      await pool.query<{ id: string }>(`INSERT INTO "${SCHEMA}".cxp_suppliers (name) VALUES ($1) RETURNING id`, [`Prov Favor ${ts}`])
    ).rows[0].id;
    const negAccId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxp_payment_accounts (name, type, account_scope, currency, is_active)
         VALUES ($1, 'BANK', 'CORPORATE_BANK', 'USD', true) RETURNING id`,
        [`Banco Neg ${ts}`]
      )
    ).rows[0].id;
    negBillId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxp_bills (internal_number, supplier_id, issue_date, due_date, total_usd, balance_usd, total_primary, balance_primary, status)
         VALUES ($1, $2, CURRENT_DATE, CURRENT_DATE + 10, 50.00, 0.00, 50.00, 0.00, 'PAID') RETURNING id`,
        [`BILL-NEG-${ts}`, negSupId]
      )
    ).rows[0].id;
    negPayId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxp_payments (
           payment_number, bill_id, account_id, currency, original_amount, exchange_rate,
           amount_usd, amount_primary, balance_before_usd, balance_before_primary,
           balance_after_usd, balance_after_primary, paid_at
         ) VALUES ($1, $2, $3, 'USD', 80.00, 1.0000, 80.00, 80.00, 50.00, 50.00, 0.00, 0.00, now()) RETURNING id`,
        [`PAY-NEG-${ts}`, negBillId, negAccId]
      )
    ).rows[0].id;

    const agingRes = await withNextRequestCookies(ownerCookie, () =>
      cxpAgingRoute.GET(new NextRequest(`http://localhost/api/admin/${SLUG}/cxp/aging`), {
        params: Promise.resolve({ slug: SLUG }),
      })
    );
    assert.equal(agingRes.status, 200);
    const agingJson = (await agingRes.json()) as {
      suppliers_ledger: Array<{ supplier_id: string; final_balance_primary?: number }>;
    };
    const negRow = agingJson.suppliers_ledger.find((r) => r.supplier_id === negSupId);
    assert.equal(Number(negRow?.final_balance_primary), -30, 'Saldo a favor negativo en cxp/aging no debe colapsarse a 0');
    await pool.query(`DELETE FROM "${SCHEMA}".cxp_payments WHERE id = $1`, [negPayId]).catch(() => {});
    negPayId = '';
    await pool.query(`DELETE FROM "${SCHEMA}".cxp_payment_accounts WHERE id = $1`, [negAccId]).catch(() => {});
  } finally {
    if (negPayId) await pool.query(`DELETE FROM "${SCHEMA}".cxp_payments WHERE id = $1`, [negPayId]).catch(() => {});
    if (negBillId) await pool.query(`DELETE FROM "${SCHEMA}".cxp_bills WHERE id = $1`, [negBillId]).catch(() => {});
    if (negSupId) await pool.query(`DELETE FROM "${SCHEMA}".cxp_suppliers WHERE id = $1`, [negSupId]).catch(() => {});
    if (commBId) await pool.query(`DELETE FROM "${SCHEMA}".sales_commissions WHERE id = $1`, [commBId]).catch(() => {});
    if (ordBId) await pool.query(`DELETE FROM "${SCHEMA}".orders WHERE id = $1`, [ordBId]).catch(() => {});
    if (createdReceiptId) {
      await pool.query(`DELETE FROM "${SCHEMA}".cxp_goods_receipt_items WHERE receipt_id = $1`, [createdReceiptId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".cxp_goods_receipts WHERE id = $1`, [createdReceiptId]).catch(() => {});
    }
    if (supId) await pool.query(`DELETE FROM "${SCHEMA}".cxp_suppliers WHERE id = $1`, [supId]).catch(() => {});
    for (const cid of [createdCxcId, overdueCxcId].filter(Boolean)) {
      await pool.query(`DELETE FROM "${SCHEMA}".cxc_payments WHERE account_id = $1`, [cid]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".cxc_financing_tranches WHERE account_id = $1`, [cid]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".cxc_accounts WHERE id = $1`, [cid]).catch(() => {});
    }
    await pool.query(`DELETE FROM "${SCHEMA}".customers WHERE name LIKE 'Cliente Idemp R310%' OR id = $1`, [custId || '00000000-0000-4000-8000-000000000000']).catch(() => {});
    for (const sid of [ownerStaffId, mgrAId, repBId].filter(Boolean)) {
      await pool.query(`DELETE FROM "${SCHEMA}".staff_profiles WHERE id = $1`, [sid]).catch(() => {});
    }
    if (storeBId) await pool.query(`DELETE FROM "${SCHEMA}".stores WHERE id = $1`, [storeBId]).catch(() => {});
    if (fsBatchId) await pool.query(`DELETE FROM "${FS_SCHEMA}".inventory_batches WHERE id = $1`, [fsBatchId]).catch(() => {});
    if (fsOwnerId) await pool.query(`DELETE FROM "${FS_SCHEMA}".staff_profiles WHERE id = $1`, [fsOwnerId]).catch(() => {});
    await restoreMain().catch(() => {});
    await restoreFs().catch(() => {});
  }
});

test('R3-11 & R3-12: logout/sb-*+jti, guard fail-closed + rpc_verify_super_admin_active, login subnet, revalidate CSRF, withTenantDb, SW/CSV/media + Nonce CSP', async () => {
  const prevEnv = saveEnv(['ALLOWED_ADMIN_EMAILS', 'AUTH_SESSION_SECRET', 'NODE_ENV']);
  const { pool } = await import('@/lib/db');
  const {
    STAFF_SESSION_COOKIE,
    createSignedSessionToken,
    hashPassword,
  } = await import('@/lib/auth/session');
  const { TenantAuthError, requireTenantStaffApi } = await import('@/lib/auth/tenant-guard');
  const { getTrustedClientIp } = await import('@/lib/rate-limit');
  const { isValidTenantScopedMediaRef } = await import('@/lib/r2');
  const { buildAppCsp } = await import('@/lib/security/csrf');
  const { proxy } = await import('@/proxy');
  const { POST: impersonatePost } = await import('@/app/api/auth/impersonate/route');
  const { POST: logoutPost } = await import('@/app/api/auth/logout/route');
  const { POST: loginPost } = await import('@/app/api/auth/login/route');
  const { POST: revalidatePost } = await import('@/app/api/tenant/[slug]/revalidate/route');
  const { GET: dispatchesGet } = await import('@/app/api/tenant/[slug]/delivery/dispatches/route');
  const { POST: shiftMovePost } = await import('@/app/api/tenant/[slug]/pos/shift/movements/route');
  const { POST: apptBookPost } = await import('@/app/api/admin/[slug]/appointments/bookings/route');
  const { getAdminDashboardSnapshot } = await import('@/lib/admin/dashboard-snapshot');

  const ts = Date.now();
  const adminEmail = `r311-app-adm-${ts}@marketos.test`;
  const staffEmail = `r311-staff-${ts}@test.local`;
  const staffPass = 'TenantR311Pass!2026';
  const jti = `r311-jti-${ts}`;
  process.env.ALLOWED_ADMIN_EMAILS = adminEmail;

  const tenantRow = (
    await pool.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`, [SLUG])
  ).rows[0];
  const restoreAppt = await ensurePluginsActive(pool, tenantRow.id, SLUG, ['appointments_booking', 'delivery_fleet']);

  const ownerRow = (
    await pool.query<{ id: string; token_version: number }>(
      `SELECT id, COALESCE(token_version, 1)::int AS token_version
       FROM "${SCHEMA}".staff_profiles WHERE role = 'OWNER' AND is_active = true ORDER BY created_at ASC LIMIT 1`
    )
  ).rows[0];
  assert.ok(ownerRow?.id);

  let adminId = '';
  let testStaffId = '';
  let shiftId = '';
  let createdRegId = '';

  try {
    // 1. Admin impersonation logout revokes jti AND clears sb-* cookies without touching OWNER token_version
    const insAdm = await pool.query<{ id: string }>(
      `INSERT INTO platform.super_admins (email, full_name, password_hash, is_active, token_version)
       VALUES ($1, 'R311 App Adm', $2, true, 1) RETURNING id`,
      [adminEmail, await hashPassword('AdmPass!2026')]
    );
    adminId = insAdm.rows[0].id;

    const impPayload = {
      purpose: 'impersonate',
      jti,
      tenant_slug: SLUG,
      admin_id: adminId,
      admin_email: adminEmail,
      exp: Math.floor(Date.now() / 1000) + 120,
    };
    const b64 = Buffer.from(JSON.stringify(impPayload), 'utf8').toString('base64url');
    const derivedImp = crypto
      .createHmac('sha256', process.env.AUTH_SESSION_SECRET!)
      .update(`tenant-impersonate:v1:${SLUG}`)
      .digest('hex');
    const sig = crypto.createHmac('sha256', derivedImp).update(b64).digest('base64url');
    const impToken = `${b64}.${sig}`;

    const impRes = await impersonatePost(
      new NextRequest(`http://localhost/api/auth/impersonate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: impToken }),
      })
    );
    assert.equal(impRes.status, 303);
    const cookieMatch = impRes.headers
      .getSetCookie()
      .join(';')
      .match(new RegExp(`${STAFF_SESSION_COOKIE}=([^;]+)`));
    assert.ok(cookieMatch?.[1]);
    const impCookie = `${STAFF_SESSION_COOKIE}=${cookieMatch[1]}`;

    const logoutRes = await logoutPost(
      new NextRequest('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { cookie: `${impCookie}; sb-demo-auth-token=stale-supabase` },
      })
    );
    assert.equal(logoutRes.status, 200);
    const setCookiesStr = logoutRes.headers.getSetCookie().join('\n');
    assert.match(setCookiesStr, /sb-demo-auth-token=;\s*.*(?:Max-Age=0|Expires=Thu, 01 Jan 1970)/i);

    await assert.rejects(
      () => withNextRequestCookies(impCookie, () => requireTenantStaffApi(SLUG)),
      (err: unknown) => err instanceof TenantAuthError && err.statusCode === 401
    );

    const ownerVerAfter = (
      await pool.query<{ token_version: number }>(
        `SELECT COALESCE(token_version, 1)::int AS token_version FROM "${SCHEMA}".staff_profiles WHERE id = $1`,
        [ownerRow.id]
      )
    ).rows[0].token_version;
    assert.equal(ownerVerAfter, ownerRow.token_version, 'Logout impersonado no debe incrementar token_version de OWNER');

    // 2. Tampered STAFF_SESSION_COOKIE fails closed + rpc_verify_super_admin_active works under role_tenant_*
    await assert.rejects(
      () =>
        withNextRequestCookies(
          `${STAFF_SESSION_COOKIE}=tampered.cookie.sig; sb-demo-auth-token=fake`,
          () => requireTenantStaffApi(SLUG)
        ),
      (err: unknown) => err instanceof TenantAuthError && err.statusCode === 401
    );

    await runRolledBack(pool, async (client) => {
      await client.query(`SET LOCAL ROLE "role_${SCHEMA}"`);
      await client.query(`SAVEPOINT sp_r311_adm`);
      await assert.rejects(
        () => client.query(`SELECT id FROM platform.super_admins LIMIT 1`),
        (err: unknown) => (err as { code?: string })?.code === '42501'
      );
      await client.query(`ROLLBACK TO SAVEPOINT sp_r311_adm`);
      await client.query(`RELEASE SAVEPOINT sp_r311_adm`);
      const rpcAdmOk = await client.query<{ active: boolean }>(
        `SELECT platform.rpc_verify_super_admin_active($1, 1) AS active`,
        [adminId]
      );
      assert.equal(rpcAdmOk.rows[0].active, true);
      const rpcAdmMismatch = await client.query<{ active: boolean }>(
        `SELECT platform.rpc_verify_super_admin_active($1, 99) AS active`,
        [adminId]
      );
      assert.equal(rpcAdmMismatch.rows[0].active, false);
    });

    // 3. Trusted IP default 'xff' & tenant login /24 subnet lockout without self-lockout
    assert.equal(
      getTrustedClientIp(
        new Headers({ 'x-real-ip': '198.51.100.77', 'x-forwarded-for': '10.0.0.1, 203.0.113.55' }),
        { NODE_ENV: 'production' }
      ),
      '203.0.113.55'
    );

    testStaffId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".staff_profiles (email, full_name, role, password_hash, is_active, token_version)
         VALUES ($1, 'Staff R311', 'CASHIER', $2, true, 1) RETURNING id`,
        [staffEmail, await hashPassword(staffPass)]
      )
    ).rows[0].id;

    for (let i = 0; i < 16; i += 1) {
      const okRes = await loginPost(
        new NextRequest('http://localhost/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.88' },
          body: JSON.stringify({ email: staffEmail, password: staffPass, slug: SLUG }),
        })
      );
      assert.equal(okRes.status, 200);
    }
    for (let i = 1; i <= 15; i += 1) {
      const failRes = await loginPost(
        new NextRequest('http://localhost/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${i}` },
          body: JSON.stringify({ email: staffEmail, password: 'WrongPassword!1', slug: SLUG }),
        })
      );
      assert.equal(failRes.status, 401);
    }
    const subLocked = await loginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.99' },
        body: JSON.stringify({ email: staffEmail, password: staffPass, slug: SLUG }),
      })
    );
    assert.equal(subLocked.status, 429);
    const otherSubnetOk = await loginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.99' },
        body: JSON.stringify({ email: staffEmail, password: staffPass, slug: SLUG }),
      })
    );
    assert.equal(otherSubnetOk.status, 200);

    // 4. CSRF /revalidate, withTenantDb coverage & dashboard snapshot
    const revCsrf = await revalidatePost(
      new NextRequest(`https://${SLUG}.marketos.app/api/tenant/${SLUG}/revalidate`, {
        method: 'POST',
        headers: {
          host: `${SLUG}.marketos.app`,
          origin: 'https://evil.example.com',
          'sec-fetch-site': 'cross-site',
          'content-type': 'application/json',
        },
        body: '{}',
      }),
      { params: Promise.resolve({ slug: SLUG }) }
    );
    assert.equal(revCsrf.status, 403);

    for (const relPath of [
      'lib/plugins/food-service.ts',
      'lib/admin/dashboard-snapshot.ts',
      'app/api/tenant/[slug]/delivery/dispatches/route.ts',
      'app/api/tenant/[slug]/delivery/resolve-zone/route.ts',
    ]) {
      assert.match(fs.readFileSync(path.join(ROOT, relPath), 'utf8'), /withTenantDb\(/);
    }
    const snap = await getAdminDashboardSnapshot(SCHEMA, null, [], true);
    assert.ok(snap.timeZone);

    // 5. Media scoping, meeting_url https check, ?limit=abc 400, CSV & sw.js vm test
    assert.equal(isValidTenantScopedMediaRef(`/api/media/other-tenant/proofs/a.webp`, SLUG, ['proofs']), false);
    assert.equal(isValidTenantScopedMediaRef(`http://cdn.evil.com/proof.webp`, SLUG, ['proofs']), false);
    assert.equal(isValidTenantScopedMediaRef(`/api/media/${SLUG}/proofs/a.webp`, SLUG, ['proofs']), true);

    const ownerToken = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: ownerRow.id,
      email: 'owner@test.local',
      fullName: 'Owner',
      role: 'OWNER',
      tenantSlug: SLUG,
      schemaName: SCHEMA,
      ver: ownerRow.token_version,
    });
    const ownerCookie = `${STAFF_SESSION_COOKIE}=${ownerToken}`;

    const badLimit = await withNextRequestCookies(ownerCookie, () =>
      dispatchesGet(new NextRequest(`http://localhost/api/tenant/${SLUG}/delivery/dispatches?limit=abc`), {
        params: Promise.resolve({ slug: SLUG }),
      })
    );
    assert.equal(badLimit.status, 400);

    const badMeetingUrl = await withNextRequestCookies(ownerCookie, () =>
      apptBookPost(
        new NextRequest(`http://localhost/api/admin/${SLUG}/appointments/bookings`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            service_id: '11111111-1111-4111-8111-111111111111',
            customer_name: 'Paciente HTTP',
            customer_phone: '04141112233',
            customer_id_number: 'V-12345678',
            meeting_url: 'http://insecure.example.com/meet',
          }),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(badMeetingUrl.status, 400);

    const stRow = (await pool.query<{ id: string }>(`SELECT id FROM "${SCHEMA}".stores LIMIT 1`)).rows[0];
    createdRegId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cash_registers (store_id, name, code) VALUES ($1, $2, $3) RETURNING id`,
        [stRow.id, `Caja R311 ${ts}`, `CR311-${String(ts).slice(-4)}`]
      )
    ).rows[0].id;
    shiftId = (
      await pool.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cash_shifts (register_id, cashier_id, cashier_name, status) VALUES ($1, $2, 'Owner R311', 'OPEN') RETURNING id`,
        [createdRegId, ownerRow.id]
      )
    ).rows[0].id;

    const badProofMove = await withNextRequestCookies(ownerCookie, () =>
      shiftMovePost(
        new NextRequest(`http://localhost/api/tenant/${SLUG}/pos/shift/movements`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            shift_id: shiftId,
            movement_type: 'CASH_OUT_EXPENSE',
            method: 'CASH_USD',
            amount_original: 10,
            notes: 'Prueba media fuera de tenant',
            proof_image_url: '/api/media/otro-tenant/proofs/evil.png',
          }),
        }),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(badProofMove.status, 400);

    const payrollMgrSrc = fs.readFileSync(
      path.join(ROOT, 'app/t/[slug]/(admin)/admin/payroll/payroll-manager.tsx'),
      'utf8'
    );
    assert.match(payrollMgrSrc, /sanitizeCsvCell/);
    assert.match(payrollMgrSrc, /new Blob\(/);

    // public/sw.js vm test for opaqueredirect deleting marketos-pos-shell-v3
    const swCode = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
    const swListeners: Record<string, (e: unknown) => void> = {};
    const deletedCaches: string[] = [];
    vm.runInNewContext(swCode, {
      self: {
        location: { origin: 'https://demo.marketos.app' },
        addEventListener: (ev: string, fn: (e: unknown) => void) => {
          swListeners[ev] = fn;
        },
        clients: { claim: async () => {}, matchAll: async () => [] },
        skipWaiting: async () => {},
      },
      caches: {
        open: async () => ({ put: async () => {}, match: async () => undefined, keys: async () => [], delete: async () => {} }),
        keys: async () => ['marketos-pos-shell-v3', 'marketos-static-v3'],
        delete: async (k: string) => {
          deletedCaches.push(k);
          return true;
        },
      },
      fetch: async () => ({ type: 'opaqueredirect', status: 0, clone: () => ({}) }),
      URL,
      Request,
      Response,
      Headers,
      Promise,
    });
    assert.ok(swListeners.fetch);
    const waitPromises: Array<Promise<unknown>> = [];
    let respondPromise: Promise<unknown> | null = null;
    swListeners.fetch({
      request: {
        method: 'GET',
        url: 'https://demo.marketos.app/t/demo/pos',
        mode: 'navigate',
        headers: new Headers(),
      },
      waitUntil: (p: Promise<unknown>) => {
        waitPromises.push(p);
      },
      respondWith: (p: Promise<unknown>) => {
        respondPromise = p;
      },
    });
    assert.ok(respondPromise, 'sw.js debe interceptar navegación /t/demo/pos');
    await respondPromise;
    await Promise.all(waitPromises);
    assert.equal(deletedCaches.includes('marketos-pos-shell-v3'), true);

    // 6. R3-12 Dynamic Nonce CSP in marketos-app + async RootLayout
    const nonce = crypto.randomBytes(16).toString('base64');
    const cspStr = buildAppCsp(true, { nonce });
    const scriptDirective = cspStr
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith('script-src '));
    assert.ok(scriptDirective?.includes(`'nonce-${nonce}'`));
    assert.equal(scriptDirective?.includes("'unsafe-inline'"), false);
    const styleDirective = cspStr
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith('style-src '));
    assert.equal(styleDirective?.includes("'unsafe-inline'"), true);
    assert.equal(styleDirective?.includes('nonce-'), false);

    const pResStore1 = proxy(new NextRequest(`https://${SLUG}.marketos.app/t/${SLUG}`));
    const pResStore2 = proxy(new NextRequest(`https://${SLUG}.marketos.app/t/${SLUG}`));
    const pResAdmin = proxy(new NextRequest(`https://${SLUG}.marketos.app/t/${SLUG}/admin`));
    const csp1 = pResStore1.headers.get('Content-Security-Policy') || '';
    const csp2 = pResStore2.headers.get('Content-Security-Policy') || '';
    const cspAdmin = pResAdmin.headers.get('Content-Security-Policy') || '';
    assert.equal(pResStore1.headers.get('x-middleware-request-content-security-policy'), csp1);
    const n1 = csp1.match(/'nonce-([A-Za-z0-9+/=_-]+)'/)?.[1];
    const n2 = csp2.match(/'nonce-([A-Za-z0-9+/=_-]+)'/)?.[1];
    assert.ok(n1 && n2 && n1 !== n2);
    assert.equal(cspAdmin.includes("frame-ancestors 'none'"), true);

    const rootLayoutSrc = fs.readFileSync(path.join(ROOT, 'app/layout.tsx'), 'utf8');
    assert.match(rootLayoutSrc, /export default async function RootLayout/);
    assert.match(rootLayoutSrc, /await headers\(\)/);

    for (const relPage of [
      'app/page.tsx',
      'app/t/[slug]/(storefront)/page.tsx',
      'app/t/[slug]/(storefront)/cart/page.tsx',
    ]) {
      const pageSrc = fs.readFileSync(path.join(ROOT, relPage), 'utf8');
      assert.match(pageSrc, /export const dynamic\s*=\s*['"]force-dynamic['"]/);
      assert.equal(/\bgenerateStaticParams\b/.test(pageSrc), false, `${relPage} no debe declarar generateStaticParams con CSP nonce`);
      assert.equal(/export const revalidate\s*=/.test(pageSrc), false, `${relPage} no debe declarar ISR revalidate con CSP nonce`);
    }
  } finally {
    if (shiftId) await pool.query(`DELETE FROM "${SCHEMA}".cash_shifts WHERE id = $1`, [shiftId]).catch(() => {});
    if (createdRegId) await pool.query(`DELETE FROM "${SCHEMA}".cash_registers WHERE id = $1`, [createdRegId]).catch(() => {});
    if (testStaffId) await pool.query(`DELETE FROM "${SCHEMA}".staff_profiles WHERE id = $1`, [testStaffId]).catch(() => {});
    if (adminId) {
      await pool.query(`DELETE FROM platform.global_audit_logs WHERE actor_id = $1`, [adminId]).catch(() => {});
      await pool.query(`DELETE FROM platform.super_admins WHERE id = $1`, [adminId]).catch(() => {});
    }
    await pool.query(`DELETE FROM platform.rate_limit_buckets WHERE bucket_key LIKE $1 OR bucket_key = $2`, [
      `%${staffEmail}%`,
      `revoked-imp:${jti}`,
    ]).catch(() => {});
    await pool.query(`DELETE FROM platform.rate_limit_buckets WHERE bucket_key LIKE 'login-ip:203.0.113.%' OR bucket_key IN ('login-ip:198.51.100.88', 'login-ip:192.0.2.99')`).catch(() => {});
    await restoreAppt().catch(() => {});
    restoreEnv(prevEnv);
  }
});
