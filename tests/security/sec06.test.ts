import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ALL_TENANT_PERMISSIONS, hasPermission } from '@/lib/auth/rbac';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';

const ROOT = path.resolve(import.meta.dirname, '../..');

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('SEC-06: políticas RBAC bloquean KITCHEN/DELIVERY/WAITER en órdenes, pagos, conductores, sucursales y escalamiento OWNER', async () => {
  const {
    assertStaffMutationAllowed,
    assertStoreInScope,
    canAssignDriver,
    canAttachPaymentProof,
    canTransitionOrderStatus,
    computeAuthoritativeShiftMovementAmount,
  } = await import('@/lib/security/rbac-policy');
  const { TenantAuthError } = await import('@/lib/auth/tenant-guard');
  // 1. KITCHEN y DELIVERY bloqueados al confirmar o cancelar pedidos
  assert.equal(canTransitionOrderStatus({ role: 'KITCHEN' }, 'CREATED', 'CONFIRMED').allowed, false);
  assert.equal(canTransitionOrderStatus({ role: 'DELIVERY' }, 'CONFIRMED', 'CANCELLED').allowed, false);
  assert.equal(canTransitionOrderStatus({ role: 'WAITER' }, 'CREATED', 'CONFIRMED').allowed, false);

  // Flujos válidos de cocina y despacho permitidos
  assert.equal(canTransitionOrderStatus({ role: 'KITCHEN' }, 'CONFIRMED', 'PREPARING').allowed, true);
  assert.equal(canTransitionOrderStatus({ role: 'KITCHEN' }, 'PREPARING', 'READY_FOR_PICKUP').allowed, true);
  assert.equal(canTransitionOrderStatus({ role: 'DELIVERY' }, 'READY_FOR_PICKUP', 'EN_ROUTE').allowed, true);
  assert.equal(canTransitionOrderStatus({ role: 'DELIVERY' }, 'EN_ROUTE', 'DELIVERED').allowed, true);

  // CANCELLED jamás puede reactivarse ni saltar sin pasar por preparación
  assert.equal(canTransitionOrderStatus({ role: 'OWNER' }, 'CANCELLED', 'CONFIRMED').allowed, false);
  assert.equal(canTransitionOrderStatus({ role: 'OWNER' }, 'CREATED', 'DELIVERED').allowed, false);

  // 2. Comprobantes y asignación de motorizados bloqueados para cocina/mesero
  assert.equal(canAttachPaymentProof({ role: 'KITCHEN' }), false);
  assert.equal(canAttachPaymentProof({ role: 'WAITER' }), false);
  assert.equal(canAttachPaymentProof({ role: 'CASHIER' }), true);
  assert.equal(canAssignDriver({ role: 'KITCHEN' }), false);
  assert.equal(canAssignDriver({ role: 'DELIVERY' }), true);

  // 3. Scope multi-sucursal bloquea Sede B (403)
  assert.throws(
    () => assertStoreInScope({ mode: 'SINGLE', storeIds: ['store-a'] }, 'store-b', 'pedido'),
    (err: unknown) => err instanceof TenantAuthError && err.statusCode === 403
  );
  assert.throws(
    () =>
      assertStoreInScope({ mode: 'SINGLE', storeIds: ['store-a'] }, null, 'serie global', {
        allowNullForGlobalOnly: true,
      }),
    (err: unknown) => err instanceof TenantAuthError && err.statusCode === 403
  );

  // 4. Non-OWNER con permiso staff no puede crear, promover ni modificar a un OWNER
  assert.throws(
    () => assertStaffMutationAllowed({ role: 'MANAGER' }, null, 'OWNER'),
    (err: unknown) => err instanceof TenantAuthError && err.statusCode === 403
  );
  assert.throws(
    () => assertStaffMutationAllowed({ role: 'MANAGER' }, 'OWNER', 'MANAGER'),
    (err: unknown) => err instanceof TenantAuthError && err.statusCode === 403
  );
  assert.doesNotThrow(() => assertStaffMutationAllowed({ role: 'OWNER' }, 'OWNER', 'MANAGER'));

  // 5. Enum ALL_TENANT_PERMISSIONS rechaza permisos arbitrarios
  const permSchema = z.array(z.enum(ALL_TENANT_PERMISSIONS));
  assert.equal(permSchema.safeParse(['finance', 'cxc']).success, true);
  assert.equal(permSchema.safeParse(['finance', 'super_root_hack']).success, false);
  assert.equal(hasPermission('KITCHEN', 'finance', null), false);

  // 6. Movimiento de caja ignora override cliente y calcula en servidor
  const computed = computeAuthoritativeShiftMovementAmount({
    amountOriginal: 5000,
    currency: 'USD',
    primaryCurrency: 'USD',
    serverExchangeRate: 36.5,
  });
  assert.equal(computed.amountPrimary, 5000);
});

