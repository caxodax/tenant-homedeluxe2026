export type PayrollTab = 'periods' | 'employees' | 'advances' | 'concepts';
export type PaymentFrequency = 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY';

export interface Employee {
  id: string;
  staff_id: string | null;
  first_name: string;
  last_name: string;
  id_document: string;
  phone: string | null;
  email: string | null;
  job_title: string;
  department: string;
  hired_at: string;
  terminated_at: string | null;
  base_salary_primary: number;
  base_salary_secondary: number;
  payment_frequency: PaymentFrequency;
  bank_name: string | null;
  bank_account_number: string | null;
  bank_account_type: string | null;
  mobile_payment_phone: string | null;
  mobile_payment_id_doc: string | null;
  can_login: boolean;
  is_active: boolean;
  notes: string | null;
  active_advances_balance: number;
  staff_email?: string;
  staff_role?: string;
}

export interface Period {
  id: string;
  period_code: string;
  start_date: string;
  end_date: string;
  payment_frequency: 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY';
  status: 'DRAFT' | 'PROJECTED' | 'APPROVED' | 'DISBURSED' | 'CANCELLED';
  notes: string | null;
  run_id?: string;
  run_number?: string;
  run_status?: string;
  total_net_primary?: number;
  total_net_secondary?: number;
  exchange_rate_snapshot?: number;
  total_base_primary?: number;
  total_commissions_primary?: number;
  total_deductions_primary?: number;
  employees_in_run?: number;
}

export interface RunLine {
  id: string;
  run_id: string;
  employee_id: string;
  first_name: string;
  last_name: string;
  id_document: string;
  job_title: string;
  department: string;
  phone: string | null;
  days_worked: number;
  base_salary_primary: number;
  commissions_primary: number;
  allowances_primary: number;
  deductions_primary: number;
  net_salary_primary: number;
  net_salary_secondary: number;
  exchange_rate_snapshot: number;
  receipt_number?: string;
  concepts_breakdown: Array<{
    code: string;
    name: string;
    type: string;
    amount_primary: number;
    amount_secondary?: number;
  }>;
  status: 'PENDING' | 'PAID' | 'VOID';
}

export interface Run {
  id: string;
  run_number: string;
  period_id: string;
  period_code: string;
  start_date: string;
  end_date: string;
  payment_frequency: string;
  total_base_primary: number;
  total_commissions_primary: number;
  total_allowances_primary: number;
  total_deductions_primary: number;
  total_net_primary: number;
  total_net_secondary: number;
  exchange_rate_snapshot: number;
  status: 'DRAFT' | 'CALCULATED' | 'APPROVED' | 'DISBURSED' | 'CANCELLED';
  approved_by_name?: string;
  disbursed_by_name?: string;
  lines_count: number;
  lines?: RunLine[];
}

export interface Advance {
  id: string;
  advance_number: string;
  employee_id: string;
  first_name: string;
  last_name: string;
  id_document: string;
  job_title: string;
  department: string;
  requested_amount_primary: number;
  approved_amount_primary: number;
  pending_amount_primary: number;
  exchange_rate_snapshot: number;
  installments_total: number;
  installments_remaining: number;
  reason: string;
  status: string;
  requested_by_name?: string;
  approved_by_name?: string;
}

export interface Concept {
  id: string;
  code: string;
  name: string;
  concept_type: string;
  calculation_mode: string;
  default_amount_primary: number;
  percentage_rate: number;
  is_statutory: boolean;
  is_active: boolean;
}

export interface PaymentAccount {
  id: string;
  name: string;
  type: string;
  details: Record<string, unknown>;
  is_default: boolean;
}

export interface StaffProfile {
  id: string;
  full_name: string;
  email: string;
  role: string;
}

export function formatPrimary(val: number, symbol: string = '$'): string {
  return `${symbol}${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatSecondary(val: number, symbol: string = ''): string {
  const formatted = val.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return symbol ? `${symbol} ${formatted}` : formatted;
}

export function translateFrequency(freq?: string): string {
  const normalized = String(freq || '').trim().toUpperCase();
  switch (normalized) {
    case 'BIWEEKLY':
    case 'BI-WEEKLY':
    case 'QUINCENAL':
      return 'Quincenal';
    case 'WEEKLY':
    case 'SEMANAL':
      return 'Semanal';
    case 'MONTHLY':
    case 'MENSUAL':
      return 'Mensual';
    default:
      return 'Quincenal';
  }
}

export function translateConceptType(type?: string): string {
  switch (type) {
    case 'EARNING':
      return 'Asignación';
    case 'DEDUCTION':
      return 'Deducción';
    case 'COMMISSION':
      return 'Comisión';
    case 'RETENTION':
      return 'Retención Legal';
    case 'BONUS':
      return 'Bono';
    default:
      return type || '';
  }
}

export function translateCalculationMode(mode?: string): string {
  switch (mode) {
    case 'FIXED':
      return 'Monto Fijo';
    case 'PERCENTAGE':
      return 'Porcentual';
    case 'DYNAMIC_COMMISSION':
      return 'Comisión de Ventas';
    case 'STATUTORY_FORMULA':
      return 'Fórmula Legal';
    default:
      return mode || '';
  }
}
