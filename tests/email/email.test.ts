import nodemailer from 'nodemailer'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { AiDecision, AiResponder } from '@/lib/ai/responder'
import { emailMessages, emailOutbox, emailThreads, leads } from '@/lib/db/schema'
import { emailConfigFromEnv } from '@/lib/email/config'
import type { EmailInbox } from '@/lib/email/inbox'
import { parseIncoming, stripQuoted } from '@/lib/email/parse'
import {
  getEmailQueueStatus,
  getEmailThreadDetail,
  listEmailCandidates,
  listEmailThreads,
  replySubject,
  sendManualEmailReply,
  startEmailOutreach,
  threadNeedsReply,
} from '@/lib/email/repo'
import { createSmtpSender, type EmailSender, type OutgoingEmail } from '@/lib/email/sender'
import { pollEmailInbox, processEmailOutbox, processEmailReplies, storeIncomingEmails } from '@/lib/email/worker'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-21T03:00:00Z') // 10:00 WIB
const LATER = new Date(NOW.getTime() + 60_000)

function fakeSender() {
  const sent: OutgoingEmail[] = []
  let n = 0
  const sender: EmailSender = {
    from: 'maulana@pantaureview.com',
    async send(email) {
      sent.push(email)
      return { messageId: `<out-${++n}@pantaureview.com>` }
    },
  }
  return { sender, sent }
}

function fakeAi(decision: AiDecision = { reply: 'Halo Kak,\n\nHarganya Rp49.000/bulan.\n\nSalam,\nMaulana', intent: 'question' }) {
  const calls: Parameters<AiResponder['respond']>[0][] = []
  const ai: AiResponder = {
    async respond(ctx) {
      calls.push(ctx)
      return decision
    },
    async writeEmailOpener() {
      return { subject: 'Pantau ulasan Google Kumo Shabu', body: 'Halo tim Kumo Shabu,\n\nIsi email.\n\n--\nBalas "berhenti"...' }
    },
  }
  return { ai, calls }
}

const raw = (headers: Record<string, string>, body: string) =>
  `${Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\r\n')}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}`

describe('email config', () => {
  it('needs SMTP host, user, password and IMAP host; IMAP reuses the SMTP login', () => {
    expect(emailConfigFromEnv({})).toBeNull()
    const config = emailConfigFromEnv({
      SMTP_HOST: 'smtp.hostinger.com',
      SMTP_USER: 'maulana@pantaureview.com',
      SMTP_PASSWORD: 'x',
      IMAP_HOST: 'imap.hostinger.com',
      EMAIL_FROM_NAME: 'Maulana',
    })!
    expect(config.smtp).toMatchObject({ host: 'smtp.hostinger.com', port: 465, secure: true })
    expect(config.imap).toMatchObject({ host: 'imap.hostinger.com', port: 993, secure: true, user: 'maulana@pantaureview.com' })
    expect(config.from).toBe('maulana@pantaureview.com')
    expect(emailConfigFromEnv({ SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASSWORD: 'p', IMAP_HOST: 'i', SMTP_PORT: '587' })!.smtp.secure).toBe(false)
  })
})

