import {
  normalizePosTenantSlug,
  posDb,
  type OfflineSale,
  type OfflineShiftMovement,
} from './offline-db';
import { generateBatchHash } from './crypto';
import {
  computeNextRetryAt,
  isReadyForRetry,
  reconcileSalesBatchResponse,
  RETRY_DELAYS_MS,
} from './sync-reconcile';

const MAX_BATCH_SIZE = 50;
const PENDING_SYNC_STATUSES: Array<OfflineSale['sync_status']> = [
  'pending',
  'failed',
  'syncing',
];
const inFlightTenants = new Set<string>();

type SaleBulkPatches = Parameters<typeof posDb.sales.bulkUpdate>[0];
type MovementBulkPatches = Parameters<typeof posDb.shift_movements.bulkUpdate>[0];

export interface PosQueueStorageAdapter {
  addSale(sale: OfflineSale): Promise<void>;
  addShiftMovement(movement: OfflineShiftMovement): Promise<void>;
  listPendingSales(tenantSlug: string): Promise<OfflineSale[]>;
  listPendingMovements(tenantSlug: string): Promise<OfflineShiftMovement[]>;
  bulkUpdateSales(patches: SaleBulkPatches): Promise<void>;
  updateSale(id: number, changes: Partial<OfflineSale>): Promise<void>;
  bulkUpdateMovements(patches: MovementBulkPatches): Promise<void>;
  updateMovement(id: number, changes: Partial<OfflineShiftMovement>): Promise<void>;
}

export function createInMemoryPosQueueAdapter(): PosQueueStorageAdapter & {
  sales: OfflineSale[];
  shiftMovements: OfflineShiftMovement[];
} {
  let nextSaleId = 1;
  let nextMovId = 1;
  const sales: OfflineSale[] = [];
  const shiftMovements: OfflineShiftMovement[] = [];
  const applyPatches = <T extends { id?: number }>(
    list: T[],
    patches: ReadonlyArray<{ key: unknown; changes: object }>
  ) => {
    for (const p of patches) {
      const row = list.find((r) => r.id === p.key);
      if (row) Object.assign(row, p.changes);
    }
  };
  return {
    sales,
    shiftMovements,
    async addSale(sale) {
      sales.push({ ...sale, id: sale.id ?? nextSaleId++ });
    },
    async addShiftMovement(movement) {
      shiftMovements.push({ ...movement, id: movement.id ?? nextMovId++ });
    },
    async listPendingSales(tenantSlug) {
      const clean = normalizePosTenantSlug(tenantSlug);
      if (!clean) return [];
      return sales
        .filter(
          (s) =>
            normalizePosTenantSlug(s.tenant_slug) === clean &&
            PENDING_SYNC_STATUSES.includes(s.sync_status)
        )
        .sort((a, b) => a.offline_timestamp - b.offline_timestamp);
    },
    async listPendingMovements(tenantSlug) {
      const clean = normalizePosTenantSlug(tenantSlug);
      if (!clean) return [];
      return shiftMovements
        .filter(
          (m) =>
            normalizePosTenantSlug(m.tenant_slug) === clean &&
            PENDING_SYNC_STATUSES.includes(m.sync_status)
        )
        .sort((a, b) => a.created_at_ms - b.created_at_ms);
    },
    async bulkUpdateSales(patches) {
      applyPatches(sales, patches);
    },
    async updateSale(id, changes) {
      applyPatches(sales, [{ key: id, changes }]);
    },
    async bulkUpdateMovements(patches) {
      applyPatches(shiftMovements, patches);
    },
    async updateMovement(id, changes) {
      applyPatches(shiftMovements, [{ key: id, changes }]);
    },
  };
}

