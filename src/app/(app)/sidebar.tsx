'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState, type ComponentType, type SVGProps } from 'react'
import {
  BookIcon,
  ChatIcon,
  CloseIcon,
  DashboardIcon,
  LogoutIcon,
  MapPinIcon,
  MenuIcon,
  MoonIcon,
  SearchIcon,
  MailIcon,
  SettingsIcon,
  SunIcon,
  UsersIcon,
} from '@/components/icons'
import { AiMasterSwitch } from './ai-master-switch'

type NavItem = { href: string; label: string; icon: ComponentType<SVGProps<SVGSVGElement>> }

const NAV: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: DashboardIcon },
  { href: '/search', label: 'Cari Lead', icon: SearchIcon },
  { href: '/leads', label: 'Lead Tersimpan', icon: UsersIcon },
  { href: '/inbox', label: 'WhatsApp AI', icon: ChatIcon },
  { href: '/email', label: 'Email AI', icon: MailIcon },
  { href: '/settings', label: 'Pengaturan', icon: SettingsIcon },
]

type Theme = 'light' | 'dark'

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme
  try {
    localStorage.setItem('leadmap-theme', theme)
  } catch {
    // Storage can be blocked (private mode); the theme still applies for this visit.
  }
}

function Brand() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2 text-base font-bold tracking-tight text-white">
      <div className="flex flex-col">
        <span className="leading-tight">Bot Pencari Buyer</span>
        <span className="text-[10px] font-normal text-stone-400">bot24jam.com</span>
      </div>
    </Link>
  )
}

export function Sidebar({ username }: { username: string }) {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [theme, setTheme] = useState<Theme>('light')

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')
  }, [])

  useEffect(() => setOpen(false), [pathname])

  function chooseTheme(next: Theme) {
    setTheme(next)
    applyTheme(next)
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' })
    window.location.assign('/login')
  }

  const isActive = (href: string) => pathname.startsWith(href)

  return (
    <>
      <div className="sticky top-0 z-30 flex items-center justify-between bg-sidebar px-4 py-3 md:hidden">
        <Brand />
        <button onClick={() => setOpen(true)} aria-label="Buka menu" className="rounded-lg p-2 text-stone-200 hover:bg-white/10">
          <MenuIcon />
        </button>
      </div>

      {open && <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={() => setOpen(false)} />}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col overflow-y-auto bg-sidebar px-4 py-6 text-stone-300 transition-transform md:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-2">
          <Brand />
          <button onClick={() => setOpen(false)} aria-label="Tutup menu" className="rounded-lg p-1.5 hover:bg-white/10 md:hidden">
            <CloseIcon />
          </button>
        </div>

        <nav className="mt-10 mb-6 flex flex-1 flex-col gap-1.5">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = isActive(href)
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                  active ? 'bg-amber-500 text-white shadow-sm' : 'hover:bg-white/5 hover:text-white'
                }`}
              >
                <Icon />
                {label}
              </Link>
            )
          })}
          <Link
            href="/panduan"
            className="mt-3 flex items-center gap-3 rounded-xl border border-white/10 px-3.5 py-2.5 text-sm font-medium transition-colors hover:bg-white/5 hover:text-white"
          >
            <BookIcon />
            Panduan
          </Link>
        </nav>

        <div className="space-y-3">
          <AiMasterSwitch />
          <div className="flex items-center gap-3 rounded-xl border border-white/10 px-3 py-2.5">
            <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-full bg-amber-500 text-sm font-bold text-white uppercase">
              {username.slice(0, 1)}
              <span className="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-sidebar bg-emerald-500" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-white">{username}</div>
              <div className="text-xs text-amber-400">Aktif</div>
            </div>
            <button onClick={logout} title="Keluar" aria-label="Keluar" className="rounded-lg p-1.5 text-stone-400 hover:bg-white/10 hover:text-white">
              <LogoutIcon />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/5 p-1" role="group" aria-label="Tema">
            {(['light', 'dark'] as const).map((value) => (
              <button
                key={value}
                onClick={() => chooseTheme(value)}
                aria-pressed={theme === value}
                className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium transition-colors ${
                  theme === value ? 'bg-amber-500 text-white' : 'text-stone-400 hover:text-white'
                }`}
              >
                {value === 'light' ? <SunIcon width={15} height={15} /> : <MoonIcon width={15} height={15} />}
                {value === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
        </div>
      </aside>
    </>
  )
}