describe('parsing incoming email', () => {
  it('keeps only the new text of a reply', () => {
    expect(stripQuoted('Boleh, berapa harganya?\n\nPada Sel, 21 Okt 2026 Maulana menulis:\n> Halo tim\n> ...')).toBe('Boleh, berapa harganya?')
    expect(stripQuoted('Sounds good.\r\n\r\nOn Tue, Oct 21, 2026 at 10:00 Maulana wrote:\r\n> hi')).toBe('Sounds good.')
    // Gmail wraps the attribution line when the name and address are long.
    expect(
      stripQuoted('Wahh kebetulan banget saya butuh warna coklat apakah ada??\n\nPada Rab, 21 Okt 2026 15.14, Maulana Yusuf <myemailyusuf01@gmail.com>\nmenulis:\n\n> Halo Kak,'),
    ).toBe('Wahh kebetulan banget saya butuh warna coklat apakah ada??')
  })

  it('reads threading headers, the sender and autoresponder mail', async () => {
    const reply = await parseIncoming(
      raw(
        {
          From: 'Kumo Shabu <Owner@KumoShabu.id>',
          To: 'maulana@pantaureview.com',
          Subject: 'Re: Pantau ulasan Google Kumo Shabu',
          'Message-ID': '<in-1@kumoshabu.id>',
          'In-Reply-To': '<out-1@pantaureview.com>',
          References: '<out-1@pantaureview.com>',
        },
        'Boleh, berapa harganya?\n\nPada Sel Maulana menulis:\n> lama',
      ),
    )
    expect(reply).toMatchObject({
      from: 'owner@kumoshabu.id',
      messageId: '<in-1@kumoshabu.id>',
      inReplyTo: '<out-1@pantaureview.com>',
      references: ['<out-1@pantaureview.com>'],
      text: 'Boleh, berapa harganya?',
      autoReply: false,
      bounce: false,
    })
    const ooo = await parseIncoming(raw({ From: 'owner@kumoshabu.id', Subject: 'Out of office', 'Auto-Submitted': 'auto-replied' }, 'Saya cuti.'))
    expect(ooo.autoReply).toBe(true)
  })

  it('recognises a bounce and the address that failed', async () => {
    const bounce = await parseIncoming(
      raw({ From: 'Mail Delivery System <MAILER-DAEMON@hostinger.com>', Subject: 'Undeliverable: Pantau ulasan' }, 'Delivery to owner@gone.id failed.'),
    )
    expect(bounce).toMatchObject({ bounce: true, autoReply: false })
    expect(bounce.bouncedRecipients).toContain('owner@gone.id')
  })
})

describe('SMTP sender', () => {
  it('sends plain text from the configured name, threaded with In-Reply-To and References', async () => {
    const transport = nodemailer.createTransport({ jsonTransport: true })
    const sender = createSmtpSender(
      {
        smtp: { host: 'h', port: 465, secure: true, user: 'u', pass: 'p' },
        imap: { host: 'i', port: 993, secure: true, user: 'u', pass: 'p' },
        from: 'maulana@pantaureview.com',
        fromName: 'Maulana',
      },
      transport,
    )
    const { messageId } = await sender.send({
      to: 'owner@kumoshabu.id',
      subject: 'Re: Pantau ulasan',
      text: 'Halo Kak',
      inReplyTo: '<in-1@kumoshabu.id>',
      references: ['<out-1@pantaureview.com>', '<in-1@kumoshabu.id>'],
    })
    expect(messageId).toMatch(/^<.+>$/)
    const info = await transport.sendMail({ from: 'x@y.z', to: 'a@b.c', text: 't' })
    expect(info.messageId).toBeTruthy()

    // Every email carries a List-Unsubscribe header pointing back to the sender.
    let raw = ''
    const spy = transport.sendMail.bind(transport)
    transport.sendMail = (async (mail: Parameters<typeof spy>[0]) => {
      const res = await spy(mail)
      raw = String((res as { message: string }).message)
      return res
    }) as typeof transport.sendMail
    await sender.send({ to: 'owner@kumoshabu.id', subject: 'Halo', text: 'Halo Kak' })
    expect(JSON.parse(raw).list).toEqual({ unsubscribe: { url: 'mailto:maulana@pantaureview.com?subject=unsubscribe', comment: 'Unsubscribe' } })
  })
})

