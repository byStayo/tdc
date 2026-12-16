import type { NextConfig } from 'next';
import legacyRedirects from './lib/legacy-redirects.json';
const config: NextConfig = {
  turbopack: { root: process.cwd() },
  // Keep page-specific tables and archive styles out of unrelated first visits.
  experimental: process.env.TURBOPACK ? { cssChunking: { type: 'graph', requestCost: 8000 } } : {},
  outputFileTracingRoot: process.cwd(),
  outputFileTracingIncludes: {
    '/': ['./lib/consensus/current.json'],
    '/methodology': ['./lib/consensus/current.json'],
    '/research-desk': ['./lib/consensus/current.json'],
    '/roadmap': ['./public/research/roadmap.json'],
    '/api/consensus': ['./lib/consensus/current.json'],
    '/api/health': ['./lib/consensus/current.json'],
  },
  poweredByHeader: false,
  async redirects() { return legacyRedirects; },
  async headers() {
    return [{ source: '/(.*)', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ] }, { source: '/api/:path*', headers: [
      { key: 'X-Robots-Tag', value: 'noindex' },
    ] }, { source: '/widgets/:path*', headers: [
      { key: 'X-Robots-Tag', value: 'noindex' },
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
    ] }, { source: '/widgets/sentiment', headers: [
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
    ] }];
  },
};
export default config;
