export interface CxcTrancheRow {
  id: string;
  tranche_number: number;
  tranche_name: string;
  expected_amount_primary?: number;
  expected_amount_usd: number;
  settled_amount_primary?: number;
  settled_amount_usd: number;
  fee_amount_primary?: number;
  fee_amount_usd: number;
  expected_date: string;
  settled_date?: string | null;
  status: 'PENDING' | 'PARTIAL' | 'SETTLED' | 'DISPUTED' | 'CANCELLED';
}

export interface CxcPaymentRow {
  id: string;
  receipt_number: string;
  created_at: string;
  payment_method: string;
  reference?: string | null;
  amount_usd: number | string;
  balance_after_usd: number | string;
}

export interface CxcAccountRow {
  id: string;
  account_number: string;
  order_id?: string | null;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  customer_id_number?: string | null;
  seller_id?: string | null;
  seller_name?: string | null;
  account_type: 'DIRECT_CREDIT' | 'LAYAWAY' | 'BNPL_FINANCING';
  document_type: 'FISCAL_INVOICE' | 'COMMERCIAL_NOTE';
  financing_provider?: string | null;
  external_reference?: string | null;
  custody_status: 'NOT_APPLICABLE' | 'IN_CUSTODY' | 'RELEASED_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED_FORFEITED';
  original_amount_primary?: number | string;
  original_amount_usd: number | string;
  down_payment_primary?: number | string;
  down_payment_usd: number | string;
  down_payment_percent: number | string;
  financed_amount_primary?: number | string;
  financed_amount_usd: number | string;
  balance_primary?: number | string;
  balance_usd: number | string;
  total_paid_primary?: number | string;
  total_paid_usd: number | string;
  term_days: number;
  issue_date: string;
  due_date: string;
  status: 'CURRENT' | 'OVERDUE' | 'SETTLED' | 'DEFAULTED' | 'CANCELLED';
  notes?: string | null;
  created_at: string;
  days_remaining: number;
  payments_count: number;
  tranches?: CxcTrancheRow[] | null;
}

export interface CxcKpis {
  total_receivable_primary?: number | string;
  total_receivable_usd: number | string;
  overdue_amount_primary?: number | string;
  overdue_amount_usd: number | string;
  layaways_in_custody_count: number;
  layaways_in_custody_balance_primary?: number | string;
  layaways_in_custody_balance_usd: number | string;
  cashea_pending_primary?: number | string;
  cashea_pending_usd: number | string;
  month_collected_primary?: number | string;
  month_collected_usd: number | string;
}

export interface StaffSeller {
  id: string;
  full_name: string;
  email?: string;
  role: string;
}

export interface CxcPluginConfig {
  layaway_validity_days?: number;
  default_penalty_percent?: number;
  standard_term_days?: number;
}

export type CxcFilterTab = 'ALL' | 'LAYAWAY' | 'BNPL_FINANCING' | 'OVERDUE';
