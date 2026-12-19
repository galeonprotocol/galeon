import type { NextConfig } from 'next'

/**
 * Response headers on every route. The site may not be framed (clickjacking),
 * sends only its origin to other sites, and forbids MIME sniffing. A full
 * content security policy is not set yet.
 */
const SECURITY_HEADERS = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
]

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS }]
  },
  // The social-card renderer reads its fonts from disk at request time.
  outputFileTracingIncludes: {
    '/opengraph-image': ['./lib/og/fonts/**'],
    '/twitter-image': ['./lib/og/fonts/**'],
    '/about/opengraph-image': ['./lib/og/fonts/**'],
    '/about/twitter-image': ['./lib/og/fonts/**'],
    '/roadmap/opengraph-image': ['./lib/og/fonts/**'],
    '/roadmap/twitter-image': ['./lib/og/fonts/**'],
  },
}

export default nextConfig
