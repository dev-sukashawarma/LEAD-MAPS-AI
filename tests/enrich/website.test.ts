import { describe, expect, it } from 'vitest'
import {
  enrichWebsite,
  extractDescription,
  extractEmails,
  extractLinkedin,
  findContactLinks,
  isPrivateAddress,
  isSocialProfile,
  pickEmail,
} from '@/lib/enrich/website'

const HOME = `
<html><body>
  <a href="/about-us">About</a>
  <a href="https://gulfvc.example/contact">Contact us</a>
  <a href="https://other.example/contact">Partner contact</a>
  <a href="https://www.linkedin.com/company/gulf-vc/?trk=x">LinkedIn</a>
  <img src="logo@2x.png">
  <p>Write to <a href="mailto:info%40gulfvc.example?subject=hi">us</a> or press&#64;gulfvc.example</p>
  <p>Built by dev@agency.example, tracking 1234@sentry.wixpress.com, email@domain.com</p>
</body></html>`

describe('extractEmails', () => {
  it('finds mailto and plain emails, decodes entities and drops junk', () => {
    expect(extractEmails(HOME)).toEqual(['info@gulfvc.example', 'press@gulfvc.example', 'dev@agency.example'])
  })
})

describe('pickEmail', () => {
  it('prefers the site domain and generic contact boxes', () => {
    expect(pickEmail(['dev@agency.example', 'press@gulfvc.example', 'info@gulfvc.example'], 'www.gulfvc.example')).toBe(
      'info@gulfvc.example',
    )
    expect(pickEmail(['dev@agency.example'], 'gulfvc.example')).toBe('dev@agency.example')
    expect(pickEmail([], 'gulfvc.example')).toBeNull()
  })
})

describe('extractLinkedin / findContactLinks', () => {
  it('returns a clean LinkedIn company link', () => {
    expect(extractLinkedin(HOME)).toBe('https://www.linkedin.com/company/gulf-vc')
    expect(extractLinkedin('<p>none</p>')).toBeNull()
  })

  it('returns up to two same-site contact or about pages', () => {
    expect(findContactLinks(HOME, 'https://gulfvc.example/')).toEqual([
      'https://gulfvc.example/about-us',
      'https://gulfvc.example/contact',
    ])
  })
})

describe('isPrivateAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '192.168.0.5', '172.20.0.1', '169.254.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1'])(
    'blocks %s',
    (ip) => expect(isPrivateAddress(ip)).toBe(true),
  )
  it.each(['8.8.8.8', '31.97.67.66', '2606:4700::1111'])('allows %s', (ip) => expect(isPrivateAddress(ip)).toBe(false))
})

function fakeWeb(pages: Record<string, { status?: number; body?: string; location?: string; type?: string }>) {
  const fetched: string[] = []
  const fetchImpl = (async (url: string) => {
    fetched.push(url)
    const page = pages[url]
    if (!page) return new Response('not found', { status: 404 })
    return new Response(page.body ?? '', {
      status: page.status ?? 200,
      headers: { 'content-type': page.type ?? 'text/html; charset=utf-8', ...(page.location ? { location: page.location } : {}) },
    })
  }) as unknown as typeof fetch
  return { fetchImpl, fetched }
}

const publicLookup = async () => ['93.184.216.34']

describe('enrichWebsite', () => {
  it('reads the homepage and contact page, then picks the best email', async () => {
    const web = fakeWeb({
      'https://gulfvc.example/': { body: '<a href="/contact">Contact</a>' },
      'https://gulfvc.example/contact': { body: '<a href="mailto:deals@gulfvc.example">Pitch us</a> <a href="https://linkedin.com/company/gulf-vc">in</a>' },
    })
    await expect(enrichWebsite('https://gulfvc.example/', { fetch: web.fetchImpl, lookup: publicLookup })).resolves.toEqual({
      email: 'deals@gulfvc.example',
      linkedin: 'https://linkedin.com/company/gulf-vc',
      description: null,
    })
  })

  it('refuses internal addresses, also behind a redirect', async () => {
    const web = fakeWeb({ 'https://evil.example/': { status: 302, location: 'http://127.0.0.1:20129/v1/models' } })
    const lookup = async (host: string) => (host === 'evil.example' ? ['93.184.216.34'] : ['127.0.0.1'])
    await expect(enrichWebsite('https://evil.example/', { fetch: web.fetchImpl, lookup })).rejects.toThrow('non-public')
    expect(web.fetched).toEqual(['https://evil.example/'])

    await expect(enrichWebsite('http://localhost:3100/', { fetch: web.fetchImpl, lookup })).rejects.toThrow('non-public')
    await expect(enrichWebsite('ftp://files.example/', { fetch: web.fetchImpl, lookup: publicLookup })).rejects.toThrow()
  })
})

describe('isSocialProfile', () => {
  it.each(['https://instagram.com/x', 'http://linktree.com/x', 'https://simplife.ae/company-details/x-1', 'https://www.facebook.com/x', 'https://wa.me/123', 'https://linktr.ee/x', 'https://m.facebook.com/x'])(
    'skips %s',
    (url) => expect(isSocialProfile(url)).toBe(true),
  )
  it.each(['https://gulfvc.example', 'not a url'])('keeps %s', (url) => expect(isSocialProfile(url)).toBe(url === 'not a url'))
})

describe('extractDescription', () => {
  it('prefers meta description, decodes entities and trims whitespace', () => {
    const html = `<head>
      <meta property="og:description" content="OG text">
      <meta content="Premium coconut charcoal &amp; briquettes&#8212;since 1998.
         Export to 30 countries." name="description">
    </head>`
    expect(extractDescription(html)).toBe('Premium coconut charcoal & briquettes—since 1998. Export to 30 countries.')
  })

  it('falls back to og:description and returns null when nothing is there', () => {
    expect(extractDescription("<meta property='og:description' content='Kopi susu kekinian di Jakarta'>")).toBe('Kopi susu kekinian di Jakarta')
    expect(extractDescription('<meta name="description" content="  ">')).toBeNull()
    expect(extractDescription('<p>no meta</p>')).toBeNull()
  })
})
