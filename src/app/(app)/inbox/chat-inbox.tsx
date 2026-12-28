'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { uploadImage } from '@/lib/image-client'
import { pollWhileVisible } from '@/lib/poll'

export type Channel = 'whatsapp' | 'email'

type ConversationListItem = {
  id: number
  leadId: number
  leadName: string
  /** WhatsApp list: phone number. */
  leadPhone?: string | null
  /** Email list: email address. */
  leadContact?: string | null
  mode: 'ai' | 'human'
  /** WhatsApp: 'chatgercep' when ChatGercep answers this lead instead of the AI here. */
  handledBy?: 'chatgercep' | null
  needsHuman: boolean
  intent: string | null
  optedOut: boolean
  lastMessage: string | null
  needsReply: boolean
  /** WhatsApp list: waited for a person until the 24 hours were over. */
  missed?: boolean
  updatedAt: string
  /** WhatsApp list: which of our numbers, when more than one is linked. */
  waAccountName?: string | null
}

type Message = {
  id: number
  direction: 'in' | 'out'
  author: 'lead' | 'ai' | 'human' | 'template' | 'chatgercep'
  body: string
  mediaUrl?: string | null
  subject?: string | null
  autoReply?: boolean
  status: string | null
  createdAt: string
}

type ConversationDetail = {
  conversation: {
    id: number
    leadId: number
    mode: 'ai' | 'human'
    handledBy?: 'chatgercep' | null
    needsHuman: boolean
    aiReplyCount: number
    lastInboundAt: string | null
    subject?: string
  }
  lead: {
    name: string
    phoneE164: string | null
    contact?: string | null
    city: string | null
    category: string | null
    status: string
  }
  messages: Message[]
  canReply: boolean
  needsReply: boolean
}

const INTENT_LABELS: Record<string, string> = {
  interested: 'Tertarik',
  not_interested: 'Tidak tertarik',
  question: 'Bertanya',
  opt_out: 'Minta berhenti',
}

const COPY = {
  whatsapp: {
    api: '/api/conversations',
    title: 'Percakapan WhatsApp',
    empty: 'Klik + Mulai chat AI di atas, pilih lead dan template pembuka, lalu tulis arahan untuk balasan AI. Percakapan muncul di sini begitu pesan pembuka terkirim.',
    emptyNote: 'Chat pribadi di WhatsApp-mu tidak ditampilkan dan tidak dibalas AI.',
    item: 'chat',
    automatic: 'AI tidak membalas pesan terakhir karena terlihat seperti pesan otomatis atau menu. Balas sendiri bila perlu (misalnya pilih Customer Service); AI tetap membalas pesan berikutnya yang diketik orangnya.',
    deleteNote: 'Riwayat pesan dihapus dari web, tidak dari WhatsApp. Lead tetap tersimpan dan tidak akan dihubungi AI lagi.',
    replyPlaceholder: 'Ketik balasan, langsung terkirim ke lead...',
  },
  email: {
    api: '/api/email/threads',
    title: 'Percakapan Email',
    empty: 'Klik + Mulai email AI di atas, pilih lead, lalu tulis arahan untuk AI. Email muncul di sini begitu email pembuka terkirim.',
    emptyNote: 'Email lain di kotak masuk yang bukan dari lead tidak ditampilkan dan tidak dibalas AI.',
    item: 'email',
    automatic: 'AI tidak membalas email terakhir karena terlihat seperti balasan otomatis (misalnya sedang cuti). Balas sendiri bila perlu; AI tetap membalas email berikutnya yang ditulis orangnya.',
    deleteNote: 'Riwayat email dihapus dari web, tidak dari kotak masuk email. Lead tetap tersimpan dan tidak akan diemail AI lagi.',
    replyPlaceholder: 'Tulis balasan email manual...',
  },
} as const

/** Delivery of our own WhatsApp messages, shown next to the time. */
const STATUS_LABELS: Record<string, string> = { sent: 'Terkirim', delivered: 'Sampai', read: 'Dibaca' }

function statusLabel(m: Message, channel: Channel): string | null {
  if (m.status === 'pending') return 'Mengirim...'
  if (m.status === 'failed') return 'Gagal terkirim'
  if (m.status === 'sending') return 'Mengirim...'
  if (m.status === 'unknown') return 'Mungkin terkirim, cek di HP'
  return channel === 'whatsapp' && m.direction === 'out' && m.status ? (STATUS_LABELS[m.status] ?? null) : null
}