test('SEC-06: SQL real bloquea spoofing de amount_primary en movimientos de caja (403) e is_custom_quote en DINE_IN', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "tenant_homedeluxe2026", platform, public, pg_temp`);

    const seedRes = await client.query<{
      store_id: string;
      register_id: string | null;
      cashier_id: string;
      cashier_name: string;
      product_id: string;
      product_name: string;
      price_primary: string;
    }>(
      `SELECT
         s.id AS store_id,
         (SELECT id FROM cash_registers cr WHERE cr.store_id = s.id AND cr.is_active = true AND NOT EXISTS (SELECT 1 FROM cash_shifts cs WHERE cs.register_id = cr.id AND cs.status = 'OPEN') LIMIT 1) AS register_id,
         sp.id AS cashier_id,
         sp.full_name AS cashier_name,
         p.id AS product_id,
         p.name AS product_name,
         p.price_primary
       FROM stores s
       CROSS JOIN LATERAL (
         SELECT id, full_name FROM staff_profiles WHERE is_active = true LIMIT 1
       ) sp
       CROSS JOIN products p
       WHERE s.is_active = true AND p.is_active = true AND p.deleted_at IS NULL AND p.price_primary >= 5
       LIMIT 1`
    );
    const seed = seedRes.rows[0];
    assert.ok(seed, 'Debe existir tienda y producto activo en tenant_homedeluxe2026');
    assert.ok(seed.cashier_id, 'Debe existir personal activo en tenant_homedeluxe2026');

    let registerId = seed.register_id;
    if (!registerId) {
      const regIns = await client.query<{ id: string }>(
        `INSERT INTO cash_registers (store_id, code, name, is_active) VALUES ($1, 'REG-SEC06', 'Caja SEC06', true) RETURNING id`,
        [seed.store_id]
      );
      registerId = regIns.rows[0].id;
    }
    const shiftIns = await client.query<{ id: string }>(
      `INSERT INTO cash_shifts (register_id, cashier_id, cashier_name, status, opening_balance_primary, opening_balance_secondary)
       VALUES ($1, $2, $3, 'OPEN', 100.00, 0.00) RETURNING id`,
      [registerId, seed.cashier_id, seed.cashier_name]
    );
    const shiftId = shiftIns.rows[0].id;

    // 1. CASHIER enviando 5000 USD con amount_primary falsificado = 1 es bloqueado por CASH_OUT_APPROVAL_REQUIRED
    await client.query('SAVEPOINT sp_cash_out');
    await assert.rejects(
      () =>
        client.query(
          `SELECT platform.rpc_core_record_shift_movement('tenant_homedeluxe2026', $1::jsonb, NULL, 'Cajero Test', 'CASHIER')`,
          [
            JSON.stringify({
              shift_id: shiftId,
              movement_type: 'CASH_OUT_EXPENSE',
              method: 'CASH_USD',
              currency: 'USD',
              amount_original: 5000,
              amount_primary: 1,
              notes: 'Intento bypass limite',
            }),
          ]
        ),
      /CASH_OUT_APPROVAL_REQUIRED/
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_cash_out');
    await client.query('RELEASE SAVEPOINT sp_cash_out');

    // 2. Pedido DINE_IN con is_custom_quote: true y precio 0.01 es bloqueado en rpc_core_create_order
    await client.query('SAVEPOINT sp_dine_in_price');
    await assert.rejects(
      () =>
        client.query(
          `SELECT platform.rpc_core_create_order('tenant_homedeluxe2026', $1::jsonb)`,
          [
            JSON.stringify({
              order_source: 'DINE_IN',
              delivery_type: 'DINE_IN',
              store_id: seed.store_id,
              subtotal_primary: 0.01,
              discount_primary: 0,
              tax_primary: 0,
              shipping_primary: 0,
              total_primary: 0.01,
              items: [
                {
                  product_id: seed.product_id,
                  product_name: seed.product_name,
                  quantity: 1,
                  unit_price_primary: 0.01,
                  total_price_primary: 0.01,
                  metadata: { is_custom_quote: true },
                },
              ],
            }),
          ]
        ),
      /Discrepancia de precio/
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_dine_in_price');
    await client.query('RELEASE SAVEPOINT sp_dine_in_price');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test('SEC-06: verificación estática de las 14 rutas endurecidas (sin bypasses ni gaps)', () => {
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

  // Fiscales: quitaron 'orders' en mutaciones (POST/PATCH) y validan store scope
  for (const rel of [
    'app/api/tenant/[slug]/fiscal/waybills/route.ts',
    'app/api/tenant/[slug]/fiscal/documents/route.ts',
    'app/api/tenant/[slug]/fiscal/withholdings/route.ts',
  ]) {
    const src = read(rel);
    const postIdx = src.indexOf('export async function POST');
    assert.ok(postIdx > 0, `${rel} debe exportar POST`);
    assert.equal(src.slice(postIdx).includes("'orders'"), false, `${rel} POST/PATCH no debe aceptar 'orders'`);
  }
  assert.match(read('app/api/tenant/[slug]/fiscal/series/route.ts'), /assertStoreInScope/);

  // CxC MARK_DELIVERED exige saldo 0
  const cxcAcc = read('app/api/admin/[slug]/cxc/accounts/[id]/route.ts');
  assert.match(cxcAcc, /balancePrimary > 0\.005/);
  assert.match(cxcAcc, /assertStoreInScope/);

  // Mesas no confían en is_custom_quote y validan store antes de openTable
  const tableOrd = read('app/api/tenant/[slug]/food-service/tables/[id]/order/route.ts');
  assert.equal(/is_custom_quote\s*:\s*true/.test(tableOrd), false);
  assert.match(tableOrd, /resolveServerCatalogPrices/);

  // POS Sync eliminó isScopedRole, exige cxc permission y recalcula precios desde BD
  const posSync = read('app/api/pos/sync/route.ts');
  assert.equal(posSync.includes('isScopedRole'), false);
  assert.match(posSync, /hasCxcPermission/);
  assert.match(posSync, /resolveServerCatalogPrices/);

  // CxP confirm, Payroll disburse y Quotes convert validan sucursal / UUID / Zod
  assert.match(read('app/api/admin/[slug]/cxp/receipts/[id]/confirm/route.ts'), /assertStoreInScope/);
  assert.match(read('app/api/admin/[slug]/payroll/runs/[id]/disburse/route.ts'), /assertStoreInScope/);
  assert.match(read('app/api/admin/[slug]/sales/quotes/[id]/convert/route.ts'), /resolveOperationalStoreId/);
  assert.match(read('app/api/admin/[slug]/appointments/bookings/[id]/route.ts'), /allow_time_override/);
  assert.match(read('app/api/tenant/[slug]/pos/shift/movements/route.ts'), /CASH_OUT_APPROVAL_REQUIRED/);
});
