import type { FsTable } from '@/lib/plugins/food-service-shared';

export interface PaymentMethodInfo {
  code: string;
  name: string;
  currency: string;
  config?: Record<string, unknown>;
}

export interface SplitEntryState {
  split_no: number;
  label: string;
  amount_primary: number;
  method: string;
  reference: string;
  selected: boolean;
}

export const DIGITAL_METHODS = new Set(['PAGO_MOVIL', 'ZELLE', 'TRANSFER', 'TRANSFERENCIA']);

export function getTableBadge(status: FsTable['status']) {
  switch (status) {
    case 'OCCUPIED':
      return { label: 'OCUPADA', cls: 'bg-amber-500 text-stone-950' };
    case 'BILL_REQUESTED':
      return { label: 'CUENTA PEDIDA', cls: 'bg-blue-600 text-white' };
    case 'PENDING_VALIDATION':
      return { label: 'POR VALIDAR', cls: 'bg-violet-600 text-white animate-pulse' };
    case 'RESERVED':
      return { label: 'RESERVADA', cls: 'bg-cyan-600 text-white' };
    default:
      return {
        label: 'LIBRE',
        cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20',
      };
  }
}
