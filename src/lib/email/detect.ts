import { promises as dns } from 'node:dns'

export type HostPort = { host: string; port: number }

export type ServerCandidates = {
  /** Mail provider recognised from the domain or its MX records, if any. */
  provider: string | null
  /** Shown when logging in fails, e.g. that Gmail needs an app password. */
  hint: string | null
  smtp: HostPort[]
  imap: HostPort[]
}

type Provider = {
  name: string
  domains?: string[]
  mx?: RegExp
  smtp: HostPort
  imap: HostPort
  hint?: string
}

const APP_PASSWORD_HINT = (name: string, where: string) =>
  `${name} menolak password biasa untuk aplikasi. Aktifkan verifikasi 2 langkah, buat App Password di ${where}, lalu pakai App Password itu di sini.`

const PROVIDERS: Provider[] = [
  {
    name: 'Gmail',
    domains: ['gmail.com', 'googlemail.com'],
    mx: /(^|\.)(google|googlemail)\.com$/i,
    smtp: { host: 'smtp.gmail.com', port: 465 },
    imap: { host: 'imap.gmail.com', port: 993 },
    hint: APP_PASSWORD_HINT('Gmail', 'myaccount.google.com/apppasswords'),
  },
  {
    name: 'Outlook',
    domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'outlook.co.id'],
    mx: /\.(outlook|protection\.outlook)\.com$/i,
    smtp: { host: 'smtp.office365.com', port: 587 },
    imap: { host: 'outlook.office365.com', port: 993 },
  },
  {
    name: 'Yahoo',
    domains: ['yahoo.com', 'yahoo.co.id', 'ymail.com'],
    mx: /yahoodns\.net$/i,
    smtp: { host: 'smtp.mail.yahoo.com', port: 465 },
    imap: { host: 'imap.mail.yahoo.com', port: 993 },
    hint: APP_PASSWORD_HINT('Yahoo', 'pengaturan keamanan akun Yahoo'),
  },
  {
    name: 'iCloud',
    domains: ['icloud.com', 'me.com', 'mac.com'],
    mx: /icloud\.com$/i,
    smtp: { host: 'smtp.mail.me.com', port: 587 },
    imap: { host: 'imap.mail.me.com', port: 993 },
    hint: APP_PASSWORD_HINT('iCloud', 'appleid.apple.com'),
  },
  {
    name: 'Zoho',
    domains: ['zoho.com', 'zohomail.com'],
    mx: /\.zoho\.(com|eu|in)$/i,
    smtp: { host: 'smtp.zoho.com', port: 465 },
    imap: { host: 'imap.zoho.com', port: 993 },
  },
  {
    name: 'Hostinger',
    mx: /\.hostinger\.(com|io)$/i,
    smtp: { host: 'smtp.hostinger.com', port: 465 },
    imap: { host: 'imap.hostinger.com', port: 993 },
  },
  {
    name: 'Titan',
    mx: /\.titan\.email$/i,
    smtp: { host: 'smtp.titan.email', port: 465 },
    imap: { host: 'imap.titan.email', port: 993 },
  },
]

export type MxLookup = (domain: string) => Promise<{ exchange: string; priority: number }[]>

export function domainOf(address: string): string {
  return address.trim().toLowerCase().split('@')[1] ?? ''
}

/**
 * Servers to try for an address: a known provider by domain or MX record first, then the
 * usual names for self-hosted mail (smtp./imap./mail. on the domain, as on cPanel hosts).
 */
export async function guessServers(address: string, lookupMx: MxLookup = dns.resolveMx): Promise<ServerCandidates> {
  const domain = domainOf(address)
  let provider = PROVIDERS.find((p) => p.domains?.includes(domain))
  if (!provider) {
    const records = await lookupMx(domain).catch(() => [])
    const hosts = records.sort((a, b) => a.priority - b.priority).map((r) => r.exchange.replace(/\.$/, ''))
    provider = PROVIDERS.find((p) => p.mx && hosts.some((h) => p.mx!.test(h)))
  }
  const generic = {
    smtp: [
      { host: `smtp.${domain}`, port: 465 },
      { host: `mail.${domain}`, port: 465 },
      { host: `smtp.${domain}`, port: 587 },
      { host: `mail.${domain}`, port: 587 },
    ],
    imap: [
      { host: `imap.${domain}`, port: 993 },
      { host: `mail.${domain}`, port: 993 },
    ],
  }
  if (!provider) return { provider: null, hint: null, ...generic }
  return { provider: provider.name, hint: provider.hint ?? null, smtp: [provider.smtp], imap: [provider.imap] }
}
