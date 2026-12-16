import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';

import {
  formatLocalDateYYYYMMDD,
  generateOfflineTicketRef,
} from '@/lib/pos/offline-numbering';
import {
  computeNextRetryAt,
  isReadyForRetry,
  reconcileSalesBatchResponse,
} from '@/lib/pos/sync-reconcile';
import { generateBatchHash } from '@/lib/pos/crypto';
import type { OfflineSale } from '@/lib/pos/offline-db';

function makeSampleSale(overrides: Partial<OfflineSale> = {}): OfflineSale {
  return {
    id: 1,
    offline_ticket_ref: 'OFFLINE-POS01-AAA111-20261210-1234ABCD',
    offline_timestamp: 1796956200000,
    store_id: '704837ad-803d-40e1-9eae-db11a79610d1',
    customer_name: 'Cliente Demo',
    customer_phone: '04141234567',
    items: [
      {
        product_id: 'b1ea2717-c744-4fc2-97d9-da3895c6aef6',
        product_name: 'Hamburguesa',
        quantity: 2,
        unit_price_primary: 8.5,
        total_price_primary: 17,
        unit_price_usd: 8.5,
        total_price_usd: 17,
        metadata: {
          variant_id: '11111111-1111-4111-8111-111111111111',
          modifiers: [{ name: 'Extra Queso', price_primary: 1.5 }],
        },
      },
    ],
    subtotal_usd: 17,
    subtotal_primary: 17,
    discount_usd: 0,
    discount_primary: 0,
    tax_usd: 0,
    tax_primary: 0,
    shipping_usd: 0,
    shipping_primary: 0,
    total_usd: 17,
    total_primary: 17,
    exchange_rate_applied: 36.5,
    payment: { method: 'CASH_USD', amount: 17, currency: 'USD' },
    cxc_data: null,
    sync_status: 'pending',
    sync_attempts: 0,
    ...overrides,
  };
}

test('DAT-02: 1,000 offline_ticket_ref entre 2 dispositivos y medianoche local/UTC -> 0 colisiones', async () => {
  // Hora local 22:30 (en UTC-4 ya es el día siguiente en UTC -> toISOString fallaría)
  const localNight = new Date(2026, 11, 10, 22, 30, 0);
  const expectedLocalDate = formatLocalDateYYYYMMDD(localNight);
  assert.equal(expectedLocalDate, '20261210');

  const refs = new Set<string>();
  for (let i = 0; i < 500; i++) {
    refs.add(
      await generateOfflineTicketRef('POS-01', { deviceId: 'DEV00A', now: localNight })
    );
    refs.add(
      await generateOfflineTicketRef('POS-01', { deviceId: 'DEV00B', now: localNight })
    );
  }
  assert.equal(refs.size, 1000);
  for (const r of refs) {
    assert.ok(r.includes(`-${expectedLocalDate}-`), `Fecha local inesperada en ${r}`);
  }
});

test('DAT-02: reconciliación parcial marca 2 synced y 1 failed con next_retry_at > now, sin aceptar detail faltante', () => {
  const now = 1_700_000_000_000;
  const batch = [
    { id: 10, offline_ticket_ref: 'REF-1', sync_attempts: 0 },
    { id: 11, offline_ticket_ref: 'REF-2', sync_attempts: 0 },
    { id: 12, offline_ticket_ref: 'REF-3', sync_attempts: 1 },
  ];

  // Caso 1: success=false (fallo parcial: 2 RECONCILED, 1 FAILED)
  const partialRes = reconcileSalesBatchResponse(
    batch,
    true,
    {
      success: false,
      details: [
        { offline_ref: 'REF-1', order_id: 'o1', status: 'RECONCILED' },
        { offline_ref: 'REF-2', order_id: 'o2', status: 'RECONCILED' },
        { offline_ref: 'REF-3', status: 'FAILED', error: 'Stock insuficiente' },
      ],
    },
    now
  );

  assert.equal(partialRes.throwBatchError, undefined);
  assert.equal(partialRes.syncedCount, 2);
  assert.equal(partialRes.failedCount, 1);
  assert.equal(partialRes.patches[0].changes.sync_status, 'synced');
  assert.equal(partialRes.patches[1].changes.sync_status, 'synced');
  assert.equal(partialRes.patches[2].changes.sync_status, 'failed');
  assert.equal(partialRes.patches[2].changes.sync_attempts, 2);
  assert.ok((partialRes.patches[2].changes.next_retry_at ?? 0) > now);
  assert.equal(isReadyForRetry(partialRes.patches[2].changes, now + 100), false);
  assert.equal(
    isReadyForRetry(partialRes.patches[2].changes, computeNextRetryAt(2, now)),
    true
  );

  // Caso 2: detail faltante para REF-2 NO lo marca como synced
  const missingDetailRes = reconcileSalesBatchResponse(
    batch.slice(0, 2),
    true,
    {
      success: true,
      details: [{ offline_ref: 'REF-1', order_id: 'o1', status: 'RECONCILED' }],
    },
    now
  );
  assert.equal(missingDetailRes.syncedCount, 1);
  assert.equal(missingDetailRes.failedCount, 1);
  assert.equal(missingDetailRes.patches[0].changes.sync_status, 'synced');
  assert.equal(missingDetailRes.patches[1].changes.sync_status, 'failed');
});

