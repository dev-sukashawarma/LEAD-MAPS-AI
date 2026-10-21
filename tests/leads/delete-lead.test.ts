import { describe, expect, it } from 'vitest'
import { addMessage, getOrCreateConversation } from '@/lib/conversations/repo'
import { conversations, emailOutbox, leads, messages, optOuts } from '@/lib/db/schema'
import { deleteLead } from '@/lib/leads/repo'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

describe('deleteLead', () => {
  it('removes the lead with its chat and queue but keeps the opt-out', () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+6281234500000', email: 'a@b.id' })
    const other = insertLead(db)
    const conv = getOrCreateConversation(db, lead.id)
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'stop' })
    db.insert(emailOutbox).values({ leadId: lead.id, sendAfter: new Date() }).run()
    db.insert(optOuts).values({ phoneE164: '+6281234500000', reason: 'keyword', createdAt: new Date() }).run()

    expect(deleteLead(db, lead.id)).toBe(true)
    expect(db.select().from(leads).all().map((l) => l.id)).toEqual([other.id])
    expect(db.select().from(conversations).all()).toHaveLength(0)
    expect(db.select().from(messages).all()).toHaveLength(0)
    expect(db.select().from(emailOutbox).all()).toHaveLength(0)
    expect(db.select().from(optOuts).all()).toHaveLength(1)
    expect(deleteLead(db, lead.id)).toBe(false)
  })
})
