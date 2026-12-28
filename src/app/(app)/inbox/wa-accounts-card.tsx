'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { pollWhileVisible } from '@/lib/poll'
import { useConfirm } from '@/components/confirm-dialog'
import type { ChatgercepView } from '@/lib/chatgercep/connection'
import type { ConnectionView } from '@/lib/sendwia/connection'
import type { WaAccountView } from '@/lib/wa-accounts/repo'

const SENDWIA_URL = 'https://app.sendwia.com'

const CONNECT_STEPS = [
  {
    title: 'Daftar atau masuk di SendWia',
    body: (
      <>
        Buka{' '}
        <a href={SENDWIA_URL} target="_blank" rel="noreferrer" className="font-semibold text-amber-700 underline">
          app.sendwia.com
        </a>
        .
      </>
    ),
  },
  { title: 'Hubungkan nomor Official (Meta)', body: 'Nomor Unofficial (scan QR) tidak dipakai aplikasi ini.' },
  { title: 'Buat API key', body: 'Buka Developer > API Keys, buat kunci Mode Live, lalu pilih semua device akun.' },
  { title: 'Tempel API key di kolom ini', body: 'Klik Hubungkan. Nomor Official-mu muncul otomatis di bawah.' },
]

const AI_ANSWERS_RULE = { title: 'Matikan bot SendWia di nomor ini', body: 'Yang membalas lead adalah AI di aplikasi ini. Kalau bot SendWia juga aktif, lead dibalas dua kali.' }

const RULES = [
  { title: 'Template dulu', body: 'Pesan pertama ke lead harus memakai template yang sudah disetujui Meta. Buat di SendWia, menu Templates.' },
  { title: 'Balasan bebas 24 jam', body: 'Setelah lead membalas, kamu dan AI bebas membalas selama 24 jam sejak pesan terakhirnya. Lewat dari itu, tunggu lead menulis lagi, kecuali balasannya lewat scan QR.' },
  { title: 'Penerima harus setuju dihubungi (opt-in)', body: 'Ini aturan Meta. Nomor yang sering diblokir atau dilaporkan penerima bisa dibatasi.' },
  AI_ANSWERS_RULE,
  { title: 'Batas awal 250 orang per hari', body: 'Verifikasi bisnis di Meta menaikkan batas ini.' },
]

const primaryClass = 'rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-50'
const secondaryClass = 'rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50'

function Steps({ items }: { items: { title: string; body: React.ReactNode }[] }) {
  return (
    <ol className="space-y-2.5">
      {items.map((step, i) => (
        <li key={step.title} className="flex gap-3">
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-amber-500 text-[10px] font-bold text-white">{i + 1}</span>
          <span className="text-xs leading-relaxed text-slate-600">
            <b className="text-slate-800">{step.title}.</b> {step.body}
          </span>
        </li>
      ))}
    </ol>
  )
}

const LINK_STEPS = [
  { title: 'Buka WhatsApp Business di HP nomor ini', body: 'Nomornya harus mode Coexistence di SendWia. Nomor WABA standar tidak punya aplikasi di HP, jadi tidak bisa di-scan.' },
  { title: 'Masuk ke Perangkat tertaut', body: 'Android: menu titik tiga. iPhone: Pengaturan.' },
  { title: 'Tautkan perangkat', body: 'Arahkan kamera ke QR ini. QR berlaku sekitar 3 menit.' },
]

/** Sends replies from the same number through a linked device, so Meta does not charge them. */
function ReplyLinkPanel({ account, busy, onAction }: { account: WaAccountView; busy: boolean; onAction: (action: 'connect' | 'logout') => void }) {
  const { status, qr, error } = account.link
  const on = status !== 'off'
  return (
    <div className="w-full space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${status === 'connected' ? 'bg-emerald-500' : on ? 'bg-amber-400' : 'bg-slate-300'}`} />
            Balasan lewat scan QR (hemat)
          </p>
          <p className="text-xs text-slate-500">
            {status === 'connected'
              ? 'Aktif. Balasan AI dan balasan manual keluar lewat perangkat tertaut, tanpa biaya per pesan. Kalau terputus, balasan otomatis pindah ke SendWia.'
              : status === 'qr'
                ? 'Scan QR di bawah dari HP nomor ini.'
                : status === 'connecting'
                  ? error
                    ? 'Belum tersambung.'
                    : 'Menyiapkan koneksi... Pastikan worker berjalan.'
                  : 'Mati. Balasan dikirim lewat SendWia: 1.000 per bulan gratis, selebihnya berbayar.'}
          </p>
          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>
        <button
          type="button"
          onClick={() => onAction(on ? 'logout' : 'connect')}
          disabled={busy}
          className={on ? secondaryClass : 'rounded-xl border border-amber-500 px-3 py-1.5 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-50'}
        >
          {status === 'connected' ? 'Putuskan' : on ? 'Batal' : 'Hubungkan'}
        </button>
      </div>
      {status === 'qr' && qr && (
        <div className="flex flex-wrap items-start gap-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt={`QR untuk menautkan ${account.name}`} width={200} height={200} className="rounded-xl border border-slate-200 bg-white p-2" />
          <div className="min-w-[14rem] flex-1">
            <Steps items={LINK_STEPS} />
          </div>
        </div>
      )}
    </div>
  )
}

