import sharp from 'sharp';
import { MediaSecurityError } from '@/lib/r2';

sharp.concurrency(1);

export const SHARP_LIMIT_INPUT_PIXELS = 25_000_000;
export const MAX_MEDIA_TRANSFORM_BYTES = 15 * 1024 * 1024;
export const MAX_ICON_SOURCE_BYTES = 5 * 1024 * 1024;
const MAX_CONCURRENT_SHARP = 3;

let activePipelines = 0;
const waitQueue: Array<() => void> = [];
const transformStats = { media: 0, icon: 0 };

export async function withSharpSemaphore<T>(fn: () => Promise<T>): Promise<T> {
  if (activePipelines >= MAX_CONCURRENT_SHARP) {
    await new Promise<void>((resolve) => {
      waitQueue.push(resolve);
    });
  }
  activePipelines += 1;
  try {
    return await fn();
  } finally {
    activePipelines -= 1;
    const next = waitQueue.shift();
    if (next) next();
  }
}

export function runSingleflight<T>(
  map: Map<string, Promise<T>>,
  key: string,
  fn: () => Promise<T>
): { promise: Promise<T>; joined: boolean } {
  const existing = map.get(key);
  if (existing) {
    return { promise: existing, joined: true };
  }
  const promise = fn().finally(() => {
    if (map.get(key) === promise) {
      map.delete(key);
    }
  });
  map.set(key, promise);
  return { promise, joined: false };
}

export async function readStreamWithByteLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes = MAX_MEDIA_TRANSFORM_BYTES
): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel('Payload exceeds limit').catch(() => {});
        throw new MediaSecurityError('Imagen excede el tamaño máximo procesable.', 413);
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, total);
  } finally {
    reader.releaseLock();
  }
}

export function escapeXmlText(raw: string): string {
  return String(raw || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function isSharpPixelLimitError(err: unknown): boolean {
  return (
    err instanceof Error &&
    /pixel limit|exceeds pixel|input image exceeds/i.test(err.message)
  );
}

export function recordSharpTransform(kind: 'media' | 'icon'): void {
  transformStats[kind] += 1;
}

export function getSharpSingleflightStats(): { media: number; icon: number } {
  return { ...transformStats };
}