describe('email outreach', () => {
  it('queues leads with an address once and skips the rest', () => {
    const db = testDb()
    const a = insertLead(db, { email: 'owner@kumoshabu.id' })
    const b = insertLead(db, { email: null })
    const c = insertLead(db, { email: 'stop@x.id', status: 'opted_out' })
    expect(listEmailCandidates(db).map((l) => l.id)).toEqual([a.id])
    expect(startEmailOutreach(db, [a.id, b.id, c.id], 'Saya Maulana', NOW)).toEqual({ queued: 1, skipped: 2 })
    expect(startEmailOutreach(db, [a.id], 'lagi', NOW)).toEqual({ queued: 0, skipped: 1 })
    expect(db.select().from(leads).where(eq(leads.id, a.id)).get()!.emailStatus).toBe('queued')
  })

  it('sends one AI-written first email, opens a thread and waits before the next', async () => {
    const db = testDb()
    const a = insertLead(db, { email: 'owner@kumoshabu.id', timezone: 'Asia/Jakarta', country: 'ID' })
    const b = insertLead(db, { email: 'halo@kopi.id', timezone: 'Asia/Jakarta', country: 'ID' })
    startEmailOutreach(db, [a.id, b.id], 'Saya Maulana', NOW)
    const { sender, sent } = fakeSender()
    const { ai } = fakeAi()

    expect(await processEmailOutbox(db, sender, ai, NOW)).toBe(true)
    expect(await processEmailOutbox(db, sender, ai, NOW)).toBe(false) // delay between emails
    expect(sent).toEqual([{ to: 'owner@kumoshabu.id', subject: 'Pantau ulasan Google Kumo Shabu', text: expect.stringContaining('Halo tim') }])
    const thread = db.select().from(emailThreads).where(eq(emailThreads.leadId, a.id)).get()!
    expect(thread).toMatchObject({ subject: 'Pantau ulasan Google Kumo Shabu', instructions: 'Saya Maulana' })
    expect(db.select().from(emailMessages).all()).toMatchObject([{ direction: 'out', author: 'ai', messageId: '<out-1@pantaureview.com>', status: 'sent' }])
    expect(db.select().from(leads).where(eq(leads.id, a.id)).get()!.emailStatus).toBe('contacted')

    // The progress list shows the newest first: one waiting, one sent.
    expect(getEmailQueueStatus(db, NOW).recent).toMatchObject([
      { leadName: b.name, status: 'pending', sentAt: null },
      { leadName: a.name, status: 'sent', sentAt: NOW },
    ])

    updateSettings(db, { emailPaused: true })
    expect(await processEmailOutbox(db, sender, ai, new Date(NOW.getTime() + 3_600_000))).toBe(false)
  })

  it('waits for working hours in the lead time zone', async () => {
    const db = testDb()
    const a = insertLead(db, { email: 'owner@kumoshabu.id', timezone: 'Asia/Jakarta' })
    startEmailOutreach(db, [a.id], null, NOW)
    const night = new Date('2026-10-21T16:00:00Z') // 23:00 WIB
    expect(await processEmailOutbox(db, fakeSender().sender, fakeAi().ai, night)).toBe(false)
    expect(db.select().from(emailOutbox).get()!.sendAfter.getTime()).toBeGreaterThan(night.getTime())
  })
})

async function threadWithOpener() {
  const db = testDb()
  const lead = insertLead(db, { name: 'Kumo Shabu', email: 'owner@kumoshabu.id', timezone: 'Asia/Jakarta', country: 'ID' })
  startEmailOutreach(db, [lead.id], 'Saya Maulana', NOW)
  const mail = fakeSender()
  await processEmailOutbox(db, mail.sender, fakeAi().ai, NOW)
  const thread = db.select().from(emailThreads).get()!
  return { db, lead, thread, mail }
}

