import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

function deriveAesKey(): Buffer {
  const secret = (process.env.EDI_CONFIG_SECRET || process.env.AUTH_SESSION_SECRET || '').trim();
  if (secret.length < 32) {
    throw new Error(
      'EDI_CONFIG_SECRET o AUTH_SESSION_SECRET (>= 32 caracteres) es obligatorio para cifrado EDI.'
    );
  }
  return createHash('sha256').update(secret).digest();
}

export function encryptEdiSecret(plain: string): string {
  const key = deriveAesKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptEdiSecret(cipherText: string): string {
  const parts = String(cipherText || '').split(':');
  if (parts.length !== 3) {
    throw new Error('Formato de secreto EDI cifrado inválido');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = createDecipheriv('aes-256-gcm', deriveAesKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return plain.toString('utf8');
}

export function maskSecret(plain: string): string {
  const clean = String(plain || '').trim();
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

export function deterministicFiscalUuid(seed: string): string {
  const h = createHash('sha256').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
