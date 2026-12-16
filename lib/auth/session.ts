import crypto from 'crypto';
import { promisify } from 'util';

const scryptAsync = promisify(crypto.scrypt) as (
  password: string,
  salt: string,
  keylen: number
) => Promise<Buffer>;

export const STAFF_SESSION_COOKIE = 'marketos_staff_session';
export const LOGOUT_FLAG_COOKIE = 'marketos_logged_out';
export const SUPER_ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 12;
export const TENANT_STAFF_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

export interface StaffSessionPayload {
  kind: 'tenant_staff' | 'super_admin';
  staffId: string;
  email: string;
  fullName: string;
  role: string;
  tenantSlug?: string;
  schemaName?: string;
  ver?: number;
  aal?: 'aal1' | 'aal2';
  mfaVerifiedAt?: number;
  jti?: string;
  impersonatedBy?: { adminId: string; adminEmail: string; adminVer?: number } | null;
  exp: number;
}

export function isSuperAdminMfaEnforced(
  env: Record<string, string | undefined> = process.env
): boolean {
  return (
    env.NODE_ENV === 'production' ||
    env.CP_REQUIRE_MFA === 'true' ||
    env.ENFORCE_SUPERADMIN_MFA === 'true'
  );
}

export interface ImpersonationTokenPayload {
  purpose: 'impersonate';
  jti: string;
  tenant_slug: string;
  admin_id: string;
  admin_email: string;
  admin_ver?: number;
  exp: number;
}

/**
 * S-05: Secreto de sesión obligatorio (>= 32 chars). Prohibido cualquier fallback predecible.
 */
export function getSessionSecret(): string {
  const configured = process.env.AUTH_SESSION_SECRET || process.env.SESSION_SECRET;
  if (!configured || configured.trim().length < 32) {
    throw new Error(
      'AUTH_SESSION_SECRET (>= 32 caracteres) es obligatorio; no se permite fallback predecible.'
    );
  }
  return configured.trim();
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 32)).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string | null | undefined
): Promise<boolean> {
  if (!storedHash || !password) return false;
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const [, salt, hashHex] = parts;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = await scryptAsync(password, salt, 32);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  }
  return false;
}

export function createSignedSessionToken(
  payload: Omit<StaffSessionPayload, 'exp'>,
  ttlSeconds?: number
): string {
  const effectiveTtl =
    ttlSeconds ??
    (payload.kind === 'super_admin'
      ? SUPER_ADMIN_SESSION_TTL_SECONDS
      : TENANT_STAFF_SESSION_TTL_SECONDS);
  const fullPayload: StaffSessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + effectiveTtl,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedSessionToken(
  token: string | undefined | null
): StaffSessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(encoded)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as StaffSessionPayload;
    if (!decoded || !decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

/**
 * S-05: Verifica token HMAC de impersonación de un solo uso (jti) con aislamiento por tenant.
 */
export function verifyImpersonationToken(
  token: string | undefined | null
): ImpersonationTokenPayload | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as ImpersonationTokenPayload;
    if (
      !decoded ||
      decoded.purpose !== 'impersonate' ||
      !decoded.jti ||
      !decoded.tenant_slug ||
      !decoded.admin_id ||
      !decoded.exp ||
      decoded.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }

    const normalizedSlug = decoded.tenant_slug.toLowerCase().trim();
    const candidateSecrets: string[] = [];
    if (process.env.IMPERSONATION_SECRET && process.env.IMPERSONATION_SECRET.trim().length >= 32) {
      // Soportar tanto secreto derivado ya inyectado por env-template como secreto maestro local
      const impRaw = process.env.IMPERSONATION_SECRET.trim();
      candidateSecrets.push(impRaw);
      candidateSecrets.push(
        crypto.createHmac('sha256', impRaw).update(`tenant-impersonate:v1:${normalizedSlug}`).digest('hex')
      );
    } else {
      candidateSecrets.push(
        crypto
          .createHmac('sha256', getSessionSecret())
          .update(`tenant-impersonate:v1:${normalizedSlug}`)
          .digest('hex')
      );
    }

    const sigBuf = Buffer.from(sig);
    const verified = candidateSecrets.some((key) => {
      const expSig = crypto.createHmac('sha256', key).update(encoded).digest('base64url');
      const expBuf = Buffer.from(expSig);
      return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
    });

    return verified ? decoded : null;
  } catch {
    return null;
  }
}

