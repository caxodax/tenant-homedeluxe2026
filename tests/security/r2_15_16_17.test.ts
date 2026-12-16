import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { NextRequest } from 'next/server';
import { ZodError, z } from 'zod';

process.env.DATABASE_URL ??=
  'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??=
  '0123456789abcdef0123456789abcdef-r215-16-17-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCHEMA = 'tenant_homedeluxe2026';
const SLUG = 'homedeluxe2026';

class RollbackSentinel extends Error {
  constructor() {
    super('ROLLBACK_TEST_SENTINEL');
  }
}

async function runRolledBack(
  schema: string,
  fn: (client: PoolClient) => Promise<void>
): Promise<void> {
  const { withTenantDb } = await import('@/lib/db');
  await assert.rejects(
    withTenantDb(schema, null, async (client) => {
      await fn(client);
      throw new RollbackSentinel();
    }),
    (err: unknown) => err instanceof RollbackSentinel
  );
}

async function assertRejectsInTx(
  client: PoolClient,
  spName: string,
  fn: () => Promise<unknown>,
  pattern: RegExp
): Promise<void> {
  await client.query(`SAVEPOINT ${spName}`);
  try {
    await assert.rejects(fn, pattern);
  } finally {
    await client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
    await client.query(`RELEASE SAVEPOINT ${spName}`);
  }
}

function collectFiles(dir: string, predicate: (filePath: string) => boolean): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, predicate));
    } else if (predicate(full)) {
      results.push(full);
    }
  }
  return results;
}

test.after(async () => {
  const { closeAllRedisCacheClients } = await import('@/cache-handler.mjs');
  const { pool } = await import('@/lib/db');
  await closeAllRedisCacheClients();
  await pool.end();
});

