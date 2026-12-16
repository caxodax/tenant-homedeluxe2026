import net from 'node:net';
import tls from 'node:tls';

const DEFAULT_PREFIX = 'marketos:cache:v1:';
const DEFAULT_MAX_MEMORY_ENTRIES = 500;
const DEFAULT_MAX_TAG_VERSIONS = 2000;
const DEFAULT_TAG_TTL_SECONDS = 172800; // 48h (> max entry TTL 86400s para evitar resurrección zombi)
const CRLF = Buffer.from('\r\n');

function encodeRespCommand(args) {
  const parts = [Buffer.from(`*${args.length}\r\n`, 'utf8')];
  for (const rawArg of args) {
    const buf = Buffer.isBuffer(rawArg) ? rawArg : Buffer.from(String(rawArg ?? ''), 'utf8');
    parts.push(Buffer.from(`$${buf.length}\r\n`, 'utf8'), buf, CRLF);
  }
  return Buffer.concat(parts);
}

function tryParseRespValue(buf, offset = 0) {
  if (offset >= buf.length) return null;
  const prefixByte = buf[offset];
  const lineEnd = buf.indexOf(CRLF, offset + 1);
  if (lineEnd === -1) return null;

  const line = buf.subarray(offset + 1, lineEnd).toString('utf8');

  // +SimpleString
  if (prefixByte === 43) {
    return { value: line, nextOffset: lineEnd + 2 };
  }
  // -Error
  if (prefixByte === 45) {
    return { error: new Error(line), nextOffset: lineEnd + 2 };
  }
  // :Integer
  if (prefixByte === 58) {
    return { value: Number(line), nextOffset: lineEnd + 2 };
  }
  // $BulkString
  if (prefixByte === 36) {
    const byteLen = Number(line);
    if (byteLen === -1) {
      return { value: null, nextOffset: lineEnd + 2 };
    }
    const payloadStart = lineEnd + 2;
    const payloadEnd = payloadStart + byteLen;
    if (payloadEnd + 2 > buf.length) return null;
    return {
      value: buf.subarray(payloadStart, payloadEnd).toString('utf8'),
      nextOffset: payloadEnd + 2,
    };
  }
  // *Array
  if (prefixByte === 42) {
    const count = Number(line);
    if (count === -1) {
      return { value: null, nextOffset: lineEnd + 2 };
    }
    const items = [];
    let cursor = lineEnd + 2;
    for (let i = 0; i < count; i += 1) {
      const parsed = tryParseRespValue(buf, cursor);
      if (!parsed) return null;
      if (parsed.error) return { error: parsed.error, nextOffset: parsed.nextOffset };
      items.push(parsed.value);
      cursor = parsed.nextOffset;
    }
    return { value: items, nextOffset: cursor };
  }

  return {
    error: new Error(`Protocolo RESP inesperado: byte=${prefixByte}`),
    nextOffset: lineEnd + 2,
  };
}

