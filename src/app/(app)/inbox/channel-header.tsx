'use client'

import { useCallback, useEffect, useState } from 'react'

export type ChannelPanel = 'account' | 'start'

type Summary = { connected: boolean; account: string; pending: number; sentLast24h: number; failed: number }

const COPY = {
  whatsapp: { title: 'WhatsApp AI', start: 'Mulai chat AI', item: 'pesan' },
  email: { title: 'Email AI', start: 'Mulai email AI', item: 'email' },
} as const

async function loadSummary(channel: 'whatsapp' | 'email'): Promise<Summary | null> {
  if (channel === 'email') {
    const res = await fetch('/api/email/status')
    if (!res.ok) return null
    const s = (await res.json()) as { configured: boolean; from: string | null; pending: number; sentLast24h: number; failed: number }
    return { connected: s.configured, account: s.configured ? (s.from ?? 'Email terhubung') : 'Email belum terhubung', ...s }
  }
  const [accounts, queue] = await Promise.all([fetch('/api/wa-accounts'), fetch('/api/outreach/status')])
  if (!accounts.ok || !queue.ok) return null
  const list = (await accounts.json()) as { status: string }[]
  const q = (await queue.json()) as { pending: number; sentLast24h: number; failed: number }
  const connected = list.filter((a) => a.status === 'connected').length
  return {
    connected: connected > 0,
    account: connected > 0 ? `${connected} nomor terhubung` : 'Belum ada nomor terhubung',
    ...q,
  }
}

/** Top of the WhatsApp AI and Email AI pages: account state, queue at a glance, and the two panels. */
export function ChannelHeader({ channel, onOpen }: { channel: 'whatsapp' | 'email'; onOpen: (panel: ChannelPanel) => void }) {
  const copy = COPY[channel]
  const [summary, setSummary] = useState<Summary | null>(null)

  const refresh = useCallback(() => {
    loadSummary(channel)
      .then((s) => s && setSummary(s))
      .catch(() => {})
  }, [channel])

  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, 10_000)
    return () => clearInterval(timer)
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
              {summary.failed > 0 && <span className="text-red-600"> · {summary.failed} gagal</span>}
            </>
          ) : (
            'Memuat...'
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onOpen('account')}
          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium ${
            summary && !summary.connected ? 'border-red-300 text-red-700 hover:bg-red-50' : 'border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <span className={`h-2.5 w-2.5 rounded-full ${summary?.connected ? 'bg-emerald-500' : 'bg-red-500'}`} aria-hidden />
          {summary?.account ?? (channel === 'email' ? 'Akun email' : 'Nomor WhatsApp')}
        </button>
        <button
          type="button"
          onClick={() => onOpen('start')}
          className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-amber-600"
        >
          + {copy.start}
        </button>
      </div>
    </section>
  )
}
