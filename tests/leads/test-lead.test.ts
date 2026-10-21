import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { listEligibleLeads } from '@/lib/campaigns/repo'
import { addMessage, getOrCreateConversation } from '@/lib/conversations/repo'
import { conversations, leads, optOuts } from '@/lib/db/schema'
import { listEmailCandidates } from '@/lib/email/repo'
import { addTestLead } from '@/lib/leads/test-lead'
import { startAiOutreach } from '@/lib/outreach/start'
import { updateSettings } from '@/lib/settings/repo'
import { testDb } from '../helpers/db'
import { linkWhatsApp } from '../helpers/wa'

describe('addTestLead', () => {
  it('adds the owner number as a lead the AI can contact', () => {
    const db = testDb()
    const result = addTestLead(db, { phone: '0812 3456 7890', name: 'Toko Uji' })
    expect(result.ok).toBe(true)
    const lead = result.ok ? result.lead : null
    expect(lead).toMatchObject({ name: 'Toko Uji', phoneE164: '+6281234567890', waStatus: 'new', status: 'active', category: 'Lead uji' })
    expect(listEligibleLeads(db).map((l) => l.id)).toEqual([lead!.id])
  })

  it('resets the same number for a fresh test, including an earlier opt-out', () => {
    const db = testDb()
    const first = addTestLead(db, { phone: '081234567890' })
    if (!first.ok) throw new Error('setup')
    startAiOutreach(db, [first.lead.id], 'Saya Maulana dari PantauReview')
    const conv = getOrCreateConversation(db, first.lead.id)
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'stop' })
    db.update(leads).set({ waStatus: 'contacted', status: 'opted_out' }).where(eq(leads.id, first.lead.id)).run()
    db.insert(optOuts).values({ phoneE164: '+6281234567890', reason: 'keyword' }).run()

    const again = addTestLead(db, { phone: '+62 812-3456-7890' })
    expect(again.ok && again.lead.id).toBe(first.lead.id)
    expect(again.ok && again.lead).toMatchObject({ waStatus: 'new', status: 'active' })
    expect(db.select().from(conversations).all()).toEqual([])
    expect(db.select().from(optOuts).all()).toEqual([])
    expect(startAiOutreach(db, [first.lead.id], 'Saya Maulana dari PantauReview').queued).toBe(1)
  })

  it('refuses the linked WhatsApp number and bad input', () => {
    const db = testDb()
    linkWhatsApp(db)
    expect(addTestLead(db, { phone: '085717054445' })).toMatchObject({ ok: false, error: expect.stringContaining('tersambung') })
    expect(addTestLead(db, { phone: '123' })).toMatchObject({ ok: false })
    expect(addTestLead(db, {})).toMatchObject({ ok: false })
    expect(addTestLead(db, { email: 'bukan-email' })).toMatchObject({ ok: false })
  })

  it('adds an email-only test lead for Email AI', () => {
    const db = testDb()
    const result = addTestLead(db, { email: 'Saya@Gmail.com' })
    expect(result.ok && result.lead).toMatchObject({ email: 'saya@gmail.com', waStatus: 'no_phone', emailStatus: 'new' })
    expect(listEmailCandidates(db)).toHaveLength(1)
    expect(listEligibleLeads(db)).toHaveLength(0)
  })
})
