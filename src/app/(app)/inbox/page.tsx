'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { StartChatCard } from './start-chat-card'
import { WaLinkCard } from './wa-link-card'

type ConversationListItem = {
  id: number
  leadId: number
  leadName: string
  leadPhone: string | null
  mode: 'ai' | 'human'
  needsHuman: boolean
  intent: string | null
  optedOut: boolean
  lastMessage: string | null
  needsReply: boolean
  updatedAt: string
}

const INTENT_LABELS: Record<string, string> = {
  interested: 'Tertarik',
  not_interested: 'Tidak tertarik',
  question: 'Bertanya',
  opt_out: 'Minta berhenti',
}

/** Why the lead's last message is waiting for a person, shown in the chat banner. */
function waitingReason(d: ConversationDetail): string {
  if (d.conversation.mode === 'human') return 'Kamu sedang mengambil alih chat ini dan lead menunggu balasanmu.'
  if (d.conversation.needsHuman) {
    return 'AI berhenti membalas chat ini. Balas lewat kotak di bawah, lalu klik Serahkan ke AI bila ingin AI melanjutkan.'
  }
  return 'AI tidak membalas pesan terakhir karena terlihat seperti pesan otomatis atau menu. Balas sendiri bila perlu (misalnya pilih Customer Service); AI tetap membalas pesan berikutnya yang diketik orangnya.'
}

type Message = {
  id: number
  direction: 'in' | 'out'
  author: 'lead' | 'ai' | 'human' | 'template'
  body: string
  status: string | null
  createdAt: string
}

type ConversationDetail = {
  conversation: {
    id: number
    leadId: number
    mode: 'ai' | 'human'
    needsHuman: boolean
    aiReplyCount: number
    lastInboundAt: string | null
  }
  lead: {
    name: string
    phoneE164: string | null
    city: string | null
    category: string | null
    status: string
  }
  messages: Message[]
  canReply: boolean
  needsReply: boolean
}

