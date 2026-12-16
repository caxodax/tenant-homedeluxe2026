import crypto from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function encodeBase32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function hotpAtStep(secret: Buffer, step: number, digits = 6): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', secret).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 10 ** digits).padStart(digits, '0');
}

export function generateTotpSecret(byteLen = 20): string {
  return encodeBase32(crypto.randomBytes(byteLen));
}

export function computeTotpCode(
  secretBase32: string,
  timeSec = Math.floor(Date.now() / 1000),
  period = 30,
  digits = 6
): string {
  const secret = decodeBase32(secretBase32);
  if (secret.length < 10) {
    throw new Error('Secreto TOTP inválido.');
  }
  return hotpAtStep(secret, Math.floor(timeSec / period), digits);
}

export function verifyTotpCode(
  secretBase32: string,
  code: string,
  opts?: { nowSec?: number; windowSteps?: number; lastUsedStep?: number | null; period?: number }
): { valid: boolean; step: number | null } {
  const normalized = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) {
    return { valid: false, step: null };
  }

  const secret = decodeBase32(secretBase32);
  if (secret.length < 10) {
    return { valid: false, step: null };
  }

  const nowSec = opts?.nowSec ?? Math.floor(Date.now() / 1000);
  const period = opts?.period ?? 30;
  const windowSteps = opts?.windowSteps ?? 1;
  const currentStep = Math.floor(nowSec / period);
  const codeBuf = Buffer.from(normalized, 'utf8');

  let matchedStep: number | null = null;
  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const candidateStep = currentStep + offset;
    if (candidateStep < 0) continue;
    const expectedBuf = Buffer.from(hotpAtStep(secret, candidateStep, 6), 'utf8');
    if (crypto.timingSafeEqual(codeBuf, expectedBuf) && matchedStep === null) {
      matchedStep = candidateStep;
    }
  }

  if (matchedStep === null) {
    return { valid: false, step: null };
  }
  if (opts?.lastUsedStep != null && matchedStep <= opts.lastUsedStep) {
    return { valid: false, step: null };
  }
  return { valid: true, step: matchedStep };
}

function deriveTotpEncryptionKey(): Buffer {
  const configured =
    process.env.CP_SESSION_SECRET ||
    process.env.AUTH_SESSION_SECRET ||
    process.env.SESSION_SECRET;
  if (!configured || configured.trim().length < 32) {
    throw new Error('Secreto maestro (>= 32 caracteres) no configurado para MFA.');
  }
  return crypto.createHmac('sha256', configured.trim()).update('cp-mfa-totp-key:v1').digest();
}

export function encryptTotpSecret(plainBase32: string): string {
  const key = deriveTotpEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBase32, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptTotpSecret(payload: string): string {
  const parts = String(payload || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Formato de secreto TOTP cifrado inválido.');
  }
  const [, ivHex, tagHex, ctHex] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    deriveTotpEncryptionKey(),
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(ctHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}
