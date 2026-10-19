import type { Metadata } from 'next'
import Link from 'next/link'
import { PauseBanner } from './pause-banner'
import './globals.css'

export const metadata: Metadata = { title: 'LeadMap-AI' }

const NAV = [
  { href: '/search', label: 'Cari Lead' },
  { href: '/leads', label: 'Lead Tersimpan' },
  { href: '/campaigns', label: 'Kampanye' },
  { href: '/inbox', label: 'Inbox' },
  { href: '/settings', label: 'Pengaturan' },
]

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body className="min-h-screen text-slate-800">
        <header className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-4 text-slate-100">
          <span className="font-semibold text-lg tracking-tight">LeadMap-AI</span>
          <nav className="flex gap-5 text-sm font-medium">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="hover:text-amber-400 transition-colors">
                {item.label}
              </Link>
            ))}
          </nav>
        </header>
        <PauseBanner />
        <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
      </body>
    </html>
  )
}