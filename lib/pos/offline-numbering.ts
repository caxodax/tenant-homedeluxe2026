let memoryDeviceId: string | null = null;

function randomHex(length: number): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, length).toUpperCase();
}

export function formatLocalDateYYYYMMDD(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function getOrCreatePosDeviceId(storage?: Pick<Storage, 'getItem' | 'setItem'> | null): string {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;

  if (store) {
    try {
      const existing = store.getItem('marketos_pos_device_id');
      if (existing && /^[A-Z0-9]{6,}$/i.test(existing.trim())) {
        return existing.trim().toUpperCase().slice(0, 6);
      }
      const created = randomHex(6);
      store.setItem('marketos_pos_device_id', created);
      return created;
    } catch {
      // fallback a memoria si localStorage está restringido
    }
  }

  if (!memoryDeviceId) {
    memoryDeviceId = randomHex(6);
  }
  return memoryDeviceId;
}

/**
 * Genera una referencia única no colisionable para tickets offline usando:
 * OFFLINE-{registerCode}-{deviceShort}-{localYYYYMMDD}-{uuid8}
 * Evita colisiones entre cajas con el mismo código y desfases de fecha UTC/local.
 */
export async function generateOfflineTicketRef(
  registerCode: string,
  opts?: { deviceId?: string; now?: Date; storage?: Pick<Storage, 'getItem' | 'setItem'> | null }
): Promise<string> {
  const cleanRegister =
    String(registerCode || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 12) || 'POS01';

  const deviceShort = opts?.deviceId
    ? opts.deviceId.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || getOrCreatePosDeviceId(opts?.storage)
    : getOrCreatePosDeviceId(opts?.storage);

  const dateStr = formatLocalDateYYYYMMDD(opts?.now ?? new Date());
  const nonce = randomHex(8);

  return `OFFLINE-${cleanRegister}-${deviceShort}-${dateStr}-${nonce}`;
}
