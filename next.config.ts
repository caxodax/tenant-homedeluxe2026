import type { NextConfig } from 'next';
import path from 'path';
import { buildAppCsp } from './lib/security/csrf';

const BASE_CSP = buildAppCsp();

const SHARED_SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(self), payment=()' },
];

const STRICT_FRAME_HEADERS = [
  ...SHARED_SECURITY_HEADERS,
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: `${BASE_CSP}; frame-ancestors 'none'` },
];

const STRICT_PRIVATE_HEADERS = [
  ...STRICT_FRAME_HEADERS,
  { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
];

const nextConfig: NextConfig = {
  output: 'standalone',
  cacheHandler: path.resolve(process.cwd(), 'cache-handler.mjs'),
  cacheMaxMemorySize: 0,
  images: {
    loader: 'custom',
    loaderFile: './lib/media/image-loader.ts',
    deviceSizes: [384, 640, 960, 1280],
    imageSizes: [160, 256, 384, 480],
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          ...SHARED_SECURITY_HEADERS,
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: `${BASE_CSP}; frame-ancestors 'self'` },
        ],
      },
      { source: '/t/:slug/admin/:path*', headers: STRICT_PRIVATE_HEADERS },
      { source: '/admin/:path*', headers: STRICT_PRIVATE_HEADERS },
      { source: '/t/:slug/pos/:path*', headers: STRICT_PRIVATE_HEADERS },
      { source: '/pos/:path*', headers: STRICT_PRIVATE_HEADERS },
      { source: '/t/:slug/login', headers: STRICT_PRIVATE_HEADERS },
      { source: '/login', headers: STRICT_PRIVATE_HEADERS },
      {
        source: '/sw.js',
        headers: [
          ...SHARED_SECURITY_HEADERS,
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ];
  },
};

export default nextConfig;
