'use client'

import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Select } from '@/components/select'
import type { WhatsappAccess } from '@/lib/sendwia/server-keys'
import { KeysCard } from './keys-card'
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
  splitReplies: boolean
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
  splitReplies: false,
  replyDelaySec: 5,
  emailDailyCap: 30,
  emailMinDelaySec: 60,
  emailMaxDelaySec: 180,
  ownerAlertPhone: '',
}

const inputClass =
  'w-full rounded-lg border border-slate-200 bg-paper px-3.5 py-2.5 text-sm text-slate-800 transition focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-200 disabled:cursor-not-allowed disabled:opacity-50'

const hourLabel = (h: number) => `${String(h).padStart(2, '0')}.00`
const START_HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) }))
const END_HOURS = Array.from({ length: 24 }, (_, i) => ({ value: String(i + 1), label: hourLabel(i + 1) }))

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="text-sm">
      <span className="mb-1.5 block font-semibold text-slate-800">{label}</span>
      {children}
      {hint && <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{hint}</p>}
    </div>
  )
}

/** A number input with its unit ("detik", "pesan") shown inside the box. */
function NumberInput({
  value,
  onChange,
  min,
  max,
  unit,
  disabled,
  ariaLabel,
}: {
  value: number
  onChange: (v: number) => void
  min: number
  max: number
  unit: string
  disabled?: boolean
  ariaLabel?: string
}) {
  return (
    <div className="relative w-full">
      <input
        type="number"
        min={min}
        max={max}
        aria-label={ariaLabel}
        className={`${inputClass} pr-16`}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        disabled={disabled}
        required
      />
      <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-xs text-slate-400">{unit}</span>
    </div>
  )
}

/** Min and max on one line: "60 detik - 90 detik". */
function RangeField(props: {
  label: string
  hint?: ReactNode
  min: number
  max: number
  low: number
  high: number
  onLow: (v: number) => void
  onHigh: (v: number) => void
  unit: string
}) {
  return (
    <Field label={props.label} hint={props.hint}>
      <div className="flex items-center gap-2">
        <NumberInput ariaLabel={`${props.label} minimum`} value={props.low} onChange={props.onLow} min={props.min} max={props.max} unit={props.unit} />
        <span className="shrink-0 text-slate-400">–</span>
        <NumberInput ariaLabel={`${props.label} maksimum`} value={props.high} onChange={props.onHigh} min={props.min} max={props.max} unit={props.unit} />
      </div>
    </Field>
  )
}

/** An on/off row: title and explanation on the left, the switch on the right. */
function Toggle({
  title,
  description,
  checked,
  onChange,
  disabled,
}: {
  title: string
  description: ReactNode
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <label
      className={`flex items-start justify-between gap-6 rounded-xl border border-slate-200 bg-slate-50 p-4 transition ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-amber-300'}`}
    >
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-slate-800">{title}</span>
        <span className="mt-1 block text-xs leading-relaxed text-slate-500">{description}</span>
      </span>
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span
        aria-hidden
        className="relative mt-0.5 h-6 w-11 shrink-0 rounded-full bg-slate-300 transition-colors after:absolute after:top-0.5 after:left-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-amber-500 peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-300"
      />
    </label>
  )
}

/** One settings group as its own card: what it is on the left, the controls on the right. */
function Section({ title, description, children }: { title: string; description: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-6 rounded-2xl border border-slate-200 bg-paper p-6 shadow-sm lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] lg:gap-10 lg:p-8">
      <div>
        <h2 className="text-base font-bold text-slate-800">{title}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-500">{description}</p>
      </div>
      <div className="min-w-0 space-y-5">{children}</div>
    </section>
  )
}

