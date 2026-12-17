import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NextConfig } from 'next'

const root = path.dirname(fileURLToPath(import.meta.url))

type RemotePattern = NonNullable<NonNullable<NextConfig['images']>['remotePatterns']>[number]

// Listing photos are served from the Supabase Storage public endpoint of whichever
// project NEXT_PUBLIC_SUPABASE_URL names. Nothing else may be optimised by next/image.
const remotePatterns: RemotePattern[] = []
let localStorageHost = false
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
if (supabaseUrl) {
  const url = new URL(supabaseUrl)
  remotePatterns.push({
    protocol: url.protocol === 'http:' ? 'http' : 'https',
    hostname: url.hostname,
    port: url.port,
    pathname: '/storage/v1/object/public/**',
  })
  localStorageHost = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
}

const config: NextConfig = {
  poweredByHeader: false,
  // This package sits inside a repo that has its own lockfile at the root; pin the root here.
  turbopack: { root },
  outputFileTracingRoot: root,
  images: {
    remotePatterns,
    // Only true when the Supabase URL is the local development stack.
    dangerouslyAllowLocalIP: localStorageHost,
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
    ]
  },
}

export default config