export function createRedisClient(
  redisUrl,
  { commandTimeoutMs = 1500, connectTimeoutMs, circuitBreakerMs = 10_000, nowFn = Date.now } = {}
) {
  const parsed = new URL(redisUrl);
  const useTls = parsed.protocol === 'rediss:';
  const host = parsed.hostname || '127.0.0.1';
  const port = parsed.port ? Number(parsed.port) : 6379;
  const username = parsed.username ? decodeURIComponent(parsed.username) : '';
  const password = parsed.password ? decodeURIComponent(parsed.password) : '';
  const dbMatch = parsed.pathname?.match(/^\/(\d+)$/);
  const dbIndex = dbMatch ? Number(dbMatch[1]) : 0;
  const effectiveConnectTimeoutMs = connectTimeoutMs ?? commandTimeoutMs;

  let socket = null;
  let connecting = false;
  let ready = false;
  let closed = false;
  let circuitOpenUntil = 0;
  let activeConnectTimer = null;
  let recvBuf = Buffer.alloc(0);
  const inFlight = [];
  const waitingToSend = [];

  function tripCircuit() {
    if (!closed && circuitBreakerMs > 0) {
      circuitOpenUntil = nowFn() + circuitBreakerMs;
    }
  }

  function clearConnectTimer() {
    if (activeConnectTimer) {
      clearTimeout(activeConnectTimer);
      activeConnectTimer = null;
    }
  }

  function failAllPending(err) {
    ready = false;
    connecting = false;
    clearConnectTimer();
    while (inFlight.length > 0) {
      const item = inFlight.shift();
      clearTimeout(item.timer);
      item.reject(err);
    }
    while (waitingToSend.length > 0) {
      const item = waitingToSend.shift();
      clearTimeout(item.timer);
      item.reject(err);
    }
  }

  function destroySocket(err) {
    if (err && !closed) {
      tripCircuit();
    }
    if (socket) {
      const old = socket;
      socket = null;
      old.removeAllListeners();
      old.destroy();
    }
    recvBuf = Buffer.alloc(0);
    failAllPending(err || new Error('Conexión Redis cerrada'));
  }

  function flushWaiting() {
    if (!socket || !ready) return;
    while (waitingToSend.length > 0) {
      const item = waitingToSend.shift();
      inFlight.push(item);
      socket.write(item.payload);
    }
  }

  function sendInternal(args) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        destroySocket(new Error(`Timeout handshake Redis (${commandTimeoutMs}ms)`));
      }, commandTimeoutMs);
      timer.unref?.();
      inFlight.push({ resolve, reject, timer });
      socket.write(encodeRespCommand(args));
    });
  }

  function ensureConnected() {
    if (closed) return Promise.reject(new Error('Cliente Redis cerrado'));
    if (nowFn() < circuitOpenUntil) {
      return Promise.reject(new Error('Redis circuit breaker open'));
    }
    if (socket && ready) return Promise.resolve();
    if (connecting) return Promise.resolve();

    connecting = true;
    recvBuf = Buffer.alloc(0);
    const sock = useTls
      ? tls.connect({ host, port, servername: host })
      : net.createConnection({ host, port });
    sock.setKeepAlive(true, 10_000);
    sock.setNoDelay(true);
    socket = sock;

    sock.on('data', (chunk) => {
      recvBuf = recvBuf.length === 0 ? chunk : Buffer.concat([recvBuf, chunk]);
      while (inFlight.length > 0) {
        const parsedReply = tryParseRespValue(recvBuf, 0);
        if (!parsedReply) break;
        recvBuf = parsedReply.nextOffset < recvBuf.length
          ? recvBuf.subarray(parsedReply.nextOffset)
          : Buffer.alloc(0);
        const entry = inFlight.shift();
        clearTimeout(entry.timer);
        if (parsedReply.error) entry.reject(parsedReply.error);
        else entry.resolve(parsedReply.value);
      }
    });

    sock.on('error', (err) => {
      destroySocket(err);
    });

    sock.on('close', () => {
      destroySocket(new Error('Socket Redis cerrado'));
    });

    return new Promise((resolve, reject) => {
      clearConnectTimer();
      activeConnectTimer = setTimeout(() => {
        const err = new Error(`Timeout conectando socket Redis (${effectiveConnectTimeoutMs}ms)`);
        destroySocket(err);
        reject(err);
      }, effectiveConnectTimeoutMs);
      activeConnectTimer.unref?.();

      const onConnect = async () => {
        clearConnectTimer();
        try {
          if (password) {
            await (username
              ? sendInternal(['AUTH', username, password])
              : sendInternal(['AUTH', password]));
          }
          if (dbIndex > 0) {
            await sendInternal(['SELECT', String(dbIndex)]);
          }
          connecting = false;
          ready = true;
          circuitOpenUntil = 0;
          flushWaiting();
          resolve();
        } catch (err) {
          destroySocket(err);
          reject(err);
        }
      };
      sock.once(useTls ? 'secureConnect' : 'connect', () => {
        void onConnect();
      });
    });
  }

  function command(...args) {
    if (closed) return Promise.reject(new Error('Cliente Redis cerrado'));
    if (nowFn() < circuitOpenUntil) {
      return Promise.reject(new Error('Redis circuit breaker open'));
    }
    return new Promise((resolve, reject) => {
      const payload = encodeRespCommand(args);
      const item = {
        payload,
        resolve,
        reject,
        timer: null,
      };
      item.timer = setTimeout(() => {
        const idxWait = waitingToSend.indexOf(item);
        if (idxWait !== -1) waitingToSend.splice(idxWait, 1);
        const idxFlight = inFlight.indexOf(item);
        if (idxFlight !== -1) {
          destroySocket(new Error(`Timeout comando Redis ${args[0]} (${commandTimeoutMs}ms)`));
          return;
        }
        reject(new Error(`Timeout comando Redis ${args[0]} (${commandTimeoutMs}ms)`));
      }, commandTimeoutMs);
      item.timer.unref?.();

      if (socket && ready) {
        inFlight.push(item);
        socket.write(payload);
        return;
      }
      waitingToSend.push(item);
      void ensureConnected().catch(() => {
        // El rechazo ya se propaga vía failAllPending
      });
    });
  }

  return {
    command,
    isReady: () => ready,
    isCircuitOpen: () => nowFn() < circuitOpenUntil,
    async quit() {
      closed = true;
      clearConnectTimer();
      if (socket) {
        const old = socket;
        socket = null;
        old.removeAllListeners();
        old.end();
        old.destroy();
      }
      failAllPending(new Error('Cliente Redis cerrado'));
    },
  };
}