test('DAT-02: generateBatchHash incluye total_primary, descuentos, pago, CxC, variant_id y modificadores', async () => {
  const base = makeSampleSale();
  const baseHash = await generateBatchHash([base]);

  // Mismo contenido con distinto orden de claves en payment -> hash idéntico
  const reordered = makeSampleSale({
    payment: { currency: 'USD', amount: 17, method: 'CASH_USD' },
  });
  assert.equal(await generateBatchHash([reordered]), baseHash);

  const changedTotal = await generateBatchHash([makeSampleSale({ total_primary: 18 })]);
  const changedDiscount = await generateBatchHash([makeSampleSale({ discount_primary: 1 })]);
  const changedPayment = await generateBatchHash([
    makeSampleSale({ payment: { method: 'ZELLE', amount: 17, currency: 'USD' } }),
  ]);
  const changedCxc = await generateBatchHash([
    makeSampleSale({
      cxc_data: {
        account_type: 'DIRECT_CREDIT',
        document_type: 'COMMERCIAL_NOTE',
        down_payment_primary: 5,
        down_payment_usd: 5,
        term_days: 15,
      },
    }),
  ]);
  const changedVariant = await generateBatchHash([
    makeSampleSale({
      items: [
        {
          ...base.items[0],
          metadata: {
            variant_id: '22222222-2222-4222-8222-222222222222',
            modifiers: base.items[0].metadata?.modifiers,
          },
        },
      ],
    }),
  ]);
  const changedModifiers = await generateBatchHash([
    makeSampleSale({
      items: [
        {
          ...base.items[0],
          metadata: {
            variant_id: '11111111-1111-4111-8111-111111111111',
            modifiers: [{ name: 'Tocineta', price_primary: 2 }],
          },
        },
      ],
    }),
  ]);

  for (const alt of [
    changedTotal,
    changedDiscount,
    changedPayment,
    changedCxc,
    changedVariant,
    changedModifiers,
  ]) {
    assert.notEqual(alt, baseHash);
  }
});

test('DAT-02: SQL rpc_core_reconcile_offline_sales distingue RECONCILED vs ALREADY_PROCESSED / IDEMPOTENT_SKIP (reconciled_count = 0 en reenvío)', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "tenant_shopmarket", platform, public, pg_temp`);

    const spRes = await client.query<{ store_id: string; product_id: string; product_name: string }>(
      `SELECT s.id AS store_id, p.id AS product_id, p.name AS product_name
       FROM stores s
       CROSS JOIN products p
       WHERE s.is_active = true AND p.is_active = true
       LIMIT 1`
    );
    const { store_id, product_id, product_name } = spRes.rows[0];
    await client.query(`UPDATE products SET track_inventory = false WHERE id = $1`, [product_id]);

    const ref = `OFFLINE-POS01-TST-${Date.now().toString(36).toUpperCase()}`;
    const batchPayload = [
      {
        order_source: 'POS_DESK',
        store_id,
        customer_name: 'Cliente Offline Test',
        customer_phone: '04141234567',
        subtotal_primary: 8.5,
        discount_primary: 0,
        tax_primary: 0,
        shipping_primary: 0,
        total_primary: 8.5,
        exchange_rate_applied: 36.5,
        offline_ticket_ref: ref,
        is_offline_sale: true,
        payment: { method: 'CASH_USD', amount: 8.5, currency: 'USD' },
        items: [
          {
            product_id,
            product_name,
            quantity: 1,
            unit_price_primary: 8.5,
            total_price_primary: 8.5,
          },
        ],
      },
    ];

    const hash1 = 'a'.repeat(64);
    const r1 = await client.query<{ res: { reconciled_count: number; idempotent_count: number; details: Array<{ status: string }> } }>(
      `SELECT platform.rpc_core_reconcile_offline_sales('tenant_shopmarket', $1::jsonb, $2, $3) AS res`,
      [JSON.stringify(batchPayload), hash1, store_id]
    );
    assert.equal(r1.rows[0].res.reconciled_count, 1);
    assert.equal(r1.rows[0].res.idempotent_count, 0);
    assert.equal(r1.rows[0].res.details[0]?.status, 'RECONCILED');

    // Reenvío exacto mismo batch_hash -> ALREADY_PROCESSED + reconciled_count = 0
    const r2 = await client.query<{ res: { status: string; reconciled_count: number } }>(
      `SELECT platform.rpc_core_reconcile_offline_sales('tenant_shopmarket', $1::jsonb, $2, $3) AS res`,
      [JSON.stringify(batchPayload), hash1, store_id]
    );
    assert.equal(r2.rows[0].res.status, 'ALREADY_PROCESSED');
    assert.equal(r2.rows[0].res.reconciled_count, 0);

    // Reenvío con distinto batch_hash pero misma offline_ticket_ref -> IDEMPOTENT_SKIP + reconciled_count = 0
    const hash2 = 'b'.repeat(64);
    const r3 = await client.query<{ res: { reconciled_count: number; idempotent_count: number; details: Array<{ status: string }> } }>(
      `SELECT platform.rpc_core_reconcile_offline_sales('tenant_shopmarket', $1::jsonb, $2, $3) AS res`,
      [JSON.stringify(batchPayload), hash2, store_id]
    );
    assert.equal(r3.rows[0].res.reconciled_count, 0);
    assert.equal(r3.rows[0].res.idempotent_count, 1);
    assert.equal(r3.rows[0].res.details[0]?.status, 'IDEMPOTENT_SKIP');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    await pool.end();
  }
});