export default function InboxPage() {
  const [conversations, setConversations] = useState<ConversationListItem[]>([])
  const [filter, setFilter] = useState<'all' | 'interested' | 'needs_human'>('all')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<ConversationDetail | null>(null)
  const [replyText, setReplyText] = useState('')
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const loadList = () => {
    fetch('/api/conversations')
      .then((r) => r.json())
      .then((data) => {
        setConversations(data || [])
        if (data && data.length > 0) setSelectedId((current) => current ?? data[0].id)
      })
      .catch(() => {})
  }

  const loadDetail = (id: number) => {
    fetch(`/api/conversations/${id}`)
      .then((r) => r.json())
      .then((data) => setDetail(data))
      .catch(() => {})
  }

  useEffect(() => {
    loadList()
    const timer = setInterval(loadList, 5000)
    return () => clearInterval(timer)
  }, [])

  // Keep the open chat live: lead replies, AI answers and send status show up on their own.
  useEffect(() => {
    if (!selectedId) return
    loadDetail(selectedId)
    const timer = setInterval(() => loadDetail(selectedId), 5000)
    return () => clearInterval(timer)
  }, [selectedId])

  const filtered = conversations.filter((c) => {
    if (filter === 'interested') return c.intent === 'interested'
    if (filter === 'needs_human') return c.needsReply
    return true
  })
  const waitingCount = conversations.filter((c) => c.needsReply).length

  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  useEffect(() => setConfirmDelete(false), [selectedId])

  const deleteChat = async () => {
    if (!detail) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/conversations/${detail.conversation.id}`, { method: 'DELETE' })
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
    await fetch(`/api/conversations/${detail.conversation.id}/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: nextMode }),
    })
    loadDetail(detail.conversation.id)
    loadList()
  }

  const sendReply = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedId || !replyText.trim()) return
    setSending(true)
    setMessage(null)
    const res = await fetch(`/api/conversations/${selectedId}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: replyText }),
    })
    const data = await res.json()
    setSending(false)
    if (!res.ok) {
      setMessage(data.error || 'Gagal mengirim balasan')
      return
    }
    setReplyText('')
    loadDetail(selectedId)
    loadList()
  }

  return (
    <div className="space-y-6">
      <WaLinkCard />
      <StartChatCard />
    <div className="flex h-[750px] overflow-hidden rounded-2xl bg-paper border border-slate-200 shadow-sm">
      {/* Left Pane: Conversation List */}
      <div className="w-80 flex flex-col border-r border-slate-200 bg-paper/70">
        <div className="p-4 border-b border-slate-100 space-y-3">
          <h1 className="font-bold text-slate-800">Inbox Percakapan</h1>
          <div className="flex gap-1 text-xs">
            {(['all', 'interested', 'needs_human'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setFilter(t)}
                className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                  filter === t
                    ? 'bg-amber-500 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {t === 'all' ? 'Semua' : t === 'interested' ? 'Tertarik' : 'Butuh Manusia'}
                {t === 'needs_human' && waitingCount > 0 && (
                  <span className="ml-1.5 inline-flex min-w-4 justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-4 text-white">
                    {waitingCount}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {filtered.length === 0 ? (
            <div className="space-y-2 p-6 text-center text-xs text-slate-500">
              <p className="font-medium text-slate-600">Belum ada percakapan.</p>
              <p>
                Pilih lead dan tulis arahan di panel <b>Mulai chat AI</b> di atas. Percakapan muncul di sini begitu pesan pembuka terkirim.
              </p>
              <p>Chat pribadi di WhatsApp-mu tidak ditampilkan dan tidak dibalas AI.</p>
            </div>
          ) : (
            filtered.map((c) => (
              <button
                key={c.id}
                onClick={() => setSelectedId(c.id)}
                className={`w-full text-left p-3.5 transition-colors border-l-4 ${
                  c.needsReply ? 'border-red-500' : selectedId === c.id ? 'border-amber-500' : 'border-transparent'
                } ${selectedId === c.id ? 'bg-amber-50/70' : 'hover:bg-slate-50'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    {c.needsReply && <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" aria-hidden />}
                    <span className="font-semibold text-sm text-slate-800 truncate">{c.leadName}</span>
                  </span>
                  {c.intent && INTENT_LABELS[c.intent] && (
                    <span className="shrink-0 text-[10px] font-semibold rounded px-1.5 py-0.5 bg-slate-100 text-slate-700">
                      {INTENT_LABELS[c.intent]}
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">{c.leadPhone}</div>
                <div className="text-xs text-slate-600 truncate mt-1.5">
                  {c.lastMessage || 'Belum ada pesan'}
                </div>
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

      {/* Right Pane: Chat Detail */}
      <div className="flex-1 flex flex-col bg-paper">
        {!detail ? (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-400">
            Pilih percakapan untuk melihat riwayat pesan.
          </div>
        ) : (
          <>
            {/* Header */}
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
              <div>
                <h2 className="font-bold text-slate-800">{detail.lead.name}</h2>
                <div className="text-xs text-slate-500">
                  {detail.lead.phoneE164} • {detail.lead.city || 'Kota -'} • {detail.lead.category || '-'}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span
                  className={`text-xs px-2.5 py-1 rounded-full font-semibold ${
                    detail.conversation.mode === 'ai'
                      ? 'bg-blue-100 text-blue-700'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {detail.conversation.mode === 'ai' ? '🤖 AI Aktif' : '👤 Manual (Human)'}
                </span>
                <button
                  onClick={toggleMode}
                  className="rounded-lg border border-slate-200 bg-paper px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-sm"
                >
                  {detail.conversation.mode === 'ai' ? 'Ambil Alih' : 'Serahkan ke AI'}
                </button>
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="rounded-lg border border-red-200 bg-paper px-3 py-1 text-xs font-semibold text-red-800 hover:bg-red-50 shadow-sm"
                >
                  Hapus chat
                </button>
              </div>
            </div>

            {confirmDelete && (
              <div role="alertdialog" aria-label="Hapus chat" className="flex flex-wrap items-center justify-between gap-3 border-b border-red-200 bg-red-50 px-4 py-3 text-sm">
                <div>
                  <p className="font-semibold text-red-800">Hapus chat dengan {detail.lead.name}?</p>
                  <p className="text-xs text-red-800">
                    Riwayat pesan dihapus dari web, tidak dari WhatsApp. Lead tetap tersimpan dan tidak akan dihubungi AI lagi.
                  </p>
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

            {detail.needsReply && (
              <div role="status" className="flex items-start gap-3 border-b border-red-200 bg-red-50 px-4 py-3 text-sm">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-red-500" aria-hidden />
                <div>
                  <p className="font-semibold text-red-800">Perlu dibalas manusia</p>
                  <p className="text-xs text-red-800">{waitingReason(detail)}</p>
                </div>
              </div>
            )}

            {/* Message Area */}
            <div className="flex-1 p-4 overflow-y-auto space-y-3 bg-surface">
              {detail.messages.map((m) => {
                const isOut = m.direction === 'out'
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col max-w-[75%] rounded-2xl p-3 text-sm shadow-sm ${
                      isOut
                        ? 'ml-auto bg-emerald-600 text-white rounded-br-sm'
                        : 'mr-auto bg-paper text-slate-800 border border-slate-200/80 rounded-bl-sm'
                    }`}
                  >
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${
                        isOut ? 'text-emerald-100' : 'text-slate-400'
                      }`}
                    >
                      {m.author === 'lead'
                        ? 'Lead'
                        : m.author === 'template'
                          ? 'Template WA'
                          : m.author === 'ai'
                            ? 'AI Responder'
                            : 'Manual'}
                    </span>
                    <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
                    <span
                      className={`text-[9px] mt-1 self-end ${
                        isOut ? 'text-emerald-200' : 'text-slate-400'
                      }`}
                    >
                      {m.status === 'pending' ? 'Mengirim... · ' : m.status === 'failed' ? 'Gagal terkirim · ' : ''}
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                )
              })}
            </div>

            {/* Reply Input Form */}
            <div className="p-4 border-t border-slate-100 bg-paper">
              {!detail.canReply ? (
                <p className="text-center text-xs text-slate-400 italic">
                  Di luar jendela 24 jam atau lead tidak aktif. Hanya template WhatsApp yang diizinkan untuk pesan baru.
                </p>
              ) : (
                <form onSubmit={sendReply} className="space-y-2">
                  <div className="flex gap-2">
                    <input
                      className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-200"
                      placeholder="Ketik balasan manual..."
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      disabled={sending}
                    />
                    <button
                      type="submit"
                      disabled={sending || !replyText.trim()}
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
    </div>
    </div>
  )
}