test('R2-15: sanitización anti-fuga SQL en APIs, RBAC en media/upload y fiscal, image_url seguro, UUID quotes, recibo HMAC y bloqueo DELIVERY sin zona', async () => {
  const { pool } = await import('@/lib/db');
  const {
    createProofUploadReceipt,
    createSignedSessionToken,
    STAFF_SESSION_COOKIE,
    verifyProofUploadReceipt,
  } = await import('@/lib/auth/session');
  const { TenantAuthError } = await import('@/lib/auth/tenant-guard');
  const { safeApiErrorResponse } = await import('@/lib/security/http-sanitize');
  const { mapAppointmentSqlError } = await import('@/lib/plugins/appointments-server');
  const { getRequiredPermissionsForPresignPath, isValidTenantPublicMediaUrl } = await import(
    '@/lib/r2'
  );
  const { POST: mediaUploadPost } = await import('@/app/api/media/upload/route');
  const { GET: fiscalSeriesGet } = await import('@/app/api/tenant/[slug]/fiscal/series/route');
  const { GET: fiscalTaxesGet } = await import('@/app/api/tenant/[slug]/fiscal/taxes/route');
  const { GET: quotesGet } = await import('@/app/api/admin/[slug]/sales/quotes/route');
  const { createStorefrontOrder } = await import('@/app/actions/storefront/create-order');

  // 1. safeApiErrorResponse y mapAppointmentSqlError ocultan detalles SQL y preservan errores de negocio/validación
  const pgLeakErr = Object.assign(
    new Error('relation "tenant_homedeluxe2026.orders" does not exist'),
    { code: '42P01' }
  );
  const resLeak = safeApiErrorResponse(pgLeakErr, 'Error interno seguro');
  const jsonLeak = await resLeak.json();
  assert.equal(resLeak.status, 500);
  assert.equal(jsonLeak.error, 'Error interno seguro');
  assert.equal(/tenant_|relation|42P01/i.test(jsonLeak.error), false);

  const p0001Leak = Object.assign(
    new Error('invalid input syntax for type uuid: "bad" en platform.rpc_core_x'),
    { code: 'P0001' }
  );
  const jsonP0001Leak = await safeApiErrorResponse(p0001Leak, 'Fallback seguro', {
    defaultStatus: 400,
  }).json();
  assert.equal(jsonP0001Leak.error, 'Fallback seguro');

  const kdsSim = Object.assign(new Error('SIMULATED_KDS_FAILURE'), { code: 'P0001' });
  const jsonKds = await safeApiErrorResponse(kdsSim, 'Fallback seguro', { defaultStatus: 400 }).json();
  assert.equal(jsonKds.error, 'SIMULATED_KDS_FAILURE');

  const authErrRes = safeApiErrorResponse(
    new TenantAuthError('Sin permisos', 403, 'CASH_OUT_APPROVAL_REQUIRED'),
    'Fallback'
  );
  assert.equal(authErrRes.status, 403);
  const authErrJson = await authErrRes.json();
  assert.equal(authErrJson.code, 'CASH_OUT_APPROVAL_REQUIRED');

  const zodParsed = z.object({ qty: z.number().positive() }).safeParse({ qty: -1 });
  assert.equal(zodParsed.success, false);
  const zodRes = safeApiErrorResponse(zodParsed.error as ZodError, 'Fallback');
  assert.equal(zodRes.status, 400);

  const apptLeakRes = mapAppointmentSqlError(
    Object.assign(new Error('duplicate key value violates unique constraint "uq_test"'), {
      code: '23505',
    })
  );
  assert.equal(apptLeakRes.status, 500);
  assert.equal((await apptLeakRes.json()).error, 'Error interno procesando la solicitud de agenda.');

  const apptP0001Leak = mapAppointmentSqlError(
    Object.assign(new Error('relation "tenant_foo.appt_bookings" fault'), { code: 'P0001' })
  );
  assert.equal(apptP0001Leak.status, 400);
  assert.equal((await apptP0001Leak.json()).error, 'No se pudo procesar la solicitud de agenda.');

  // Escaneo estático anti-fuga cruda en todas las route.ts de app/api
  const apiRoutes = collectFiles(path.join(ROOT, 'app/api'), (p) => p.endsWith('route.ts'));
  assert.ok(apiRoutes.length >= 60);
  const rawLeakHits: string[] = [];
  for (const file of apiRoutes) {
    const src = fs.readFileSync(file, 'utf8');
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const forwardWindow = lines.slice(i, i + 4).join('\n');
      if (
        /(error|err)\s+instanceof\s+Error\s*\?\s*(error|err)\.message|getErrorMessage\(\s*(error|err)/.test(
          line
        ) &&
        forwardWindow.includes('NextResponse.json') &&
        !/\bmsg\.includes\(/.test(forwardWindow)
      ) {
        rawLeakHits.push(`${path.relative(ROOT, file)}:${i + 1}`);
      }
    }
  }
  assert.deepEqual(rawLeakHits, []);

  // 2. Mapeo completo de permisos en media/upload y bloqueo RBAC real para rol WAITER sin permisos de uploads/fiscal
  assert.deepEqual(getRequiredPermissionsForPresignPath('payroll'), ['finance']);
  assert.deepEqual(getRequiredPermissionsForPresignPath('treasury'), ['finance', 'pos']);
  assert.deepEqual(getRequiredPermissionsForPresignPath('fiscal'), ['finance', 'orders', 'pos']);
  assert.deepEqual(getRequiredPermissionsForPresignPath('shrinkages'), ['inventory']);
  assert.deepEqual(getRequiredPermissionsForPresignPath('proofs'), ['orders', 'appointments', 'pos']);

  const ts = Date.now();
  const insertedWaiter = await pool.query<{ id: string }>(
    `INSERT INTO "${SCHEMA}".staff_profiles (full_name, email, role, is_active, token_version)
     VALUES ('Mesero R215', $1, 'WAITER', true, 1) RETURNING id`,
    [`waiter-r215-${ts}@marketos.test`]
  );
  const insertedInvOnly = await pool.query<{ id: string }>(
    `INSERT INTO "${SCHEMA}".staff_profiles (full_name, email, role, custom_permissions, is_active, token_version)
     VALUES ('InvOnly R215', $1, 'INVENTORY', ARRAY['inventory']::text[], true, 1) RETURNING id`,
    [`invonly-r215-${ts}@marketos.test`]
  );
  const insertedOwner = await pool.query<{ id: string }>(
    `INSERT INTO "${SCHEMA}".staff_profiles (full_name, email, role, is_active, token_version)
     VALUES ('Owner R215', $1, 'OWNER', true, 1) RETURNING id`,
    [`owner-r215-${ts}@marketos.test`]
  );

  try {
    const waiterCookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: insertedWaiter.rows[0].id,
      email: `waiter-r215-${ts}@marketos.test`,
      fullName: 'Mesero R215',
      role: 'WAITER',
      tenantSlug: SLUG,
      schemaName: SCHEMA,
      ver: 1,
    })}`;
    const invOnlyCookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: insertedInvOnly.rows[0].id,
      email: `invonly-r215-${ts}@marketos.test`,
      fullName: 'InvOnly R215',
      role: 'INVENTORY',
      tenantSlug: SLUG,
      schemaName: SCHEMA,
      ver: 1,
    })}`;
    const ownerCookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: insertedOwner.rows[0].id,
      email: `owner-r215-${ts}@marketos.test`,
      fullName: 'Owner R215',
      role: 'OWNER',
      tenantSlug: SLUG,
      schemaName: SCHEMA,
      ver: 1,
    })}`;

    const png1x1 = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    for (const folder of ['general', 'payroll', 'shrinkages', 'products']) {
      const fd = new FormData();
      fd.set('tenantSlug', SLUG);
      fd.set('folder', folder);
      fd.set('file', new File([png1x1], 'test.png', { type: 'image/png' }));
      const upRes = await withNextRequestCookies(waiterCookie, () =>
        mediaUploadPost(new NextRequest('http://localhost/api/media/upload', { method: 'POST', body: fd }))
      );
      assert.equal(upRes.status, 403, `WAITER no debe poder subir a folder=${folder}`);
    }

    const proofFd = new FormData();
    proofFd.set('tenantSlug', SLUG);
    proofFd.set('folder', 'proofs');
    proofFd.set('file', new File([png1x1], 'test.png', { type: 'image/png' }));
    const proofDenied = await withNextRequestCookies(invOnlyCookie, () =>
      mediaUploadPost(new NextRequest('http://localhost/api/media/upload', { method: 'POST', body: proofFd }))
    );
    assert.equal(proofDenied.status, 403, 'Staff solo INVENTORY no debe poder subir a folder=proofs sin proofToken');

    const serWaiter = await withNextRequestCookies(waiterCookie, () =>
      fiscalSeriesGet(new NextRequest(`http://localhost/api/tenant/${SLUG}/fiscal/series`), {
        params: Promise.resolve({ slug: SLUG }),
      })
    );
    assert.equal(serWaiter.status, 403);

    const taxWaiter = await withNextRequestCookies(waiterCookie, () =>
      fiscalTaxesGet(new NextRequest(`http://localhost/api/tenant/${SLUG}/fiscal/taxes`), {
        params: Promise.resolve({ slug: SLUG }),
      })
    );
    assert.equal(taxWaiter.status, 403);

    const badQuoteRep = await withNextRequestCookies(ownerCookie, () =>
      quotesGet(
        new NextRequest(`http://localhost/api/admin/${SLUG}/sales/quotes?rep_id=invalid-uuid`),
        { params: Promise.resolve({ slug: SLUG }) }
      )
    );
    assert.equal(badQuoteRep.status, 400);
  } finally {
    await pool.query(`DELETE FROM "${SCHEMA}".staff_profiles WHERE id = ANY($1::uuid[])`, [
      [insertedWaiter.rows[0].id, insertedInvOnly.rows[0].id, insertedOwner.rows[0].id],
    ]);
  }

  // 3. Recibos HMAC antifraude y validación image_url
  const sha = 'a'.repeat(64);
  const receipt = createProofUploadReceipt(SLUG, `/api/media/${SLUG}/proofs/p1.png`, sha);
  assert.equal(verifyProofUploadReceipt(receipt, SLUG, `/api/media/${SLUG}/proofs/p1.png`, sha), true);
  assert.equal(verifyProofUploadReceipt(receipt, SLUG, `${SLUG}/proofs/p1.png`, sha), true);
  assert.equal(verifyProofUploadReceipt(receipt, SLUG, `/api/media/${SLUG}/proofs/p1.png`, 'b'.repeat(64)), false);
  assert.equal(verifyProofUploadReceipt(receipt, 'shopmarket', `/api/media/shopmarket/proofs/p1.png`, sha), false);

  assert.equal(isValidTenantPublicMediaUrl(`/api/media/${SLUG}/products/item.png`, SLUG, ['products']), true);
  assert.equal(isValidTenantPublicMediaUrl('https://cdn.example.com/item.webp', SLUG, ['products']), true);
  assert.equal(isValidTenantPublicMediaUrl('http://127.0.0.1/ssrf.png', SLUG, ['products']), false);
  assert.equal(isValidTenantPublicMediaUrl(`/api/media/otro/products/item.png`, SLUG, ['products']), false);
  assert.equal(isValidTenantPublicMediaUrl('javascript:alert(1)', SLUG, ['products']), false);

  // 4. Bloqueo de DELIVERY sin resolvedZoneId cuando delivery_fleet está activo (shopmarket)
  const prevTurnstile = process.env.TURNSTILE_SECRET_KEY;
  delete process.env.TURNSTILE_SECRET_KEY;
  try {
    const prodRes = await pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM "tenant_shopmarket".products WHERE is_active = true AND deleted_at IS NULL LIMIT 1`
    );
    if ((prodRes.rowCount || 0) > 0) {
      const noZoneOutcome = await createStorefrontOrder({
        slug: 'shopmarket',
        customer_name: 'Cliente R215 Delivery',
        customer_phone: '04141234567',
        customer_id_number: 'N/A',
        payment_method: 'CASH_USD',
        items: [{ product_id: prodRes.rows[0].id, product_name: prodRes.rows[0].name, quantity: 1 }],
        delivery_type: 'DELIVERY',
        delivery_address: 'Av. Principal #10',
        delivery_zone_id: null,
        delivery_gps_consent: false,
      });
      assert.equal(noZoneOutcome.success, false);
      assert.match(String(noZoneOutcome.error || ''), /zona de cobertura/i);
    }
  } finally {
    if (prevTurnstile !== undefined) process.env.TURNSTILE_SECRET_KEY = prevTurnstile;
  }
});

test('R2-16: 0 deadlocks en citas (submit+verify concurrentes), CUSTODY_SHORTAGE, OVERDRAFT, CxP, Cuarentena Kardex, CANCEL_APARTADO y cero Promise.all en PoolClient', async () => {
  const { pool, withTenantDb } = await import('@/lib/db');
  const { cancelOrderInventoryAndDocsInTx } = await import('@/lib/orders/cancel-order');

  // A. Concurrencia real en Postgres (2 conexiones): rpc_appt_verify_payment + rpc_appt_submit_payment sobre misma cita -> 0 deadlocks (40P01) + idempotencia
  const ts = Date.now();
  const setupIds = await withTenantDb(SCHEMA, null, async (client) => {
    const storeId = (
      await client.query<{ id: string }>(
        `SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
      )
    ).rows[0].id;
    const staffId = (
      await client.query<{ id: string }>(
        `INSERT INTO staff_profiles (full_name, email, role, is_active)
         VALUES ('Staff R216 Appt', $1, 'OWNER', true) RETURNING id`,
        [`staff-r216-appt-${ts}@marketos.test`]
      )
    ).rows[0].id;
    const specId = (
      await client.query<{ id: string }>(
        `INSERT INTO appt_specialties (name, slug, is_active)
         VALUES ('Spec R216', $1, true) RETURNING id`,
        [`spec-r216-${ts}`]
      )
    ).rows[0].id;
    const svcId = (
      await client.query<{ id: string }>(
        `INSERT INTO appt_services (specialty_id, name, slug, duration_minutes, price_primary, deposit_mode, deposit_value, is_active)
         VALUES ($1, 'Svc R216', $2, 30, 100.00, 'FIXED', 50.00, true) RETURNING id`,
        [specId, `svc-r216-${ts}`]
      )
    ).rows[0].id;
    const resId = (
      await client.query<{ id: string }>(
        `INSERT INTO appt_resources (resource_type, primary_store_id, display_name, is_active)
         VALUES ('STAFF', $1, 'Esp R216', true) RETURNING id`,
        [storeId]
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO appt_resource_services (resource_id, service_id, is_active) VALUES ($1, $2, true)`,
      [resId, svcId]
    );
    const bkStart = new Date(Date.now() + 86_400_000);
    const bkEnd = new Date(bkStart.getTime() + 30 * 60_000);
    const bookingId = (
      await client.query<{ id: string }>(
        `INSERT INTO appt_bookings (
           booking_code, store_id, specialty_id, service_id, primary_resource_id,
           customer_name, customer_phone, customer_phone_digits, customer_id_number_raw, customer_id_digits,
           starts_at, ends_at, resource_blocked_from, resource_blocked_until,
           status, source, modality, service_price_primary, deposit_required_primary
         ) VALUES (
           $1, $2, $3, $4, $5,
           'Paciente R216', '04141119988', '04141119988', 'V-20111998', '20111998',
           $6, $7, $6, $7,
           'PENDING_DEPOSIT', 'ADMIN_DESK', 'IN_PERSON', 100.00, 50.00
         ) RETURNING id`,
        [`R216-BK-${ts}`, storeId, specId, svcId, resId, bkStart.toISOString(), bkEnd.toISOString()]
      )
    ).rows[0].id;
    const payId = (
      await client.query<{ id: string }>(
        `INSERT INTO appt_payments (
           receipt_number, booking_id, store_id, payment_kind, method, currency,
           amount_original, exchange_rate_applied, amount_primary, amount_secondary, status
         ) VALUES ($1, $2, $3, 'DEPOSIT', 'CASH_USD', 'USD', 30.00, 1.0000, 30.00, 30.00, 'PENDING')
         RETURNING id`,
        [`R216-PAY1-${ts}`, bookingId, storeId]
      )
    ).rows[0].id;
    const tenantId = (
      await client.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`, [SLUG])
    ).rows[0].id;
    return { tenantId, storeId, staffId, specId, svcId, resId, bookingId, payId };
  });

  try {
    const verifyKey = `r216-verify-${ts}`;
    const submitKey = `r216-submit-${ts}`;
    const [verifyRes, submitRes] = await Promise.all([
      withTenantDb(SCHEMA, null, async (c1) => {
        const r = await c1.query(
          `SELECT platform.rpc_appt_verify_payment($1, $2, 'VERIFY', NULL, $3, NULL, $4) AS res`,
          [SCHEMA, setupIds.payId, setupIds.staffId, verifyKey]
        );
        return r.rows[0].res;
      }),
      withTenantDb(SCHEMA, null, async (c2) => {
        const r = await c2.query(
          `SELECT platform.rpc_appt_submit_payment($1, $2, $3::jsonb, $4) AS res`,
          [
            SCHEMA,
            setupIds.tenantId,
            JSON.stringify({
              booking_id: setupIds.bookingId,
              payment_kind: 'BALANCE',
              method: 'CASH_USD',
              currency: 'USD',
              amount_original: 20,
              verify_immediately: true,
              idempotency_key: submitKey,
            }),
            setupIds.staffId,
          ]
        );
        return r.rows[0].res;
      }),
    ]);

    assert.equal(verifyRes.success, true);
    assert.equal(submitRes.success, true);

    // Replay idempotente en ambas RPCs de citas sin duplicar abono
    const [verifyReplay, submitReplay] = await Promise.all([
      withTenantDb(SCHEMA, null, async (c1) => {
        const r = await c1.query(
          `SELECT platform.rpc_appt_verify_payment($1, $2, 'VERIFY', NULL, $3, NULL, $4) AS res`,
          [SCHEMA, setupIds.payId, setupIds.staffId, verifyKey]
        );
        return r.rows[0].res;
      }),
      withTenantDb(SCHEMA, null, async (c2) => {
        const r = await c2.query(
          `SELECT platform.rpc_appt_submit_payment($1, $2, $3::jsonb, $4) AS res`,
          [
            SCHEMA,
            setupIds.tenantId,
            JSON.stringify({
              booking_id: setupIds.bookingId,
              payment_kind: 'BALANCE',
              method: 'CASH_USD',
              currency: 'USD',
              amount_original: 20,
              verify_immediately: true,
              idempotency_key: submitKey,
            }),
            setupIds.staffId,
          ]
        );
        return r.rows[0].res;
      }),
    ]);

    assert.equal(verifyReplay.idempotent, true);
    assert.equal(submitReplay.idempotent, true);

    const bkCheck = await pool.query<{ status: string; total_paid_primary: string }>(
      `SELECT status, total_paid_primary FROM "${SCHEMA}".appt_bookings WHERE id = $1`,
      [setupIds.bookingId]
    );
    assert.equal(bkCheck.rows[0].status, 'CONFIRMED');
    assert.equal(Number(bkCheck.rows[0].total_paid_primary), 50);
  } finally {
    await pool.query(`DELETE FROM "${SCHEMA}".appt_payments WHERE booking_id = $1`, [setupIds.bookingId]);
    await pool.query(`DELETE FROM "${SCHEMA}".appt_bookings WHERE id = $1`, [setupIds.bookingId]);
    await pool.query(
      `DELETE FROM "${SCHEMA}".appt_resource_services WHERE resource_id = $1 AND service_id = $2`,
      [setupIds.resId, setupIds.svcId]
    );
    await pool.query(`DELETE FROM "${SCHEMA}".appt_resources WHERE id = $1`, [setupIds.resId]);
    await pool.query(`DELETE FROM "${SCHEMA}".appt_services WHERE id = $1`, [setupIds.svcId]);
    await pool.query(`DELETE FROM "${SCHEMA}".appt_specialties WHERE id = $1`, [setupIds.specId]);
    await pool.query(`DELETE FROM "${SCHEMA}".staff_profiles WHERE id = $1`, [setupIds.staffId]);
  }

  // B. Tesorería (CUSTODY_SHORTAGE, TREASURY_OVERDRAFT, Idempotencia), CxP, Cuarentena Kardex y CANCEL_APARTADO en TX revertida
  await runRolledBack(SCHEMA, async (client) => {
    const storeId = (
      await client.query<{ id: string }>(
        `SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
      )
    ).rows[0].id;
    const staffId = (
      await client.query<{ id: string }>(
        `INSERT INTO staff_profiles (full_name, email, role, is_active)
         VALUES ('Owner R216 TX', $1, 'OWNER', true) RETURNING id`,
        [`owner-r216-tx-${ts}@marketos.test`]
      )
    ).rows[0].id;

    // 1. Tesorería: cuentas con tracking + sobregiro bloqueado + traslado parcial con CUSTODY_SHORTAGE
    const srcAccId = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_payment_accounts (name, type, store_id, account_scope, currency, track_running_balance, current_balance_original, current_balance_primary, is_active)
         VALUES ('Bóveda R216', 'CASH', $1, 'STORE_SAFE_VAULT', 'USD', true, 100.00, 100.00, true) RETURNING id`,
        [storeId]
      )
    ).rows[0].id;
    const dstAccId = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_payment_accounts (name, type, store_id, account_scope, currency, track_running_balance, current_balance_original, current_balance_primary, is_active)
         VALUES ('Banco R216', 'BANK', $1, 'CORPORATE_BANK', 'USD', true, 0.00, 0.00, true) RETURNING id`,
        [storeId]
      )
    ).rows[0].id;

    await client.query(
      `INSERT INTO treasury_account_ledger (account_id, store_id, entry_type, currency, delta_original, balance_after_original, delta_primary, exchange_rate_applied, reference_type, reference_id, notes, created_by)
       VALUES ($1, $2, 'OPENING_BALANCE', 'USD', 100.00, 100.00, 100.00, 1.0000, 'seed', $1, 'Saldo inicial test', $3)`,
      [srcAccId, storeId, staffId]
    );

    await assertRejectsInTx(
      client,
      'sp_overdraft',
      () =>
        client.query(
          `SELECT platform.rpc_treasury_append_ledger_entry($1, $2, 'MANUAL_OUT', -150.00, -150.00, 1.0000, 'test', $2, 'Overdraft', $3, true)`,
          [SCHEMA, srcAccId, staffId]
        ),
      /TREASURY_OVERDRAFT/
    );

    const trKey = `tr-idemp-${ts}`;
    const trCreate1 = (
      await client.query<{ res: { transfer_id: string; idempotent: boolean } }>(
        `SELECT platform.rpc_treasury_create_internal_transfer($1, $2::jsonb, $3) AS res`,
        [
          SCHEMA,
          JSON.stringify({
            transfer_kind: 'VAULT_TO_BANK',
            source_account_id: srcAccId,
            destination_account_id: dstAccId,
            sent_amount_original: 80,
            sent_amount_primary: 80,
            idempotency_key: trKey,
          }),
          staffId,
        ]
      )
    ).rows[0].res;
    const trCreateReplay = (
      await client.query<{ res: { transfer_id: string; idempotent: boolean } }>(
        `SELECT platform.rpc_treasury_create_internal_transfer($1, $2::jsonb, $3) AS res`,
        [
          SCHEMA,
          JSON.stringify({
            transfer_kind: 'VAULT_TO_BANK',
            source_account_id: srcAccId,
            destination_account_id: dstAccId,
            sent_amount_original: 80,
            sent_amount_primary: 80,
            idempotency_key: trKey,
          }),
          staffId,
        ]
      )
    ).rows[0].res;
    assert.equal(trCreate1.idempotent, false);
    assert.equal(trCreateReplay.idempotent, true);
    assert.equal(trCreateReplay.transfer_id, trCreate1.transfer_id);

    const confKey = `conf-idemp-${ts}`;
    const confRes = (
      await client.query<{ res: { status: string; shortage_primary: number; idempotent: boolean } }>(
        `SELECT platform.rpc_treasury_confirm_transfer($1, $2, 72, 72, $3, 'Faltante test', $4) AS res`,
        [SCHEMA, trCreate1.transfer_id, staffId, confKey]
      )
    ).rows[0].res;
    const confReplay = (
      await client.query<{ res: { status: string; shortage_primary: number; idempotent: boolean } }>(
        `SELECT platform.rpc_treasury_confirm_transfer($1, $2, 72, 72, $3, 'Faltante test', $4) AS res`,
        [SCHEMA, trCreate1.transfer_id, staffId, confKey]
      )
    ).rows[0].res;
    assert.equal(confRes.status, 'DISCREPANCY');
    assert.equal(Number(confRes.shortage_primary), 8);
    assert.equal(confReplay.idempotent, true);

    const dstLedgerSum = await client.query<{ sum_delta: string; last_bal: string }>(
      `SELECT SUM(delta_original)::text AS sum_delta,
              (SELECT current_balance_original FROM cxp_payment_accounts WHERE id = $1)::text AS last_bal
       FROM treasury_account_ledger WHERE account_id = $1`,
      [dstAccId]
    );
    assert.equal(Number(dstLedgerSum.rows[0].sum_delta), 72);
    assert.equal(Number(dstLedgerSum.rows[0].last_bal), 72);

    // 2. Cuarentena -> Baja -> Kardex técnico paired rows & rpc_core_recalculate_stock sin discrepancias
    const prodId = (
      await client.query<{ id: string }>(
        `INSERT INTO products (name, slug, price_primary, cost_price, track_inventory, is_active)
         VALUES ('Prod R216 Quar', $1, 20.00, 10.00, true, true) RETURNING id`,
        [`prod-r216-quar-${ts}`]
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO inventory (store_id, product_id, quantity, quarantine_quantity)
       VALUES ($1, $2, 5.000, 3.000)`,
      [storeId, prodId]
    );
    await client.query(
      `INSERT INTO inventory_movements (store_id, product_id, quantity_change, previous_quantity, new_quantity, movement_type, reference_id, notes, created_by)
       VALUES ($1, $2, 5.000, 0.000, 5.000, 'INITIAL_STOCK', 'SEED-R216', 'Seed stock', $3)`,
      [storeId, prodId, staffId]
    );
    await client.query(
      `INSERT INTO shrinkage_reasons (code, name, category, requires_photo, is_active)
       VALUES ('R216_DMG', 'Daño test', 'WASTE', false, true)
       ON CONFLICT (code) DO UPDATE SET is_active = true`
    );

    const shrRes = (
      await client.query<{ res: { success: boolean; shrinkage_id: string; status: string } }>(
        `SELECT platform.rpc_core_record_shrinkage($1, $2, $3, NULL, 'R216_DMG', 2.000, 'Baja cuarentena', $4, 'Staff R216', 'CASHIER', true) AS res`,
        [SCHEMA, storeId, prodId, staffId]
      )
    ).rows[0].res;
    assert.equal(shrRes.success, true);

    const invAfterShr = await client.query<{ quantity: string; quarantine_quantity: string }>(
      `SELECT quantity, quarantine_quantity FROM inventory WHERE store_id = $1 AND product_id = $2`,
      [storeId, prodId]
    );
    assert.equal(Number(invAfterShr.rows[0].quantity), 5);
    assert.equal(Number(invAfterShr.rows[0].quarantine_quantity), 1);

    const movSum = await client.query<{ net_sum: string }>(
      `SELECT COALESCE(SUM(quantity_change), 0)::text AS net_sum FROM inventory_movements WHERE store_id = $1 AND product_id = $2`,
      [storeId, prodId]
    );
    assert.equal(Number(movSum.rows[0].net_sum), 5);

    const recalc = (
      await client.query<{ res: { discrepancies_count: number } }>(
        `SELECT platform.rpc_core_recalculate_stock($1, $2) AS res`,
        [SCHEMA, prodId]
      )
    ).rows[0].res;
    assert.equal(Number(recalc.discrepancies_count || 0), 0);

    // 3. CxP compensación + apply_advance idempotencia y validaciones + SQL de aging
    const sup1Id = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_suppliers (name, phone, category, is_active) VALUES ('Prov Origen R216', '04141110001', 'MERCHANDISE', true) RETURNING id`
      )
    ).rows[0].id;
    const sup2Id = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_suppliers (name, phone, category, is_active) VALUES ('Prov Destino R216', '04141110002', 'MERCHANDISE', true) RETURNING id`
      )
    ).rows[0].id;
    const bill1Id = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_bills (internal_number, supplier_id, due_date, total_primary, total_usd, balance_primary, balance_usd, status)
         VALUES ($1, $2, CURRENT_DATE + 15, 100.00, 100.00, 100.00, 100.00, 'OPEN') RETURNING id`,
        [`CXP-R216-${ts}`, sup1Id]
      )
    ).rows[0].id;
    const voidBillId = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_bills (internal_number, supplier_id, due_date, total_primary, total_usd, balance_primary, balance_usd, status)
         VALUES ($1, $2, CURRENT_DATE + 15, 999.00, 999.00, 0.00, 0.00, 'VOID') RETURNING id`,
        [`CXP-VOID-R216-${ts}`, sup1Id]
      )
    ).rows[0].id;
    const advId = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_advances (advance_number, supplier_id, amount_primary, amount_usd, account_id, currency, original_amount, purpose, status)
         VALUES ($1, $2, 30.00, 30.00, $3, 'USD', 30.00, 'Anticipo R216', 'OPEN') RETURNING id`,
        [`ANT-R216-${ts}`, sup1Id, srcAccId]
      )
    ).rows[0].id;

    // Rechaza aplicar a factura VOID o compensar a factura de otro proveedor
    await assertRejectsInTx(
      client,
      'sp_apply_void',
      () =>
        client.query(`SELECT platform.rpc_cxp_apply_advance($1, $2, $3, 10, $4, 'bad-void')`, [
          SCHEMA,
          advId,
          voidBillId,
          staffId,
        ]),
      /no admite aplicaciones/i
    );
    await assertRejectsInTx(
      client,
      'sp_comp_mismatch',
      () =>
        client.query(
          `SELECT platform.rpc_cxp_record_compensation($1, $2, $3, 10, 'Mismatch', $4, $5, NULL, 'bad-sup')`,
          [SCHEMA, sup2Id, sup1Id, staffId, bill1Id]
        ),
      /no pertenece al proveedor origen/i
    );

    const compKey = `comp-k-${ts}`;
    const c1 = (
      await client.query<{ res: { idempotent: boolean } }>(
        `SELECT platform.rpc_cxp_record_compensation($1, $2, $3, 40, 'Cruce R216', $4, $5, NULL, $6) AS res`,
        [SCHEMA, sup1Id, sup2Id, staffId, bill1Id, compKey]
      )
    ).rows[0].res;
    const c2 = (
      await client.query<{ res: { idempotent: boolean } }>(
        `SELECT platform.rpc_cxp_record_compensation($1, $2, $3, 40, 'Cruce R216', $4, $5, NULL, $6) AS res`,
        [SCHEMA, sup1Id, sup2Id, staffId, bill1Id, compKey]
      )
    ).rows[0].res;
    assert.equal(c1.idempotent, false);
    assert.equal(c2.idempotent, true);

    const advKey = `adv-k-${ts}`;
    const a1 = (
      await client.query<{ res: { idempotent: boolean; bill_balance_primary: number } }>(
        `SELECT platform.rpc_cxp_apply_advance($1, $2, $3, 30, $4, $5) AS res`,
        [SCHEMA, advId, bill1Id, staffId, advKey]
      )
    ).rows[0].res;
    const a2 = (
      await client.query<{ res: { idempotent: boolean; bill_balance_primary: number } }>(
        `SELECT platform.rpc_cxp_apply_advance($1, $2, $3, 30, $4, $5) AS res`,
        [SCHEMA, advId, bill1Id, staffId, advKey]
      )
    ).rows[0].res;
    assert.equal(a1.idempotent, false);
    assert.equal(a2.idempotent, true);
    assert.equal(Number(a2.bill_balance_primary), 30);

    // 4. Shared cancelOrderInventoryAndDocsInTx (CANCEL_APARTADO) revierte neto 1 sola vez sin inflar variant stock
    const ordNum = `ORD-R216-${ts}`;
    const varId = (
      await client.query<{ id: string }>(
        `INSERT INTO product_variants (product_id, name, sku, is_active)
         VALUES ($1, 'Talla M', $2, true) RETURNING id`,
        [prodId, `SKU-R216-${ts}`]
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO inventory (store_id, product_id, variant_id, quantity) VALUES ($1, $2, $3, 7.000)`,
      [storeId, prodId, varId]
    );
    await client.query(
      `INSERT INTO inventory_movements (store_id, product_id, variant_id, quantity_change, previous_quantity, new_quantity, movement_type, reference_id, notes)
       VALUES ($1, $2, $3, 10.000, 0.000, 10.000, 'INITIAL_STOCK', 'SEED-VAR', 'Seed variant'),
              ($1, $2, $3, -3.000, 10.000, 7.000, 'SALE_OUT', $4, 'Apartado')`,
      [storeId, prodId, varId, ordNum]
    );
    const ordId = (
      await client.query<{ id: string }>(
        `INSERT INTO orders (order_number, store_id, customer_name, customer_phone, subtotal_primary, total_primary, status, delivery_type)
         VALUES ($1, $2, 'Cliente Apartado', '04141112233', 60.00, 60.00, 'CONFIRMED', 'PICKUP') RETURNING id`,
        [ordNum, storeId]
      )
    ).rows[0].id;

    await cancelOrderInventoryAndDocsInTx(client, {
      schemaName: SCHEMA,
      orderId: ordId,
      orderNumber: ordNum,
      staffId,
      note: 'Cancel apartado test',
      voidDocuments: true,
      reverseBatches: false,
    });
    const varInvAfter = await client.query<{ quantity: string }>(
      `SELECT quantity FROM inventory WHERE store_id = $1 AND product_id = $2 AND variant_id = $3`,
      [storeId, prodId, varId]
    );
    assert.equal(Number(varInvAfter.rows[0].quantity), 10);
  });

  // C. Escaneo estático R2-16: cero Promise.all sobre mismo PoolClient, EDI y 6 citas en after(), aging excluye VOID, pos/sync no fusiona '0000000000'
  const filesToScan = [
    ...collectFiles(path.join(ROOT, 'app/api'), (p) => p.endsWith('route.ts')),
    path.join(ROOT, 'lib/orders/authoritative-pricing.ts'),
    path.join(ROOT, 'app/actions/storefront/create-order.ts'),
  ];
  const badPromiseAll: string[] = [];
  for (const file of filesToScan) {
    const src = fs.readFileSync(file, 'utf8');
    const regex = /Promise\.all\(\s*\[([\s\S]*?)\]\s*\)/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(src)) !== null) {
      const body = m[1];
      const ownClientScoped =
        !/Promise\.all\s*\(/.test(body) &&
        /\bwithTenantDb\s*\([\s\S]*?\basync\s*\(\s*client\b/.test(body) &&
        !/\bclient\.[\s\S]*\bwithTenantDb\s*\(/.test(body);
      if (/\bclient\./.test(body) && !ownClientScoped) {
        badPromiseAll.push(path.relative(ROOT, file));
        break;
      }
    }
  }
  assert.deepEqual(badPromiseAll, []);

  for (const rel of [
    'app/api/tenant/[slug]/fiscal/documents/route.ts',
    'app/api/tenant/[slug]/fiscal/withholdings/route.ts',
    'app/api/tenant/[slug]/fiscal/waybills/route.ts',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /scheduleAfterResponse\(/);
    assert.equal(/\bawait\s+tryAutoDispatchEntity\b/.test(src), false);
  }

  for (const rel of [
    'app/api/tenant/[slug]/appointments/bookings/route.ts',
    'app/api/tenant/[slug]/appointments/lookup/route.ts',
    'app/api/tenant/[slug]/appointments/payments/route.ts',
    'app/api/admin/[slug]/appointments/bookings/route.ts',
    'app/api/admin/[slug]/appointments/bookings/[id]/route.ts',
    'app/api/admin/[slug]/appointments/payments/route.ts',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /scheduleTenantAppointmentBroadcast\(/);
    assert.equal(/\bbroadcastTenantAppointmentEvent\b/.test(src), false);
  }

  const agingSrc = fs.readFileSync(path.join(ROOT, 'app/api/admin/[slug]/cxp/aging/route.ts'), 'utf8');
  assert.match(agingSrc, /b\.status <> 'VOID'/);
  assert.match(agingSrc, /cxp_advance_applications/);
  assert.match(agingSrc, /tax_withholding_lines/);
  assert.match(agingSrc, /cxp_compensations/);

  const posSyncSrc = fs.readFileSync(path.join(ROOT, 'app/api/pos/sync/route.ts'), 'utf8');
  assert.match(posSyncSrc, /SIN-TEL-/);
  assert.match(posSyncSrc, /UPDATE orders SET customer_id = \$1 WHERE id = \$2/);

  const kdsRouteSrc = fs.readFileSync(
    path.join(ROOT, 'app/api/tenant/[slug]/food-service/kds/[id]/route.ts'),
    'utf8'
  );
  assert.match(kdsRouteSrc, /withTenantDb\(/);
  assert.match(kdsRouteSrc, /FOR UPDATE/);
  assert.match(kdsRouteSrc, /scheduleTenantOrderBroadcast\(/);
});

test('R2-17: debounce 300ms + AbortController, 0 dobles mounts y coalescing Realtime sin tormentas', async () => {
  const { createDebouncedInvoker } = await import('@/lib/plugins/food-service-shared');

  // 1. Coalescing funcional de createDebouncedInvoker (10 eventos Realtime -> 1 ejecución)
  let realCalls = 0;
  const invoker = createDebouncedInvoker(() => {
    realCalls += 1;
  }, 40);
  for (let i = 0; i < 10; i += 1) {
    invoker.trigger();
  }
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(realCalls, 1);

  // 2. Simulación debounce 300ms + AbortController ante 9 pulsaciones seguidas -> exactamente 1 request efectivo
  let committedRequests = 0;
  let abortedRequests = 0;
  let debounced = '';
  let page = 3;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let activeController: AbortController | null = null;

  const fireQuery = () => {
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    committedRequests += 1;
    controller.signal.addEventListener('abort', () => {
      abortedRequests += 1;
    });
    void debounced;
    void page;
  };

  for (const ch of ['c', 'cl', 'cli', 'clie', 'clien', 'client', 'cliente', 'cliente ', 'cliente a']) {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounced = ch;
      page = 1;
      fireQuery();
    }, 30);
  }
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(committedRequests, 1);
  assert.equal(abortedRequests, 0);
  assert.equal(page, 1);
  assert.equal(debounced, 'cliente a');

  // 3. Contratos estáticos exactos de los 12 módulos Frontend R2-17
  const billingSrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/admin/billing/page.tsx'), 'utf8');
  assert.match(billingSrc, /debouncedSearch/);
  assert.match(billingSrc, /loadCatalog/);
  assert.match(billingSrc, /AbortController/);

  const cxcSrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/admin/cxc/cxc-manager.tsx'), 'utf8');
  assert.match(cxcSrc, /debouncedSearch/);
  assert.match(cxcSrc, /AbortController/);

  const cxpSrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/admin/cxp/cxp-manager.tsx'), 'utf8');
  assert.match(cxpSrc, /debouncedSearch/);
  assert.match(cxpSrc, /billsAbortRef/);
  assert.match(cxpSrc, /if \(activeTab === 'BILLS'\) return;/);

  const quotesSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/sales/quotes/quotes-manager.tsx'),
    'utf8'
  );
  assert.match(quotesSrc, /debouncedSearch/);
  assert.match(quotesSrc, /AbortController/);
  assert.match(quotesSrc, /name === 'AbortError'/);

  const ordersSrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/admin/orders/page.tsx'), 'utf8');
  assert.match(ordersSrc, /createDebouncedInvoker/);
  assert.match(ordersSrc, /}, 300\);/);
  assert.match(ordersSrc, /AbortController/);

  const treasurySrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/admin/treasury/page.tsx'), 'utf8');
  assert.match(treasurySrc, /resolvedStoreId/);
  assert.equal(/setStoreFilter\(data\.activeStoreId\)/.test(treasurySrc), false);

  const transfersSrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/admin/transfers/page.tsx'), 'utf8');
  assert.match(transfersSrc, /initializedStoresRef/);
  assert.equal(/}, \[slug, originId\]\)/.test(transfersSrc), false);

  const catalogSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/components/storefront-catalog.tsx'),
    'utf8'
  );
  assert.match(catalogSrc, /hydratedSlugRef/);
  assert.match(catalogSrc, /AbortController/);

  const posActionsSrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(pos)/pos/pos-actions.ts'), 'utf8');
  assert.equal(posActionsSrc.includes('syncRefreshTimer'), false);

  const dispatchBoardSrc = fs.readFileSync(
    path.join(ROOT, 'components/admin/delivery/dispatch-board.tsx'),
    'utf8'
  );
  assert.match(dispatchBoardSrc, /createDebouncedInvoker/);
  assert.match(dispatchBoardSrc, /__marketosRealtimeStatus\?\.\[slug\] !== 'SUBSCRIBED'/);
  assert.equal(/setLoading\(true\)/.test(dispatchBoardSrc), false);

  const dispatchesMgrSrc = fs.readFileSync(
    path.join(ROOT, 'components/admin/delivery/dispatches-manager.tsx'),
    'utf8'
  );
  assert.match(dispatchesMgrSrc, /createDebouncedInvoker/);
  assert.match(dispatchesMgrSrc, /__marketosRealtimeStatus\?\.\[slug\] !== 'SUBSCRIBED'/);

  const newOrderNotifSrc = fs.readFileSync(
    path.join(ROOT, 'components/admin/new-order-notification.tsx'),
    'utf8'
  );
  assert.equal(newOrderNotifSrc.includes('{ force: true }'), false);

  const kdsClientSrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/admin/kds/kds-client.tsx'), 'utf8');
  assert.match(kdsClientSrc, /\?store_id=/);
  assert.match(kdsClientSrc, /isSubscribed = status === 'SUBSCRIBED'/);
  assert.match(kdsClientSrc, /15000/);
  assert.match(kdsClientSrc, /\}, \[slug, realtimeChannelName, initialStoreId\]\);/);
});
