import type { NextConfig } from 'next';

// The browser only ever talks to Next.js. /api/* is proxied server-side to Express,
// so cookies are first-party and no CORS is needed (plan §1).
const apiInternalUrl = (process.env.API_INTERNAL_URL ?? 'http://localhost:4000').replace(/\/$/, '');

const nextConfig: NextConfig = {
  transpilePackages: ['@app/shared'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiInternalUrl}/api/:path*` }];
  },
};

export default nextConfig;
