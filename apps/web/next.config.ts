import type { NextConfig } from 'next';

// /api/* rewrites to the Express API are added in Phase 12.
const nextConfig: NextConfig = {
  transpilePackages: ['@app/shared'],
};

export default nextConfig;
