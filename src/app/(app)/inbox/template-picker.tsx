'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Select } from '@/components/select'
import type { VariableSource } from '@/lib/db/schema'
import { renderTemplate, type TemplateView } from '@/lib/sendwia/templates'

type LeadFields = { name: string; city: string | null; category: string | null }

/** What fills one template variable. The typed text is kept while another source is tried. */
export type VariableInput = { source: 'name' | 'city' | 'category' | 'text'; text: string }

const SOURCES = [
  { value: 'name', label: 'Nama usaha' },
  { value: 'city', label: 'Kota' },
  { value: 'category', label: 'Kategori' },
  { value: 'text', label: 'Teks sendiri' },
]

/** A first guess from the variable's name; the first one is nearly always who the message greets. */
export function defaultInputs(template: TemplateView): VariableInput[] {
  return template.keys.map((key, i) => ({
    source: /kota|city/i.test(key) ? 'city' : /kategori|category/i.test(key) ? 'category' : i === 0 ? 'name' : 'text',
    text: '',
  }))
}

export function inputsReady(inputs: VariableInput[]): boolean {
  return inputs.every((v) => v.source !== 'text' || v.text.trim() !== '')
}

export function variableSources(inputs: VariableInput[]): VariableSource[] {
  return inputs.map((v) => (v.source === 'text' ? { text: v.text.trim() } : { field: v.source }))
}

/** Same values as buildTemplateParams (campaigns/repo.ts), which is server code; a text not typed yet keeps its {{variable}}. */
function previewParams(template: TemplateView, inputs: VariableInput[], lead: LeadFields): string[] {
  return template.keys.map((key, i) => {
    const input = inputs[i]
    if (!input || (input.source === 'text' && !input.text.trim())) return `{{${key}}}`
    const value = input.source === 'text' ? input.text : (lead[input.source] ?? '')
    return value.replace(/\s+/g, ' ').trim() || '-'
  })
}

const HEADER_LABELS: Record<string, string> = { IMAGE: 'Foto', VIDEO: 'Video', DOCUMENT: 'Dokumen', LOCATION: 'Lokasi' }

function HeaderPreview({ header }: { header: NonNullable<TemplateView['header']> }) {
  const [broken, setBroken] = useState(false)
  if (header.text) return <p className="font-semibold">{header.text}</p>
  if (header.format === 'IMAGE' && header.mediaUrl && !broken) {
    return (
      <img
        src={header.mediaUrl}
        alt="Foto di atas template"
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="max-h-48 w-full rounded-lg object-contain"
      />
    )
  }
  const label = HEADER_LABELS[header.format]
  return label ? <p className="text-xs text-slate-500">[{label}]</p> : null
}

