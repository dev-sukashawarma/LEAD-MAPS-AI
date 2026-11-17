import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  serverExternalPackages: ['better-sqlite3'],
  // Built on a small shared server: one build worker keeps memory and CPU use low.
  experimental: { cpus: 1 },
}

export default nextConfig
