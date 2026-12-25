import { describe, expect, it } from 'vitest'
import { emailOutbox, outbox } from '@/lib/db/schema'
import { releaseDeferredSends } from '@/lib/queue/release'
import { isWithinWorkingHours } from '@/lib/queue/schedule'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'
import { startBatch } from '../helpers/outreach'

const NIGHT = new Date('2026-10-26T15:00:00Z') // 22:00 Jakarta
const rules = { minDelaySec: 30, maxDelaySec: 90, startHour: 9, endHour: 17 }

describe('sending at any hour', () => {
  it('ignores the working hours when switched on', () => {
    expect(isWithinWorkingHours(NIGHT, 'Asia/Jakarta', rules)).toBe(false)
    expect(isWithinWorkingHours(NIGHT, 'Asia/Jakarta', { ...rules, sendAnytime: true })).toBe(true)
  })

  it('makes first messages waiting for the morning due now', () => {
    const db = testDb()
    const lead = insertLead(db, { email: 'a@b.id' })
    startBatch(db, [lead.id], NIGHT)
    const morning = new Date('2026-10-27T01:00:00Z')
    db.update(outbox).set({ sendAfter: morning }).run()
    db.insert(emailOutbox).values({ leadId: lead.id, sendAfter: morning }).run()

    expect(releaseDeferredSends(db, NIGHT)).toBe(2)
    expect(db.select().from(outbox).get()!.sendAfter).toEqual(NIGHT)
    expect(db.select().from(emailOutbox).get()!.sendAfter).toEqual(NIGHT)
  })
})