/** Why there is no reply box in this chat. */
function cannotReplyReason(d: ConversationDetail, channel: Channel): string {
  if (channel === 'email') return 'Lead ini minta berhenti atau tidak punya alamat email.'
  if (d.lead.status !== 'active') return 'Lead ini minta berhenti, jadi tidak bisa dikirimi pesan lagi.'
  return d.conversation.lastInboundAt
    ? 'Sudah lewat 24 jam sejak pesan terakhir lead. Sesuai aturan Meta, kamu baru bisa membalas lagi setelah lead menulis.'
    : 'Lead belum membalas. Sesuai aturan Meta, balasan baru bisa dikirim setelah lead menulis, lalu bebas selama 24 jam.'
}

/** Why the lead's last message is waiting for a person, shown in the chat banner. */
function waitingReason(d: ConversationDetail, channel: Channel): string {
  if (d.conversation.mode === 'human') return `Kamu sedang mengambil alih ${COPY[channel].item} ini dan lead menunggu balasanmu.`
  if (d.conversation.handledBy === 'chatgercep') {
    return 'ChatGercep belum menjawab pesan terakhir lead. Cek nomornya di ChatGercep, atau balas lewat kotak di bawah atau dari HP; pesan lead berikutnya tetap dijawab ChatGercep.'
  }
  if (d.conversation.needsHuman) {
    return channel === 'whatsapp'
      ? 'AI menunggu kamu di chat ini. Balas lewat kotak di bawah, dari HP, atau dari dashboard SendWia; setelah kamu membalas, AI melanjutkan pesan berikutnya dari lead.'
      : 'AI menunggu kamu di email ini. Balas lewat kotak di bawah; setelah kamu membalas, AI melanjutkan email berikutnya dari lead.'
  }
  return COPY[channel].automatic
}

/** A photo in the chat. SendWia keeps photos from leads for 30 days, so an old one may no longer load. */
function ChatPhoto({ url, fromLead, onOpen }: { url: string; fromLead: boolean; onOpen: () => void }) {
  const [broken, setBroken] = useState(false)
  if (broken) {
    return (
      <p className={`mb-1 text-xs italic ${fromLead ? 'text-slate-400' : 'text-emerald-100'}`}>
        {fromLead ? 'Foto tidak bisa dimuat lagi (foto dari lead disimpan 30 hari).' : 'Foto tidak bisa dimuat.'}
      </p>
    )
  }
  return (
    <div className="mb-2 max-w-sm overflow-hidden rounded-xl bg-black/5">
      <img
        src={url}
        alt="Foto"
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="max-h-60 w-full cursor-pointer rounded-xl object-contain transition hover:opacity-90"
        onClick={onOpen}
      />
    </div>
  )
}