describe('incoming email', () => {
  it('files replies by In-Reply-To or sender, skips duplicates and strangers, marks bounces', async () => {
    const { db, lead, thread } = await threadWithOpener()
    const base = { references: [], subject: 'Re: Pantau', date: null, autoReply: false, bounce: false, bouncedRecipients: [] }
    const stored = storeIncomingEmails(
      db,
      [
        { ...base, messageId: '<in-1@k.id>', inReplyTo: '<out-1@pantaureview.com>', from: 'someone-else@k.id', text: 'Boleh' },
        { ...base, messageId: '<in-1@k.id>', inReplyTo: '<out-1@pantaureview.com>', from: 'someone-else@k.id', text: 'Boleh' },
        { ...base, messageId: '<in-2@k.id>', inReplyTo: null, from: 'OWNER@kumoshabu.id', text: 'Harganya?' },
        { ...base, messageId: '<spam@x.id>', inReplyTo: null, from: 'promo@x.id', text: 'Diskon!' },
      ],
      LATER,
    )
    expect(stored).toBe(2)
    expect(db.select().from(emailMessages).where(eq(emailMessages.threadId, thread.id)).all().map((m) => m.body)).toEqual([
      expect.stringContaining('Halo tim'),
      'Boleh',
      'Harganya?',
    ])

    storeIncomingEmails(db, [{ ...base, messageId: '<b@x>', inReplyTo: null, from: 'mailer-daemon@x', text: '', bounce: true, bouncedRecipients: ['owner@kumoshabu.id'] }], LATER)
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.emailStatus).toBe('bounced')
  })

  it('polls the inbox, saves its position and records errors', async () => {
    const { db } = await threadWithOpener()
    const inbox: EmailInbox = {
      async fetchNew(position) {
        expect(position).toEqual({ uid: null, uidValidity: null })
        return {
          position: { uid: 42, uidValidity: '7' },
          raws: [Buffer.from(raw({ From: 'owner@kumoshabu.id', Subject: 'Re: x', 'Message-ID': '<in-9@k.id>' }, 'Halo'))],
        }
      },
    }
    expect(await pollEmailInbox(db, inbox, LATER)).toBe(1)
    expect(getSettings(db)).toMatchObject({ emailImapUid: 42, emailImapUidValidity: '7', emailLastError: null, emailLastCheckAt: LATER.getTime() })

    const broken: EmailInbox = { fetchNew: async () => Promise.reject(new Error('Login gagal')) }
    await expect(pollEmailInbox(db, broken, LATER)).rejects.toThrow('Login gagal')
    expect(getSettings(db).emailLastError).toBe('Login gagal')
  })
})

