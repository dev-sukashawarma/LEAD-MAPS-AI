'use client'

import { useEffect, useState } from 'react'
import { Select } from '@/components/select'

type LeadOption = { id: number; name: string; city: string | null; kind: 'business' | 'investor' }

const PRODUCT_PLACEHOLDER = `Contoh:
PT Contoh Arang Nusantara, eksportir briket arang batok kelapa dari Indonesia.
Produk: briket kubus 25mm & 26mm untuk shisha dan BBQ, kadar abu < 2%.
MOQ 1 kontainer 20ft, kirim ke UAE, Arab Saudi, dan Eropa. Sampel gratis.`

const INSTRUCTIONS_PLACEHOLDER = `Contoh:
- Tujuan: dapatkan kebutuhan volume per bulan lalu tawarkan kirim sampel.
- Gaya: sopan, singkat, seperti sales manusia, bukan robot.
- Jangan sebut harga; kalau ditanya harga, minta volume dan negara tujuan dulu.
- Kalau mereka tertarik, minta nama PIC dan email untuk dikirimi katalog.`

/** Reads a JSON body without throwing on empty or HTML error responses. */
async function readJson(res: Response): Promise<{ error?: string; message?: string }> {
  try {
    return await res.json()
  } catch {
    return { error: `Server membalas ${res.status}` }
  }
}

const textareaClass =
  'w-full rounded-xl border border-slate-200 bg-paper p-3 text-sm outline-none transition focus:border-amber-400 focus:ring-4 focus:ring-amber-100'

export function AiBriefCard() {
  const [productInfo, setProductInfo] = useState('')
  const [aiInstructions, setAiInstructions] = useState('')
  const [saved, setSaved] = useState({ productInfo: '', aiInstructions: '' })
  const [leads, setLeads] = useState<LeadOption[]>([])
  const [leadId, setLeadId] = useState<number | null>(null)
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((s: { productInfo: string; aiInstructions: string }) => {
        setProductInfo(s.productInfo)
        setAiInstructions(s.aiInstructions)
        setSaved({ productInfo: s.productInfo, aiInstructions: s.aiInstructions })
        // Open the panel straight away while the AI still has nothing to go on.
        if (!s.productInfo.trim()) setOpen(true)
      })
    fetch('/api/leads')
      .then((r) => r.json())
      .then((all: LeadOption[]) => {
        const options = all.slice(0, 100)
        setLeads(options)
        setLeadId(options[0]?.id ?? null)
      })
  }, [])

  const dirty = productInfo !== saved.productInfo || aiInstructions !== saved.aiInstructions

  async function save() {
    setSaving(true)
    setMessage(null)
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productInfo, aiInstructions }),
      })
      if (!res.ok) {
        setMessage({ ok: false, text: (await readJson(res)).error ?? 'Gagal menyimpan' })
        return
      }
    } catch {
      setMessage({ ok: false, text: 'Koneksi terputus, coba lagi.' })
      return
    } finally {
      setSaving(false)
    }
    setSaved({ productInfo, aiInstructions })
    setMessage({ ok: true, text: 'Arahan disimpan. AI memakainya untuk pesan pembuka dan balasan berikutnya.' })
  }

  async function tryOpener() {
    if (!leadId) return
    setPreviewing(true)
    setPreview(null)
    setMessage(null)
    try {
      const res = await fetch('/api/ai/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadId, productInfo, aiInstructions }),
      })
      const data = await readJson(res)
      if (!res.ok || !data.message) setMessage({ ok: false, text: data.error ?? 'Gagal membuat contoh' })
      else setPreview(data.message)
    } catch {
      setMessage({ ok: false, text: 'Koneksi terputus, coba lagi.' })
    } finally {
      setPreviewing(false)
    }
  }

  return (
    <section className="rounded-2xl bg-paper p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Arahan AI</h2>
          <p className="text-sm text-slate-500">
            {saved.productInfo.trim()
              ? 'Jelaskan bisnismu dan arahkan cara AI memulai serta membalas chat.'
              : 'AI belum tahu apa yang kamu tawarkan. Isi dulu sebelum memulai chat.'}
          </p>
        </div>
        <button
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium hover:bg-slate-50"
        >
          {open ? 'Tutup' : 'Ubah arahan'}
        </button>
      </div>

      {open && (
        <div className="mt-5 space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">Tentang bisnis & penawaran</span>
              <span className="block text-xs text-slate-500">Fakta yang boleh disebut AI: produk, spesifikasi, MOQ, negara tujuan.</span>
              <textarea className={`${textareaClass} h-44`} value={productInfo} onChange={(e) => setProductInfo(e.target.value)} placeholder={PRODUCT_PLACEHOLDER} />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">Arahan untuk AI</span>
              <span className="block text-xs text-slate-500">Tujuan chat, gaya bahasa, hal yang harus atau tidak boleh dilakukan.</span>
              <textarea
                className={`${textareaClass} h-44`}
                value={aiInstructions}
                onChange={(e) => setAiInstructions(e.target.value)}
                placeholder={INSTRUCTIONS_PLACEHOLDER}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={save}
              disabled={saving || !dirty}
              className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan arahan'}
            </button>
            <span className="text-sm text-slate-400">|</span>
            <Select
              ariaLabel="Lead contoh"
              className="w-72 max-w-full"
              searchable
              value={leadId ? String(leadId) : ''}
              onChange={(value) => setLeadId(Number(value))}
              placeholder="Pilih lead contoh"
              options={leads.map((l) => ({
                value: String(l.id),
                label: `${l.name}${l.city ? ` (${l.city})` : ''}`,
                hint: l.kind === 'investor' ? 'Investor' : undefined,
              }))}
            />
            <button
              onClick={tryOpener}
              disabled={previewing || !leadId}
              className="rounded-xl border border-amber-500 px-4 py-2 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-50"
            >
              {previewing ? 'AI menulis...' : 'Coba pesan pembuka'}
            </button>
            {dirty && <span className="text-xs text-slate-500">Contoh memakai isian di atas meski belum disimpan.</span>}
          </div>

          {message && <p className={`text-sm ${message.ok ? 'text-emerald-600' : 'text-red-600'}`}>{message.text}</p>}

          {preview && (
            <div className="max-w-xl space-y-1">
              <div className="text-xs font-semibold text-slate-500">Contoh pesan pembuka (tidak dikirim)</div>
              <div className="rounded-2xl rounded-tl-sm bg-amber-100 px-4 py-3 text-sm whitespace-pre-wrap text-slate-800">{preview}</div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