function statusDot(a: WaAccountView): string {
  if (a.status !== 'connected') return 'bg-slate-300'
  return a.error ? 'bg-amber-400' : 'bg-emerald-500'
}

function statusText(a: WaAccountView, keySaved: boolean, byChatgercep: boolean): string {
  if (a.legacy) return 'Nomor lama dari scan QR, tidak dipakai lagi. Riwayat chat-nya tetap ada. Keluarkan juga perangkatnya di HP: WhatsApp > Perangkat tertaut.'
  if (a.status === 'connected') {
    const who = byChatgercep ? 'Template pembuka dikirim dari nomor ini, balasan lead dijawab ChatGercep.' : 'AI membalas chat dan template pembuka dikirim dari nomor ini.'
    return `Terhubung${a.label && a.phone ? ` sebagai ${a.phone}` : ''}. ${who}`
  }
  return keySaved ? 'Tidak terhubung. Periksa nomor ini di SendWia.' : 'Tidak dipakai sampai SendWia dihubungkan lagi.'
}

/** The SendWia connection and its official WhatsApp numbers. Numbers are added and removed at SendWia. Managed: the key is set on the server. */
export function WaAccountsCard({ managed }: { managed: boolean }) {
  const [connection, setConnection] = useState<ConnectionView | null>(null)
  const [accounts, setAccounts] = useState<WaAccountView[] | null>(null)
  // Our number whose leads ChatGercep answers: nothing is sent through SendWia there after the opener.
  const [chatgercepId, setChatgercepId] = useState<number | null>(null)
  // Admin only: once refused, a login does not ask again on every poll.
  const askChatgercep = useRef(true)
  const [busy, setBusy] = useState<number | 'connect' | 'refresh' | 'disconnect' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [apiKey, setApiKey] = useState('')
  // Connected already, but the form is open to put in another key.
  const [replacing, setReplacing] = useState(false)
  // The number being renamed, edited in place.
  const [editing, setEditing] = useState<{ id: number; value: string } | null>(null)
  const { dialog, confirm } = useConfirm()

  const load = useCallback(async () => {
    try {
      const [conn, list, cg] = await Promise.all([fetch('/api/whatsapp/connection'), fetch('/api/wa-accounts'), askChatgercep.current ? fetch('/api/chatgercep/connection') : null])
      if (conn.ok) setConnection(await conn.json())
      if (list.ok) setAccounts(await list.json())
      if (cg?.status === 403) askChatgercep.current = false
      if (cg?.ok) setChatgercepId(((await cg.json()) as ChatgercepView).accountId)
    } catch {
      // Offline for a moment: the next poll tries again.
    }
  }, [])

  // A QR changes every few seconds, so follow it closely while someone is scanning.
  const linking = Boolean(accounts?.some((a) => a.link.status === 'qr' || a.link.status === 'connecting'))
  useEffect(() => {
    load()
    const stopPolling = pollWhileVisible(load, linking ? 2000 : 8000)
    return () => stopPolling()
  }, [load, linking])

  async function call(what: NonNullable<typeof busy>, url: string, method: string, body?: unknown): Promise<boolean> {
    setBusy(what)
    setError(null)
    try {
      const res = await fetch(url, {
        method,
        ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) setError(data.error ?? 'Gagal, coba lagi.')
      await load()
      return res.ok
    } catch {
      setError('Koneksi terputus, coba lagi.')
      return false
    } finally {
      setBusy(null)
    }
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault()
    if (await call('connect', '/api/whatsapp/connection', 'PUT', { apiKey: apiKey.trim() })) {
      setApiKey('')
      setReplacing(false)
    }
  }

  async function disconnect() {
    const ok = await confirm({
      title: 'Putuskan SendWia?',
      message: 'API key dihapus dari aplikasi ini. Pesan pembuka dan balasan AI di WhatsApp berhenti sampai kamu menghubungkannya lagi. Nomor dan riwayat chat tetap ada.',
      confirmLabel: 'Putuskan',
      danger: true,
    })
    if (ok) await call('disconnect', '/api/whatsapp/connection', 'DELETE')
  }

  async function linkReplies(account: WaAccountView, action: 'connect' | 'logout') {
    if (action === 'connect') {
      const ok = await confirm({
        title: `Kirim balasan ${account.name} lewat scan QR?`,
        message:
          'Ini cara tidak resmi dan melanggar ketentuan WhatsApp. Kalau terdeteksi, nomor resmi ini bisa diblokir beserta template dan riwayatnya. Nomornya harus mode Coexistence. Pesan pembuka tetap lewat SendWia.',
        confirmLabel: 'Saya mengerti, lanjut',
        danger: true,
      })
      if (!ok) return
    } else if (account.link.status === 'connected') {
      const ok = await confirm({
        title: 'Putuskan perangkat tertaut?',
        message: 'Balasan kembali dikirim lewat SendWia. Untuk memakainya lagi, scan QR sekali lagi.',
        confirmLabel: 'Putuskan',
      })
      if (!ok) return
    }
    await call(account.id, `/api/wa-accounts/${account.id}/link`, 'POST', { action })
  }

  async function saveName(e: React.FormEvent) {
    e.preventDefault()
    if (!editing) return
    const { id, value } = editing
    if (await call(id, `/api/wa-accounts/${id}`, 'PATCH', { label: value.trim() || null })) setEditing(null)
  }

  async function remove(account: WaAccountView) {
    const ok = await confirm({
      title: `Hapus ${account.name}?`,
      message: account.legacy
        ? 'Riwayat chat-nya tetap ada. Kalau nomor ini nanti mau kamu hubungkan sebagai nomor Official di SendWia, biarkan saja supaya chat lamanya ikut tersambung.'
        : 'Riwayat chat-nya tetap ada. Nomor yang masih terdaftar di akun SendWia akan muncul lagi di sini.',
      confirmLabel: 'Hapus nomor',
      danger: true,
    })
    if (ok) await call(account.id, `/api/wa-accounts/${account.id}`, 'DELETE')
  }

  if (!connection || !accounts) return <section className="h-24 animate-pulse rounded-2xl bg-paper shadow-sm" />

  const current = accounts.filter((a) => !a.legacy)
  const connected = current.filter((a) => a.status === 'connected').length
  const showForm = !managed && (!connection.connected || replacing)

  return (
    <section className="space-y-4 rounded-2xl bg-paper p-5 shadow-sm">
      {dialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Koneksi SendWia</h2>
          <p className="text-sm text-slate-500">
            {connection.connected
              ? 'WhatsApp terhubung lewat nomor resmi (Official) Meta di SendWia.'
              : managed
                ? 'Belum terhubung. API key diatur di server dan disambungkan otomatis.'
                : 'Belum terhubung. WhatsApp AI memakai nomor resmi (Official) Meta lewat SendWia.'}
          </p>
        </div>
        {connection.connected && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => call('refresh', '/api/whatsapp/connection', 'POST')} disabled={busy !== null} className={secondaryClass}>
              {busy === 'refresh' ? 'Memuat...' : 'Muat ulang'}
            </button>
            {!managed && !replacing && (
              <button type="button" onClick={() => setReplacing(true)} disabled={busy !== null} className={secondaryClass}>
                Ganti API key
              </button>
            )}
            {!managed && (
              <button
                type="button"
                onClick={disconnect}
                disabled={busy !== null}
                className="rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
              >
                {busy === 'disconnect' ? 'Memutuskan...' : 'Putuskan'}
              </button>
            )}
          </div>
        )}
      </div>

      {connection.connected && (
        <div className="space-y-1 rounded-xl border border-slate-200 px-4 py-3 text-xs text-slate-600">
          <p>
            API key: {managed ? 'diatur di server' : <span className="font-mono text-slate-800">{connection.keyHint}</span>}
          </p>
          <p>
            Pesan masuk:{' '}
            {connection.webhook ? 'langsung diterima begitu lead menulis (webhook).' : 'dicek tiap beberapa detik selama worker berjalan.'}
          </p>
        </div>
      )}
      {connection.testMode && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">
          <b>Mode uji.</b> API key ini berawalan swk_test_, jadi pesan tidak benar-benar terkirim ke lead. Ganti dengan kunci Mode Live untuk mulai menghubungi lead.
        </p>
      )}
      {connection.error && <p className="text-sm break-words text-red-600">SendWia: {connection.error}</p>}

      {showForm && (
        <div className="space-y-4 rounded-xl border border-dashed border-slate-200 p-4">
          <Steps items={CONNECT_STEPS} />
          <form onSubmit={connect} className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="swk_live_..."
              aria-label="API key SendWia"
              className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-paper px-3.5 py-2 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
            />
            <button type="submit" disabled={busy !== null || !apiKey.trim()} className={primaryClass}>
              {busy === 'connect' ? 'Memeriksa...' : 'Hubungkan'}
            </button>
            {replacing && (
              <button
                type="button"
                onClick={() => {
                  setReplacing(false)
                  setApiKey('')
                  setError(null)
                }}
                className="px-2 py-2 text-sm text-slate-500 hover:text-slate-800"
              >
                Batal
              </button>
            )}
          </form>
          <p className="text-xs text-slate-500">
            Biayanya: paket langganan SendWia, ditambah biaya per pesan dari Meta. Cek harga terbarunya di SendWia. API key disimpan terenkripsi.
          </p>
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {(accounts.length > 0 || connection.connected) && (
        <div className="space-y-2">
          <div>
            <h3 className="text-sm font-semibold">Nomor WhatsApp</h3>
            <p className="text-xs text-slate-500">
              {connected > 0 && `${connected} dari ${current.length} nomor terhubung. Setiap chat dibalas dari nomor yang dipakai lead. `}
              {connection.connected && (
                <>
                  Tambah atau lepas nomor di{' '}
                  <a href={SENDWIA_URL} target="_blank" rel="noreferrer" className="font-semibold text-amber-700 underline">
                    app.sendwia.com
                  </a>
                  , lalu klik Muat ulang.
                </>
              )}
            </p>
          </div>
          {accounts.length > 0 && (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {accounts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                  <div className="min-w-0 space-y-0.5">
                    {editing?.id === a.id ? (
                      <form onSubmit={saveName} className="flex flex-wrap items-center gap-2">
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${statusDot(a)}`} />
                        <input
                          value={editing.value}
                          onChange={(e) => setEditing({ id: a.id, value: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key !== 'Escape') return
                            e.stopPropagation() // close the editor, not the panel
                            setEditing(null)
                          }}
                          placeholder={a.phone ?? 'Nama nomor'}
                          aria-label={`Nama untuk ${a.name}`}
                          maxLength={40}
                          autoFocus
                          className="w-44 rounded-lg border border-slate-200 bg-paper px-3 py-1.5 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
                        />
                        <button
                          type="submit"
                          disabled={busy !== null}
                          className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
                        >
                          Simpan
                        </button>
                        <button type="button" onClick={() => setEditing(null)} className="px-1.5 py-1.5 text-xs text-slate-500 hover:text-slate-800">
                          Batal
                        </button>
                      </form>
                    ) : (
                      <p className="flex items-center gap-2 text-sm font-semibold">
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${statusDot(a)}`} />
                        <span className="truncate">{a.name}</span>
                        {a.legacy && (
                          <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">Nomor lama</span>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditing({ id: a.id, value: a.label ?? '' })}
                          className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-normal text-amber-600 hover:bg-amber-50 hover:text-amber-700"
                        >
                          <svg aria-hidden viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                          </svg>
                          Ganti nama
                        </button>
                      </p>
                    )}
                    <p className="text-xs text-slate-500">{statusText(a, connection.connected || managed, a.id === chatgercepId)}</p>
                    {a.error && <p className="text-xs text-red-600">{a.error}</p>}
                  </div>
                  {a.status !== 'connected' && (
                    <button
                      type="button"
                      onClick={() => remove(a)}
                      disabled={busy !== null}
                      className="shrink-0 rounded-xl px-2 py-1.5 text-sm text-slate-400 hover:text-red-600 disabled:opacity-50"
                      aria-label={`Hapus ${a.name}`}
                    >
                      Hapus
                    </button>
                  )}
                  {/* Of no use where ChatGercep answers, but one that is on can still be switched off. */}
                  {!a.legacy && ((!managed && a.status === 'connected' && a.id !== chatgercepId) || a.link.status !== 'off') && (
                    <ReplyLinkPanel account={a} busy={busy !== null} onAction={(action) => linkReplies(a, action)} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Open by default until a number is connected. */}
      <details open={!managed && connected === 0} className="group rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-slate-700">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-semibold text-amber-900">
          <span>Aturan nomor resmi WhatsApp</span>
          <span className="text-amber-700 transition group-open:rotate-180">⌄</span>
        </summary>
        <div className="mt-3">
          <Steps items={chatgercepId === null ? RULES : RULES.filter((r) => r !== AI_ANSWERS_RULE)} />
        </div>
      </details>
    </section>
  )
}
