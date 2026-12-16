export const RESPONSIVE_IMAGE_WIDTHS = [256, 384, 480, 640, 960, 1280] as const;
export const RESPONSIVE_IMAGE_QUALITIES = [65, 75, 85] as const;
export const DEFAULT_RESPONSIVE_QUALITY = 75;

const OPTIMIZABLE_PUBLIC_MEDIA_RE =
  /^\/api\/media\/([a-z0-9_-]+)\/(products|categories|logos|banners|branding)\/([^?#]+)$/i;
const NON_TRANSFORMABLE_EXT_RE = /\.(?:gif|pdf|xml|json|svg)$/i;

export function snapResponsiveWidth(requested: number): number {
  if (!Number.isFinite(requested) || requested <= 0) {
    return RESPONSIVE_IMAGE_WIDTHS[1];
  }
  for (const w of RESPONSIVE_IMAGE_WIDTHS) {
    if (w >= requested) return w;
  }
  return RESPONSIVE_IMAGE_WIDTHS[RESPONSIVE_IMAGE_WIDTHS.length - 1];
}

export function clampImageQuality(quality?: number): number {
  if (typeof quality !== 'number' || !Number.isFinite(quality)) {
    return DEFAULT_RESPONSIVE_QUALITY;
  }
  const rounded = Math.round(quality);
  if (rounded <= 70) return RESPONSIVE_IMAGE_QUALITIES[0];
  if (rounded <= 80) return RESPONSIVE_IMAGE_QUALITIES[1];
  return RESPONSIVE_IMAGE_QUALITIES[2];
}

export function isOptimizablePublicMediaUrl(src: string | null | undefined): boolean {
  if (!src) return false;
  const clean = src.trim().split('?')[0].split('#')[0];
  if (!OPTIMIZABLE_PUBLIC_MEDIA_RE.test(clean)) return false;
  return !NON_TRANSFORMABLE_EXT_RE.test(clean);
}

export function buildResponsiveMediaUrl(
  src: string,
  width: number,
  quality: number = DEFAULT_RESPONSIVE_QUALITY
): string {
  if (!isOptimizablePublicMediaUrl(src)) return src;
  const basePath = src.trim().split('?')[0].split('#')[0];
  return `${basePath}?w=${snapResponsiveWidth(width)}&q=${clampImageQuality(quality)}`;
}

export function buildResponsiveMediaSrcSet(
  src: string | null | undefined,
  widths: readonly number[] = [256, 384, 640],
  quality: number = DEFAULT_RESPONSIVE_QUALITY
): string | undefined {
  if (!src || !isOptimizablePublicMediaUrl(src)) return undefined;
  const uniqueWidths = Array.from(new Set(widths.map((w) => snapResponsiveWidth(w)))).sort(
    (a, b) => a - b
  );
  return uniqueWidths
    .map((w) => `${buildResponsiveMediaUrl(src, w, quality)} ${w}w`)
    .join(', ');
}
