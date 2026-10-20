'use client'

import { useEffect, useState } from 'react'

type Status = {
  configured: boolean
  botUsername: string | null
  linked: boolean
  chatName: string | null
  linkCode: string | null
}

const buttonClass =
  'rounded-lg border border-slate-200 bg-paper px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50'

/** Pairs a Telegram chat with the bot so every AI/lead message is mirrored there. */
export function TelegramCard() {
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () =>
    fetch('/api/telegram')
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => {})

  useEffect(() => {
    load()
  }, [])

  // While a code is waiting to be sent to the bot, watch for the worker to pair the chat.
  const waiting = Boolean(status?.linkCode && !status.linked)
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [waiting])

  const act = async (action: 'link' | 'unlink') => {
    setBusy(true)
    try {
      const res = await fetch('/api/telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      if (res.ok) setStatus(await res.json())
    } finally {
      setBusy(false)
    }
  }

  if (!status) return <p className="text-xs text-slate-500">Memuat...</p>

  if (!status.configured) {
    return (
      <p className="rounded-xl border border-dashed border-slate-200 p-4 text-xs text-slate-500">
        Token bot Telegram belum dipasang di server. Tambahkan <code className="font-mono">TELEGRAM_BOT_TOKEN</code> di file
        .env.local server, lalu restart layanan web dan worker.
      </p>
    )
  }

  const bot = status.botUsername
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-4">
      {status.linked ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm">
            <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
            <span>
              Terhubung ke <b className="font-semibold">{status.chatName}</b>
              {bot && <span className="text-slate-500"> lewat @{bot}</span>}
            </span>
          </div>
          <button type="button" onClick={() => act('unlink')} disabled={busy} className={buttonClass}>
            Putuskan
          </button>
        </div>
      ) : status.linkCode ? (
        <div className="space-y-3 text-sm">
          <p className="text-slate-600">
            Kirim kode ini ke bot{bot ? ` @${bot}` : ''} di Telegram. Halaman ini otomatis berubah begitu terhubung.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-lg bg-slate-100 px-4 py-2 font-mono text-lg font-bold tracking-[0.3em] text-slate-800">
              {status.linkCode}
            </span>
            {bot && (
              <a
                href={`https://t.me/${bot}?start=${status.linkCode}`}
                target="_blank"
                rel="noreferrer"
                className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-amber-600"
              >
                Buka di Telegram
              </a>
            )}
          </div>
          <p className="text-[11px] text-slate-500">
            Tombol di atas membuka bot dan mengirim kodenya lewat Start. Atau ketik manual: <code className="font-mono">/start {status.linkCode}</code>
          </p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">Belum ada chat Telegram yang terhubung.</p>
          <button type="button" onClick={() => act('link')} disabled={busy} className={buttonClass}>
            Hubungkan Telegram
          </button>
        </div>
      )}
    </div>
  )
}
