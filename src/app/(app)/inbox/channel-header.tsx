'use client'

import { useCallback, useEffect, useState } from 'react'
import { pollWhileVisible } from '@/lib/poll'

export type ChannelPanel = 'account' | 'start'

type Summary = { connected: boolean; account: string; badge: string; pending: number; sentLast24h: number; failed: number }

const COPY = {
  whatsapp: { title: 'WhatsApp AI', start: 'Mulai chat AI', item: 'pesan' },
  email: { title: 'Email AI', start: 'Mulai email AI', item: 'email' },
} as const

async function loadSummary(channel: 'whatsapp' | 'email'): Promise<Summary | null> {
  if (channel === 'email') {
    const res = await fetch('/api/email/status')
    if (!res.ok) return null
    const s = (await res.json()) as { configured: boolean; from: string | null; pending: number; sentLast24h: number; failed: number }
    return {
      connected: s.configured,
      account: s.configured ? `Terhubung sebagai ${s.from ?? 'email'}` : 'Email belum terhubung',
      badge: s.configured ? 'Terhubung' : 'Belum terhubung',
      ...s,
    }
  }
  const [accounts, queue] = await Promise.all([fetch('/api/wa-accounts'), fetch('/api/outreach/status')])
  if (!accounts.ok || !queue.ok) return null
  // Old QR numbers never send again, so they do not count.
  const list = ((await accounts.json()) as { status: string; legacy: boolean }[]).filter((a) => !a.legacy)
  const q = (await queue.json()) as { pending: number; sentLast24h: number; failed: number }
  const connected = list.filter((a) => a.status === 'connected').length
  return {
    connected: connected > 0,
    account: connected > 0 ? `${connected} dari ${list.length} nomor terhubung` : 'Belum ada nomor terhubung',
    badge: connected > 0 ? `${connected} terhubung` : 'Belum terhubung',
    ...q,
  }
}

/** Top of the WhatsApp AI and Email AI pages: account state, queue at a glance, and the two panels (left out without onOpen). */
export function ChannelHeader({ channel, onOpen }: { channel: 'whatsapp' | 'email'; onOpen?: (panel: ChannelPanel) => void }) {
  const copy = COPY[channel]
  const [summary, setSummary] = useState<Summary | null>(null)

  const refresh = useCallback(() => {
    loadSummary(channel)
      .then((s) => s && setSummary(s))
      .catch(() => {})
  }, [channel])

  useEffect(() => {
    refresh()
    const stopPolling = pollWhileVisible(refresh, 10_000)
    return () => stopPolling()
  }, [refresh])

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-paper px-5 py-4 shadow-sm">
      <div>
        <h1 className="text-xl font-bold">{copy.title}</h1>
        <p className="text-xs text-slate-500">
          {summary ? (
            <>
              <b className="text-slate-800">{summary.pending}</b> menunggu dikirim · <b className="text-slate-800">{summary.sentLast24h}</b>{' '}
              {copy.item} pembuka terkirim 24 jam
              {summary.failed > 0 && (
                <span className="text-red-600 font-medium">
                  {' '}· {summary.failed} gagal
                </span>
              )}
            </>
          ) : (
            'Memuat...'
          )}
        </p>
      </div>
      {onOpen && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpen('account')}
            title={summary?.account}
            className="flex items-center gap-2 rounded-xl border border-slate-300 bg-paper px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:border-amber-400 hover:bg-amber-50"
          >
            <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4 text-slate-500" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
            </svg>
            {channel === 'email' ? 'Kelola email' : 'Kelola nomor'}
            {summary && (
              <span
                className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  summary.connected ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${summary.connected ? 'bg-emerald-500' : 'bg-red-500'}`} aria-hidden />
                {summary.badge}
              </span>
            )}
            <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4 text-slate-400" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => onOpen('start')}
            className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-amber-600"
          >
            + {copy.start}
          </button>
        </div>
      )}
    </section>
  )
}
