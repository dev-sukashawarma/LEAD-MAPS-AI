'use client'

import { useEffect, useState } from 'react'
import { Select } from '@/components/select'

type Provider = { id: string; label: string; baseUrl: string; model: string; keyUrl: string }

type KeysView = {
  ai: {
    provider: string
    baseUrl: string
    model: string
    keyHint: string | null
    active: { source: 'settings' | 'env'; provider: string; model: string } | null
  }
  google: { keyHint: string | null; active: 'settings' | 'env' | null }
  providers: Provider[]
}

type Result = { ok: boolean; text: string } | null

const inputClass =
  'w-full rounded-lg border border-slate-200 bg-paper px-3.5 py-2.5 text-sm text-slate-800 transition focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-200'
const buttonClass =
  'rounded-lg border border-slate-200 bg-paper px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50'
const primaryClass = 'rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-amber-600 disabled:opacity-50'

function StatusPill({ on, label }: { on: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${on ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-emerald-500' : 'bg-red-500'}`} />
      {label}
    </span>
  )
}

function ResultLine({ result }: { result: Result }) {
  if (!result) return null
  return (
    <p
      role="status"
      className={`whitespace-pre-line rounded-lg px-3 py-2 text-xs leading-relaxed ${result.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}
    >
      {result.text}
    </p>
  )
}

async function post(url: string, body: unknown, method = 'POST') {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { ok: res.ok, data: (await res.json().catch(() => ({}))) as Record<string, unknown> }
}

/** The two keys a customer brings: Google Places for finding leads, and an AI key for chatting. */
export function KeysCard() {
  const [view, setView] = useState<KeysView | null>(null)
  const [googleKey, setGoogleKey] = useState('')
  const [googleResult, setGoogleResult] = useState<Result>(null)
  const [provider, setProvider] = useState('openai')
  const [aiKey, setAiKey] = useState('')
  const [model, setModel] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [aiResult, setAiResult] = useState<Result>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const apply = (v: KeysView) => {
    setView(v)
    setProvider(v.ai.provider)
    setModel(v.ai.model)
    setBaseUrl(v.ai.baseUrl)
  }

  useEffect(() => {
    fetch('/api/settings/keys')
      .then((r) => r.json())
      .then(apply)
      .catch(() => {})
  }, [])

  if (!view) return <p className="text-xs text-slate-500">Memuat...</p>

  const preset = view.providers.find((p) => p.id === provider) ?? view.providers[0]
  const aiDraft = { aiProvider: provider, aiApiKey: aiKey, aiModel: model, aiBaseUrl: baseUrl }

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name)
    try {
      await fn()
    } finally {
      setBusy(null)
    }
  }

  const saveGoogle = () =>
    run('google-save', async () => {
      const { ok, data } = await post('/api/settings/keys', { googlePlacesApiKey: googleKey }, 'PUT')
      if (ok) {
        apply(data as unknown as KeysView)
        setGoogleKey('')
        setGoogleResult({ ok: true, text: 'API key Google tersimpan.' })
      } else setGoogleResult({ ok: false, text: String(data.error ?? 'Gagal menyimpan.') })
    })

  const testGoogle = () =>
    run('google-test', async () => {
      const { data } = await post('/api/settings/keys/test', { target: 'google', googlePlacesApiKey: googleKey })
      setGoogleResult({ ok: Boolean(data.ok), text: String(data.ok ? data.detail : data.error) })
    })

  const loadModels = () =>
    run('models', async () => {
      const { ok, data } = await post('/api/settings/keys/models', aiDraft)
      if (ok) {
        const list = (data.models as string[]) ?? []
        setModels(list)
        setAiResult({ ok: true, text: list.length ? `${list.length} model tersedia. Pilih di kolom Model.` : 'Tidak ada model yang bisa dipakai.' })
      } else setAiResult({ ok: false, text: String(data.error ?? 'Gagal memuat model.') })
    })

  const testAi = () =>
    run('ai-test', async () => {
      const { data } = await post('/api/settings/keys/test', { target: 'ai', ...aiDraft })
      setAiResult(
        data.ok
          ? { ok: true, text: `Berhasil. Contoh balasan AI untuk pesan "iya kak, harganya berapa ya?":\n\n${String(data.detail)}` }
          : { ok: false, text: String(data.error) },
      )
    })

  const saveAi = () =>
    run('ai-save', async () => {
      const { ok, data } = await post('/api/settings/keys', aiDraft, 'PUT')
      if (ok) {
        apply(data as unknown as KeysView)
        setAiKey('')
        setAiResult({ ok: true, text: 'Pengaturan AI tersimpan. AI langsung memakai key ini untuk membalas chat.' })
      } else setAiResult({ ok: false, text: String(data.error ?? 'Gagal menyimpan.') })
    })

  const pickProvider = (id: string) => {
    setProvider(id)
    setModels([])
    setAiResult(null)
    const next = view.providers.find((p) => p.id === id)
    setModel(next?.model ?? '')
  }

  const aiActive = view.ai.active
  return (
    <div className="space-y-8">
      {/* Google Places */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-800">1. API key Google (untuk mencari lead)</h3>
          <StatusPill on={Boolean(view.google.active)} label={view.google.active ? (view.google.active === 'env' ? 'Aktif (server)' : 'Aktif') : 'Belum diisi'} />
        </div>
        <p className="text-xs leading-relaxed text-slate-500">
          Buat di{' '}
          <a className="font-semibold text-amber-700 underline" href="https://console.cloud.google.com/apis/library/places.googleapis.com" target="_blank" rel="noreferrer">
            Google Cloud Console
          </a>
          : aktifkan <b>Places API (New)</b>, sambungkan billing, lalu buat API key di APIs &amp; Services → Credentials.
        </p>
        <input
          type="password"
          autoComplete="off"
          className={inputClass}
          value={googleKey}
          onChange={(e) => setGoogleKey(e.target.value)}
          placeholder={view.google.keyHint ? `Tersimpan: ${view.google.keyHint} (isi untuk mengganti)` : 'AIza...'}
        />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} disabled={busy !== null || (!googleKey && !view.google.active)} onClick={testGoogle}>
            {busy === 'google-test' ? 'Mengetes...' : 'Tes'}
          </button>
          <button type="button" className={primaryClass} disabled={busy !== null || !googleKey} onClick={saveGoogle}>
            {busy === 'google-save' ? 'Menyimpan...' : 'Simpan key Google'}
          </button>
        </div>
        <ResultLine result={googleResult} />
      </div>

      {/* AI */}
      <div className="space-y-3 border-t border-slate-100 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-800">2. Token AI (untuk chat &amp; balas otomatis)</h3>
          <StatusPill
            on={Boolean(aiActive)}
            label={aiActive ? `Aktif: ${aiActive.model}${aiActive.source === 'env' ? ' (server)' : ''}` : 'Belum diisi'}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="text-sm">
            <span className="mb-1.5 block font-semibold text-slate-800">Penyedia AI</span>
            <Select
              ariaLabel="Penyedia AI"
              value={provider}
              onChange={pickProvider}
              options={view.providers.map((p) => ({ value: p.id, label: p.label }))}
            />
          </div>
          <div className="text-sm">
            <span className="mb-1.5 block font-semibold text-slate-800">Model</span>
            <input
              className={inputClass}
              list="ai-models"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={preset?.model || 'nama-model'}
            />
            <datalist id="ai-models">
              {models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>
        </div>
        {provider === 'custom' && (
          <div className="text-sm">
            <span className="mb-1.5 block font-semibold text-slate-800">Alamat endpoint (base URL)</span>
            <input className={inputClass} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://.../v1" />
          </div>
        )}
        <div className="text-sm">
          <span className="mb-1.5 block font-semibold text-slate-800">API key AI</span>
          <input
            type="password"
            autoComplete="off"
            className={inputClass}
            value={aiKey}
            onChange={(e) => setAiKey(e.target.value)}
            placeholder={view.ai.keyHint ? `Tersimpan: ${view.ai.keyHint} (isi untuk mengganti)` : 'Tempel API key di sini'}
          />
          {preset?.keyUrl && (
            <p className="mt-1.5 text-xs text-slate-500">
              Ambil key di{' '}
              <a className="font-semibold text-amber-700 underline" href={preset.keyUrl} target="_blank" rel="noreferrer">
                {new URL(preset.keyUrl).host}
              </a>
              . Biaya pemakaian AI ditagih oleh penyedia ke akunmu sendiri.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} disabled={busy !== null} onClick={loadModels}>
            {busy === 'models' ? 'Memuat...' : 'Muat daftar model'}
          </button>
          <button type="button" className={buttonClass} disabled={busy !== null} onClick={testAi}>
            {busy === 'ai-test' ? 'Mengetes...' : 'Tes balasan AI'}
          </button>
          <button type="button" className={primaryClass} disabled={busy !== null} onClick={saveAi}>
            {busy === 'ai-save' ? 'Menyimpan...' : 'Simpan pengaturan AI'}
          </button>
        </div>
        <ResultLine result={aiResult} />
      </div>
    </div>
  )
}
