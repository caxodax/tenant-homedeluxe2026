import type { PoolClient } from 'pg';
import { addDaysToIsoDate } from '@/lib/reports/date-range';

export interface BnplTranchePlanItem {
  number: number;
  label: string;
  amount: number;
  dueDateIso: string;
}

/**
 * R3-10: Plan canónico Cashea / BNPL (3 cuotas quincenales: +14d, +28d, +42d)
 * colapsando en < $0.03 para cumplir CHECK (expected_amount_primary > 0.00).
 */
export function buildBnplTranches(
  financedAmountPrimary: number,
  baseDateIso: string
): BnplTranchePlanItem[] {
  const totalCents = Math.max(0, Math.round(Number(financedAmountPrimary || 0) * 100));
  if (totalCents === 0) return [];

  if (totalCents === 1) {
    return [
      {
        number: 1,
        label: 'Cuota Única (14 días)',
        amount: 0.01,
        dueDateIso: addDaysToIsoDate(baseDateIso, 14),
      },
    ];
  }
  if (totalCents === 2) {
    return [
      {
        number: 1,
        label: 'Cuota 1 (14 días)',
        amount: 0.01,
        dueDateIso: addDaysToIsoDate(baseDateIso, 14),
      },
      {
        number: 2,
        label: 'Cuota 2 (28 días)',
        amount: 0.01,
        dueDateIso: addDaysToIsoDate(baseDateIso, 28),
      },
    ];
  }

  const baseCents = Math.floor(totalCents / 3);
  const thirdCents = totalCents - baseCents * 2;
  return [
    {
      number: 1,
      label: 'Cuota 1 (14 días)',
      amount: Number((baseCents / 100).toFixed(2)),
      dueDateIso: addDaysToIsoDate(baseDateIso, 14),
    },
    {
      number: 2,
      label: 'Cuota 2 (28 días)',
      amount: Number((baseCents / 100).toFixed(2)),
      dueDateIso: addDaysToIsoDate(baseDateIso, 28),
    },
    {
      number: 3,
      label: 'Cuota 3 (42 días)',
      amount: Number((thirdCents / 100).toFixed(2)),
      dueDateIso: addDaysToIsoDate(baseDateIso, 42),
    },
  ];
}

export async function insertBnplTranches(
  client: PoolClient,
  accountId: string,
  financedAmountPrimary: number,
  baseDateIso: string
): Promise<BnplTranchePlanItem[]> {
  const plan = buildBnplTranches(financedAmountPrimary, baseDateIso);
  for (const item of plan) {
    await client.query(
      `INSERT INTO cxc_financing_tranches (
         account_id, tranche_number, tranche_name,
         expected_amount_primary, expected_amount_usd,
         expected_date, status
       ) VALUES ($1, $2, $3, $4, $4, $5::date, 'PENDING')`,
      [accountId, item.number, item.label, item.amount, item.dueDateIso]
    );
  }
  return plan;
}