/** Conversation list and thread, shared by WhatsApp AI and Email AI. */
/** canStart: this login may start new chats; without it the empty list gives no instructions for that. */
export function ChatInbox({ channel, canStart = true }: { channel: Channel; canStart?: boolean }) {
  const copy = COPY[channel]
  const [conversations, setConversations] = useState<ConversationListItem[]>([])
  const [filter, setFilter] = useState<'all' | 'interested' | 'needs_human'>('all')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<ConversationDetail | null>(null)
  const [replyText, setReplyText] = useState('')
  const [replyImage, setReplyImage] = useState<{ file: File; preview: string } | null>(null)
  const [lightboxImage, setLightboxImage] = useState<string | null>(null)
  const replyFileRef = useRef<HTMLInputElement>(null)
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  // What went wrong with "Ambil Alih" or with pausing ChatGercep; belongs to the open chat.
  const [notice, setNotice] = useState<string | null>(null)
  const [switching, setSwitching] = useState(false)

  const loadList = () => {
    fetch(copy.api)
      .then((r) => r.json())
      .then((data) => {
        setConversations(data || [])
        if (data && data.length > 0) setSelectedId((current) => current ?? data[0].id)
      })
      .catch(() => {})
  }

  const loadDetail = (id: number) => {
    fetch(`${copy.api}/${id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data && setDetail(data))
      .catch(() => {})
  }

  useEffect(() => {
    loadList()
    const stopPolling = pollWhileVisible(loadList, 5000)
    return () => stopPolling()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel])

  // Keep the open chat live: lead replies, AI answers and send status show up on their own.
  useEffect(() => {
    if (!selectedId) return
    loadDetail(selectedId)
    const stopPolling = pollWhileVisible(() => loadDetail(selectedId), 5000)
    return () => stopPolling()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  const filtered = conversations.filter((c) => {
    if (filter === 'interested') return c.intent === 'interested'
    if (filter === 'needs_human') return c.needsReply
    return true
  })
  const waitingCount = conversations.filter((c) => c.needsReply).length

  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  useEffect(() => {
    setConfirmDelete(false)
    setNotice(null)
  }, [selectedId])

  const deleteChat = async () => {
    if (!detail) return
    setDeleting(true)
    try {
      const res = await fetch(`${copy.api}/${detail.conversation.id}`, { method: 'DELETE' })
      if (res.ok) {
        setSelectedId(null)
        setDetail(null)
        loadList()
      }
    } finally {
      setDeleting(false)
      setConfirmDelete(false)
    }
  }

  const toggleMode = async () => {
    if (!detail) return
    const nextMode = detail.conversation.mode === 'ai' ? 'human' : 'ai'
    setNotice(null)
    setSwitching(true)
    try {
      const res = await fetch(`${copy.api}/${detail.conversation.id}/mode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: nextMode }),
      })
      if (!res.ok) setNotice(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Gagal mengubah mode chat, coba lagi.')
    } catch {
      setNotice('Koneksi terputus, coba lagi.')
    } finally {
      setSwitching(false)
    }
    loadDetail(detail.conversation.id)
    loadList()
  }

  const sendReply = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedId || (!replyText.trim() && !replyImage)) return
    setSending(true)
    setMessage(null)
    try {
      let mediaUrl: string | undefined = undefined
      if (replyImage) {
        try {
          mediaUrl = await uploadImage(replyImage.file)
        } catch (err) {
          setMessage(err instanceof Error ? err.message : 'Gagal mengupload foto')
          return
        }
      }

      const res = await fetch(`${copy.api}/${selectedId}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: replyText.trim(), mediaUrl }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setMessage(data.error || 'Gagal mengirim balasan')
        return
      }
      setReplyText('')
      setReplyImage(null)
      setNotice(data.warning ?? null)
      loadDetail(selectedId)
      loadList()
    } catch {
      setMessage('Koneksi terputus. Cek chat ini dulu sebelum mengirim ulang, pesannya mungkin sudah terkirim.')
    } finally {
      setSending(false)
    }
  }

  const contact = detail ? (detail.lead.contact ?? detail.lead.phoneE164) : null

  return (
    <div className="flex h-[calc(100dvh-10rem)] min-h-[560px] overflow-hidden rounded-2xl border border-slate-200 bg-paper shadow-sm">
      {/* Left pane: conversation list */}
      <div className="flex w-80 flex-col border-r border-slate-200 bg-paper/70">
        <div className="space-y-3 border-b border-slate-100 p-4">
          <h1 className="font-bold text-slate-800">{copy.title}</h1>
          <div className="flex gap-1 text-xs">
            {(['all', 'interested', 'needs_human'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setFilter(t)}
                className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                  filter === t ? 'bg-amber-500 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {t === 'all' ? 'Semua' : t === 'interested' ? 'Tertarik' : 'Butuh Manusia'}
                {t === 'needs_human' && waitingCount > 0 && (
                  <span className="ml-1.5 inline-flex min-w-4 justify-center rounded-full bg-red-600 px-1 text-[10px] leading-4 font-bold text-white">
                    {waitingCount}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="space-y-2 p-6 text-center text-xs text-slate-500">
              <p className="font-medium text-slate-600">Belum ada percakapan.</p>
              {canStart && <p>{copy.empty}</p>}
              {canStart && <p>{copy.emptyNote}</p>}
            </div>
          ) : (
            filtered.map((c) => (
              <button
                key={c.id}
                onClick={() => setSelectedId(c.id)}
                className={`w-full border-l-4 p-3.5 text-left transition-colors ${
                  c.needsReply ? 'border-red-500' : selectedId === c.id ? 'border-amber-500' : 'border-transparent'
                } ${selectedId === c.id ? 'bg-amber-50/70' : 'hover:bg-slate-50'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    {c.needsReply && <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" aria-hidden />}
                    <span className="truncate text-sm font-semibold text-slate-800">{c.leadName}</span>
                  </span>
                  {c.intent && INTENT_LABELS[c.intent] && (
                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                      {INTENT_LABELS[c.intent]}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-slate-500">
                  <span className="truncate">{c.leadContact ?? c.leadPhone}</span>
                  {c.waAccountName && (
                    <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800" title="Nomor WhatsApp yang dipakai">
                      via {c.waAccountName}
                    </span>
                  )}
                </div>
                <div className="mt-1.5 truncate text-xs text-slate-600">{c.lastMessage || 'Belum ada pesan'}</div>
                {c.missed && (
                  <span className="mt-2 inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                    Belum dibalas, lewat 24 jam
                  </span>
                )}
                {c.needsReply && (
                  <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-800 ring-1 ring-red-200">
                    Perlu dibalas manusia
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>

      {/* Right pane: thread */}
      <div className="flex flex-1 flex-col bg-paper">
        {!detail ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">Pilih percakapan untuk melihat riwayat pesan.</div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/60 p-4">
              <div className="min-w-0">
                <h2 className="truncate font-bold text-slate-800">{detail.lead.name}</h2>
                <div className="truncate text-xs text-slate-500">
                  {contact} • {detail.lead.city || 'Kota -'} • {detail.lead.category || '-'}
                </div>
                {detail.conversation.subject && (
                  <div className="truncate text-xs text-slate-500">
                    Subjek: <span className="font-medium text-slate-700">{detail.conversation.subject}</span>
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    detail.conversation.mode === 'ai' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {detail.conversation.mode === 'human' ? '👤 Manual (Human)' : detail.conversation.handledBy === 'chatgercep' ? '🤖 ChatGercep Aktif' : '🤖 AI Aktif'}
                </span>
                <button
                  onClick={toggleMode}
                  disabled={switching}
                  className="rounded-lg border border-slate-200 bg-paper px-3 py-1 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50"
                >
                  {detail.conversation.mode === 'ai' ? 'Ambil Alih' : 'Serahkan ke AI'}
                </button>
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="rounded-lg border border-red-200 bg-paper px-3 py-1 text-xs font-semibold text-red-800 shadow-sm hover:bg-red-50"
                >
                  Hapus {copy.item}
                </button>
              </div>
            </div>

            {confirmDelete && (
              <div
                role="alertdialog"
                aria-label={`Hapus ${copy.item}`}
                className="flex flex-wrap items-center justify-between gap-3 border-b border-red-200 bg-red-50 px-4 py-3 text-sm"
              >
                <div>
                  <p className="font-semibold text-red-800">
                    Hapus {copy.item} dengan {detail.lead.name}?
                  </p>
                  <p className="text-xs text-red-800">{copy.deleteNote}</p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => setConfirmDelete(false)}
                    disabled={deleting}
                    className="rounded-lg border border-slate-200 bg-paper px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Batal
                  </button>
                  <button
                    onClick={deleteChat}
                    disabled={deleting}
                    className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-red-700 disabled:opacity-50"
                  >
                    {deleting ? 'Menghapus...' : 'Hapus'}
                  </button>
                </div>
              </div>
            )}

            {notice && (
              <div role="alert" className="flex items-start justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                <p>{notice}</p>
                <button type="button" onClick={() => setNotice(null)} className="shrink-0 font-semibold text-amber-800 hover:text-amber-950">
                  Tutup
                </button>
              </div>
            )}

            {detail.needsReply && (
              <div role="status" className="flex items-start gap-3 border-b border-red-200 bg-red-50 px-4 py-3 text-sm">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-red-500" aria-hidden />
                <div>
                  <p className="font-semibold text-red-800">Perlu dibalas manusia</p>
                  <p className="text-xs text-red-800">{waitingReason(detail, channel)}</p>
                </div>
              </div>
            )}

            <div className="flex-1 space-y-3 overflow-y-auto bg-surface p-4">
              {detail.messages.map((m) => {
                const isOut = m.direction === 'out'
                return (
                  <div
                    key={m.id}
                    className={`flex max-w-[75%] flex-col rounded-2xl p-3 text-sm shadow-sm ${
                      isOut
                        ? 'ml-auto rounded-br-sm bg-emerald-600 text-white'
                        : 'mr-auto rounded-bl-sm border border-slate-200/80 bg-paper text-slate-800'
                    }`}
                  >
                    <span className={`mb-1 text-[10px] font-bold tracking-wider uppercase ${isOut ? 'text-emerald-100' : 'text-slate-400'}`}>
                      {m.author === 'lead'
                        ? m.autoReply
                          ? 'Lead · balasan otomatis'
                          : 'Lead'
                        : m.author === 'template'
                          ? 'Template WA'
                          : m.author === 'ai'
                            ? 'AI Responder'
                            : m.author === 'chatgercep'
                              ? 'ChatGercep'
                              : 'Manual'}
                    </span>
                    {channel === 'email' && m.subject && (
                      <span className={`mb-1 text-xs font-semibold ${isOut ? 'text-emerald-50' : 'text-slate-600'}`}>{m.subject}</span>
                    )}
                    {m.mediaUrl && (
                      <ChatPhoto url={m.mediaUrl} fromLead={!isOut} onOpen={() => setLightboxImage(m.mediaUrl!)} />
                    )}
                    {(!m.mediaUrl || m.body !== '[Foto]') && (
                      // The photo itself is shown, so its "[Foto]" label is not needed.
                      <p className="leading-relaxed whitespace-pre-wrap">{m.mediaUrl ? m.body.replace(/^\[Foto\]\s*/, '') : m.body}</p>
                    )}
                    <span className={`mt-1 self-end text-[9px] ${isOut ? 'text-emerald-200' : 'text-slate-400'}`}>
                      {statusLabel(m, channel) && `${statusLabel(m, channel)} · `}
                      {new Date(m.createdAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                )
              })}
            </div>

            <div className="border-t border-slate-100 bg-paper p-4">
              {!detail.canReply ? (
                <p className="text-center text-xs text-slate-400 italic">{cannotReplyReason(detail, channel)}</p>
              ) : (
                <form onSubmit={sendReply} className="space-y-2">
                  {replyImage && (
                    <div className="relative inline-block overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-1">
                      <img src={replyImage.preview} alt="Upload" className="h-16 w-16 rounded-lg object-cover" />
                      <button
                        type="button"
                        onClick={() => {
                          URL.revokeObjectURL(replyImage.preview)
                          setReplyImage(null)
                        }}
                        className="absolute top-0 right-0 flex h-5 w-5 items-center justify-center rounded-full bg-slate-900/80 text-[10px] text-white hover:bg-rose-600"
                        title="Hapus foto"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                  {channel === 'whatsapp' && (
                    <input
                      ref={replyFileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0]
                        if (file && file.type.startsWith('image/')) {
                          setReplyImage({ file, preview: URL.createObjectURL(file) })
                        }
                        e.target.value = ''
                      }}
                    />
                  )}
                  <div className="flex items-end gap-2">
                    {channel === 'whatsapp' && (
                      <button
                        type="button"
                        onClick={() => replyFileRef.current?.click()}
                        disabled={sending}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:border-amber-400 hover:bg-amber-50 hover:text-amber-700 disabled:opacity-50"
                        title="Upload foto produk/promosi"
                      >
                        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={1.75}
                            d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                          />
                        </svg>
                      </button>
                    )}
                    {channel === 'email' ? (
                      <textarea
                        rows={4}
                        className="flex-1 resize-y rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-amber-400 focus:ring-2 focus:ring-amber-200 focus:outline-none"
                        placeholder={copy.replyPlaceholder}
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        disabled={sending}
                      />
                    ) : (
                      <input
                        className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-amber-400 focus:ring-2 focus:ring-amber-200 focus:outline-none"
                        placeholder={copy.replyPlaceholder}
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        disabled={sending}
                      />
                    )}
                    <button
                      type="submit"
                      disabled={sending || (!replyText.trim() && !replyImage)}
                      className="rounded-xl bg-amber-500 px-5 py-2 text-sm font-semibold text-white shadow hover:bg-amber-600 disabled:opacity-50"
                    >
                      {sending ? 'Mengirim...' : 'Kirim'}
                    </button>
                  </div>
                  {message && <p className="text-xs text-red-500">{message}</p>}
                </form>
              )}
            </div>
          </>
        )}
      </div>
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div className="relative max-h-[90vh] max-w-[90vw]" onClick={(e) => e.stopPropagation()}>
            <img src={lightboxImage} alt="Preview" referrerPolicy="no-referrer" className="max-h-[85vh] max-w-[85vw] rounded-xl object-contain shadow-2xl" />
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="absolute -top-3 -right-3 flex h-8 w-8 items-center justify-center rounded-full bg-white text-slate-800 shadow-lg hover:bg-slate-200"
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