describe('AI email replies', () => {
  const base = { references: [], subject: 'Re: Pantau', date: null, autoReply: false, bounce: false, bouncedRecipients: [] }

  it('answers in the same thread with Re: subject, References and the email channel', async () => {
    const { db, thread, mail } = await threadWithOpener()
    storeIncomingEmails(db, [{ ...base, messageId: '<in-1@k.id>', inReplyTo: '<out-1@pantaureview.com>', from: 'owner@kumoshabu.id', text: 'Berapa harganya?' }], NOW)
    const { ai, calls } = fakeAi()

    expect(await processEmailReplies(db, mail.sender, ai, new Date(NOW.getTime() + 2_000))).toBe(0) // wait for the lead to finish
    expect(await processEmailReplies(db, mail.sender, ai, LATER)).toBe(1)
    expect(calls[0]).toMatchObject({ channel: 'email', instructions: 'Saya Maulana' })
    expect(mail.sent.at(-1)).toMatchObject({
      to: 'owner@kumoshabu.id',
      subject: 'Re: Pantau ulasan Google Kumo Shabu',
      inReplyTo: '<in-1@k.id>',
      references: ['<out-1@pantaureview.com>', '<in-1@k.id>'],
    })
    expect(db.select().from(emailThreads).where(eq(emailThreads.id, thread.id)).get()!.aiReplyCount).toBe(1)
    expect(await processEmailReplies(db, mail.sender, ai, LATER)).toBe(0) // answered once
  })

  it('honours opt-out words without the AI and never answers autoresponders', async () => {
    const { db, lead, mail } = await threadWithOpener()
    storeIncomingEmails(db, [{ ...base, messageId: '<ooo@k.id>', inReplyTo: '<out-1@pantaureview.com>', from: 'owner@kumoshabu.id', text: 'Saya cuti', autoReply: true }], NOW)
    const { ai, calls } = fakeAi()
    expect(await processEmailReplies(db, mail.sender, ai, LATER)).toBe(0)
    expect(calls).toHaveLength(0)
    expect(listEmailThreads(db)[0].needsReply).toBe(true)

    storeIncomingEmails(db, [{ ...base, messageId: '<stop@k.id>', inReplyTo: null, from: 'owner@kumoshabu.id', text: 'berhenti' }], NOW)
    expect(await processEmailReplies(db, mail.sender, ai, LATER)).toBe(1)
    expect(calls).toHaveLength(0)
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.status).toBe('opted_out')
    expect(mail.sent.at(-1)!.text).toContain('tidak akan mengirim email lagi')
  })

  it('opts out quietly on an unsubscribe-link email, even one marked automatic', async () => {
    const { db, lead, mail } = await threadWithOpener()
    const sentBefore = mail.sent.length
    storeIncomingEmails(
      db,
      [{ ...base, subject: 'unsubscribe', messageId: '<unsub@k.id>', inReplyTo: null, from: 'owner@kumoshabu.id', text: 'This message was automatically generated by Gmail.', autoReply: true }],
      NOW,
    )
    const { ai, calls } = fakeAi()
    expect(await processEmailReplies(db, mail.sender, ai, LATER)).toBe(0)
    expect(calls).toHaveLength(0)
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.status).toBe('opted_out')
    expect(mail.sent).toHaveLength(sentBefore)
  })

  it('sends the holding reply and hands over when the AI needs a person', async () => {
    const { db, thread, mail } = await threadWithOpener()
    storeIncomingEmails(db, [{ ...base, messageId: '<in-1@k.id>', inReplyTo: '<out-1@pantaureview.com>', from: 'owner@kumoshabu.id', text: 'Diskon 12 cabang?' }], NOW)
    await processEmailReplies(db, mail.sender, fakeAi({ reply: 'Saya cek dulu ke tim ya Kak.', intent: 'needs_human' }).ai, LATER)
    expect(mail.sent.at(-1)!.text).toBe('Saya cek dulu ke tim ya Kak.')
    const detail = getEmailThreadDetail(db, thread.id)!
    expect(detail.conversation.needsHuman).toBe(true)
    expect(detail.needsReply).toBe(true)

    expect(await sendManualEmailReply(db, mail.sender, thread.id, 'Bisa 20% Kak.', LATER)).toEqual({ ok: true })
    expect(getEmailThreadDetail(db, thread.id)).toMatchObject({ conversation: { mode: 'ai', needsHuman: false }, needsReply: false })
    expect(await sendManualEmailReply(db, null, thread.id, 'x', LATER)).toEqual({ ok: false, error: 'Akun email belum dipasang' })
  })
})

describe('email thread helpers', () => {
  it('prefixes Re: once and flags threads waiting for a person', () => {
    expect(replySubject('Pantau ulasan')).toBe('Re: Pantau ulasan')
    expect(replySubject('RE: Pantau ulasan')).toBe('RE: Pantau ulasan')
    expect(threadNeedsReply({ needsHuman: false, mode: 'ai' }, { direction: 'in', status: null }, true)).toBe(false)
    expect(threadNeedsReply({ needsHuman: false, mode: 'ai' }, { direction: 'in', status: 'handled' }, true)).toBe(true)
    expect(threadNeedsReply({ needsHuman: false, mode: 'ai' }, { direction: 'in', status: null }, false)).toBe(true)
    expect(threadNeedsReply({ needsHuman: true, mode: 'ai' }, { direction: 'out', status: 'sent' }, true)).toBe(true)
  })
})
