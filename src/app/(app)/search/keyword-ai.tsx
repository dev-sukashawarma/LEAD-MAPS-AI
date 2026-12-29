'use client'

import { useRef, useState } from 'react'
import type { KeywordPlan } from '@/lib/ai/keywords'

/** Filled in at once; the other suggestions are one click away. */
const FILLED = 5

export const splitTerms = (text: string) => text.split(',').map((t) => t.trim()).filter(Boolean)

type Area = { country: string; outletId?: number; radiusKm?: number | null; city?: string | null; district?: string | null }

/** Lets the AI fill in the keywords: kinds of places likely to buy what the owner offers, each with its reason. */
export function KeywordAi({
  goal,
  onGoal,
  keyword,
  onKeyword,
  area,
  blocked,
}: {
  goal: string
  onGoal: (goal: string) => void
  keyword: string
  onKeyword: (keyword: string) => void
  area: Area
  /** Why it cannot suggest anything yet. */
  blocked: string | null
}) {
  const [plan, setPlan] = useState<KeywordPlan | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Everything suggested so far, so "Saran lain" brings new ones.
  const shown = useRef<string[]>([])

  const terms = splitTerms(keyword)
  const has = (term: string) => terms.some((t) => t.toLowerCase() === term)

  async function suggest(more: boolean) {
    if (busy || blocked) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/searches/keywords', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal, ...area, avoid: more ? shown.current.slice(-40) : [] }),
      })
      const data = (await res.json().catch(() => null)) as (KeywordPlan & { error?: string }) | null
      if (!res.ok || !data) return setError(data?.error ?? 'AI belum bisa memberi saran. Coba lagi sebentar.')
      shown.current = [...(more ? shown.current : []), ...data.keywords.map((k) => k.keyword)]
      setPlan(data)
      onKeyword(data.keywords.slice(0, FILLED).map((k) => k.keyword).join(', '))
    } catch {
      setError('Koneksi terputus, coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  const toggle = (term: string) => onKeyword((has(term) ? terms.filter((t) => t.toLowerCase() !== term) : [...terms, term]).join(', '))

  return (
    <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 text-sm">
      <div className="space-y-1.5">
        <label htmlFor="search-goal" className="font-medium">
          Apa yang mau ditawarkan?
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="search-goal"
            value={goal}
            onChange={(e) => onGoal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault() // not the lead search around it
              suggest(false)
            }}
            maxLength={500}
            placeholder="Contoh: paket makan siang untuk rapat dan acara"
            className="w-full rounded-xl border border-slate-200 bg-paper px-3.5 py-2.5 text-sm outline-none transition focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
          />
          <button
            type="button"
            onClick={() => suggest(false)}
            disabled={busy || blocked !== null}
            className="shrink-0 rounded-xl border border-amber-500 bg-paper px-4 py-2.5 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-50"
          >
            {busy ? 'AI sedang berpikir...' : 'Isi otomatis dengan AI'}
          </button>
        </div>
        <p className="text-xs text-slate-500">
          {blocked ?? 'AI memilih jenis tempat yang paling mungkin membeli, dari tawaranmu, lokasinya, dan hasil chat sebelumnya.'}
        </p>
      </div>

      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}

      {plan && (
        <div className={`space-y-2.5 transition-opacity ${busy ? 'opacity-50' : ''}`} aria-live="polite">
          {plan.audience && <p className="text-slate-700">{plan.audience}</p>}
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {plan.keywords.map((k) => {
              const on = has(k.keyword)
              return (
                <li key={k.keyword}>
                  <button
                    type="button"
                    onClick={() => toggle(k.keyword)}
                    aria-pressed={on}
                    className={`h-full w-full rounded-xl border bg-paper px-3 py-2 text-left transition-colors ${on ? 'border-amber-500' : 'border-slate-200 hover:border-amber-300'}`}
                  >
                    <span className={`block font-semibold ${on ? 'text-amber-800' : 'text-slate-700'}`}>
                      {on ? '✓ ' : '+ '}
                      {k.keyword}
                    </span>
                    {k.why && <span className="block text-xs text-slate-500">{k.why}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
          <button type="button" onClick={() => suggest(true)} disabled={busy} className="text-xs font-semibold text-amber-700 hover:underline disabled:opacity-50">
            Saran lain
          </button>
        </div>
      )}
    </div>
  )
}