const dexieQueueAdapter: PosQueueStorageAdapter = {
  async addSale(sale) {
    await posDb.sales.add(sale);
  },
  async addShiftMovement(movement) {
    await posDb.shift_movements.add(movement);
  },
  async listPendingSales(tenantSlug) {
    const clean = normalizePosTenantSlug(tenantSlug);
    if (!clean) return [];
    const rows = await posDb.sales
      .where('[tenant_slug+sync_status]')
      .anyOf(PENDING_SYNC_STATUSES.map((s) => [clean, s]))
      .sortBy('offline_timestamp');
    return rows.filter((r) => normalizePosTenantSlug(r.tenant_slug) === clean);
  },
  async listPendingMovements(tenantSlug) {
    const clean = normalizePosTenantSlug(tenantSlug);
    if (!clean) return [];
    const rows = await posDb.shift_movements
      .where('[tenant_slug+sync_status]')
      .anyOf(PENDING_SYNC_STATUSES.map((s) => [clean, s]))
      .sortBy('created_at_ms');
    return rows.filter((r) => normalizePosTenantSlug(r.tenant_slug) === clean);
  },
  async bulkUpdateSales(patches) {
    await posDb.sales.bulkUpdate(patches);
  },
  async updateSale(id, changes) {
    await posDb.sales.update(id, changes);
  },
  async bulkUpdateMovements(patches) {
    await posDb.shift_movements.bulkUpdate(patches);
  },
  async updateMovement(id, changes) {
    await posDb.shift_movements.update(id, changes);
  },
};

async function runWithCrossTabSyncLock<T>(
  tenantSlug: string,
  fn: () => Promise<T>,
  fallbackValue: T
): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(
      `marketos_pos_sync:${tenantSlug}`,
      { ifAvailable: true },
      async (lock) => {
        if (!lock) return fallbackValue;
        return fn();
      }
    );
  }
  return fn();
}

export async function enqueueOfflineSale(
  sale: Omit<OfflineSale, 'id' | 'sync_status' | 'sync_attempts'>,
  adapter: PosQueueStorageAdapter = dexieQueueAdapter
): Promise<string> {
  const cleanSlug = normalizePosTenantSlug(sale.tenant_slug);
  if (!cleanSlug) {
    throw new Error('tenant_slug is required to enqueue an isolated offline POS sale');
  }
  await adapter.addSale({
    ...sale,
    tenant_slug: cleanSlug,
    sync_status: 'pending',
    sync_attempts: 0,
    next_retry_at: null,
  });
  return sale.offline_ticket_ref;
}

export async function enqueueOfflineShiftMovement(
  movement: Omit<OfflineShiftMovement, 'id' | 'sync_status' | 'sync_attempts'>,
  adapter: PosQueueStorageAdapter = dexieQueueAdapter
): Promise<string> {
  const cleanSlug = normalizePosTenantSlug(movement.tenant_slug);
  if (!cleanSlug) {
    throw new Error('tenant_slug is required to enqueue an isolated offline shift movement');
  }
  await adapter.addShiftMovement({
    ...movement,
    tenant_slug: cleanSlug,
    sync_status: 'pending',
    sync_attempts: 0,
    next_retry_at: null,
  });
  return movement.client_movement_id;
}

