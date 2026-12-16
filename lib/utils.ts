import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function slugify(text: string): string {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 -]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

export function getCurrencySymbol(currency = 'USD'): string {
  const code = currency.toUpperCase();
  if (code === 'EUR') return '€';
  if (code === 'VES' || code === 'BS' || code === 'BS.') return 'Bs.';
  if (code === 'PEN') return 'S/';
  if (code === 'GBP') return '£';
  if (code === 'BRL') return 'R$';
  return '$';
}

export function getRateLabel(isLocalVenezuela: boolean): string {
  return isLocalVenezuela ? 'Tasa BCV' : 'Tasa de cambio';
}

export function getBnplLabel(isLocalVenezuela: boolean): string {
  return isLocalVenezuela ? 'Cashea' : 'Financiamiento / Cuotas';
}

export function formatPrimaryAmount(amount: number, primaryCurrency = 'USD'): string {
  const num = Number.isFinite(amount) ? amount : 0;
  return `${getCurrencySymbol(primaryCurrency)}${num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatSecondaryAmount(amount: number, secondaryCurrency = 'VES'): string {
  const num = Number.isFinite(amount) ? amount : 0;
  const label = getCurrencySymbol(secondaryCurrency);
  return `${label} ${num.toLocaleString('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function getErrorMessage(error: unknown, fallback = 'Error inesperado'): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function getErrorCode(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}
