import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/site'

/** The site's pages are all meant for search engines. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: ['/', '/about', '/roadmap'] }],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  }
}