function encodeBufferField(value) {
  return Buffer.isBuffer(value) ? { __b64: value.toString('base64') } : value;
}

function decodeBufferField(value) {
  if (value && typeof value === 'object' && typeof value.__b64 === 'string') {
    return Buffer.from(value.__b64, 'base64');
  }
  return value;
}

export function serializeCacheValue(value) {
  if (!value || typeof value !== 'object') return value;
  if (value.kind === 'APP_PAGE') {
    let segmentEntries;
    if (value.segmentData instanceof Map) {
      segmentEntries = [];
      for (const [segPath, segBuf] of value.segmentData.entries()) {
        segmentEntries.push([segPath, Buffer.isBuffer(segBuf) ? segBuf.toString('base64') : String(segBuf)]);
      }
    }
    return {
      ...value,
      rscData: encodeBufferField(value.rscData),
      segmentData: segmentEntries,
    };
  }
  if (value.kind === 'APP_ROUTE') {
    return {
      ...value,
      body: encodeBufferField(value.body),
    };
  }
  return value;
}

export function deserializeCacheValue(value) {
  if (!value || typeof value !== 'object') return value;
  if (value.kind === 'APP_PAGE') {
    let segmentMap;
    if (Array.isArray(value.segmentData)) {
      segmentMap = new Map();
      for (const [segPath, segB64] of value.segmentData) {
        segmentMap.set(segPath, Buffer.from(segB64, 'base64'));
      }
    }
    return {
      ...value,
      rscData: decodeBufferField(value.rscData),
      segmentData: segmentMap,
    };
  }
  if (value.kind === 'APP_ROUTE') {
    return {
      ...value,
      body: decodeBufferField(value.body),
    };
  }
  return value;
}

function extractEntryTags(data, ctx) {
  const tags = new Set();
  const addAll = (list) => {
    if (!Array.isArray(list)) return;
    for (const t of list) {
      if (typeof t === 'string' && t) tags.add(t);
    }
  };

  addAll(ctx?.tags);
  addAll(ctx?.softTags);
  addAll(data?.tags);

  const headerTags = data?.headers?.['x-next-cache-tags'];
  if (typeof headerTags === 'string' && headerTags.length > 0) {
    for (const raw of headerTags.split(',')) {
      const trimmed = raw.trim();
      if (trimmed) tags.add(trimmed);
    }
  }
  return Array.from(tags);
}

function parseStaleEntry(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const [staleStr, expStr] = raw.split(':');
  const staleAt = staleStr ? Number(staleStr) : 0;
  const expiredAt = expStr ? Number(expStr) : undefined;
  return {
    staleAt: Number.isFinite(staleAt) ? staleAt : 0,
    expiredAt: expiredAt !== undefined && Number.isFinite(expiredAt) ? expiredAt : undefined,
  };
}

