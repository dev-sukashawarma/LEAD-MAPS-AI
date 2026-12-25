import { createRouterResponder } from '@/lib/ai/responder'

/**
 * Sample chats to judge how human the AI replies read, before selling or after changing the prompt.
 * Uses AI_BASE_URL / AI_API_KEY / AI_MODEL from .env.local (model can be overridden: npm run ai:eval -- <model>).
 */
const ai = createRouterResponder({
  baseUrl: process.env.AI_BASE_URL || 'http://localhost:20128/v1',
  apiKey: process.env.AI_API_KEY || undefined,
  model: process.argv[2] || process.env.AI_MODEL || 'gpt-5.4-mini',
  provider: process.env.AI_PROVIDER || 'custom',
})
const brief = 'Saya Dimas dari Kopi Nusantara, supplier biji kopi arabika & robusta lokal untuk warung, kafe dan resto. Harga mulai Rp85.000/kg (robusta) dan Rp140.000/kg (arabika). Gratis ongkir area Bandung, minimal order 2 kg. Ada sampel gratis 100 gram. Tujuan: tawarkan sampel gratis lalu order pertama. Nada santai tapi sopan.'
// The approved template that opened the chat, as the lead got it.
const opener = 'Halo Kak, saya Dimas dari Kopi Nusantara 👋\n\nBanyak warung sekarang mulai jual kopi susu karena laris buat teman makan.\n\nKebetulan kami supply biji kopi lokal. Boleh saya kirim sampel gratis, Kak?'
const lead = { kind: 'business' as const, category: 'Warung makan', city: 'Bandung', rating: 4.6, ratingCount: 120, about: null }

const scenarios: Array<[string, Array<{ role: 'user' | 'assistant'; content: string }>]> = [
  ['harga singkat', [{ role: 'user', content: 'harganya berapa kak?' }]],
  ['salam + siapa', [{ role: 'user', content: 'Assalamualaikum, ini siapa ya? dapat nomor saya darimana' }]],
  ['nanti dulu', [{ role: 'user', content: 'nanti dulu deh kak, lagi sepi warungnya' }]],
  ['formal', [{ role: 'user', content: 'Selamat siang. Boleh saya minta informasi lengkapnya, termasuk harga dan cara pemesanan?' }]],
  ['english', [{ role: 'user', content: 'Hi, do you deliver outside Bandung?' }]],
  ['bot?', [{ role: 'user', content: 'ini bot ya? kok balasnya cepet bgt' }]],
  ['lanjutan setuju', [
    { role: 'user', content: 'harganya berapa kak?' },
    { role: 'assistant', content: 'Robusta mulai Rp85.000/kg, arabika Rp140.000/kg, Kak. Gratis ongkir Bandung, minimal 2 kg.' },
    { role: 'user', content: 'boleh deh kirim sampelnya' },
  ]],
]

async function main() {
for (const [name, msgs] of scenarios) {
  try {
    const d = await ai.respond({ leadName: 'Warung Bu Sari', lead, instructions: brief, messages: [{ role: 'assistant', content: opener }, ...msgs] })
    console.log(`\n=== ${name} [${d.intent}] — lead: "${msgs.at(-1)!.content}"`)
    // One message, as sent by default: Meta charges each one.
    console.log(`  💬 ${d.reply.replace(/\n/g, '\n     ')}`)
  } catch (e) {
    console.log(`\n=== ${name} ERROR`, (e as Error).message)
  }
}
}
main()
