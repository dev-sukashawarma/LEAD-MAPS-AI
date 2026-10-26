import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export type EnrichDeps = {
  fetch: typeof fetch
  /** Resolves a hostname to its IP addresses (injectable for tests). */
  lookup: (host: string) => Promise<string[]>
}

export const defaultEnrichDeps: EnrichDeps = {
  fetch: globalThis.fetch,
  lookup: async (host) => (await dnsLookup(host, { all: true })).map((a) => a.address),
}

const USER_AGENT = 'LeadMapAI/1.0 (+https://leadmapsai.akbaralatas.com)'
const MAX_REDIRECTS = 3
const MAX_HTML_CHARS = 1_500_000
const TIMEOUT_MS = 10_000
const MAX_CONTACT_PAGES = 2

const SOCIAL_HOSTS = [
  'instagram.com',
  'facebook.com',
  'fb.com',
  'linktr.ee',
  'linktree.com',
  'tiktok.com',
  'twitter.com',
  'x.com',
  'wa.me',
  'whatsapp.com',
  'linkedin.com',
  'youtube.com',
  'bit.ly',
  // Directories and marketplaces: their contact email belongs to the directory, not the lead.
  'simplife.ae',
  'neargo.ai',
  'yellowpages.ae',
  'yellowpages.com',
  'yelp.com',
  'tripadvisor.com',
  'zomato.com',
  'talabat.com',
  'deliveroo.ae',
  'careem.com',
  'google.com',
]

/**
 * Social profiles, link-in-bio pages and directories have no email of the lead itself
 * (and social platforms forbid scraping), so they are skipped.
 */
export function isSocialProfile(website: string): boolean {
  try {
    const host = new URL(website).hostname.toLowerCase()
    return SOCIAL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
  } catch {
    return true
  }
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi
const LINKEDIN_RE = /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|in|school)\/[^"'\s?#<>]+/i
const LINK_RE = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
const CONTACT_HINT = /contact|kontak|hubungi|about|tentang|team|tim|imprint|invest/i
const FILE_SUFFIX = /\.(png|jpe?g|gif|webp|svg|css|js|ico|pdf)$/i
const JUNK_DOMAINS = ['domain.com', 'email.com', 'example.com', 'yourdomain.com', 'sentry.io', 'wixpress.com', 'sentry-next.wixpress.com']
const PREFERRED_BOXES = ['invest', 'deals', 'partners', 'info', 'contact', 'hello', 'enquiries', 'inquiries', 'office', 'admin']

export function extractEmails(html: string): string[] {
  const decoded = html.replace(/&#64;|&#x40;/gi, '@').replace(/%40/g, '@')
  const found: string[] = []
  for (const match of decoded.match(EMAIL_RE) ?? []) {
    const email = match.toLowerCase().replace(/\.+$/, '')
    const domain = email.split('@')[1]
    if (FILE_SUFFIX.test(email)) continue
    if (JUNK_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) continue
    if (!found.includes(email)) found.push(email)
  }
  return found
}

export function pickEmail(emails: string[], siteHost: string): string | null {
  const site = siteHost.toLowerCase().replace(/^www\./, '')
  const own = emails.filter((e) => e.endsWith(`@${site}`) || e.endsWith(`.${site}`))
  const pool = own.length > 0 ? own : emails
  for (const box of PREFERRED_BOXES) {
    const hit = pool.find((e) => e.startsWith(box))
    if (hit) return hit
  }
  return pool[0] ?? null
}

export function extractLinkedin(html: string): string | null {
  return html.match(LINKEDIN_RE)?.[0].replace(/\/+$/, '') ?? null
}

export function findContactLinks(html: string, baseUrl: string): string[] {
  const base = new URL(baseUrl)
  const sameSite = (host: string) => host.replace(/^www\./, '') === base.hostname.replace(/^www\./, '')
  const links: string[] = []
  for (const [, href, text] of html.matchAll(LINK_RE)) {
    let url: URL
    try {
      url = new URL(href, base)
    } catch {
      continue
    }
    if (!/^https?:$/.test(url.protocol) || !sameSite(url.hostname)) continue
    if (!CONTACT_HINT.test(url.pathname) && !CONTACT_HINT.test(text)) continue
    url.hash = ''
    if (url.href === base.href || links.includes(url.href)) continue
    links.push(url.href)
    if (links.length === MAX_CONTACT_PAGES) break
  }
  return links
}

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((n, part) => n * 256 + Number(part), 0)
}

const PRIVATE_V4: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['224.0.0.0', 3],
]