function touchMemoryLru(map, key, val, maxEntries) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  while (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

const SHARED_REDIS_CLIENTS = new Map();
const EPHEMERAL_REDIS_CLIENTS = new Set();
const SHARED_MEMORY_CACHES = new Map();

function getSharedRedisClient(redisUrl) {
  if (!redisUrl) return null;
  let client = SHARED_REDIS_CLIENTS.get(redisUrl);
  if (!client) {
    client = createRedisClient(redisUrl);
    SHARED_REDIS_CLIENTS.set(redisUrl, client);
  }
  return client;
}

export async function closeAllRedisCacheClients() {
  const clients = [
    ...Array.from(SHARED_REDIS_CLIENTS.values()),
    ...Array.from(EPHEMERAL_REDIS_CLIENTS),
  ];
  SHARED_REDIS_CLIENTS.clear();
  EPHEMERAL_REDIS_CLIENTS.clear();
  await Promise.all(clients.map((c) => c.quit().catch(() => {})));
}

function getSharedMemoryStore(prefix) {
  let store = SHARED_MEMORY_CACHES.get(prefix);
  if (!store) {
    store = {
      entries: new Map(),
      tagVersions: new Map(),
      tagStale: new Map(),
    };
    SHARED_MEMORY_CACHES.set(prefix, store);
  }
  return store;
}

export default class RedisCacheHandler {
  constructor(ctx = {}) {
    this.ctx = ctx;
    this.revalidatedTags = Array.isArray(ctx.revalidatedTags) ? ctx.revalidatedTags : [];
    this.redisUrl = (ctx.redisUrl ?? process.env.REDIS_URL ?? '').trim();
    const envSlug = (process.env.NEXT_PUBLIC_DEFAULT_TENANT_SLUG || process.env.TENANT_SLUG || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    const isolatedDefaultPrefix = envSlug ? `marketos:cache:v1:${envSlug}:` : DEFAULT_PREFIX;
    this.prefix = (ctx.prefix ?? process.env.REDIS_CACHE_PREFIX ?? isolatedDefaultPrefix).trim() || isolatedDefaultPrefix;
    this.maxMemoryEntries = ctx.maxMemoryEntries ?? DEFAULT_MAX_MEMORY_ENTRIES;
    this.maxTagVersions = ctx.maxTagVersions ?? DEFAULT_MAX_TAG_VERSIONS;
    this.tagTtlSeconds = ctx.tagTtlSeconds ?? DEFAULT_TAG_TTL_SECONDS;
    this.nowFn = typeof ctx.nowFn === 'function' ? ctx.nowFn : Date.now;
    if (ctx.redisClient) {
      this.redis = ctx.redisClient;
    } else if (this.redisUrl) {
      if (ctx.redisOptions) {
        this.redis = createRedisClient(this.redisUrl, { ...ctx.redisOptions, nowFn: this.nowFn });
        EPHEMERAL_REDIS_CLIENTS.add(this.redis);
      } else {
        this.redis = getSharedRedisClient(this.redisUrl);
      }
    } else {
      this.redis = null;
    }
    this.memory = getSharedMemoryStore(this.prefix);
  }

  entryKey(cacheKey) {
    return `${this.prefix}entry:${cacheKey}`;
  }

  tagVerKey(tag) {
    return `${this.prefix}tagver:${tag}`;
  }

  tagStaleKey(tag) {
    return `${this.prefix}tagstale:${tag}`;
  }

  async get(cacheKey, ctx = {}) {
    const requestTags = new Set([
      ...(Array.isArray(ctx?.tags) ? ctx.tags : []),
      ...(Array.isArray(ctx?.softTags) ? ctx.softTags : []),
    ]);
    const now = this.nowFn();

    let record = null;
    if (this.redis) {
      try {
        const raw = await this.redis.command('GET', this.entryKey(cacheKey));
        if (raw) record = JSON.parse(raw);
      } catch {
        return null;
      }
    } else {
      record = this.memory.entries.get(cacheKey) ?? null;
      if (record && typeof record.expiresAt === 'number' && now >= record.expiresAt) {
        this.memory.entries.delete(cacheKey);
        return null;
      }
    }

    if (!record) return null;

    const allTags = Array.from(new Set([...(record.tags || []), ...requestTags]));
    if (allTags.some((t) => this.revalidatedTags.includes(t))) {
      return null;
    }

    let lastModified = record.lastModified;
    if (allTags.length > 0) {
      let currentVersions = null;
      let currentStales = null;

      if (this.redis) {
        try {
          const verKeys = allTags.map((t) => this.tagVerKey(t));
          const staleKeys = allTags.map((t) => this.tagStaleKey(t));
          [currentVersions, currentStales] = await Promise.all([
            this.redis.command('MGET', ...verKeys),
            this.redis.command('MGET', ...staleKeys),
          ]);
        } catch {
          return null;
        }
      }

      if (!currentVersions || !currentStales) {
        if (this.redis) return null;
        currentVersions = allTags.map((t) => String(this.memory.tagVersions.get(t) ?? 0));
        currentStales = allTags.map((t) => this.memory.tagStale.get(t) ?? null);
      }

      for (let i = 0; i < allTags.length; i += 1) {
        const tag = allTags[i];
        const currentVer = Number(currentVersions[i] ?? 0);
        const snapshotVer = Number(record.tagVersions?.[tag] ?? 0);
        if (currentVer > snapshotVer) {
          return null;
        }

        const staleInfo = parseStaleEntry(currentStales[i]);
        if (staleInfo) {
          if (
            staleInfo.expiredAt !== undefined &&
            staleInfo.expiredAt <= now &&
            staleInfo.staleAt > record.lastModified
          ) {
            return null;
          }
          if (staleInfo.staleAt > record.lastModified) {
            lastModified = -1;
          }
        }
      }
    }

    return {
      lastModified,
      value: deserializeCacheValue(record.value),
      cacheControl: record.cacheControl,
    };
  }

  async set(cacheKey, data, ctx = {}) {
    if (!data) {
      this.memory.entries.delete(cacheKey);
      if (this.redis) {
        try {
          await this.redis.command('DEL', this.entryKey(cacheKey));
        } catch {
          // fail-open
        }
      }
      return;
    }

    const tags = extractEntryTags(data, ctx);
    const tagVersions = {};

    if (tags.length > 0) {
      let versions = null;
      if (this.redis) {
        try {
          const verKeys = tags.map((t) => this.tagVerKey(t));
          versions = await this.redis.command('MGET', ...verKeys);
        } catch {
          versions = null;
        }
      }
      for (let i = 0; i < tags.length; i += 1) {
        const tag = tags[i];
        const v = versions ? Number(versions[i] ?? 0) : Number(this.memory.tagVersions.get(tag) ?? 0);
        tagVersions[tag] = Number.isFinite(v) ? v : 0;
      }
    }

    const now = this.nowFn();
    const revalidate = ctx?.cacheControl?.revalidate ?? data?.revalidate;
    const ttlSeconds =
      typeof revalidate === 'number' && revalidate > 0
        ? Math.max(60, Math.min(Math.ceil(revalidate * 2), 86400))
        : 3600;

    const record = {
      lastModified: now,
      expiresAt: now + ttlSeconds * 1000,
      value: serializeCacheValue(data),
      cacheControl: ctx?.fetchCache ? undefined : ctx?.cacheControl,
      tags,
      tagVersions,
    };

    if (!this.redis) {
      touchMemoryLru(this.memory.entries, cacheKey, record, this.maxMemoryEntries);
    }

    if (this.redis) {
      try {
        const ttl = String(ttlSeconds);
        await this.redis.command('SET', this.entryKey(cacheKey), JSON.stringify(record), 'EX', ttl);
        const tagTtl = String(this.tagTtlSeconds);
        const activeTagBumps = Object.entries(tagVersions).filter(([, ver]) => Number(ver) > 0);
        if (activeTagBumps.length > 0) {
          await Promise.all(
            activeTagBumps.map(([tag]) =>
              this.redis.command('EXPIRE', this.tagVerKey(tag), tagTtl)
            )
          );
        }
      } catch {
        // fail-open cuando Redis no responde
      }
    }
  }

  async revalidateTag(tags, durations) {
    const tagList = (Array.isArray(tags) ? tags : [tags]).filter(
      (t) => typeof t === 'string' && t.length > 0
    );
    if (tagList.length === 0) return;

    const now = this.nowFn();
    const isImmediate = !durations || durations.expire === 0;

    if (isImmediate) {
      if (!this.redis) {
        const tagSet = new Set(tagList);
        // Evicción proactiva de entradas en memoria para evitar resurrección zombi si tagVersions rota por LRU
        for (const [entryKey, record] of this.memory.entries.entries()) {
          if (Array.isArray(record?.tags) && record.tags.some((t) => tagSet.has(t))) {
            this.memory.entries.delete(entryKey);
          }
        }
        for (const tag of tagList) {
          touchMemoryLru(
            this.memory.tagVersions,
            tag,
            (this.memory.tagVersions.get(tag) ?? 0) + 1,
            this.maxTagVersions
          );
        }
      } else {
        const ttl = String(this.tagTtlSeconds);
        try {
          await Promise.all(
            tagList.map(async (tag) => {
              const key = this.tagVerKey(tag);
              await this.redis.command('INCR', key);
              await this.redis.command('EXPIRE', key, ttl);
            })
          );
        } catch {
          // fail-open
        }
      }
      return;
    }

    const encoded =
      typeof durations?.expire === 'number' && durations.expire > 0
        ? `${now}:${now + durations.expire * 1000}`
        : String(now);

    if (!this.redis) {
      for (const tag of tagList) {
        touchMemoryLru(this.memory.tagStale, tag, encoded, this.maxTagVersions);
      }
    } else {
      const expireSeconds =
        typeof durations?.expire === 'number' && durations.expire > 0
          ? Math.max(this.tagTtlSeconds, Math.ceil(durations.expire) + 3600)
          : this.tagTtlSeconds;
      const ttl = String(expireSeconds);
      try {
        await Promise.all(
          tagList.map((tag) =>
            this.redis.command('SET', this.tagStaleKey(tag), encoded, 'EX', ttl)
          )
        );
      } catch {
        // fail-open
      }
    }
  }

  resetRequestCache() {
    // No-op: caché compartida por proceso y Redis
  }
}
