'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ChatgercepView } from '@/lib/chatgercep/connection'
import { pollWhileVisible } from '@/lib/poll'

const API = '/api/chatgercep/connection'

/** How ChatGercep is doing, which answers the leads of one number instead of the AI here. The key is set on the server; other logins see nothing. */
export function ChatgercepCard() {
  const [view, setView] = useState<ChatgercepView | null>(null)
  const [checking, setChecking] = useState(false)

  // False when the feature is not in use for this login.
  const load = useCallback(async (method: 'GET' | 'POST') => {
    try {
      const res = await fetch(API, { method })
      if (res.ok) setView(await res.json())
      return res.status !== 403
    } catch {
      // Offline for a moment: the next look tries again.
      return true
    }
  }, [])

  // Shows what is saved at once, asks ChatGercep whether the number is ready, then follows what the worker reports.
  useEffect(() => {
    let stopPolling: (() => void) | undefined
    let closed = false
    load('GET').then((allowed) => {
      if (!allowed || closed) return
      load('POST')
      stopPolling = pollWhileVisible(() => load('GET'), 15_000)
    })
    return () => {
      closed = true
      stopPolling?.()
    }
  }, [load])

  async function check() {
    setChecking(true)
    await load('POST')
    setChecking(false)
  }

  if (!view) return null

  const problem = view.error !== null || (view.connected && view.accountId === null)

  return (
    <section className="space-y-4 rounded-2xl bg-paper p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[15rem] flex-1">
          <h2 className="flex items-center gap-2 font-semibold">
            <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${problem ? 'bg-amber-400' : view.connected ? 'bg-emerald-500' : 'bg-slate-300'}`} />
            Balasan oleh ChatGercep
          </h2>
          <p className="text-sm text-slate-500">
            {view.connected
              ? 'Template pembuka tetap lewat SendWia. Balasan lead dijawab ChatGercep dari perangkat tertaut nomor ini, tanpa biaya SendWia.'
              : 'Belum terhubung. Kunci diatur di server dan disambungkan otomatis.'}
          </p>
        </div>
        {view.connected && (
          <button
            type="button"
            onClick={check}
            disabled={checking}
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"
          >
            {checking ? 'Mengecek...' : 'Cek ulang'}
          </button>
        )}
      </div>

      {view.connected && (
        <p className="rounded-xl border border-slate-200 px-4 py-3 text-xs break-words text-slate-600">
          Nomor: <b className="text-slate-800">+{view.wa}</b>
          {view.label && ` (${view.label})`}
        </p>
      )}
      {view.connected && view.accountId === null && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">
          <b>Belum dipakai.</b> Nomor ini tidak ada di antara nomor SendWia yang terhubung, jadi semua lead masih dijawab AI di aplikasi ini. Pakai kunci dari nomor yang sama.
        </p>
      )}
      {view.error && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs break-words text-amber-800">
          <b>Belum siap.</b> {view.error.replace(/\.?$/, '.')}
          {view.connected && ' Template pembuka dari nomor ini menunggu sampai ChatGercep siap menjawab.'}
        </p>
      )}
    </section>
  )
}
