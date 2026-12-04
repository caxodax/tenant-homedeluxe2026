import crypto from 'crypto';

export const STAFF_SESSION_COOKIE = 'marketos_staff_session';
export const LOGOUT_FLAG_COOKIE = 'marketos_logged_out';

export interface StaffSessionPayload {
  kind: 'tenant_staff' | 'super_admin';
  staffId: string;
  email: string;
  fullName: string;
  role: string;
  tenantSlug?: string;
  schemaName?: string;
  exp: number;
}

export interface ImpersonationTokenPayload {
  purpose: 'impersonate';
  jti: string;
  tenant_slug: string;
  admin_id: string;
  admin_email: string;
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

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !password) return false;
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const [, salt, hashHex] = parts;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(password, salt, 32);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  }
  return false;
}

export function createSignedSessionToken(
  payload: Omit<StaffSessionPayload, 'exp'>,
  ttlSeconds = 60 * 60 * 24 * 7
): string {
  const fullPayload: StaffSessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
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