export async function processSyncQueue(
  tenantSlug: string,
  options?: { adapter?: PosQueueStorageAdapter; fetchFn?: typeof fetch }
): Promise<{ success: boolean; synced: number; failed: number; details: unknown }> {
  const cleanSlug = normalizePosTenantSlug(tenantSlug);
  if (!cleanSlug) {
    return { success: false, synced: 0, failed: 0, details: ['Invalid tenantSlug'] };
  }
  if (inFlightTenants.has(cleanSlug)) {
    return { success: true, synced: 0, failed: 0, details: ['Sync already in progress'] };
  }

  const adapter = options?.adapter ?? dexieQueueAdapter;
  const fetchFn = options?.fetchFn ?? fetch;

  return runWithCrossTabSyncLock(
    cleanSlug,
    async () => {
      if (inFlightTenants.has(cleanSlug)) {
        return { success: true, synced: 0, failed: 0, details: ['Sync already in progress'] };
      }
      inFlightTenants.add(cleanSlug);
      try {
        const nowMs = Date.now();
        const [rawPendingSales, rawPendingMovements] = await Promise.all([
          adapter.listPendingSales(cleanSlug),
          adapter.listPendingMovements(cleanSlug),
        ]);

        const pendingSales = rawPendingSales.filter(
          (s) =>
            normalizePosTenantSlug(s.tenant_slug) === cleanSlug &&
            isReadyForRetry(s, nowMs)
        );
        const pendingMovements = rawPendingMovements.filter(
          (m) =>
            normalizePosTenantSlug(m.tenant_slug) === cleanSlug &&
            isReadyForRetry(m, nowMs)
        );

        if (pendingSales.length === 0 && pendingMovements.length === 0) {
          return { success: true, synced: 0, failed: 0, details: [] };
        }

        let totalSynced = 0;
        let totalFailed = 0;
        const allDetails: unknown[] = [];

        for (let i = 0; i < pendingSales.length; i += MAX_BATCH_SIZE) {
          const batch = pendingSales.slice(i, i + MAX_BATCH_SIZE);
          const batchHash = await generateBatchHash(batch);

          await adapter.bulkUpdateSales(
            batch.map((s) => ({ key: s.id!, changes: { sync_status: 'syncing' as const } }))
          );

          try {
            const response = await fetchFn(`/api/pos/sync`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                tenant_slug: cleanSlug,
                sales_batch: batch.map(serializeSaleForApi),
                batch_hash: batchHash,
              }),
            });

            const result = await response.json().catch(() => ({}));
            const rec = reconcileSalesBatchResponse(batch, response.ok, result, Date.now());
            if (rec.throwBatchError) {
              throw new Error(`${rec.throwBatchError} (${response.status})`);
            }

            if (rec.patches.length > 0) {
              await adapter.bulkUpdateSales(rec.patches);
            }
            totalSynced += rec.syncedCount;
            totalFailed += rec.failedCount;
            allDetails.push(result);
          } catch (error) {
            const errorMsg = error instanceof Error ? error.message : 'Unknown error';
            const errNow = Date.now();
            for (const sale of batch) {
              const newAttempts = (sale.sync_attempts || 0) + 1;
              const newStatus = newAttempts >= RETRY_DELAYS_MS.length ? 'failed' : 'pending';
              await adapter.updateSale(sale.id!, {
                sync_status: newStatus,
                sync_attempts: newAttempts,
                next_retry_at: computeNextRetryAt(newAttempts, errNow),
                last_error: errorMsg,
              });
              if (newStatus === 'failed') totalFailed++;
            }
          }
        }

        for (let i = 0; i < pendingMovements.length; i += MAX_BATCH_SIZE) {
          const chunk = pendingMovements.slice(i, i + MAX_BATCH_SIZE);
          await adapter.bulkUpdateMovements(
            chunk.map((m) => ({ key: m.id!, changes: { sync_status: 'syncing' as const } }))
          );

          try {
            const response = await fetchFn(`/api/pos/sync`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                tenant_slug: cleanSlug,
                sales_batch: [],
                shift_movements_batch: chunk.map((m) => ({
                  client_movement_id: m.client_movement_id,
                  shift_id: m.shift_id,
                  store_id: m.store_id,
                  movement_type: m.movement_type,
                  method: m.method,
                  currency: m.currency,
                  amount_original: m.amount_original,
                  amount_primary: m.amount_primary,
                  amount_secondary: m.amount_secondary,
                  exchange_rate_applied: m.exchange_rate_applied,
                  reason_category: m.reason_category,
                  notes: m.notes,
                  proof_image_url: m.proof_image_url || null,
                })),
              }),
            });

            const result = await response.json().catch(() => ({}));
            if (!response.ok || (!result.success && !Array.isArray(result.shift_movements_results))) {
              throw new Error(result.error || `Shift movement sync failed (${response.status})`);
            }

            const results: Array<{ client_movement_id: string; status?: string; idempotent?: boolean; error?: string }> =
              Array.isArray(result.shift_movements_results) ? result.shift_movements_results : [];
            const resMap = new Map(results.map((r) => [r.client_movement_id, r]));
            const movNow = Date.now();

            for (const mov of chunk) {
              const item = resMap.get(mov.client_movement_id);
              const ok = item && (item.idempotent || item.status === 'RECORDED' || item.status === 'SYNCED_POST_CLOSE_AUDIT');
              if (ok) {
                await adapter.updateMovement(mov.id!, {
                  sync_status: 'synced',
                  next_retry_at: null,
                  last_error: undefined,
                });
                totalSynced++;
              } else {
                const newAttempts = (mov.sync_attempts || 0) + 1;
                await adapter.updateMovement(mov.id!, {
                  sync_status: 'failed',
                  sync_attempts: newAttempts,
                  next_retry_at: computeNextRetryAt(newAttempts, movNow),
                  last_error: item?.error || 'Error sincronizando movimiento de caja',
                });
                totalFailed++;
              }
            }
            allDetails.push(result);
          } catch (error) {
            const errorMsg = error instanceof Error ? error.message : 'Unknown error';
            const errNow = Date.now();
            for (const mov of chunk) {
              const newAttempts = (mov.sync_attempts || 0) + 1;
              const newStatus = newAttempts >= RETRY_DELAYS_MS.length ? 'failed' : 'pending';
              await adapter.updateMovement(mov.id!, {
                sync_status: newStatus,
                sync_attempts: newAttempts,
                next_retry_at: computeNextRetryAt(newAttempts, errNow),
                last_error: errorMsg,
              });
              if (newStatus === 'failed') totalFailed++;
            }
          }
        }

        return { success: totalFailed === 0, synced: totalSynced, failed: totalFailed, details: allDetails };
      } finally {
        inFlightTenants.delete(cleanSlug);
      }
    },
    { success: true, synced: 0, failed: 0, details: ['Sync already locked by another tab'] }
  );
}

