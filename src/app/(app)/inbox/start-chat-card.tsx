'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { uploadImage } from '@/lib/image-client'
import { pollWhileVisible } from '@/lib/poll'
import { Select } from '@/components/select'
import type { ChatgercepView } from '@/lib/chatgercep/connection'
import type { VariableSource } from '@/lib/db/schema'
import type { TemplateView } from '@/lib/sendwia/templates'
import { defaultInputs, inputsReady, TemplatePicker, variableSources, type VariableInput } from './template-picker'

type Candidate = {
  id: number
  name: string
  kind: 'business' | 'investor'
  category: string | null
  address: string | null
  city: string | null
  district: string | null
  country: string
  phone: string | null
  website: string | null
  email: string | null
  linkedin: string | null
  rating: number | null
  ratingCount: number | null
  about: string | null
}

type QueueItem = {
  id: number
  leadName: string
  status: 'pending' | 'sending' | 'sent' | 'failed'
  sendAfter: string
  sentAt: string | null
  lastError: string | null
}

type Status = {
  recent: QueueItem[]
  failedItems?: QueueItem[]
  pending: number
  sentLast24h: number
  failed: number
  dailyCap: number
  paused: boolean
  pauseReason: string | null
  nextSendAt: string | null
  startHour: number
  sendAnytime?: boolean
  unlimited?: boolean
  estimatedDoneAt?: string | null
  cappedUntil?: string | null
  endHour: number
}

type KindFilter = 'all' | 'business' | 'investor'

/** Endpoints and wording for each channel; the flow itself is the same. */
const CHANNELS = {
  whatsapp: {
    candidates: '/api/outreach/candidates',
    status: '/api/outreach/status',
    pause: '/api/outreach/pause',
    start: '/api/outreach/start',
    title: 'Mulai chat AI',
    opener: 'pesan pembuka',
    notReady: 'Hubungkan WhatsApp dulu di Kelola nomor.',
    noCandidates: 'Belum ada lead baru. Cari dan simpan lead di menu Cari Lead.',
    queued: (n: number) => `${n} lead masuk antrian. Template pembuka dikirim satu per satu; percakapan muncul di daftar chat begitu terkirim.`,
  },
  email: {
    candidates: '/api/email/candidates',
    status: '/api/email/status',
    pause: '/api/email/pause',
    start: '/api/email/start',
    preview: '/api/email/preview',
    title: 'Mulai email AI',
    opener: 'email pembuka',
    notReady: 'Hubungkan email dulu (panel di atas).',
    noCandidates: 'Belum ada lead dengan alamat email yang siap. Email diambil otomatis dari website lead.',
    queued: (n: number) => `${n} lead masuk antrian. AI mengirim email pembuka satu per satu; email muncul di bawah begitu terkirim.`,
  },
} as const

const BRIEF_PLACEHOLDER = `Contoh:
Saya Budi dari PT Arang Nusantara, eksportir briket arang batok kelapa dari Indonesia
(kubus 25mm untuk shisha & BBQ, MOQ 1 kontainer 20ft, sampel gratis).
Tujuan: tanyakan kebutuhan per bulan, lalu tawarkan kirim sampel.
Gaya: sopan, singkat, seperti sales manusia. Jangan sebut harga.`

const timeFormat = new Intl.DateTimeFormat('id-ID', { weekday: 'short', hour: '2-digit', minute: '2-digit' })
const countryNames = new Intl.DisplayNames(['id'], { type: 'region' })
const ratingFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })
const countFormat = new Intl.NumberFormat('id-ID')