export function isPrivateAddress(ip: string): boolean {
  const mapped = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return isPrivateAddress(mapped[1])
  if (isIP(ip) === 4) {
    const n = ipv4ToInt(ip)
    return PRIVATE_V4.some(([net, bits]) => n >>> (32 - bits) === ipv4ToInt(net) >>> (32 - bits))
  }
  const v6 = ip.toLowerCase()
  return v6 === '::' || v6 === '::1' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6)
}

async function assertPublicUrl(raw: string, deps: EnrichDeps): Promise<URL> {
  const url = new URL(raw)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`Unsupported protocol ${url.protocol}`)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error(`Refusing non-public address ${host}`)
  }
  const addresses = isIP(host) ? [host] : await deps.lookup(host)
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new Error(`Refusing non-public address ${host}`)
  }
  return url
}

/** Fetches an HTML page, following redirects only to public addresses. */
async function fetchPage(start: string, deps: EnrichDeps): Promise<{ html: string; finalUrl: string }> {
  let current = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await assertPublicUrl(current, deps)
    const res = await deps.fetch(url.href, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'user-agent': USER_AGENT, accept: 'text/html' },
    })
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      current = new URL(location, url).href
      continue
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url.href}`)
    const html = (res.headers.get('content-type') ?? '').includes('html') ? (await res.text()).slice(0, MAX_HTML_CHARS) : ''
    return { html, finalUrl: url.href }
  }
  throw new Error(`Too many redirects from ${start}`)
}

const META_TAG_RE = /<meta\b[^>]*>/gi
const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' }
const MAX_DESCRIPTION = 300

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole
    }
    return ENTITIES[code.toLowerCase()] ?? whole
  })
}

/** The site's own one-line description (meta description, else og:description). */
export function extractDescription(html: string): string | null {
  let og: string | null = null
  for (const tag of html.match(META_TAG_RE) ?? []) {
    const key = tag.match(/\b(?:name|property)\s*=\s*["']([^"']+)["']/i)?.[1].toLowerCase()
    const content = tag.match(/\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i)
    const value = content ? decodeEntities(content[1] ?? content[2] ?? '').replace(/\s+/g, ' ').trim() : ''
    if (!value) continue
    if (key === 'description') return value.slice(0, MAX_DESCRIPTION)
    if (key === 'og:description') og ??= value.slice(0, MAX_DESCRIPTION)
  }
  return og
}

/** The homepage title and description, for judging what a place really is. */
export async function fetchSiteSummary(website: string, deps: EnrichDeps = defaultEnrichDeps): Promise<string | null> {
  const { html } = await fetchPage(website, deps)
  const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]
  const parts = [title ? decodeEntities(title).replace(/\s+/g, ' ').trim() : null, extractDescription(html)].filter(Boolean)
  return parts.length ? parts.join(' - ').slice(0, MAX_DESCRIPTION + 120) : null
}

export async function enrichWebsite(
  website: string,
  deps: EnrichDeps = defaultEnrichDeps,
): Promise<{ email: string | null; linkedin: string | null; description: string | null }> {
  const home = await fetchPage(website, deps)
  const description = extractDescription(home.html)
  const emails = extractEmails(home.html)
  let linkedin = extractLinkedin(home.html)

  for (const link of findContactLinks(home.html, home.finalUrl)) {
    try {
      const page = await fetchPage(link, deps)
      for (const email of extractEmails(page.html)) if (!emails.includes(email)) emails.push(email)
      linkedin ??= extractLinkedin(page.html)
    } catch {
      // A broken contact page should not lose what the homepage already gave us.
    }
  }

  return { email: pickEmail(emails, new URL(home.finalUrl).hostname), linkedin, description }
}
