import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';

export class SafeFetchError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'SafeFetchError';
    this.statusCode = statusCode;
  }
}

export interface DnsLookupEntry {
  address: string;
  family: number;
}

export type SafeDnsLookup = (hostname: string) => Promise<DnsLookupEntry[]>;

function isBlockedIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // multicast & reserved (224.0.0.0/4 - 240.0.0.0/4)
  return false;
}

function expandIpv6ToGroups(ip: string): number[] | null {
  let clean = ip.toLowerCase();
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) clean = clean.slice(0, zoneIdx);

  const lastColon = clean.lastIndexOf(':');
  if (lastColon !== -1 && clean.slice(lastColon + 1).includes('.')) {
    const ipv4Part = clean.slice(lastColon + 1);
    const octets = ipv4Part.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    clean = `${clean.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = clean.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;

  const groupsRaw = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (groupsRaw.length !== 8) return null;

  const groups = groupsRaw.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return groups.some((n) => Number.isNaN(n)) ? null : groups;
}

export function isBlockedIpAddress(ip: string): boolean {
  const clean = String(ip || '').split('%')[0].replace(/^\[|\]$/g, '').trim();
  if (!clean) return true;

  if (net.isIPv4(clean)) {
    const [a, b, c, d] = clean.split('.').map(Number);
    return isBlockedIpv4Octets(a, b, c, d);
  }

  if (net.isIPv6(clean)) {
    const g = expandIpv6ToGroups(clean);
    if (!g) return true;

    const firstSevenZero = g.slice(0, 7).every((x) => x === 0);
    if (firstSevenZero && (g[7] === 0 || g[7] === 1)) return true; // :: y ::1

    const firstFiveZero = g.slice(0, 5).every((x) => x === 0);
    if (firstFiveZero && (g[5] === 0xffff || g[5] === 0x0000)) {
      // IPv4-mapped (::ffff:...) o IPv4-compatible (::...)
      return isBlockedIpv4Octets((g[6] >> 8) & 0xff, g[6] & 0xff, (g[7] >> 8) & 0xff, g[7] & 0xff);
    }

    if (g[0] === 0x0064 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) {
      // 64:ff9b::/96 NAT64
      return isBlockedIpv4Octets((g[6] >> 8) & 0xff, g[6] & 0xff, (g[7] >> 8) & 0xff, g[7] & 0xff);
    }

    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64 discard
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 2001:db8::/32 doc
    return false;
  }

  return true;
}

const defaultLookup: SafeDnsLookup = (hostname) =>
  dns.lookup(hostname, { all: true, verbatim: true });

export async function assertSafeExternalUrl(
  rawUrl: string,
  deps?: { lookup?: SafeDnsLookup }
): Promise<{ url: URL; address: string; family: 4 | 6 }> {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new SafeFetchError('URL externa inválida.');
  }

  if (parsed.protocol !== 'https:') {
    throw new SafeFetchError('Solo se permiten URLs externas con HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new SafeFetchError('No se permiten credenciales embebidas en la URL.');
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new SafeFetchError('Host interno o local no permitido.');
  }

  const literalFamily = net.isIP(host);
  if (literalFamily === 4 || literalFamily === 6) {
    if (isBlockedIpAddress(host)) {
      throw new SafeFetchError('Dirección IP privada o reservada no permitida.');
    }
    return { url: parsed, address: host, family: literalFamily };
  }

  const lookup = deps?.lookup ?? defaultLookup;
  let records: DnsLookupEntry[];
  try {
    records = await lookup(host);
  } catch {
    throw new SafeFetchError('No se pudo resolver el dominio externo.');
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new SafeFetchError('El dominio externo no resolvió ninguna dirección IP.');
  }

  for (const rec of records) {
    if (isBlockedIpAddress(rec.address)) {
      throw new SafeFetchError('El dominio externo resuelve a una IP privada o reservada.');
    }
  }

  const primary = records[0];
  const family: 4 | 6 = primary.family === 6 ? 6 : 4;
  return { url: parsed, address: primary.address, family };
}

export interface SafeExternalFetchResponse {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  body: Buffer;
  text: () => string;
  json: <T = unknown>() => T;
}

export async function safeExternalFetch(
  rawUrl: string,
  opts?: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    headers?: Record<string, string>;
    body?: string | Buffer;
    timeoutMs?: number;
    maxBytes?: number;
  },
  deps?: { lookup?: SafeDnsLookup; request?: typeof https.request }
): Promise<SafeExternalFetchResponse> {
  const { url, address, family } = await assertSafeExternalUrl(rawUrl, deps);
  const timeoutMs = opts?.timeoutMs ?? 15_000;
  const maxBytes = opts?.maxBytes ?? 5 * 1024 * 1024;
  const payload = opts?.body;
  const doRequest = deps?.request ?? https.request;

  return new Promise<SafeExternalFetchResponse>((resolve, reject) => {
    const reqHeaders: Record<string, string> = { ...(opts?.headers || {}) };
    if (payload !== undefined && !reqHeaders['Content-Length'] && !reqHeaders['content-length']) {
      reqHeaders['Content-Length'] = String(
        typeof payload === 'string' ? Buffer.byteLength(payload, 'utf8') : payload.byteLength
      );
    }

    const req = doRequest(
      {
        protocol: 'https:',
        hostname: url.hostname.replace(/^\[|\]$/g, ''),
        port: url.port ? Number(url.port) : 443,
        path: `${url.pathname}${url.search}`,
        method: opts?.method || 'GET',
        headers: reqHeaders,
        servername: url.hostname.replace(/^\[|\]$/g, ''),
        rejectUnauthorized: true,
        lookup: ((_hostname, options, cb) => {
          if (typeof options === 'object' && options !== null && 'all' in options && options.all) {
            (cb as unknown as (err: null, addrs: Array<{ address: string; family: 4 | 6 }>) => void)(
              null,
              [{ address, family }]
            );
            return;
          }
          cb(null, address, family);
        }) as https.RequestOptions['lookup'],
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          reject(new SafeFetchError('Redirecciones HTTP no permitidas en solicitudes externas.', 400));
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;

        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            res.destroy();
            reject(new SafeFetchError('La respuesta externa excede el tamaño máximo permitido.', 413));
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          const body = Buffer.concat(chunks);
          const flatHeaders: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') flatHeaders[k.toLowerCase()] = v;
            else if (Array.isArray(v) && v.length > 0) flatHeaders[k.toLowerCase()] = v[0];
          }
          resolve({
            status,
            ok: status >= 200 && status < 300,
            headers: flatHeaders,
            body,
            text: () => body.toString('utf8'),
            json: <T = unknown>() => JSON.parse(body.toString('utf8')) as T,
          });
        });

        res.on('error', (err) => reject(err));
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new SafeFetchError('Timeout conectando con endpoint externo.', 504));
    });
    req.on('error', (err) => reject(err));
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}
