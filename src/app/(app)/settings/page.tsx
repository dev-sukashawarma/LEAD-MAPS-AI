'use client'

import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Select } from '@/components/select'
import { TelegramCard } from './telegram-card'
import { UsersCard } from './users-card'

type Settings = {
  dailyCap: number
  minDelaySec: number
  maxDelaySec: number
  startHour: number
  endHour: number
  sendAnytime: boolean
  unlimitedDaily: boolean
  aiAutoReply: boolean
  aiHandoffOnInterest: boolean
  maxAiReplies: number
  replyDelaySec: number
  emailDailyCap: number
  emailMinDelaySec: number
  emailMaxDelaySec: number
  ownerAlertPhone: string | null
  globalPause: boolean
  pauseReason: string | null
}

type Form = Omit<Settings, 'globalPause' | 'pauseReason' | 'ownerAlertPhone'> & { ownerAlertPhone: string }

const DEFAULTS: Form = {
  dailyCap: 20,
  minDelaySec: 30,
  maxDelaySec: 90,
  startHour: 9,
  endHour: 17,
  sendAnytime: false,
  unlimitedDaily: false,
  aiAutoReply: true,
  aiHandoffOnInterest: false,
  maxAiReplies: 10,
  replyDelaySec: 5,
  emailDailyCap: 30,
  emailMinDelaySec: 60,
  emailMaxDelaySec: 180,
  ownerAlertPhone: '',
}

const inputClass =
  'w-full rounded-lg border border-slate-200 bg-paper px-3.5 py-2 text-sm focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-200'

const hourLabel = (h: number) => `${String(h).padStart(2, '0')}.00`
const START_HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) }))
const END_HOURS = Array.from({ length: 24 }, (_, i) => ({ value: String(i + 1), label: hourLabel(i + 1) }))

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5 text-sm">
      <span className="font-semibold text-slate-800">{label}</span>
      {children}
      {hint && <span className="block text-[11px] leading-snug text-slate-500">{hint}</span>}
    </label>
  )
}

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <section className="space-y-4 border-t border-slate-100 pt-6 first:border-t-0 first:pt-0">
      <div>
        <h2 className="text-base font-bold text-slate-800">{title}</h2>
        <p className="mt-0.5 text-xs text-slate-500">{description}</p>
      </div>
      {children}
    </section>
  )
}

