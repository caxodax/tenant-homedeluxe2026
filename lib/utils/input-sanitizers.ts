/**
 * Sanitizadores y conversores compartidos para inputs monetarios y numéricos.
 */

export function sanitizeDecimalInput(val: string, maxDecimals?: number): string {
  let clean = val.replace(/,/g, '.').replace(/[^0-9.]/g, '');
  const parts = clean.split('.');
  if (parts.length > 2) {
    clean = parts[0] + '.' + parts.slice(1).join('');
  }
  if (typeof maxDecimals === 'number') {
    const postParts = clean.split('.');
    if (postParts.length === 2 && postParts[1].length > maxDecimals) {
      clean = postParts[0] + '.' + postParts[1].slice(0, maxDecimals);
    }
  }
  return clean;
}

export function parseDecimalForDb(val: string | number): number {
  if (typeof val === 'number') return Number.isNaN(val) ? 0 : Number(val.toFixed(2));
  const clean = String(val).replace(/,/g, '.').replace(/[^0-9.]/g, '');
  const num = parseFloat(clean);
  return Number.isNaN(num) ? 0 : Number(num.toFixed(2));
}

export function sanitizeIntegerInput(val: string): string {
  return val.replace(/\D/g, '');
}

export function sanitizePhoneInput(val: string): string {
  return val.replace(/\D/g, '');
}

export function sanitizeDocNumberInput(val: string): string {
  return val.replace(/\D/g, '');
}
