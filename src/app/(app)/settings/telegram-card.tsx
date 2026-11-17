'use client'

import { useEffect, useState } from 'react'
import { pollWhileVisible } from '@/lib/poll'
import { useConfirm } from '@/components/confirm-dialog'
import { Select } from '@/components/select'

type Recipient = { id: number; name: string; scope: 'all' | 'alerts' }

type Status = {
  configured: boolean
  botUsername: string | null
  linkCode: string | null
  recipients: Recipient[]
}

const buttonClass =
  'rounded-lg border border-slate-200 bg-paper px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50'

const SCOPES = [
  { value: 'all', label: 'Semua pesan' },
  { value: 'alerts', label: 'Hanya perlu dibalas' },
]

/** Telegram chats (owner, team members or a group) that get notifications from the bot. */
export function TelegramCard() {
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  // Shown when the browser does not allow copying, so the link can be selected by hand.
  const [showLink, setShowLink] = useState(false)
  const { dialog, confirm } = useConfirm()

  const load = () =>
    fetch('/api/telegram')
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => {})

  useEffect(() => {
    load()
  }, [])

  // While an invite is open, watch for the worker to add the new recipient.
  const waiting = Boolean(status?.linkCode)
  useEffect(() => {
    if (!waiting) return
    const stopPolling = pollWhileVisible(load, 3000)
    return () => stopPolling()
  }, [waiting])

  const act = async (body: Record<string, unknown>) => {
    setBusy(true)
    try {
      const res = await fetch('/api/telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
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
        Token bot Telegram belum dipasang di server. Tambahkan <code className="font-mono">TELEGRAM_BOT_TOKEN</code> di environment
        server, lalu deploy ulang.
      </p>
    )
  }

  const bot = status.botUsername
  const invite = bot && status.linkCode ? `https://t.me/${bot}?start=${status.linkCode}` : null

  async function copyInvite() {
    if (!invite) return
    try {
      await navigator.clipboard.writeText(invite)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setShowLink(true)
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-4">
      {dialog}
      {status.recipients.length > 0 ? (
        <ul className="divide-y divide-slate-100">
          {status.recipients.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0">
              <span className="flex min-w-0 items-center gap-2 text-sm">
                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-hidden />
                <b className="truncate font-semibold">{r.name}</b>
              </span>
              <span className="flex items-center gap-2">
                <span className="w-48">
                  <Select
                    ariaLabel={`Notifikasi untuk ${r.name}`}
                    value={r.scope}
                    disabled={busy}
                    onChange={(scope) => act({ action: 'scope', id: r.id, scope })}
                    options={SCOPES}
                  />
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await confirm({
                      title: `Hapus ${r.name}?`,
                      message: 'Bot berhenti mengirim notifikasi ke chat ini. Bisa diundang lagi kapan saja.',
                      confirmLabel: 'Hapus penerima',
                      danger: true,
                    })
                    if (ok) act({ action: 'remove', id: r.id })
                  }}
                  disabled={busy}
                  className="rounded-lg px-2 py-2 text-sm text-slate-400 hover:text-red-600 disabled:opacity-50"
                >
                  Hapus
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-600">Belum ada penerima Telegram.</p>
      )}

      {status.linkCode ? (
        <div className="space-y-3 rounded-lg bg-slate-50 p-3 text-sm">
          <p className="text-slate-600">
            Kirim link undangan ini ke anggota tim. Mereka cukup membukanya lalu menekan <b>Start</b> di bot
            {bot ? ` @${bot}` : ''}. Satu link untuk satu orang; buat link baru untuk orang berikutnya.
          </p>
          {invite && (
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={invite}
                target="_blank"
                rel="noreferrer"
                className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-amber-600"
              >
                Buka di Telegram
              </a>
              <button type="button" onClick={copyInvite} className={buttonClass}>
                {copied ? 'Tersalin' : 'Salin link undangan'}
              </button>
              <button type="button" onClick={() => act({ action: 'cancel' })} disabled={busy} className="px-2 py-2 text-sm text-slate-500 hover:text-slate-800">
                Batal
              </button>
            </div>
          )}
          {showLink && invite && (
            <input
              readOnly
              value={invite}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Link undangan"
              className="w-full rounded-lg border border-slate-200 bg-paper px-3 py-2 font-mono text-xs"
            />
          )}
          <p className="text-[11px] text-slate-500">
            Atau kirim manual ke bot: <code className="font-mono">/start {status.linkCode}</code>. Untuk grup, masukkan bot ke grup lalu
            kirim <code className="font-mono">/start {status.linkCode}</code> di grup itu.
          </p>
        </div>
      ) : (
        <button type="button" onClick={() => act({ action: 'link' })} disabled={busy} className={buttonClass}>
          + Tambah penerima
        </button>
      )}
    </div>
  )
}
