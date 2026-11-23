import { AI_PROVIDERS, type AiConfig } from '@/lib/ai/config'
import { createRouterResponder, providerRequest } from '@/lib/ai/responder'
import { PLACES_FIELD_MASK } from '@/lib/places/client'

export type ProbeResult = { ok: true; detail: string } | { ok: false; error: string }

/** Turns a raw provider error into a hint the customer can act on. */
export function explainAiError(message: string): string {
  if (/\b401\b|invalid.*key|incorrect api key|unauthori[sz]ed|API key not valid/i.test(message)) {
    return 'API key ditolak. Pastikan key disalin lengkap dan masih aktif.'
  }
  if (/\b402\b|insufficient|quota|billing|credit/i.test(message)) {
    return 'Saldo atau kuota akun AI habis. Isi saldo / aktifkan billing di dashboard penyedia AI.'
  }
  if (/\b404\b|model.*(not found|does not exist)|unknown model|not supported/i.test(message)) {
    return 'Model tidak ditemukan untuk key ini. Tekan "Muat daftar model" lalu pilih salah satu.'
  }
  if (/\b429\b|rate limit/i.test(message)) return 'Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.'
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(message)) {
    return 'Tidak bisa terhubung ke server AI. Periksa koneksi internet (atau alamat endpoint untuk penyedia lain).'
  }
  return message.slice(0, 300)
}

/**
 * Asks the AI for a real reply to a tiny sample chat, so the customer sees that the key,
 * the model and the reply format all work, and how a reply reads.
 */
export async function testAiConnection(config: AiConfig): Promise<ProbeResult> {
  try {
    const ai = createRouterResponder(config)
    const decision = await ai.respond({
      leadName: 'Warung Bu Sari',
      lead: { kind: 'business', category: 'Warung makan', city: 'Bandung', rating: 4.6, ratingCount: 120, about: null },
      instructions: 'Saya Dimas dari Kopi Nusantara, supplier biji kopi untuk warung dan kafe. Harga mulai Rp85.000/kg, gratis ongkir Bandung. Tujuan: tawarkan sampel gratis.',
      messages: [
        { role: 'assistant', content: 'Halo Kak, saya Dimas dari Kopi Nusantara 👋\n\nBanyak warung sekarang mulai jual kopi susu karena laris buat teman makan.\n\nKebetulan kami supply biji kopi lokal. Boleh saya kirim sampel gratis, Kak?' },
        { role: 'user', content: 'iya kak, harganya berapa ya?' },
      ],
    })
    return { ok: true, detail: decision.reply || '(AI memilih tidak membalas)' }
  } catch (err) {
    return { ok: false, error: explainAiError(err instanceof Error ? err.message : String(err)) }
  }
}

/** Models the key can use (OpenAI-style GET /models), so the customer can pick instead of typing. */
export async function listAiModels(config: Pick<AiConfig, 'provider' | 'baseUrl' | 'apiKey'>): Promise<string[]> {
  const { headers } = providerRequest(config.provider, config.apiKey)
  if (config.provider === 'anthropic') headers['anthropic-version'] = '2023-06-01'
  const res = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/models`, { headers })
  if (!res.ok) throw new Error(`AI error ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const data = (await res.json()) as { data?: { id?: string }[]; models?: { name?: string; id?: string }[] }
  const ids = (data.data ?? data.models ?? [])
    .map((m) => ('id' in m && m.id) || ('name' in m && m.name) || '')
    .map((id) => String(id).replace(/^models\//, ''))
    .filter(Boolean)
  const chatLike = ids.filter((id) => !/embed|whisper|tts|dall-e|image|audio|moderation|transcribe|realtime|search|aqa|imagen|veo/i.test(id))
  return [...new Set(chatLike)].sort()
}

/** One cheap Text Search, to prove the Google key works with Places API (New). */
export async function testPlacesKey(apiKey: string): Promise<ProbeResult> {
  try {
    const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': PLACES_FIELD_MASK,
      },
      body: JSON.stringify({ textQuery: 'kopi di Jakarta', pageSize: 1 }),
    })
    if (res.ok) {
      const data = (await res.json()) as { places?: { displayName?: { text?: string } }[] }
      const name = data.places?.[0]?.displayName?.text
      return { ok: true, detail: name ? `Berhasil. Contoh hasil: ${name}` : 'Berhasil terhubung ke Google Places.' }
    }
    const body = await res.text()
    if (/API key not valid/i.test(body)) return { ok: false, error: 'API key Google tidak valid. Salin ulang dari Google Cloud Console.' }
    if (/not been used|disabled|SERVICE_DISABLED/i.test(body)) {
      return { ok: false, error: 'Places API (New) belum diaktifkan di project Google Cloud ini. Aktifkan di APIs & Services → Library → "Places API (New)".' }
    }
    if (/billing/i.test(body)) return { ok: false, error: 'Billing belum tersambung di project Google Cloud ini.' }
    if (res.status === 403) return { ok: false, error: 'API key ditolak. Pastikan key boleh memakai Places API (New) dan tidak dibatasi ke website/IP lain.' }
    return { ok: false, error: `Google menolak (${res.status}). ${body.slice(0, 200)}` }
  } catch (err) {
    return { ok: false, error: `Tidak bisa terhubung ke Google: ${err instanceof Error ? err.message : String(err)}` }
  }
}

export { AI_PROVIDERS }