export function createScopedAccessToken(scope: string, ttlSeconds: number): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${scope}:${exp}`)
    .digest('base64url');
  return `${exp}.${sig}`;
}

export function verifyScopedAccessToken(
  token: string | undefined | null,
  scope: string
): boolean {
  if (!token || !token.includes('.')) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [expRaw, sig] = parts;
  const exp = Number(expRaw);
  if (!expRaw || !sig || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(`${scope}:${exp}`)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
  } catch {
    return false;
  }
}

export function createOrderAccessToken(
  slug: string,
  orderId: string,
  ttlSeconds = 60 * 60 * 72
): string {
  return createScopedAccessToken(
    `order-access:v1:${slug.toLowerCase().trim()}:${orderId.trim()}`,
    ttlSeconds
  );
}

export function verifyOrderAccessToken(
  token: string | undefined | null,
  slug: string,
  orderId: string
): boolean {
  if (!slug || !orderId) return false;
  return verifyScopedAccessToken(
    token,
    `order-access:v1:${slug.toLowerCase().trim()}:${orderId.trim()}`
  );
}

export function createAppointmentIcsToken(
  slug: string,
  bookingCode: string,
  ttlSeconds = 60 * 60 * 24 * 30
): string {
  return createScopedAccessToken(
    `appt-ics:v1:${slug.toLowerCase().trim()}:${bookingCode.toUpperCase().trim()}`,
    ttlSeconds
  );
}

export function verifyAppointmentIcsToken(
  token: string | undefined | null,
  slug: string,
  bookingCode: string
): boolean {
  const cleanSlug = String(slug || '').toLowerCase().trim();
  const cleanCode = String(bookingCode || '').toUpperCase().trim();
  if (!cleanSlug || !cleanCode) return false;
  return verifyScopedAccessToken(token, `appt-ics:v1:${cleanSlug}:${cleanCode}`);
}

/**
 * SEC-07: Token efímero scoped para subir comprobantes de pago (`folder=proofs`) desde Storefront/Citas.
 */
export function createProofUploadToken(slug: string, ttlSeconds = 1800): string {
  const cleanSlug = String(slug || '').toLowerCase().trim();
  return createScopedAccessToken(`proof-upload:v1:${cleanSlug}`, ttlSeconds);
}

export function verifyProofUploadToken(
  token: string | undefined | null,
  slug: string
): boolean {
  const cleanSlug = String(slug || '').toLowerCase().trim();
  if (!cleanSlug) return false;
  return verifyScopedAccessToken(token, `proof-upload:v1:${cleanSlug}`);
}

function normalizeProofReceiptUrl(slug: string, urlOrKey: string): string {
  const cleanSlug = String(slug || '').toLowerCase().trim();
  const trimmed = String(urlOrKey || '').trim();
  if (!cleanSlug || !trimmed) return '';
  if (trimmed.startsWith('/api/media/')) return trimmed;
  if (trimmed.startsWith(`${cleanSlug}/`)) return `/api/media/${trimmed}`;
  return trimmed;
}

/**
 * R2-15: Recibo HMAC antifraude que vincula tenant, ruta del comprobante y SHA-256 original.
 */
export function createProofUploadReceipt(
  slug: string,
  urlOrKey: string,
  sha256: string,
  ttlSeconds = 3600
): string {
  const cleanSlug = String(slug || '').toLowerCase().trim();
  const canonicalUrl = normalizeProofReceiptUrl(cleanSlug, urlOrKey);
  const cleanHash = String(sha256 || '').trim().toLowerCase();
  if (!cleanSlug || !canonicalUrl || !/^[0-9a-f]{64}$/.test(cleanHash)) {
    throw new Error('Datos inválidos para generar recibo de comprobante.');
  }
  return createScopedAccessToken(
    `proof-receipt:v1:${cleanSlug}:${canonicalUrl}:${cleanHash}`,
    ttlSeconds
  );
}

export function verifyProofUploadReceipt(
  receipt: string | undefined | null,
  slug: string,
  urlOrKey: string | undefined | null,
  sha256: string | undefined | null
): boolean {
  const cleanSlug = String(slug || '').toLowerCase().trim();
  const canonicalUrl = normalizeProofReceiptUrl(cleanSlug, String(urlOrKey || ''));
  const cleanHash = String(sha256 || '').trim().toLowerCase();
  if (!receipt || !cleanSlug || !canonicalUrl || !/^[0-9a-f]{64}$/.test(cleanHash)) {
    return false;
  }
  return verifyScopedAccessToken(
    receipt,
    `proof-receipt:v1:${cleanSlug}:${canonicalUrl}:${cleanHash}`
  );
}
