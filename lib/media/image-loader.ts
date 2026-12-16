import { buildResponsiveMediaUrl, DEFAULT_RESPONSIVE_QUALITY } from './responsive-image';

export default function marketosImageLoader({
  src,
  width,
  quality,
}: {
  src: string;
  width: number;
  quality?: number;
}): string {
  return buildResponsiveMediaUrl(src, width, quality ?? DEFAULT_RESPONSIVE_QUALITY);
}
