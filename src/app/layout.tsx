import type { Metadata } from 'next'
import Link from 'next/link'
import './globals.css'

export const metadata: Metadata = { title: 'LeadMap-AI' }

const NAV = [
  { href: '/search', label: 'Cari Lead' },
  { href: '/leads', label: 'Lead Tersimpan' },
]

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body className="min-h-screen text-slate-800">
        <header className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-4 text-slate-100">
          <span className="font-semibold">LeadMap-AI</span>
          <nav className="flex gap-4 text-sm">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="hover:text-amber-400">
                {item.label}
              </Link>
            ))}
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-4 pb-12">{children}</main>
      </body>
    </html>
  )
}
