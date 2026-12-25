'use client'

import { useEffect, useRef, useState } from 'react'

/** Marks the page ready and fades in every [data-reveal] block as it scrolls into view. */
export function RevealObserver() {
  useEffect(() => {
    const root = document.querySelector('.lp-root')
    const items = document.querySelectorAll<HTMLElement>('[data-reveal]')
    if (!root || !('IntersectionObserver' in window)) return
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add('is-in')
            io.unobserve(e.target)
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' },
    )
    items.forEach((el) => io.observe(el))
    root.classList.add('lp-ready')
    return () => io.disconnect()
  }, [])
  return null
}

/** Counts up to `to` the first time it is seen. */
export function CountUp({ to, suffix = '', duration = 1600 }: { to: number; suffix?: string; duration?: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [value, setValue] = useState(to)

  useEffect(() => {
    const el = ref.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setValue(0)
    let raf = 0
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      io.disconnect()
      const start = performance.now()
      const tick = (now: number) => {
        const p = Math.min(1, (now - start) / duration)
        setValue(Math.round(to * (1 - Math.pow(1 - p, 4))))
        if (p < 1) raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)
    })
    io.observe(el)
    return () => {
      io.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [to, duration])

  return (
    <span ref={ref}>
      {value.toLocaleString('id-ID')}
      {suffix}
    </span>
  )
}

const LEADS = [
  { name: 'Kopi Senja Roastery', place: 'Bandung · Coblong', phone: '+62 812-•••-4410', tag: 'Kafe' },
  { name: 'Bengkel Maju Jaya', place: 'Surabaya · Rungkut', phone: '+62 857-•••-1982', tag: 'Otomotif' },
  { name: 'Klinik Gigi Senyum', place: 'Jakarta Selatan · Tebet', phone: '+62 821-•••-7735', tag: 'Kesehatan' },
  { name: 'Hotel Laguna Asri', place: 'Denpasar · Sanur', phone: '+62 361-•••-208', tag: 'Hospitality' },
  { name: 'Salon Ayu Cantik', place: 'Yogyakarta · Depok', phone: '+62 878-•••-5521', tag: 'Kecantikan' },
  { name: 'Toko Bangunan Sentosa', place: 'Medan · Helvetia', phone: '+62 813-•••-0094', tag: 'Material' },
]

/** The newest "found" lead, shown under the globe (never over it), plus a live counter. */
export function LeadTicker() {
  const [i, setI] = useState(0)
  const [found, setFound] = useState(2847)

  useEffect(() => {
    const id = setInterval(() => {
      setI((n) => (n + 1) % LEADS.length)
      setFound((n) => n + 3 + Math.floor(Math.random() * 9))
    }, 2400)
    return () => clearInterval(id)
  }, [])

  const lead = LEADS[i]

  return (
    <>
      <div className="absolute -top-3 left-1/2 z-10 -translate-x-1/2 rounded-full border border-(--line-strong) bg-(--ink)/90 px-4 py-2 backdrop-blur sm:left-auto sm:right-2 sm:translate-x-0">
        <p className="lp-mono flex items-center gap-2 text-[11px] tracking-wider text-(--muted) uppercase">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-(--green) opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-(--green)" />
          </span>
          Lead ditemukan <span className="text-(--gold-hi) tabular-nums">{found.toLocaleString('id-ID')}</span>
        </p>
      </div>

      <div className="relative z-10 mx-auto mt-4 w-[min(22rem,100%)]">
        {[lead].map((lead) => (
          <div
            key={`${lead.name}-${i}`}
            className="lp-msg flex items-center gap-3 rounded-2xl border border-(--line) bg-(--ink-2)/95 p-3 shadow-2xl shadow-black/50 backdrop-blur"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-(--gold)/15 text-(--gold-hi)">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                <path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21Z" />
                <circle cx="12" cy="9.5" r="2.5" />
              </svg>
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{lead.name}</p>
              <p className="lp-mono truncate text-[11px] text-(--muted)">
                {lead.place} · {lead.phone}
              </p>
            </div>
            <span className="rounded-full bg-(--green)/15 px-2 py-0.5 text-[10px] font-bold text-(--green)">
              {lead.tag}
            </span>
          </div>
        ))}
      </div>
    </>
  )
}

type Msg =
  | { from: 'ai' | 'lead'; text: string }
  /** The first message is the Meta-approved template; the AI only answers after that. */
  | { from: 'template'; text: string }
  | { from: 'ai'; photo: string }
  | { from: 'system'; text: string }

const SCRIPT: Msg[] = [
  {
    from: 'template',
    text: 'Halo Kopi Senja Roastery 👋 Saya Rina dari Arang Prima, supplier arang batok untuk usaha di Bandung. Boleh saya kirim info dan harganya?',
  },
  { from: 'lead', text: 'Boleh. Harganya berapa per kg ya?' },
  { from: 'ai', text: 'Batok premium Rp14.500/kg, minimal 50 kg. Ini foto produknya 👇' },
  { from: 'ai', photo: 'Arang batok premium · 50 kg' },
  { from: 'lead', text: 'Bisa kirim ke Bandung? Kira-kira berapa lama?' },
  { from: 'ai', text: 'Bisa Kak, 2 hari sampai. Mau saya siapkan penawaran resminya sekarang?' },
  { from: 'system', text: 'Lead hangat — notifikasi Telegram terkirim ke tim' },
]

/** A WhatsApp-style conversation that plays itself, with the AI typing before each reply. */
export function ChatDemo() {
  const [shown, setShown] = useState(1)
  const [typing, setTyping] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    const timers: ReturnType<typeof setTimeout>[] = []
    const wait = (ms: number) => new Promise<void>((r) => timers.push(setTimeout(r, ms)))

    async function play() {
      while (!cancelled) {
        setShown(1)
        await wait(1800)
        for (let n = 1; n < SCRIPT.length && !cancelled; n++) {
          const next = SCRIPT[n]
          if (next.from === 'ai') {
            setTyping(true)
            await wait(1300)
            setTyping(false)
          } else {
            await wait(next.from === 'system' ? 700 : 1500)
          }
          setShown(n + 1)
          await wait(400)
        }
        await wait(4200)
      }
    }
    play()
    return () => {
      cancelled = true
      timers.forEach(clearTimeout)
    }
  }, [])

  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [shown, typing])

  return (
    <div className="relative mx-auto w-full max-w-sm overflow-hidden rounded-[2.2rem] border border-(--line-strong) bg-[#0b0f0d] shadow-[0_40px_120px_-30px_rgba(211,176,108,0.45)]">
      <div className="flex items-center gap-3 border-b border-white/5 bg-[#111814] px-5 py-4">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-(--gold)/20 text-sm font-bold text-(--gold-hi)">
          KS
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">Kopi Senja Roastery</p>
          <p className="text-[11px] text-(--green)">{typing ? 'AI sedang mengetik…' : 'online'}</p>
        </div>
        <span className="lp-mono rounded-full border border-(--line-strong) px-2.5 py-1 text-[10px] tracking-wider text-(--gold-hi) uppercase">
          AI aktif
        </span>
      </div>

      <div ref={scroller} className="h-[26rem] space-y-2.5 overflow-hidden px-4 py-5" aria-hidden="true">
        {SCRIPT.slice(0, shown).map((m, k) => {
          if (m.from === 'system') {
            return (
              <div key={k} className="lp-msg flex justify-center pt-1">
                <span className="lp-mono rounded-full bg-(--gold)/15 px-3 py-1.5 text-center text-[10.5px] text-(--gold-hi)">
                  🔔 {m.text}
                </span>
              </div>
            )
          }
          const mine = m.from !== 'lead'
          return (
            <div key={k} className={`lp-msg flex ${mine ? 'justify-end' : 'justify-start'}`}>
              {'photo' in m ? (
                <div className="w-48 overflow-hidden rounded-2xl rounded-tr-md bg-[#1f3a2c] p-1.5">
                  <div className="grid h-28 place-items-center rounded-xl bg-[radial-gradient(circle_at_30%_30%,#3b3326,#14110c)]">
                    <div className="flex gap-1.5">
                      {[0, 1, 2, 3].map((b) => (
                        <span key={b} className="h-6 w-6 rotate-12 rounded-md bg-[#26221d] shadow-inner shadow-black ring-1 ring-white/5" />
                      ))}
                    </div>
                  </div>
                  <p className="px-1.5 pt-1.5 pb-0.5 text-[11px] text-white/80">{m.photo}</p>
                </div>
              ) : (
                <p
                  className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed ${
                    mine ? 'rounded-tr-md bg-[#1f3a2c] text-white' : 'rounded-tl-md bg-[#1c1f1d] text-white/90'
                  }`}
                >
                  {m.text}
                  {m.from === 'template' && (
                    <span className="lp-mono mt-1.5 block text-[10px] text-white/55">Template disetujui Meta</span>
                  )}
                </p>
              )}
            </div>
          )
        })}
        {typing && (
          <div className="lp-msg flex justify-end">
            <span className="flex gap-1 rounded-2xl rounded-tr-md bg-[#1f3a2c] px-4 py-3">
              <span className="lp-dot" />
              <span className="lp-dot" />
              <span className="lp-dot" />
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
