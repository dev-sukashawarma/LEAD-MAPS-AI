import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { AiResponder } from '@/lib/ai/responder'
import { outbox } from '@/lib/db/schema'
import { getOutreachStatus } from '@/lib/outreach/queue'
import { startAiOutreach } from '@/lib/outreach/start'
import { processOutbox } from '@/lib/queue/outbox'
import { updateSettings } from '@/lib/settings/repo'
import type { WhatsAppClient } from '@/lib/whatsapp/client'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'
import { linkWhatsApp } from '../helpers/wa'

const START = new Date('2026-10-28T04:32:00Z') // 11:32 Jakarta
const ai: AiResponder = { respond: async () => ({ reply: 'x', intent: 'question' }), writeOpener: async () => 'Halo Kak' }

function numbers() {
  const sent: { at: number; from: number | null | undefined }[] = []
  let clock = START.getTime()
  const client: WhatsAppClient = {
    sendTemplate: async () => ({ messageId: 'tpl' }),
    sendText: async (_to, _body, from) => {
      sent.push({ at: clock, from })
      return { messageId: `m${sent.length}` }
    },
  }
  return { client, sent, setClock: (t: number) => (clock = t) }
}

/** Runs the worker's outbox step every 2 seconds for `minutes`. */
async function runFor(db: ReturnType<typeof testDb>, wa: ReturnType<typeof numbers>, minutes: number) {
  for (let t = START.getTime(); t < START.getTime() + minutes * 60_000; t += 2000) {
    wa.setClock(t)
    await processOutbox(db, wa.client, new Date(t), ai)
  }
}

describe('sending thousands of openers', () => {
  it('sends one a minute per number around the clock, with no daily cap', async () => {
    const db = testDb()
    const a = linkWhatsApp(db, '+628111')
    updateSettings(db, { sendAnytime: true, unlimitedDaily: true, dailyCap: 2, minDelaySec: 60, maxDelaySec: 60 })
    const leads = Array.from({ length: 5 }, (_, i) => insertLead(db, { phoneE164: `+62812000000${i}`, timezone: 'Asia/Jakarta' }))
    startAiOutreach(db, leads.map((l) => l.id), 'brief untuk AI', START, a.id)
    const wa = numbers()

    await runFor(db, wa, 5)
    // Five messages a minute apart, past the daily cap of 2.
    expect(wa.sent.map((s) => (s.at - START.getTime()) / 60_000)).toEqual([0, 1, 2, 3, 4])
  })

  it('shares a batch across all numbers in turn and estimates when it is done', async () => {
    const db = testDb()
    const a = linkWhatsApp(db, '+628111')
    const b = linkWhatsApp(db, '+628222')
    updateSettings(db, { sendAnytime: true, unlimitedDaily: true, minDelaySec: 60, maxDelaySec: 60 })
    const leads = Array.from({ length: 6 }, (_, i) => insertLead(db, { phoneE164: `+62812000000${i}`, timezone: 'Asia/Jakarta' }))
    startAiOutreach(db, leads.map((l) => l.id), 'brief untuk AI', START, [a.id, b.id])
    expect(db.select().from(outbox).all().map((o) => o.waAccountId)).toEqual([a.id, b.id, a.id, b.id, a.id, b.id])

    // Three each, a minute apart: the last goes out two minutes after the start.
    expect(getOutreachStatus(db, START)).toMatchObject({ pending: 6, unlimited: true, estimatedDoneAt: new Date(START.getTime() + 2 * 60_000) })

    const wa = numbers()
    await runFor(db, wa, 3)
    expect(wa.sent).toHaveLength(6)
    expect(db.select().from(outbox).where(eq(outbox.status, 'pending')).all()).toHaveLength(0)
  })

  it('counts extra days when a daily cap is set', () => {
    const db = testDb()
    const a = linkWhatsApp(db, '+628111')
    updateSettings(db, { sendAnytime: true, unlimitedDaily: false, dailyCap: 2, minDelaySec: 60, maxDelaySec: 60 })
    const leads = Array.from({ length: 3 }, (_, i) => insertLead(db, { phoneE164: `+62812000000${i}` }))
    startAiOutreach(db, leads.map((l) => l.id), 'brief untuk AI', START, a.id)
    expect(getOutreachStatus(db, START).estimatedDoneAt).toEqual(new Date(START.getTime() + 2 * 60_000 + 24 * 60 * 60_000))
  })
})