export function SettingsPage({ access }: { access: WhatsappAccess }) {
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
          splitReplies: data.splitReplies ?? DEFAULTS.splitReplies,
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
    <div className="mx-auto max-w-5xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-slate-800">Pengaturan</h1>
        <p className="mt-1 text-sm text-slate-500">
          Isi kunci API, atur kecepatan kirim pesan pembuka, dan cara AI membalas chat. Nilai bawaan cocok untuk nomor resmi WhatsApp yang baru.
        </p>
      </header>

      {globalPause && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-red-200 bg-red-50 p-5">
          <div>
            <h3 className="text-sm font-bold text-red-800">Pengiriman sedang dijeda</h3>
            <p className="mt-0.5 text-sm text-red-800">{pauseReason || 'Dijeda karena error dari WhatsApp.'}</p>
          </div>
          <button onClick={resume} className="shrink-0 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-red-700">
            Lanjutkan pengiriman
          </button>
        </div>
      )}

      <Section
        title="Kunci API"
        description={`Dua hal yang perlu diisi sebelum mulai: API key Google untuk mencari lead di Google Maps, dan token AI untuk membalas chat dan menulis email. Key disimpan terenkripsi di perangkat ini.${access === 'own' ? ' API key SendWia (WhatsApp) diisi di WhatsApp AI, tombol Kelola nomor.' : ''}`}
      >
        <KeysCard />
      </Section>

      <form onSubmit={save} className="space-y-6">
        <Section
          title="Pesan pembuka WhatsApp"
          description="Template pertama ke lead baru; setiap pesan dikenai biaya. Kirim hanya ke orang yang sudah setuju dihubungi: nomor yang banyak diblokir atau dilaporkan bisa dibatasi Meta."
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              label="Batas harian per nomor"
              hint={form.unlimitedDaily ? 'Aplikasi tidak membatasi jumlahnya, tetapi batas harian dari Meta tetap berlaku.' : 'Meta membatasi nomor baru ke 250 orang per hari sebelum verifikasi bisnis. Mulai dari sedikit, lalu naikkan pelan-pelan.'}
            >
              <NumberInput value={form.dailyCap} onChange={(v) => set('dailyCap', v)} min={1} max={1000} unit="pesan" disabled={form.unlimitedDaily} />
              <label className="mt-2.5 inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" className="h-4 w-4 accent-amber-500" checked={form.unlimitedDaily} onChange={(e) => set('unlimitedDaily', e.target.checked)} />
                Tanpa batas harian
              </label>
            </Field>
            <RangeField
              label="Jeda antar pesan"
              hint="Jeda acak di antara dua angka ini. Isi sama (mis. 60 – 60) untuk jeda tetap."
              min={5}
              max={3600}
              low={form.minDelaySec}
              high={form.maxDelaySec}
              onLow={(v) => set('minDelaySec', v)}
              onHigh={(v) => set('maxDelaySec', v)}
              unit="detik"
            />
          </div>

          <Toggle
            title="Kirim kapan saja (24 jam)"
            description="Pesan dan email pembuka dikirim tanpa menunggu jam kerja lead, tetap dengan jeda dan batas harian di atas. Antrian yang menunggu pagi langsung ikut terkirim setelah disimpan."
            checked={form.sendAnytime}
            onChange={(v) => set('sendAnytime', v)}
          />
          {!form.sendAnytime && (
            <Field label="Jam kirim" hint="Mengikuti waktu lokal lead. Di luar jam ini pesan menunggu di antrian.">
              <div className="flex items-center gap-3 sm:max-w-md">
                <div className="flex-1">
                  <Select ariaLabel="Jam mulai kirim" value={String(form.startHour)} onChange={(v) => set('startHour', Number(v))} options={START_HOURS} />
                </div>
                <span className="shrink-0 text-sm text-slate-400">sampai</span>
                <div className="flex-1">
                  <Select ariaLabel="Jam selesai kirim" value={String(form.endHour)} onChange={(v) => set('endHour', Number(v))} options={END_HOURS} />
                </div>
              </div>
            </Field>
          )}
        </Section>

        <Section
          title="Email pembuka"
          description="Email pertama dari Email AI, memakai jam kirim yang sama. Email penawaran yang terlalu banyak atau terlalu cepat mudah masuk spam."
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Batas harian email" hint="Akun email baru aman di 20–50 per hari; naikkan pelan-pelan.">
              <NumberInput value={form.emailDailyCap} onChange={(v) => set('emailDailyCap', v)} min={1} max={1000} unit="email" />
            </Field>
            <RangeField
              label="Jeda antar email"
              hint="Jeda acak di antara dua angka ini."
              min={10}
              max={3600}
              low={form.emailMinDelaySec}
              high={form.emailMaxDelaySec}
              onLow={(v) => set('emailMinDelaySec', v)}
              onHigh={(v) => set('emailMaxDelaySec', v)}
              unit="detik"
            />
          </div>
        </Section>

        <Section
          title="Balasan AI"
          description="Berlaku saat lead membalas, di WhatsApp maupun email. Balasan AI tidak dibatasi jam kirim maupun batas harian, tetapi di WhatsApp hanya bisa dikirim dalam 24 jam sejak pesan terakhir lead (aturan Meta), kecuali balasan nomornya lewat scan QR."
        >
          <Toggle
            title="AI membalas otomatis"
            description="Matikan bila ingin membalas semua chat dan email sendiri. Pesan lead tetap masuk dan ditandai Perlu dibalas manusia."
            checked={form.aiAutoReply}
            onChange={(v) => set('aiAutoReply', v)}
          />
          <Toggle
            title="Serahkan ke manusia saat calon pembeli tertarik"
            description="AI cukup membuka obrolan. Begitu lead merespons baik (tertarik, minta foto, tanya harga atau cara order), AI membalas singkat lalu berhenti, dan kamu dikabari untuk lanjut sampai closing. Klik Serahkan ke AI di chat bila ingin AI melanjutkan."
            checked={form.aiHandoffOnInterest}
            onChange={(v) => set('aiHandoffOnInterest', v)}
            disabled={!form.aiAutoReply}
          />
          <Toggle
            title="Pecah balasan jadi beberapa pesan"
            description={`Balasan WhatsApp yang panjang dikirim sebagai beberapa pesan pendek, seperti orang mengetik.${access === 'closed' ? '' : ' Lewat SendWia setiap pesan dihitung biayanya sendiri; lewat scan QR tidak.'} Kalau mati, satu balasan dikirim sebagai satu pesan.`}
            checked={form.splitReplies}
            onChange={(v) => set('splitReplies', v)}
            disabled={!form.aiAutoReply}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Maksimal balasan AI per chat" hint="Setelah itu chat diserahkan ke kamu dan ditandai Perlu dibalas manusia.">
              <NumberInput value={form.maxAiReplies} onChange={(v) => set('maxAiReplies', v)} min={1} max={50} unit="balasan" disabled={!form.aiAutoReply} />
            </Field>
            <Field label="Tunggu sebelum membalas" hint="AI menunggu lead selesai mengetik, lalu menjawab semua pesannya sekaligus.">
              <NumberInput value={form.replyDelaySec} onChange={(v) => set('replyDelaySec', v)} min={3} max={600} unit="detik" disabled={!form.aiAutoReply} />
            </Field>
          </div>
        </Section>

        <Section
          title="Notifikasi perlu dibalas"
          description="Saat AI tidak bisa menjawab (atau lead mengirim pesan otomatis), kamu dikabari sekali per chat, lengkap dengan pesan lead dan link untuk membalas. Disarankan lewat Telegram (lihat di bawah), yang tidak terikat aturan 24 jam WhatsApp."
        >
          <Field
            label="Nomor WhatsApp-mu"
            hint="Notifikasi WhatsApp hanya sampai kalau kamu menulis ke nomor bisnismu dalam 24 jam terakhir (aturan Meta), dan setiap pesannya bisa dikenai biaya. Kalau balasan lewat scan QR aktif, notifikasi ikut lewat sana tanpa dua batasan itu. Jangan isi nomor yang tersambung ke aplikasi. Kosongkan kalau cukup lewat Telegram; kalau dua-duanya diisi, notifikasi dikirim ke keduanya."
          >
            <input
              type="tel"
              className={`${inputClass} sm:max-w-sm`}
              value={form.ownerAlertPhone}
              onChange={(e) => set('ownerAlertPhone', e.target.value)}
              placeholder="0812 3456 7890"
              maxLength={40}
            />
          </Field>
        </Section>

        {/* Stays in view while scrolling the long form. */}
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-paper px-5 py-3.5 shadow-lg">
          <span role="status" className={`text-sm ${notice ? (notice.ok ? 'font-semibold text-emerald-600' : 'font-semibold text-red-600') : 'text-slate-500'}`}>
            {notice ? notice.text : 'Perubahan baru berlaku setelah disimpan.'}
          </span>
          <button
            type="submit"
            disabled={loading}
            className="rounded-lg bg-amber-500 px-6 py-2.5 text-sm font-semibold text-white shadow hover:bg-amber-600 disabled:opacity-50"
          >
            {loading ? 'Menyimpan...' : 'Simpan pengaturan'}
          </button>
        </div>
      </form>

      <Section
        title="Pemantauan Telegram"
        description="Kirim notifikasi ke Telegram kamu dan tim: semua pesan antara AI dan lead, atau hanya chat yang perlu dibalas manusia. Satu bot bisa mengirim ke banyak orang atau grup."
      >
        <TelegramCard />
      </Section>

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
    <Section
      title="Akun pengguna"
      description="Login untuk usaha lain, misalnya Suka Shawarma. Setiap akun punya data sendiri: lead, nomor WhatsApp, chat, email, Telegram, dan pengaturan, terpisah dari akun admin."
    >
      <UsersCard />
    </Section>
  )}
