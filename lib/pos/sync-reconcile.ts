import type { OfflineSale } from './offline-db';

export const RETRY_DELAYS_MS = [1000, 5000, 30000, 120000] as const;

export function computeNextRetryAt(attempts: number, nowMs: number = Date.now()): number {
  const idx = Math.min(RETRY_DELAYS_MS.length - 1, Math.max(0, attempts - 1));
  return nowMs + RETRY_DELAYS_MS[idx];
}

export function isReadyForRetry(
  item: { next_retry_at?: number | null },
  nowMs: number = Date.now()
): boolean {
  return !item.next_retry_at || item.next_retry_at <= nowMs;
}

export interface SyncSaleDetail {
  offline_ref?: string;
  order_id?: string;
  status?: string;
  error?: string;
}

export interface SaleSyncPatch {
  key: number;
  changes: {
    sync_status: 'synced' | 'failed' | 'pending';
    sync_attempts?: number;
    next_retry_at?: number | null;
    last_error?: string;
  };
}

const SYNCED_DETAIL_STATUSES = new Set([
  'RECONCILED',
  'IDEMPOTENT_SKIP',
  'IDEMPOTENT_ALREADY_SYNCED',
]);

/**
 * Reconcilia la respuesta de `/api/pos/sync` ítem por ítem incluso cuando `result.success === false`.
 * Nunca marca como `synced` un ticket cuya entrada falta en `result.details`.
 */
export function reconcileSalesBatchResponse(
  batch: Array<Pick<OfflineSale, 'id' | 'offline_ticket_ref' | 'sync_attempts'>>,
  responseOk: boolean,
  result: {
    success?: boolean;
    status?: string;
    error?: string;
    details?: SyncSaleDetail[];
  } | null | undefined,
  nowMs: number = Date.now()
): {
  patches: SaleSyncPatch[];
  syncedCount: number;
  failedCount: number;
  throwBatchError?: string;
} {
  if (responseOk && result?.success && result.status === 'ALREADY_PROCESSED') {
    return {
      patches: batch.map((s) => ({
        key: s.id!,
        changes: {
          sync_status: 'synced',
          next_retry_at: null,
          last_error: undefined,
        },
      })),
      syncedCount: batch.length,
      failedCount: 0,
    };
  }

  if (Array.isArray(result?.details)) {
    const detailMap = new Map<string, SyncSaleDetail>();
    for (const d of result.details) {
      if (d?.offline_ref) detailMap.set(d.offline_ref, d);
    }

    const patches: SaleSyncPatch[] = [];
    let syncedCount = 0;
    let failedCount = 0;

    for (const sale of batch) {
      const detail = detailMap.get(sale.offline_ticket_ref);
      if (detail && detail.status && SYNCED_DETAIL_STATUSES.has(detail.status)) {
        patches.push({
          key: sale.id!,
          changes: {
            sync_status: 'synced',
            next_retry_at: null,
            last_error: undefined,
          },
        });
        syncedCount += 1;
      } else {
        const attempts = (sale.sync_attempts || 0) + 1;
        patches.push({
          key: sale.id!,
          changes: {
            sync_status: 'failed',
            sync_attempts: attempts,
            next_retry_at: computeNextRetryAt(attempts, nowMs),
            last_error:
              detail?.error ||
              result?.error ||
              'Respuesta faltante del servidor en reconciliación',
          },
        });
        failedCount += 1;
      }
    }

    return { patches, syncedCount, failedCount };
  }

  return {
    patches: [],
    syncedCount: 0,
    failedCount: 0,
    throwBatchError: result?.error || 'Error sincronizando lote POS',
  };
}
