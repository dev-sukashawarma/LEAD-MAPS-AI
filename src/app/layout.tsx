import type { Metadata } from 'next'
import { Plus_Jakarta_Sans } from 'next/font/google'
import Script from 'next/script'
import './globals.css'

export const metadata: Metadata = {
  title: 'Bot Pencari Buyer — bot24jam.com',
  icons: {
    icon: '/image/logo.jpg',
    apple: '/image/logo.jpg',
  },
}

const jakarta = Plus_Jakarta_Sans({ subsets: ['latin'], variable: '--font-jakarta' })

// Runs before paint so a saved dark theme does not flash light first.
const THEME_SCRIPT = `try{var t=localStorage.getItem('leadmap-theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t}catch(e){}`

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" data-theme="light" className={jakarta.variable} suppressHydrationWarning>
      <body className="min-h-screen font-sans antialiased">
        <Script id="theme" strategy="beforeInteractive">
          {THEME_SCRIPT}
        </Script>
        {children}
      </body>
    </html>
  )
}
