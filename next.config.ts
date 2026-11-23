import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  serverExternalPackages: ['better-sqlite3'],
  // Built on a small shared server: one build worker keeps memory and CPU use low.
  experimental: { cpus: 1 },
  // The desktop installer ships only the files the server really uses (scripts/desktop-build.mjs).
  ...(process.env.NEXT_STANDALONE === '1' ? { output: 'standalone' as const } : {}),
}

export default nextConfig