export default function SettingsPage() {
  const [form, setForm] = useState<Form>(DEFAULTS)
  const [globalPause, setGlobalPause] = useState(false)
  const [pauseReason, setPauseReason] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }))

  const loadSettings = () => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((data: Settings) => {
        setForm({
          dailyCap: data.dailyCap ?? DEFAULTS.dailyCap,
          minDelaySec: data.minDelaySec ?? DEFAULTS.minDelaySec,
          maxDelaySec: data.maxDelaySec ?? DEFAULTS.maxDelaySec,
          startHour: data.startHour ?? DEFAULTS.startHour,
          endHour: data.endHour ?? DEFAULTS.endHour,
          sendAnytime: data.sendAnytime ?? DEFAULTS.sendAnytime,
          unlimitedDaily: data.unlimitedDaily ?? DEFAULTS.unlimitedDaily,
          aiAutoReply: data.aiAutoReply ?? DEFAULTS.aiAutoReply,
          aiHandoffOnInterest: data.aiHandoffOnInterest ?? DEFAULTS.aiHandoffOnInterest,
          maxAiReplies: data.maxAiReplies ?? DEFAULTS.maxAiReplies,
          replyDelaySec: data.replyDelaySec ?? DEFAULTS.replyDelaySec,
          emailDailyCap: data.emailDailyCap ?? DEFAULTS.emailDailyCap,
          emailMinDelaySec: data.emailMinDelaySec ?? DEFAULTS.emailMinDelaySec,
          emailMaxDelaySec: data.emailMaxDelaySec ?? DEFAULTS.emailMaxDelaySec,
          ownerAlertPhone: data.ownerAlertPhone ?? '',
        })
        setGlobalPause(Boolean(data.globalPause))
        setPauseReason(data.pauseReason ?? null)
      })
      .catch(() => {})
  }

  useEffect(() => {
    loadSettings()
  }, [])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setNotice(null)
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      setNotice(res.ok ? { ok: true, text: 'Pengaturan tersimpan.' } : { ok: false, text: data.error ?? 'Gagal menyimpan pengaturan.' })
    } catch {
      setNotice({ ok: false, text: 'Gagal menyimpan pengaturan.' })
    } finally {
      setLoading(false)
    }
  }

  const resume = async () => {
    await fetch('/api/settings/resume', { method: 'POST' }).catch(() => {})
    loadSettings()
  }

  return (
    <div className="max-w-3xl space-y-6 rounded-2xl border border-slate-200 bg-paper p-6 shadow-sm">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-800">Pengaturan</h1>
        <p className="mt-1 text-xs text-slate-500">
          Atur kecepatan kirim pesan pembuka dan cara AI membalas chat. Nilai bawaan sudah aman untuk nomor WhatsApp biasa.
        </p>
      </div>

      {globalPause && (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 p-4">
          <div>
            <h3 className="text-sm font-bold text-red-800">Pengiriman sedang dijeda</h3>
            <p className="mt-0.5 text-xs text-red-800">{pauseReason || 'Dijeda karena error dari WhatsApp.'}</p>
          </div>
          <button
            onClick={resume}
            className="shrink-0 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-red-700"
          >
            Lanjutkan pengiriman
          </button>
        </div>
      )}

      <form onSubmit={save} className="space-y-6">
        <Section
          title="Pengiriman pesan pembuka"
          description="Berlaku untuk pesan pertama ke lead baru. Mengirim terlalu banyak atau terlalu cepat bisa membuat nomor WhatsApp diblokir."
        >
          <div className="grid gap-5 md:grid-cols-2">
            <Field
              label="Batas harian per nomor"
              hint={form.unlimitedDaily ? 'Tanpa batas: hanya jeda antar pesan yang mengatur kecepatan.' : 'Pesan pembuka per 24 jam per nomor. Nomor biasa aman di 20–30; naikkan pelan-pelan.'}
            >
              <input
                type="number"
                min={1}
                max={1000}
                className={inputClass}
                value={form.dailyCap}
                onChange={(e) => set('dailyCap', Number(e.target.value))}
                disabled={form.unlimitedDaily}
                required
              />
              <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                <input type="checkbox" className="accent-amber-500" checked={form.unlimitedDaily} onChange={(e) => set('unlimitedDaily', e.target.checked)} />
                Tanpa batas harian
              </label>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Jeda min (detik)" hint="Isi sama dengan maks (mis. 60 dan 60) untuk jeda tetap.">
                <input
                  type="number"
                  min={5}
                  max={3600}
                  className={inputClass}
                  value={form.minDelaySec}
                  onChange={(e) => set('minDelaySec', Number(e.target.value))}
                  required
                />
              </Field>
              <Field label="Jeda maks (detik)">
                <input
                  type="number"
                  min={5}
                  max={3600}
                  className={inputClass}
                  value={form.maxDelaySec}
                  onChange={(e) => set('maxDelaySec', Number(e.target.value))}
                  required
                />
              </Field>
            </div>
            <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-slate-200 p-4 md:col-span-2">
              <span>
                <span className="block text-sm font-semibold text-slate-800">Kirim kapan saja (24 jam)</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-slate-500">
                  Pesan dan email pembuka dikirim tanpa menunggu jam kerja lead, tetap dengan jeda dan batas harian di atas. Antrian yang
                  sedang menunggu pagi langsung ikut terkirim setelah disimpan.
                </span>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="peer sr-only"
                checked={form.sendAnytime}
                onChange={(e) => set('sendAnytime', e.target.checked)}
              />
              <span
                aria-hidden
                className="relative mt-0.5 h-6 w-11 shrink-0 rounded-full bg-slate-300 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-amber-500 peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-300"
              />
            </label>
            <div
              className={`grid grid-cols-2 gap-3 md:col-span-2 md:max-w-[calc(50%-0.625rem)] ${form.sendAnytime ? 'pointer-events-none opacity-50' : ''}`}
              aria-disabled={form.sendAnytime}
            >
              <div className="space-y-1.5 text-sm">
                <span className="font-semibold text-slate-800">Jam mulai</span>
                <Select
                  ariaLabel="Jam mulai kirim"
                  value={String(form.startHour)}
                  onChange={(v) => set('startHour', Number(v))}
                  options={START_HOURS}
                  disabled={form.sendAnytime}
                />
                <span className="block text-[11px] text-slate-500">Waktu lokal lead.</span>
              </div>
              <div className="space-y-1.5 text-sm">
                <span className="font-semibold text-slate-800">Jam selesai</span>
                <Select
                  ariaLabel="Jam selesai kirim"
                  value={String(form.endHour)}
                  onChange={(v) => set('endHour', Number(v))}
                  options={END_HOURS}
                  disabled={form.sendAnytime}
                />
              </div>
            </div>
          </div>
        </Section>

        <Section
          title="Pengiriman email pembuka"
          description="Berlaku untuk email pertama dari Email AI, dengan jam kirim yang sama. Email penawaran yang terlalu banyak atau terlalu cepat mudah masuk spam."
        >
          <div className="grid gap-5 md:grid-cols-2">
            <Field label="Batas harian email" hint="Email pembuka per 24 jam. Akun email baru aman di 20–50; naikkan pelan-pelan.">
              <input
                type="number"
                min={1}
                max={1000}
                className={inputClass}
                value={form.emailDailyCap}
                onChange={(e) => set('emailDailyCap', Number(e.target.value))}
                required
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Jeda min (detik)" hint="Jeda acak antar email.">
                <input
                  type="number"
                  min={10}
                  max={3600}
                  className={inputClass}
                  value={form.emailMinDelaySec}
                  onChange={(e) => set('emailMinDelaySec', Number(e.target.value))}
                  required
                />
              </Field>
              <Field label="Jeda maks (detik)">
                <input
                  type="number"
                  min={10}
                  max={3600}
                  className={inputClass}
                  value={form.emailMaxDelaySec}
                  onChange={(e) => set('emailMaxDelaySec', Number(e.target.value))}
                  required
                />
              </Field>
            </div>
          </div>
        </Section>

        <Section
          title="Balasan AI"
          description="Berlaku saat lead membalas, di WhatsApp maupun email. Balasan AI tidak dibatasi jam kirim maupun batas harian."
        >
          <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-slate-200 p-4">
            <span>
              <span className="block text-sm font-semibold text-slate-800">AI membalas otomatis</span>
              <span className="mt-0.5 block text-[11px] leading-snug text-slate-500">
                Matikan bila ingin membalas semua chat dan email sendiri. Pesan lead tetap masuk dan ditandai Perlu dibalas manusia.
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="peer sr-only"
              checked={form.aiAutoReply}
              onChange={(e) => set('aiAutoReply', e.target.checked)}
            />
            <span
              aria-hidden
              className="relative mt-0.5 h-6 w-11 shrink-0 rounded-full bg-slate-300 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-amber-500 peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-300"
            />
          </label>
          <label
            className={`flex items-start justify-between gap-4 rounded-xl border border-slate-200 p-4 ${form.aiAutoReply ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}
          >
            <span>
              <span className="block text-sm font-semibold text-slate-800">Serahkan ke manusia saat calon pembeli tertarik</span>
              <span className="mt-0.5 block text-[11px] leading-snug text-slate-500">
                AI cukup membuka obrolan. Begitu lead merespons baik (tertarik, minta foto, tanya harga atau cara order), AI membalas
                singkat lalu berhenti, dan kamu dikabari untuk kirim produk sampai closing. Klik Serahkan ke AI di chat bila ingin AI
                melanjutkan.
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="peer sr-only"
              checked={form.aiHandoffOnInterest}
              disabled={!form.aiAutoReply}
              onChange={(e) => set('aiHandoffOnInterest', e.target.checked)}
            />
            <span
              aria-hidden
              className="relative mt-0.5 h-6 w-11 shrink-0 rounded-full bg-slate-300 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-amber-500 peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-300"
            />
          </label>
          <div className="grid gap-5 md:grid-cols-2">
            <Field label="Maksimal balasan AI per chat" hint="Setelah itu chat diserahkan ke kamu dan ditandai Perlu dibalas manusia.">
              <input
                type="number"
                min={1}
                max={50}
                className={inputClass}
                value={form.maxAiReplies}
                onChange={(e) => set('maxAiReplies', Number(e.target.value))}
                disabled={!form.aiAutoReply}
                required
              />
            </Field>
            <Field
              label="Tunggu sebelum membalas (detik)"
              hint="AI menunggu lead selesai mengetik, lalu membalas semua pesannya sekaligus dalam satu jawaban."
            >
              <input
                type="number"
                min={3}
                max={600}
                className={inputClass}
                value={form.replyDelaySec}
                onChange={(e) => set('replyDelaySec', Number(e.target.value))}
                disabled={!form.aiAutoReply}
                required
              />
            </Field>
          </div>
        </Section>

        <Section
          title="Notifikasi perlu dibalas"
          description="Saat AI tidak bisa menjawab (atau lead mengirim pesan otomatis), kamu langsung dikabari sekali per chat, lengkap dengan pesan lead dan link untuk membalas."
        >
          <div className="grid gap-5 md:grid-cols-2">
            <Field
              label="Nomor WhatsApp-mu"
              hint="Notifikasi dikirim dari nomor WA aplikasi ke nomor ini. Kosongkan kalau cukup lewat Telegram. Jangan isi nomor WA yang tersambung ke aplikasi."
            >
              <input
                type="tel"
                className={inputClass}
                value={form.ownerAlertPhone}
                onChange={(e) => set('ownerAlertPhone', e.target.value)}
                placeholder="0812 3456 7890"
                maxLength={40}
              />
            </Field>
            <p className="self-center text-xs text-slate-500">
              Telegram: kalau bot sudah terhubung (bagian Pemantauan Telegram di bawah), notifikasi yang sama juga dikirim ke sana.
            </p>
          </div>
        </Section>

        <div className="flex items-center gap-4 border-t border-slate-100 pt-5">
          <button
            type="submit"
            disabled={loading}
            className="rounded-lg bg-amber-500 px-6 py-2.5 text-sm font-semibold text-white shadow hover:bg-amber-600 disabled:opacity-50"
          >
            {loading ? 'Menyimpan...' : 'Simpan pengaturan'}
          </button>
          {notice && (
            <span role="status" className={`text-sm font-semibold ${notice.ok ? 'text-emerald-600' : 'text-red-600'}`}>
              {notice.text}
            </span>
          )}
        </div>
      </form>

      <div className="border-t border-slate-200 pt-6">
        <Section
          title="Pemantauan Telegram"
          description="Kirim notifikasi ke Telegram kamu dan tim: semua pesan antara AI dan lead, atau hanya chat yang perlu dibalas manusia. Satu bot bisa mengirim ke banyak orang atau grup."
        >
          <TelegramCard />
        </Section>
      </div>

      <AdminUsersSection />
    </div>
  )
}

/** Logins for other businesses; the section only renders for the admin (the card hides itself otherwise). */
function AdminUsersSection() {
  const [admin, setAdmin] = useState<boolean | null>(null)
  useEffect(() => {
    fetch('/api/users')
      .then((r) => setAdmin(r.ok))
      .catch(() => setAdmin(false))
  }, [])
  if (!admin) return null
  return (
    <div className="border-t border-slate-200 pt-6">
      <Section
        title="Akun pengguna"
        description="Login untuk usaha lain, misalnya Suka Shawarma. Setiap akun punya data sendiri: lead, nomor WhatsApp, chat, email, Telegram, dan pengaturan, terpisah dari akun admin."
      >
        <UsersCard />
      </Section>
    </div>
  )
}