/** Step "Template pesan pembuka": choose an approved template, fill its variables, see the result. */
export function TemplatePicker({
  from,
  senders,
  template,
  onPick,
  inputs,
  onInputs,
  leads,
}: {
  /** Which number sends: its id, "all", or null while that is still loading. */
  from: number | 'all' | null
  /** Connected numbers; "all" stands for other templates when these change. */
  senders: string
  template: TemplateView | null
  /** `keepInputs`: the same template, read again. */
  onPick: (template: TemplateView | null, keepInputs?: boolean) => void
  inputs: VariableInput[]
  onInputs: (inputs: VariableInput[]) => void
  leads: LeadFields[]
}) {
  const [templates, setTemplates] = useState<TemplateView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const picked = useRef(template)
  useEffect(() => {
    picked.current = template
  }, [template])
  // Only the answer to the latest request counts, also when the sender is switched quickly.
  const request = useRef(0)

  const load = useCallback(async () => {
    if (from === null) return
    const id = ++request.current
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/whatsapp/templates?from=${from}`)
      const data = (await res.json().catch(() => null)) as TemplateView[] | { error?: string } | null
      if (id !== request.current) return
      if (!res.ok || !Array.isArray(data)) {
        setTemplates(null)
        setError((!Array.isArray(data) && data?.error) || 'Template tidak bisa dimuat. Coba lagi.')
        return
      }
      setTemplates(data)
      const usable = data.filter((t) => !t.unsupported)
      const before = picked.current
      const same = before && usable.find((t) => t.id === before.id)
      if (same) onPick(same, same.keys.join() === before.keys.join())
      else onPick(usable.length === 1 ? usable[0] : null)
    } catch {
      if (id === request.current) {
        setTemplates(null)
        setError('Koneksi terputus, coba lagi.')
      }
    } finally {
      if (id === request.current) setLoading(false)
    }
  }, [from, onPick])

  useEffect(() => {
    load()
    return () => {
      request.current++
    }
  }, [load, senders])

  const lead = leads[0]
  const update = (i: number, patch: Partial<VariableInput>) => onInputs(inputs.map((v, j) => (j === i ? { ...v, ...patch } : v)))
  const missing = (source: VariableInput['source']) => (source === 'text' ? 0 : leads.filter((l) => !l[source]?.trim()).length)

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>{templates ? `${templates.length} template disetujui Meta` : loading || !error ? 'Memuat template...' : 'Template belum termuat'}</span>
          <button type="button" onClick={load} disabled={loading} className="font-semibold text-amber-600 hover:text-amber-700 disabled:opacity-50">
            {loading ? 'Memuat...' : error ? 'Coba lagi' : 'Muat ulang'}
          </button>
        </div>
        {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-xs text-red-700">{error}</p>}
        {templates?.length === 0 && (
          <p className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-500">
            Belum ada template yang disetujui Meta{from === 'all' ? ' untuk semua nomor ini' : ''}. Buat di{' '}
            <a href="https://app.sendwia.com" target="_blank" rel="noreferrer" className="font-semibold text-amber-700 underline">
              SendWia
            </a>
            , menu Templates, tunggu disetujui, lalu klik Muat ulang.
          </p>
        )}
        {templates && templates.length > 0 && (
          <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
            {templates.map((t) => (
              <li key={t.id}>
                <label className={`flex items-start gap-3 px-3 py-2.5 ${t.unsupported ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-slate-50'}`}>
                  <input
                    type="radio"
                    name="wa-template"
                    className="mt-1 accent-amber-500"
                    checked={template?.id === t.id}
                    disabled={Boolean(t.unsupported)}
                    onChange={() => onPick(t)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className={`flex items-center gap-2 ${t.unsupported ? 'opacity-60' : ''}`}>
                      <span className="truncate text-sm font-medium">{t.name}</span>
                      {t.category && (
                        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 capitalize">
                          {t.category.toLowerCase()}
                        </span>
                      )}
                      <span className="shrink-0 text-[10px] text-slate-400">{t.language}</span>
                    </span>
                    {t.unsupported ? (
                      <span className="block text-xs text-red-600">{t.unsupported}</span>
                    ) : (
                      <span className="block truncate text-xs text-slate-500">{t.body}</span>
                    )}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>

      {template ? (
        <div className="space-y-3">
          {template.keys.map((key, i) => {
            const input = inputs[i]
            if (!input) return null
            const empty = missing(input.source)
            return (
              <div key={key} className="space-y-1">
                <div className="grid items-center gap-2 sm:grid-cols-[7rem_10rem_minmax(0,1fr)]">
                  <span className="truncate font-mono text-xs text-slate-600" title={key}>{`{{${key}}}`}</span>
                  <Select
                    ariaLabel={`Isi variabel ${key}`}
                    value={input.source}
                    onChange={(value) => update(i, { source: value as VariableInput['source'] })}
                    options={SOURCES}
                  />
                  {input.source === 'text' && (
                    <input
                      value={input.text}
                      onChange={(e) => update(i, { text: e.target.value })}
                      placeholder={template.examples[i] ? `Contoh: ${template.examples[i]}` : 'Tulis isinya'}
                      aria-label={`Teks untuk variabel ${key}`}
                      maxLength={300}
                      className="w-full rounded-xl border border-slate-200 bg-paper px-3.5 py-2.5 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
                    />
                  )}
                </div>
                {empty > 0 && <p className="text-xs text-amber-700">{empty} lead terpilih tidak punya data ini, jadi terisi &quot;-&quot;.</p>}
              </div>
            )
          })}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-500">
              {lead ? `Isi pesan untuk ${lead.name}` : 'Contoh isi pesan (pilih lead untuk melihat isi aslinya)'}
            </p>
            <div className="space-y-2 rounded-2xl rounded-tl-sm bg-amber-100 px-4 py-3 text-sm break-words text-slate-800">
              {template.header && <HeaderPreview key={template.id} header={template.header} />}
              <p className="whitespace-pre-wrap">
                {renderTemplate(template, previewParams(template, inputs, lead ?? { name: '[Nama usaha]', city: '[Kota]', category: '[Kategori]' }))}
              </p>
              {template.footer && <p className="text-xs text-slate-500">{template.footer}</p>}
            </div>
            {template.buttons.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {template.buttons.map((text, i) => (
                  <span key={i} className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">
                    {text}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <p className="self-start rounded-xl border border-dashed border-slate-200 px-4 py-10 text-center text-xs text-slate-500">
          Pilih template di kiri untuk mengisi variabelnya dan melihat isi pesannya.
        </p>
      )}
    </div>
  )
}
