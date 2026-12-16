import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { TenantAuthError } from '@/lib/auth/tenant-guard';
import { MediaSecurityError } from '@/lib/r2';
import { SafeFetchError } from '@/lib/security/safe-fetch';

export const FISCAL_PERIOD_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

const SQL_OR_INTERNAL_LEAK_REGEX =
  /\btenant_[a-z0-9_]*\b|\bplatform\.[a-z0-9_]+\b|\bpg_[a-z0-9_]+\b|\binformation_schema\b|\brelation\s+"[^"]*"|\bcolumn\s+"[^"]*"|\bconstraint\s+"[^"]*"|\bsyntax error\b|\binvalid input syntax\b|\bviolates\s+(?:foreign key|unique|check|not-null)\b|\bduplicate key value\b|\bnull value in column\b|\boperator does not exist\b|\bfunction\s+[a-z0-9_.]+\s*\(|\bpermission denied for\b|\bdeadlock detected\b|\bcould not serialize\b|\bECONNREFUSED\b|\bETIMEDOUT\b|\bENOTFOUND\b|\bAUTH_SESSION_SECRET\b|\bSESSION_SECRET\b|\bFISCAL_MASTER_KEY\b|\bSecreto maestro\b|\bSchema name inválido\b|\bSAVEPOINT\b|\b22P02\b|\b42P01\b|\b42703\b|\b2350[235]\b/i;

export function isSqlOrInternalErrorLeak(message: string | undefined | null): boolean {
  if (!message) return false;
  return SQL_OR_INTERNAL_LEAK_REGEX.test(message);
}

/**
 * SEC-09: Comparación en tiempo constante para cabeceras Bearer (cron / revalidate).
 */
export function isValidBearerSecret(
  authHeader: string | null,
  expectedSecret: string | undefined,
  minLength = 16
): boolean {
  if (!authHeader || !expectedSecret || expectedSecret.length < minLength) return false;
  const expected = `Bearer ${expectedSecret}`;
  const actualBuf = Buffer.from(authHeader);
  const expectedBuf = Buffer.from(expected);
  return actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * SEC-09: Valida handles sin esquema o URLs estrictamente HTTPS para redes sociales de storefront.
 */
export function isSafeSocialMediaValue(raw: string): boolean {
  const val = raw.trim();
  if (!val) return true;
  if (val.length > 250 || /[\r\n\0]/.test(val)) return false;
  if (/^https:\/\//i.test(val)) {
    try {
      return new URL(val).protocol === 'https:';
    } catch {
      return false;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(val)) {
    return false;
  }
  return /^@?[a-zA-Z0-9._/-]{1,120}$/.test(val);
}

/**
 * SEC-09 / R2-15: Permite exponer mensajes de negocio explícitos (`P0001`) libres de detalles SQL, ocultando errores internos en 500s.
 */
export function getSafeDomainOrGenericError(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (
      code === 'P0001' &&
      error instanceof Error &&
      error.message.trim() &&
      !isSqlOrInternalErrorLeak(error.message)
    ) {
      return error.message.trim();
    }
  }
  return fallback;
}

/**
 * R2-15: Normaliza cualquier error en rutas API ocultando mensajes crudos de PostgreSQL/sistema.
 */
export function safeApiErrorResponse(
  error: unknown,
  fallback: string,
  options?: {
    defaultStatus?: number;
    logLabel?: string;
    allowCleanErrorMessage?: boolean;
  }
): NextResponse {
  const defaultStatus = options?.defaultStatus ?? 500;

  if (error instanceof TenantAuthError) {
    return NextResponse.json(
      {
        error: isSqlOrInternalErrorLeak(error.message) ? fallback : error.message,
        ...(error.code ? { code: error.code } : {}),
      },
      { status: error.statusCode }
    );
  }

  if (error instanceof MediaSecurityError) {
    if (error.statusCode < 500 && !isSqlOrInternalErrorLeak(error.message)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error(options?.logLabel || '[api-media-error]', error);
    return NextResponse.json({ error: fallback }, { status: 500 });
  }

  if (error instanceof SafeFetchError) {
    return NextResponse.json(
      { error: isSqlOrInternalErrorLeak(error.message) ? fallback : error.message },
      { status: error.statusCode }
    );
  }

  if (error instanceof ZodError) {
    return NextResponse.json(
      { error: error.issues[0]?.message || 'Datos inválidos' },
      { status: 400 }
    );
  }

  const errCode =
    error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : undefined;

  if (
    errCode === 'P0001' &&
    error instanceof Error &&
    error.message.trim() &&
    !isSqlOrInternalErrorLeak(error.message)
  ) {
    return NextResponse.json({ error: error.message.trim() }, { status: defaultStatus });
  }

  console.error(options?.logLabel || '[api-error]', error);

  if (
    !errCode &&
    options?.allowCleanErrorMessage &&
    error instanceof Error &&
    error.name === 'Error' &&
    error.message.trim() &&
    !isSqlOrInternalErrorLeak(error.message)
  ) {
    return NextResponse.json({ error: error.message.trim() }, { status: defaultStatus });
  }

  return NextResponse.json({ error: fallback }, { status: defaultStatus });
}
