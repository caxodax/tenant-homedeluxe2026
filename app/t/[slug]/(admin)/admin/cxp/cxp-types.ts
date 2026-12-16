export type CxpTab =
  | 'BILLS'
  | 'RECEIPTS'
  | 'ADVANCES'
  | 'COMPENSATIONS'
  | 'AGING'
  | 'SUPPLIERS';

export type CxpBillSortKey =
  | 'number'
  | 'supplier'
  | 'due'
  | 'total'
  | 'balance'
  | 'status';

export const CXP_BILL_SORT_OPTIONS: ReadonlyArray<{ value: CxpBillSortKey; label: string }> = [
  { value: 'due', label: 'Vencimiento' },
  { value: 'balance', label: 'Saldo pendiente' },
  { value: 'total', label: 'Total factura' },
  { value: 'supplier', label: 'Proveedor' },
  { value: 'number', label: 'N° factura' },
  { value: 'status', label: 'Estado' },
];

export type CxpBillFilter = 'ALL' | 'PENDING' | 'OVERDUE' | 'PAID';

export interface SupplierItem {
  id: string;
  name: string;
  category: 'RAW_MATERIAL' | 'MERCHANDISE' | 'SERVICE' | 'FIXED_COST' | 'OTHER';
  default_currency: string;
  payment_terms_days: number;
  phone?: string | null;
  whatsapp?: string | null;
  tax_id?: string | null;
  total_debt_primary?: number;
  total_debt_usd?: number;
  open_advances_primary?: number;
  open_advances_usd?: number;
}

export interface PaymentAccountItem {
  id: string;
  name: string;
  type: 'BANK' | 'ZELLE' | 'BINANCE' | 'CASH' | 'PAGO_MOVIL' | 'OTHER';
  details: Record<string, unknown>;
  is_default: boolean;
}

export interface ProductItem {
  id: string;
  name: string;
  sku?: string | null;
  price_primary?: number;
  cost_price?: number;
  current_stock: number;
  variants?: Array<{ id: string; name: string; sku?: string | null }>;
}

export interface StoreItem {
  id: string;
  name: string;
}

export interface BillRow {
  id: string;
  internal_number: string;
  supplier_bill_number?: string | null;
  supplier_id: string;
  supplier_name: string;
  supplier_category: string;
  origin: string;
  goods_receipt_id?: string | null;
  issue_date: string;
  due_date: string;
  total_primary?: number;
  total_usd: number;
  balance_primary?: number;
  balance_usd: number;
  status: 'OPEN' | 'PARTIAL' | 'PAID' | 'VOID';
  notes?: string | null;
  days_remaining: number;
  created_at: string;
  payments: Array<Record<string, unknown>>;
}

export interface GoodsReceiptItemRow {
  id: string;
  quantity: number | string;
  product_name: string;
  unit_cost_primary?: number | string;
  unit_cost_usd?: number | string;
}

export interface GoodsReceiptRow {
  id: string;
  receipt_number: string;
  supplier_id: string;
  supplier_name: string;
  store_name?: string | null;
  status: 'DRAFT' | 'CONFIRMED' | 'CANCELLED';
  with_stock_entry: boolean;
  supplier_bill_number?: string | null;
  notes?: string | null;
  confirmed_at?: string | null;
  created_at: string;
  bill_id?: string | null;
  bill_number?: string | null;
  bill_total_primary?: number | null;
  bill_total_usd?: number | null;
  total_primary?: number;
  total_usd: number;
  items: GoodsReceiptItemRow[];
}

export interface AdvanceRow {
  id: string;
  advance_number: string;
  supplier_id: string;
  supplier_name: string;
  amount_primary?: number;
  amount_usd: number;
  applied_primary?: number;
  applied_usd: number;
  remaining_primary?: number;
  remaining_usd: number;
  account_name: string;
  currency: string;
  original_amount: number;
  exchange_rate: number;
  purpose: string;
  status: 'OPEN' | 'APPLIED' | 'VOID';
  created_at: string;
  applications: Array<Record<string, unknown>>;
}

export interface CompensationRow {
  id: string;
  compensation_number: string;
  from_supplier_id: string;
  from_supplier_name: string;
  to_supplier_id: string;
  to_supplier_name: string;
  from_bill_number?: string | null;
  to_bill_number?: string | null;
  amount_primary?: number;
  amount_usd: number;
  reason: string;
  created_at: string;
  authorized_by_name?: string | null;
}

export interface CxpAgingLedgerRow extends Record<string, unknown> {
  supplier_id: string;
  supplier_name: string;
  initial_balance_primary?: number | string;
  initial_balance_usd?: number | string;
  month_purchases_primary?: number | string;
  month_purchases_usd?: number | string;
  month_payments_primary?: number | string;
  month_payments_usd?: number | string;
  final_balance_primary?: number | string;
  final_balance_usd?: number | string;
}

export interface CxpAgingData {
  suppliers_ledger?: CxpAgingLedgerRow[];
  totals?: {
    initial_balance_primary?: number | string;
    initial_balance_usd?: number | string;
    month_purchases_primary?: number | string;
    month_purchases_usd?: number | string;
    month_payments_primary?: number | string;
    month_payments_usd?: number | string;
    final_balance_primary?: number | string;
    final_balance_usd?: number | string;
  };
}

export interface CxpKpis {
  total_payable_primary: number;
  total_payable_usd: number;
  overdue_primary: number;
  overdue_usd: number;
  paid_month_primary: number;
  paid_month_usd: number;
  overdue_count: number;
  open_advances_primary: number;
  open_advances_usd: number;
}
