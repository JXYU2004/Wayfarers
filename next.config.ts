import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  // Next 16.4 can repeatedly reload cached entry chunks after a dev-server restart.
  // https://github.com/vercel/next.js/issues/100251
  experimental: { turbopackFileSystemCacheForDev: false },
};

export default nextConfig;