function serializeSaleForApi(sale: OfflineSale) {
  const discountPrimary = sale.discount_primary ?? sale.discount_usd ?? 0;
  const subtotalPrimary = sale.subtotal_primary ?? sale.subtotal_usd ?? 0;
  const taxPrimary = sale.tax_primary ?? sale.tax_usd ?? 0;
  const shippingPrimary = sale.shipping_primary ?? sale.shipping_usd ?? 0;
  const totalPrimary = sale.total_primary ?? sale.total_usd ?? 0;

  return {
    store_id: sale.store_id,
    customer_name: sale.customer_name,
    customer_phone: sale.customer_phone,
    fiscal_document_type: sale.fiscal_document_type,
    customer_tax_id_type: sale.customer_tax_id_type ?? null,
    customer_tax_id_number: sale.customer_tax_id_number ?? null,
    items: sale.items.map((item) => {
      const unitPricePrimary = item.unit_price_primary ?? item.unit_price_usd ?? 0;
      const totalPricePrimary =
        item.total_price_primary ??
        item.total_price_usd ??
        Number((unitPricePrimary * item.quantity).toFixed(2));
      return {
        product_id: item.product_id,
        product_name: item.product_name,
        quantity: item.quantity,
        unit_price_primary: unitPricePrimary,
        total_price_primary: totalPricePrimary,
        metadata: item.metadata,
      };
    }),
    subtotal_primary: subtotalPrimary,
    discount_primary: discountPrimary,
    discounts_applied: sale.discounts_applied || [],
    tax_primary: taxPrimary,
    shipping_primary: shippingPrimary,
    total_primary: totalPrimary,
    total_secondary: sale.total_secondary || null,
    exchange_rate_applied: sale.exchange_rate_applied,
    offline_ticket_ref: sale.offline_ticket_ref,
    is_offline_sale: true,
    sales_rep_id: sale.sales_rep_id || null,
    quote_id: sale.quote_id || null,
    shift_id: sale.shift_id || null,
    internal_notes: sale.internal_notes || null,
    payment: sale.payment,
    cxc_data: sale.cxc_data
      ? {
          ...sale.cxc_data,
          down_payment_primary:
            sale.cxc_data.down_payment_primary ?? sale.cxc_data.down_payment_usd ?? 0,
        }
      : null,
    notes: sale.notes,
  };
}