type AttachedImage = {
  id: string
  file?: File
  preview: string
  url?: string
  status?: 'uploading' | 'ready' | 'error'
  error?: string
  name: string
  size: number
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

async function readJson<T>(res: Response): Promise<T & { error?: string }> {
  try {
    return await res.json()
  } catch {
    return { error: `Server membalas ${res.status}` } as T & { error?: string }
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

const clockFormat = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' })

/** Where each recently started lead is: waiting, being written and sent, sent, or failed. */
function QueueProgress({
  status,
  channel,
  onReload,
}: {
  status: Status
  channel: 'whatsapp' | 'email'
  onReload?: () => Promise<void>
}) {
  const [showFailed, setShowFailed] = useState(false)
  const [resumingNow, setResumingNow] = useState(false)
  if (status.recent.length === 0 && (!status.failedItems || status.failedItems.length === 0)) return null
  // Meta's code for a number that is not on WhatsApp; any other failure is shown as it was reported.
  const reasonOf = (err: string | null) =>
    channel === 'whatsapp' && err && /\b131026\b/.test(err) ? 'Nomor tidak terdaftar di WhatsApp' : (err ?? 'tidak diketahui')
  const item = channel === 'email' ? 'Email' : 'Pesan'
  const nextAt = Math.max(status.nextSendAt ? new Date(status.nextSendAt).getTime() : 0, status.cappedUntil ? new Date(status.cappedUntil).getTime() : 0)
  const pendingShown = status.recent.filter((q) => q.status === 'pending').length
  const hiddenPending = Math.max(0, status.pending - pendingShown)

  let pendingIndex = 0
  const avgDelayMs = 65_000

  async function handleResumeNow() {
    setResumingNow(true)
    try {
      await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unlimitedDaily: true }),
      })
      await onReload?.()
    } finally {
      setResumingNow(false)
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-slate-200 p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-800">
          Progres pengiriman {status.pending > 0 && <span className="font-normal text-slate-500">({status.pending} antrian)</span>}
        </span>
        {status.paused && <span className="font-semibold text-red-600">Dijeda: lanjutkan pengiriman di atas</span>}
      </div>

      {status.cappedUntil && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs">
          <div className="min-w-0">
            <p className="font-semibold text-amber-900">
              Batas harian tercapai ({status.dailyCap} pesan/24 jam)
            </p>
            <p className="text-[11px] text-amber-700">
              Antrian dijadwalkan lanjut besok ±{clockFormat.format(new Date(status.cappedUntil))}. Ingin kirim sekarang di jam saat ini?
              {channel === 'whatsapp' && ' Batas harian dari Meta tetap berlaku.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleResumeNow}
            disabled={resumingNow}
            className="rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-white shadow-xs hover:bg-amber-600 disabled:opacity-50"
          >
            {resumingNow ? 'Menjalankan...' : 'Kirim Sekarang (Tanpa Batas)'}
          </button>
        </div>
      )}

      <ul className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
        {status.recent.map((q) => {
          let estimatedTime: Date
          if (q.status === 'pending') {
            const baseTime = Math.max(new Date(q.sendAfter).getTime(), nextAt, Date.now())
            estimatedTime = new Date(baseTime + pendingIndex * avgDelayMs)
            pendingIndex++
          } else {
            estimatedTime = new Date(Math.max(new Date(q.sendAfter).getTime(), nextAt, Date.now()))
          }

          const isTomorrow =
            estimatedTime.getDate() !== new Date().getDate() ||
            estimatedTime.getMonth() !== new Date().getMonth() ||
            estimatedTime.getTime() - Date.now() > 14 * 60 * 60_000

          const at = (isTomorrow ? 'Besok ±' : '±') + clockFormat.format(estimatedTime)
          const [tone, label] =
            q.status === 'sent'
              ? ['bg-emerald-500', `${item} terkirim ${q.sentAt ? clockFormat.format(new Date(q.sentAt)) : ''}`]
              : q.status === 'sending'
                ? ['animate-pulse bg-amber-500', channel === 'email' ? 'AI sedang menulis dan mengirim email...' : 'Sedang mengirim pesan...']
                : q.status === 'failed'
                  ? ['bg-rose-500', `Gagal: ${reasonOf(q.lastError)}`]
                  : q.lastError
                    ? ['bg-amber-400', `Dicoba lagi ${at} (${reasonOf(q.lastError)})`]
                    : ['bg-slate-300', `Menunggu giliran, dikirim ${at}`]
          return (
            <li key={q.id} className="flex items-start gap-2 text-xs">
              <span aria-hidden className={`mt-1 h-2 w-2 shrink-0 rounded-full ${tone}`} />
              <span className="min-w-0">
                <span className="font-medium text-slate-800">{q.leadName}</span>
                <span className={`block break-words ${q.status === 'failed' ? 'text-red-600' : 'text-slate-500'}`}>{label}</span>
              </span>
            </li>
          )
        })}
      </ul>
      {hiddenPending > 0 && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 py-1.5 px-2.5 text-center text-[11px] text-slate-500">
          + <b className="text-slate-700">{hiddenPending} lead lainnya</b> masih menunggu antrian di belakang (dikirim satu per satu secara berurutan)
        </div>
      )}
      {status.failedItems && status.failedItems.length > 0 && (
        <div className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-xs">
          <div className="flex items-center justify-between font-semibold text-rose-800">
            <span>
              {status.failedItems.length} lead gagal dikirim
            </span>
            <button
              type="button"
              onClick={() => setShowFailed((prev) => !prev)}
              className="font-medium text-rose-700 underline hover:text-rose-900"
            >
              {showFailed ? 'Tutup' : 'Lihat daftar'}
            </button>
          </div>
          {showFailed && (
            <ul className="mt-2 max-h-48 space-y-1.5 overflow-y-auto divide-y divide-rose-100 text-slate-700">
              {status.failedItems.map((f) => (
                <li key={f.id} className="pt-1.5">
                  <span className="font-medium text-slate-800">{f.leadName}</span>
                  <span className="block text-[11px] break-words text-rose-700">{reasonOf(f.lastError)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

function ProfileRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-2 text-xs">
      <dt className="text-slate-500">{label}</dt>
      <dd className="break-words text-slate-800">{children ?? <span className="text-slate-400">-</span>}</dd>
    </div>
  )
}

export function StartChatCard({ channel }: { channel: 'whatsapp' | 'email' }) {
  const cfg = CHANNELS[channel]
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [status, setStatus] = useState<Status | null>(null)
  // A WhatsApp number connected through SendWia, or an email account.
  const [ready, setReady] = useState<boolean | null>(null)
  // A SendWia test key delivers nothing: only the owner's own test contact may be started.
  const [testMode, setTestMode] = useState(false)
  const [kind, setKind] = useState<KindFilter>('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<number[]>([])
  const [brief, setBrief] = useState('')
  const [preview, setPreview] = useState<{ lead: string; subject?: string; text: string } | null>(null)
  const [busy, setBusy] = useState<'preview' | 'start' | 'pause' | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  // 'Tentang' notes fetched for selected leads; null while the AI is writing one.
  const [abouts, setAbouts] = useState<Record<number, string | null>>({})
  // "Tes ke nomor/email sendiri": the owner's own contact added as a lead to try the AI on.
  const [testOpen, setTestOpen] = useState(false)
  const [testContact, setTestContact] = useState('')
  const [testName, setTestName] = useState('')
  const [testBusy, setTestBusy] = useState(false)
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null)
  // The test lead stays on show after it is sent, although it leaves the list of new leads.
  const [testLead, setTestLead] = useState<Candidate | null>(null)
  // WhatsApp: connected numbers, and the one chosen to send from when there are several.
  const [numbers, setNumbers] = useState<{ id: number; name: string }[]>([])
  // WhatsApp: our number whose leads ChatGercep answers; undefined while ChatGercep is not connected.
  const [chatgercepId, setChatgercepId] = useState<number | null>()
  // A number's id, or 'all' for every connected number in turn (the default with several numbers).
  const [fromId, setFromId] = useState<number | 'all' | null>(null)
  // WhatsApp: the Meta-approved template that opens each chat, and what fills its variables.
  const [template, setTemplate] = useState<TemplateView | null>(null)
  const [inputs, setInputs] = useState<VariableInput[]>([])
  // Product photos the AI sends when a lead replies and asks for them
  const [images, setImages] = useState<AttachedImage[]>([])
  const [zoomImage, setZoomImage] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  async function handleFiles(selectedFiles: FileList | File[]) {
    const list = Array.from(selectedFiles).filter((f) => f.type.startsWith('image/'))
    if (list.length === 0) return
    const newItems: AttachedImage[] = list.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      preview: URL.createObjectURL(file),
      name: file.name,
      size: file.size,
      status: 'uploading' as const,
    }))
    setImages((prev) => [...prev, ...newItems])
    if (fileInputRef.current) fileInputRef.current.value = ''

    // Upload each image individually in background with compression
    for (const item of newItems) {
      if (!item.file) continue
      try {
        const url = await uploadImage(item.file)
        setImages((prev) =>
          prev.map((img) => (img.id === item.id ? { ...img, url, status: 'ready' } : img)),
        )
      } catch (err) {
        const isFailedFetch = err instanceof Error && err.message.toLowerCase().includes('failed to fetch')
        const errorMsg = isFailedFetch
          ? 'Gagal terhubung ke server (melebihi batas ukuran proxy/Nginx)'
          : err instanceof Error
            ? err.message
            : 'Gagal mengupload'
        setImages((prev) =>
          prev.map((img) => (img.id === item.id ? { ...img, status: 'error', error: errorMsg } : img)),
        )
      }
    }
  }

  async function retryUpload(id: string) {
    const item = images.find((x) => x.id === id)
    if (!item || !item.file) return
    setImages((prev) => prev.map((img) => (img.id === id ? { ...img, status: 'uploading', error: undefined } : img)))
    try {
      const url = await uploadImage(item.file)
      setImages((prev) => prev.map((img) => (img.id === id ? { ...img, url, status: 'ready' } : img)))
    } catch (err) {
      const isFailedFetch = err instanceof Error && err.message.toLowerCase().includes('failed to fetch')
      const errorMsg = isFailedFetch
        ? 'Gagal terhubung ke server (melebihi batas ukuran proxy/Nginx)'
        : err instanceof Error
          ? err.message
          : 'Gagal mengupload'
      setImages((prev) => prev.map((img) => (img.id === id ? { ...img, status: 'error', error: errorMsg } : img)))
    }
  }

  function removeImage(id: string) {
    setImages((prev) => {
      const item = prev.find((x) => x.id === id)
      if (item?.preview && item.preview.startsWith('blob:')) {
        URL.revokeObjectURL(item.preview)
      }
      return prev.filter((x) => x.id !== id)
    })
  }

  async function ensureImagesUploaded(): Promise<string[]> {
    if (images.length === 0) return []
    if (images.some((img) => img.status === 'uploading')) {
      throw new Error('Foto masih dalam proses diunggah, mohon tunggu sebentar.')
    }
    const failed = images.find((img) => img.status === 'error')
    if (failed) {
      throw new Error(`Foto "${failed.name}" gagal diunggah: ${failed.error ?? 'Error'}`)
    }
    const urls: string[] = []
    for (const img of images) {
      if (img.url) {
        urls.push(img.url)
      } else if (img.file) {
        const url = await uploadImage(img.file)
        img.url = url
        img.status = 'ready'
        urls.push(url)
      }
    }
    return urls
  }

  const pickTemplate = useCallback((next: TemplateView | null, keepInputs = false) => {
    setTemplate(next)
    if (!keepInputs) setInputs(next ? defaultInputs(next) : [])
  }, [])

  const loadCandidates = useCallback(async (): Promise<Candidate[]> => {
    const res = await fetch(cfg.candidates)
    if (!res.ok) return []
    const list = (await res.json()) as Candidate[]
    setCandidates(list)
    return list
  }, [cfg])

  const loadStatus = useCallback(async () => {
    const s = await fetch(cfg.status)
    const data = s.ok ? ((await s.json()) as Status & { configured?: boolean }) : null
    if (data) setStatus(data)
    if (channel === 'email') {
      setReady(Boolean(data?.configured))
    } else {
      const [wa, connection] = await Promise.all([fetch('/api/wa-accounts'), fetch('/api/whatsapp/connection')])
      if (connection.ok) setTestMode(Boolean(((await connection.json()) as { testMode?: boolean }).testMode))
      if (wa.ok) {
        const connected = ((await wa.json()) as { id: number; name: string; status: string }[]).filter((a) => a.status === 'connected')
        setReady(connected.length > 0)
        setNumbers(connected.map(({ id, name }) => ({ id, name })))
        setFromId((current) =>
          current === 'all' || (current !== null && connected.some((a) => a.id === current))
            ? current
            : connected.length > 1
              ? 'all'
              : (connected[0]?.id ?? null),
        )
      }
    }
  }, [cfg, channel])

  useEffect(() => {
    loadCandidates()
    fetch('/api/settings')
      .then((r) => r.json())
      .then((s: { aiInstructions?: string }) => setBrief((b) => b || s.aiInstructions || ''))
  }, [loadCandidates])

  useEffect(() => {
    if (channel !== 'whatsapp') return
    fetch('/api/chatgercep/connection')
      .then((r) => (r.ok ? r.json() : null))
      .then((v: ChatgercepView | null) => v?.connected && setChatgercepId(v.accountId))
      .catch(() => {})
  }, [channel])

  // Poll quickly while something is on its way, so the progress list moves without a refresh.
  const sending = Boolean(status?.recent.some((q) => q.status === 'pending' || q.status === 'sending'))
  useEffect(() => {
    loadStatus()
    const stopPolling = pollWhileVisible(loadStatus, sending ? 3_000 : 10_000)
    return () => stopPolling()
  }, [loadStatus, sending])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return candidates.filter(
      (c) =>
        (kind === 'all' || c.kind === kind) &&
        (!q || [c.name, c.city, c.district, c.category].some((v) => v?.toLowerCase().includes(q))),
    )
  }, [candidates, kind, query])

  const selectedLeads = useMemo(
    () => selected.map((id) => candidates.find((c) => c.id === id)).filter((c): c is Candidate => Boolean(c)),
    [selected, candidates],
  )
  useEffect(() => {
    const missing = selectedLeads.filter((c) => !c.about && !(c.id in abouts))
    if (missing.length === 0) return
    setAbouts((prev) => ({ ...prev, ...Object.fromEntries(missing.map((c) => [c.id, null])) }))
    ;(async () => {
      // One at a time keeps the AI gateway calm when many leads are picked at once.
      for (const c of missing) {
        try {
          const res = await fetch(`/api/leads/${c.id}/about`)
          const data = res.ok ? ((await res.json()) as { about: string }) : null
          setAbouts((prev) => ({ ...prev, [c.id]: data?.about ?? '' }))
        } catch {
          setAbouts((prev) => ({ ...prev, [c.id]: '' }))
        }
      }
    })()
  }, [selectedLeads, abouts])

  const allVisibleSelected = visible.length > 0 && visible.every((c) => selected.includes(c.id))
  const briefReady = brief.trim().length >= 20
  const templateBlocker =
    channel === 'email' ? null : !template ? 'Pilih template pesan pembuka dulu.' : !inputsReady(inputs) ? 'Isi semua variabel template dulu.' : null

  function toggle(id: number) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  function toggleVisible() {
    setSelected((prev) =>
      allVisibleSelected ? prev.filter((id) => !visible.some((c) => c.id === id)) : [...new Set([...prev, ...visible.map((c) => c.id)])],
    )
  }

  async function tryOpener() {
    const lead = selectedLeads[0]
    if (!lead || !('preview' in cfg)) return
    setBusy('preview')
    setMessage(null)
    setPreview(null)
    try {
      const res = await fetch(cfg.preview, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadId: lead.id, aiInstructions: brief }),
      })
      const data = await readJson<{ message?: string; subject?: string }>(res)
      if (!res.ok || !data.message) setMessage({ ok: false, text: data.error ?? 'Gagal membuat contoh' })
      else setPreview({ lead: lead.name, subject: data.subject, text: data.message })
    } catch {
      setMessage({ ok: false, text: 'Koneksi terputus, coba lagi.' })
    } finally {
      setBusy(null)
    }
  }

  async function start(leadIds: number[] = selected): Promise<boolean> {
    const opener: { templateId: number; variables: VariableSource[] } | null =
      channel === 'whatsapp' && template ? { templateId: template.id, variables: variableSources(inputs) } : null
    setBusy('start')
    setMessage(null)
    try {
      let imageUrls: string[] = []
      if (channel === 'whatsapp' && images.length > 0) {
        imageUrls = await ensureImagesUploaded()
      }

      const res = await fetch(cfg.start, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadIds,
          instructions: brief,
          images: imageUrls,
          ...(channel === 'whatsapp' ? { ...opener, waAccountId: fromId } : {}),
        }),
      })
      const data = await readJson<{ queued?: number; skipped?: number }>(res)
      if (!res.ok) {
        setMessage({ ok: false, text: data.error ?? 'Gagal memulai chat' })
        return false
      }
      setMessage({ ok: true, text: cfg.queued(data.queued ?? 0) })
      setSelected([])
      setImages([])
      setPreview(null)
      await Promise.all([loadCandidates(), loadStatus()])
      return true
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Koneksi terputus, coba lagi.'
      setMessage({ ok: false, text: errMsg })
      return false
    } finally {
      setBusy(null)
    }
  }

  async function addTestLead(e: React.FormEvent) {
    e.preventDefault()
    setTestBusy(true)
    setTestMessage(null)
    try {
      const res = await fetch('/api/leads/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(channel === 'email' ? { email: testContact, name: testName } : { phone: testContact, name: testName }),
      })
      const data = await readJson<{ id?: number; name?: string }>(res)
      if (!res.ok || !data.id) {
        setTestMessage({ ok: false, text: data.error ?? 'Gagal menambah lead uji' })
        return
      }
      const list = await loadCandidates()
      setTestLead(list.find((c) => c.id === data.id) ?? null)
      setKind('all')
      setQuery('')
      setSelected([data.id])
      setTestContact('')
      // Send the test right away when everything is in place; otherwise say what is missing.
      if (!ready) {
        setTestMessage({ ok: false, text: `${data.name} ditambahkan, tapi belum bisa dikirim: ${cfg.notReady}` })
      } else if (templateBlocker) {
        setTestMessage({ ok: false, text: `${data.name} ditambahkan dan dipilih. ${templateBlocker} Lalu klik ${cfg.title}.` })
      } else if (!briefReady) {
        setTestMessage({ ok: false, text: `${data.name} ditambahkan dan dipilih. Tulis arahan untuk AI di bawah, lalu klik ${cfg.title}.` })
      } else if (await start([data.id])) {
        setTestMessage({ ok: true, text: `Tes dimulai untuk ${data.name}. Lihat progresnya di bawah tombol ${cfg.title}.` })
      } else {
        setTestMessage({ ok: false, text: `${data.name} ditambahkan, tapi gagal masuk antrian. Lihat pesan di bawah tombol ${cfg.title}.` })
      }
    } catch {
      setTestMessage({ ok: false, text: 'Koneksi terputus, coba lagi.' })
    } finally {
      setTestBusy(false)
    }
  }

  async function togglePause() {
    if (!status) return
    setBusy('pause')
    const res = await fetch(cfg.pause, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paused: !status.paused }),
    })
    if (res.ok) setStatus(await res.json())
    setBusy(null)
  }

  const hasUploading = images.some((img) => img.status === 'uploading')
  const hasUploadError = images.some((img) => img.status === 'error')

  const startBlocker = !ready
    ? cfg.notReady
    : (templateBlocker ??
      (!briefReady
        ? 'Tulis arahan untuk AI dulu.'
        : selected.length === 0
          ? 'Pilih minimal satu lead.'
          : hasUploading
            ? 'Mohon tunggu foto selesai diunggah...'
            : hasUploadError
              ? 'Ada foto yang gagal diunggah. Hapus atau coba lagi.'
              : testMode && selected.some((id) => id !== testLead?.id)
                ? 'API key SendWia masih Mode Uji. Pakai "Tes ke nomor sendiri", atau ganti ke kunci Mode Live untuk menghubungi lead.'
                : null))

  return (
    <section className="space-y-5 rounded-2xl bg-paper p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{cfg.title}</h2>
          {status && (
            <p className="text-sm text-slate-500">
              <b className="text-slate-800">{status.pending}</b> menunggu · <b className="text-slate-800">{status.sentLast24h}</b>
              {status.unlimited ? ' terkirim 24 jam (tanpa batas harian)' : <>/{status.dailyCap} terkirim 24 jam</>}
              {status.failed > 0 && (
                <>
                  {' · '}
                  <span className="font-semibold text-rose-600">
                    {status.failed} gagal
                  </span>
                </>
              )}
              {status.paused ? (
                <span className="font-semibold text-red-600"> · Dijeda{channel === 'whatsapp' && status.pauseReason ? `: ${status.pauseReason}` : ''}</span>
              ) : status.cappedUntil ? (
                <span className="font-semibold text-amber-700">
                  {' '}
                  · Batas harian tercapai, lanjut ±{timeFormat.format(new Date(status.cappedUntil))} (ubah di Pengaturan)
                </span>
              ) : (
                status.nextSendAt && <> · berikutnya ±{timeFormat.format(new Date(status.nextSendAt))}</>
              )}
              {!status.paused && status.estimatedDoneAt && (
                <> · semua selesai ±<b className="text-slate-800">{timeFormat.format(new Date(status.estimatedDoneAt))}</b></>
              )}
              <span className="block text-xs">
                {status.sendAnytime ? (
                  <>Dikirim kapan saja (24 jam), jeda antar {channel === 'email' ? 'email' : 'pesan'} sesuai Pengaturan.</>
                ) : (
                  <>
                Dikirim pukul {String(status.startHour).padStart(2, '0')}.00–{String(status.endHour).padStart(2, '0')}.00 waktu lokal
                lead, jeda acak antar {channel === 'email' ? 'email' : 'pesan'}.
                  </>
                )}
              </span>
            </p>
          )}
        </div>
        {status && (
          <button
            onClick={togglePause}
            disabled={busy === 'pause'}
            className={`rounded-xl px-4 py-2 text-sm font-medium disabled:opacity-50 ${
              status.paused ? 'bg-amber-500 text-white hover:bg-amber-600' : 'border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {status.paused ? 'Lanjutkan pengiriman' : 'Jeda pengiriman'}
          </button>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">1. Pilih lead</h3>
          <div className="grid gap-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
            <Select
              ariaLabel="Jenis lead"
              value={kind}
              onChange={(value) => setKind(value as KindFilter)}
              options={[
                { value: 'all', label: 'Semua lead' },
                { value: 'business', label: 'Bisnis' },
                { value: 'investor', label: 'Investor' },
              ]}
            />
            <div className="relative">
              <svg
                viewBox="0 0 20 20"
                width={16}
                height={16}
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-slate-500"
              >
                <circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" strokeWidth={1.8} />
                <path d="m13.5 13.5 3 3" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" />
              </svg>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari nama, kecamatan, kota..."
                aria-label="Cari lead"
                className="w-full rounded-xl border border-slate-200 bg-paper py-2.5 pr-3.5 pl-10 text-sm outline-none transition placeholder:text-slate-400 hover:border-slate-300 focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
              />
            </div>
          </div>
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>
              <b className="text-slate-800">{selected.length}</b> dipilih · {visible.length} siap dihubungi
            </span>
            {visible.length > 0 && (
              <button onClick={toggleVisible} className="font-semibold text-amber-600 hover:text-amber-700">
                {allVisibleSelected ? 'Batalkan pilihan' : 'Pilih semua'}
              </button>
            )}
          </div>
          <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
            {visible.map((c) => (
              <li key={c.id}>
                <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-slate-50">
                  <input type="checkbox" className="mt-1 accent-amber-500" checked={selected.includes(c.id)} onChange={() => toggle(c.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">{c.name}</span>
                      {c.kind === 'investor' && (
                        <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Investor</span>
                      )}
                    </span>
                    <span className="block truncate text-xs text-slate-500">
                      {[channel === 'email' ? c.email : null, c.category, c.district ? `Kec. ${c.district}` : null, c.city].filter(Boolean).join(' · ') || '-'}
                    </span>
                  </span>
                  {c.rating != null ? (
                    <span className="mt-0.5 shrink-0 text-right text-xs leading-tight" title={`Rating Google ${ratingFormat.format(c.rating)} dari ${countFormat.format(c.ratingCount ?? 0)} ulasan`}>
                      <span className="font-semibold text-slate-800">
                        <span className="text-amber-500">★</span> {ratingFormat.format(c.rating)}
                      </span>
                      <span className="block text-[11px] text-slate-500">{countFormat.format(c.ratingCount ?? 0)} ulasan</span>
                    </span>
                  ) : (
                    <span className="mt-0.5 shrink-0 text-xs text-slate-400">Tanpa rating</span>
                  )}
                </label>
              </li>
            ))}
            {visible.length === 0 && (
              <li className="px-4 py-8 text-center text-xs text-slate-500">
                {candidates.length === 0 ? cfg.noCandidates : 'Tidak ada lead yang cocok.'}
              </li>
            )}
          </ul>

          <div className="rounded-xl border border-dashed border-slate-200 p-3">
            <button
              type="button"
              onClick={() => setTestOpen((v) => !v)}
              aria-expanded={testOpen}
              className="text-xs font-semibold text-amber-600 hover:text-amber-700"
            >
              {testOpen ? '− ' : '+ '}
              {channel === 'email' ? 'Tes ke email sendiri' : 'Tes ke nomor sendiri'}
            </button>
            {testOpen && (
              <form onSubmit={addTestLead} className="mt-3 space-y-2">
                <p className="text-xs text-slate-500">
                  {channel === 'email'
                    ? 'Email-mu ditambahkan sebagai lead uji. AI mengirim email pembuka ke sana; balas emailnya untuk mencoba balasan AI.'
                    : 'Nomormu ditambahkan sebagai lead uji. Template pembuka dikirim ke nomor itu (dikenai biaya seperti pesan biasa); balas dari HP-mu untuk mencoba balasan AI. Pakai nomor selain nomor WA yang tersambung.'}{' '}
                  Menambah kontak yang sama lagi akan mengulang tesnya dari awal.
                </p>
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                  <input
                    type={channel === 'email' ? 'email' : 'tel'}
                    required
                    value={testContact}
                    onChange={(e) => setTestContact(e.target.value)}
                    placeholder={channel === 'email' ? 'email-pribadi@gmail.com' : '0812 3456 7890'}
                    aria-label={channel === 'email' ? 'Email untuk dites' : 'Nomor WhatsApp untuk dites'}
                    className="w-full rounded-xl border border-slate-200 bg-paper px-3.5 py-2 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
                  />
                  <input
                    value={testName}
                    onChange={(e) => setTestName(e.target.value)}
                    placeholder="Nama usaha uji (opsional)"
                    aria-label="Nama usaha uji"
                    maxLength={100}
                    className="w-full rounded-xl border border-slate-200 bg-paper px-3.5 py-2 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
                  />
                  <button
                    type="submit"
                    disabled={testBusy}
                    className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
                  >
                    {testBusy ? 'Mengirim...' : 'Tambah & kirim tes'}
                  </button>
                </div>
                {testMessage && <p className={`text-xs ${testMessage.ok ? 'text-emerald-600' : 'text-red-600'}`}>{testMessage.text}</p>}
              </form>
            )}
          </div>
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-semibold">2. Profil lead terpilih ({selectedLeads.length})</h3>
          <div className="max-h-[27.5rem] space-y-3 overflow-y-auto">
            {(selectedLeads.length > 0 ? selectedLeads : testLead ? [testLead] : []).map((c) => (
              <article key={c.id} className="rounded-xl border border-slate-200 p-3">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <h4 className="text-sm font-semibold">{c.name}</h4>
                  {selected.includes(c.id) ? (
                    <button onClick={() => toggle(c.id)} className="text-xs text-slate-400 hover:text-red-600" aria-label={`Hapus ${c.name} dari pilihan`}>
                      Hapus
                    </button>
                  ) : (
                    <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                      Lead uji · sudah masuk antrian
                    </span>
                  )}
                </div>
                <dl className="space-y-1">
                  <ProfileRow label="Tentang">
                    {c.about ||
                      abouts[c.id] ||
                      (abouts[c.id] === null ? <span className="text-slate-400 italic">AI merangkum...</span> : null)}
                  </ProfileRow>
                  <ProfileRow label="Rating">
                    {c.rating != null ? (
                      <>
                        <span className="text-amber-600">★</span> {ratingFormat.format(c.rating)}{' '}
                        <span className="text-slate-500">({countFormat.format(c.ratingCount ?? 0)} ulasan)</span>
                      </>
                    ) : null}
                  </ProfileRow>
                  <ProfileRow label="Jenis">{c.kind === 'investor' ? 'Investor' : 'Bisnis'}</ProfileRow>
                  <ProfileRow label="Kategori">{c.category}</ProfileRow>
                  <ProfileRow label="Lokasi">{[c.city, countryNames.of(c.country)].filter(Boolean).join(', ')}</ProfileRow>
                  <ProfileRow label="Alamat">{c.address}</ProfileRow>
                  <ProfileRow label="WhatsApp">{c.phone}</ProfileRow>
                  <ProfileRow label="Website">
                    {c.website && (
                      <a href={c.website} target="_blank" rel="noreferrer" className="text-amber-600 hover:underline">
                        {hostOf(c.website)}
                      </a>
                    )}
                  </ProfileRow>
                  <ProfileRow label="Email">{c.email}</ProfileRow>
                  <ProfileRow label="LinkedIn">
                    {c.linkedin && (
                      <a href={c.linkedin} target="_blank" rel="noreferrer" className="text-amber-600 hover:underline">
                        Lihat profil
                      </a>
                    )}
                  </ProfileRow>
                </dl>
              </article>
            ))}
            {selectedLeads.length === 0 && !testLead && (
              <p className="rounded-xl border border-dashed border-slate-200 px-4 py-10 text-center text-xs text-slate-500">
                Pilih lead di kiri untuk melihat profilnya sebelum menulis arahan.
              </p>
            )}
          </div>
        </div>
      </div>

      {channel === 'whatsapp' && (
        <div className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold">3. Template pesan pembuka</h3>
            <p className="text-xs text-slate-500">
              Meta mewajibkan pesan pertama memakai template yang sudah disetujui. Buat template baru di SendWia, menu Templates.
            </p>
          </div>
          {numbers.length > 1 && (
            <div className="flex items-center gap-2 text-sm">
              <span className="font-semibold">Kirim dari</span>
              <span className="w-64">
                <Select
                  ariaLabel="Nomor WhatsApp pengirim"
                  value={String(fromId ?? '')}
                  onChange={(value) => setFromId(value === 'all' ? 'all' : Number(value))}
                  options={[
                    { value: 'all', label: `Semua nomor (${numbers.length}, bergantian)` },
                    ...numbers.map((n) => ({ value: String(n.id), label: n.name })),
                  ]}
                />
              </span>
            </div>
          )}
          {chatgercepId !== undefined && fromId !== null && (
            <p className="text-xs text-slate-600">
              {fromId === chatgercepId
                ? 'Balasan lead dijawab ChatGercep, tanpa biaya SendWia. Foto produk di bawah tidak ikut dikirim.'
                : fromId === 'all' && numbers.some((n) => n.id === chatgercepId)
                  ? `Balasan lead ke ${numbers.find((n) => n.id === chatgercepId)!.name} dijawab ChatGercep, tanpa biaya SendWia. Balasan ke nomor lain dijawab AI di aplikasi ini.`
                  : 'Balasan lead dijawab AI di aplikasi ini: nomor ini bukan nomor yang terhubung ke ChatGercep.'}
            </p>
          )}
          {ready === false ? (
            <p className="text-xs text-slate-500">{cfg.notReady}</p>
          ) : (
            <TemplatePicker
              from={fromId}
              senders={numbers.map((n) => n.id).join(',')}
              template={template}
              onPick={pickTemplate}
              inputs={inputs}
              onInputs={setInputs}
              leads={selectedLeads}
            />
          )}
        </div>
      )}

      <div className="space-y-2">
        <label className="block space-y-1.5">
          <span className="text-sm font-semibold">{channel === 'whatsapp' ? '4. Arahan untuk balasan AI' : '3. Arahan untuk AI'}</span>
          <span className="block text-xs text-slate-500">
            {channel === 'whatsapp' ? (
              <>
                Dipakai AI saat lead membalas template pembuka. Tulis siapa kamu, apa yang ditawarkan, tujuannya, dan gaya bahasanya. AI hanya
                memakai fakta dari sini untuk membalas lead dalam batch ini.
              </>
            ) : (
              <>
                Tulis siapa kamu, apa yang ditawarkan, tujuannya, dan gaya bahasanya. AI hanya memakai fakta dari sini, untuk {cfg.opener}{' '}
                maupun balasan ke lead dalam batch ini.
              </>
            )}
          </span>
          <textarea
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder={BRIEF_PLACEHOLDER}
            className="h-40 w-full rounded-xl border border-slate-200 bg-paper p-3 text-sm outline-none transition focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
          />
        </label>

        {channel === 'whatsapp' && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-sm font-semibold text-slate-800">Foto produk atau foto promosi (multi image)</span>
                <span className="block text-xs text-slate-500">
                  Upload foto produk, katalog, atau flyer promo. Foto tidak ikut pesan pembuka: AI mengirimnya saat lead membalas dan memintanya.
                </span>
              </div>
              {images.length > 0 && (
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                  {images.length} foto dipilih
                </span>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              onChange={(e) => e.target.files && handleFiles(e.target.files)}
            />

            {images.length === 0 ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setIsDragging(true)
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setIsDragging(false)
                  if (e.dataTransfer.files) handleFiles(e.dataTransfer.files)
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed py-6 px-4 text-center transition ${
                  isDragging
                    ? 'border-amber-500 bg-amber-50'
                    : 'border-slate-300 bg-paper hover:border-amber-400 hover:bg-amber-50/30'
                }`}
              >
                <svg className="mb-2 h-8 w-8 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.75}
                    d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                  />
                </svg>
                <span className="text-sm font-semibold text-slate-800">
                  Klik untuk upload foto produk / promosi (bisa multi-foto)
                </span>
                <span className="mt-0.5 text-xs text-slate-500">
                  atau tarik & lepas file gambar ke sini (JPG atau PNG, maksimal 5 MB per foto; format lain diubah ke JPG)
                </span>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {images.map((img) => (
                    <div
                      key={img.id}
                      className="group relative overflow-hidden rounded-xl border border-slate-200 bg-paper shadow-xs"
                    >
                      <div
                        className="aspect-square cursor-pointer overflow-hidden bg-slate-100"
                        onClick={() => setZoomImage(img.preview)}
                        title="Klik untuk memperbesar"
                      >
                        <img
                          src={img.preview}
                          alt={img.name}
                          className="h-full w-full object-cover transition group-hover:scale-105"
                        />
                      </div>

                      {/* Status indicator */}
                      {img.status === 'uploading' && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 p-2 text-center text-white">
                          <svg className="h-5 w-5 animate-spin text-amber-400" viewBox="0 0 24 24" fill="none">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                          </svg>
                          <span className="mt-1 text-[10px] font-medium">Mengunggah...</span>
                        </div>
                      )}

                      {img.status === 'ready' && (
                        <span className="absolute top-1.5 left-1.5 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9px] font-semibold text-white shadow-xs">
                          ✓ Siap
                        </span>
                      )}

                      {img.status === 'error' && (
                        <div className="absolute inset-x-0 bottom-8 flex flex-col items-center bg-rose-600/90 p-1 text-center text-[10px] text-white">
                          <span className="truncate px-1" title={img.error}>
                            Gagal upload
                          </span>
                          <button
                            type="button"
                            onClick={() => retryUpload(img.id)}
                            className="mt-0.5 underline font-bold hover:text-rose-100"
                          >
                            Coba lagi
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => removeImage(img.id)}
                        className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/75 text-white shadow hover:bg-rose-600 transition"
                        title="Hapus foto"
                      >
                        ✕
                      </button>
                      <div className="p-1.5 text-[11px] leading-tight">
                        <p className="truncate font-medium text-slate-700" title={img.name}>
                          {img.name}
                        </p>
                        <p className="text-[10px] text-slate-400">{formatFileSize(img.size)}</p>
                      </div>
                    </div>
                  ))}

                  {/* Button to add more images */}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex aspect-square flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-paper p-2 text-center text-slate-500 transition hover:border-amber-400 hover:bg-amber-50/30 hover:text-amber-700"
                  >
                    <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                    </svg>
                    <span className="mt-1 text-xs font-semibold">+ Tambah foto</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {zoomImage && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
            onClick={() => setZoomImage(null)}
          >
            <div className="relative max-h-[90vh] max-w-[90vw]" onClick={(e) => e.stopPropagation()}>
              <img src={zoomImage} alt="Preview" className="max-h-[85vh] max-w-[85vw] rounded-xl object-contain shadow-2xl" />
              <button
                type="button"
                onClick={() => setZoomImage(null)}
                className="absolute -top-3 -right-3 flex h-8 w-8 items-center justify-center rounded-full bg-white text-slate-800 shadow-lg hover:bg-slate-200"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          {channel === 'email' && (
            <button
              onClick={tryOpener}
              disabled={busy !== null || selectedLeads.length === 0 || !briefReady}
              className="rounded-xl border border-amber-500 px-4 py-2.5 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-50"
            >
              {busy === 'preview' ? 'AI menulis...' : `Coba ${cfg.opener}`}
            </button>
          )}
          <button
            onClick={() => start()}
            disabled={busy !== null || startBlocker !== null}
            className="rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50"
          >
            {busy === 'start' ? 'Memproses...' : `${cfg.title} (${selected.length})`}
          </button>
          {startBlocker && <span className="text-xs text-slate-500">{startBlocker}</span>}
        </div>
        {channel === 'whatsapp' && (
          <p className="text-xs text-slate-500">
            Setiap pesan pembuka dikenai biaya. Aturan Meta: kirim hanya ke orang yang sudah setuju dihubungi (opt-in); nomor yang banyak diblokir atau
            dilaporkan bisa dibatasi.
          </p>
        )}

        {message && <p className={`text-sm ${message.ok ? 'text-emerald-600' : 'text-red-600'}`}>{message.text}</p>}

        {status && <QueueProgress status={status} channel={channel} onReload={loadStatus} />}

        {preview && (
          <div className="max-w-xl space-y-2 pt-1">
            <div className="text-xs font-semibold text-slate-500">
              Contoh {cfg.opener} untuk {preview.lead} (tidak dikirim)
            </div>
            <div className="rounded-2xl rounded-tl-sm bg-amber-100 px-4 py-3 text-sm whitespace-pre-wrap text-slate-800">
              {preview.subject && <div className="mb-2 border-b border-amber-200 pb-2 font-semibold">Subjek: {preview.subject}</div>}
              {preview.text}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
