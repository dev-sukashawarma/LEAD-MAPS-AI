import { describe, expect, it } from 'vitest'
import { inboundEvent, parseSendwiaWebhook, statusEvent, verifySendwiaSignature, WEBHOOK_EVENTS } from '@/lib/sendwia/events'
import { sendwiaInbound, signSendwia } from '../helpers/sendwia'

const NOW = new Date('2026-10-19T07:00:00Z')
const AT = Date.parse('2026-10-19T06:00:00Z')
/** acc_1 is one of our official numbers; anything else (unofficial, another app's) is not. */
const accounts = (id: string) => (id === 'acc_1' ? 7 : undefined)
const parse = (type: string, data: unknown) => parseSendwiaWebhook({ id: 'evt_1', type, created_at: '…', data }, accounts, NOW)

describe('verifySendwiaSignature', () => {
  const body = '{"type":"message.received","data":{"text":"Halo ☕"}}'

  it('accepts a body signed with our secret, also while a secret is being rotated', () => {
    expect(verifySendwiaSignature(body, signSendwia(body, 'whsec_a'), 'whsec_a')).toBe(true)
    const rotating = signSendwia(body, ['whsec_new', 'whsec_a'])
    expect(rotating.match(/v1=/g)).toHaveLength(2)
    expect(verifySendwiaSignature(body, rotating, 'whsec_a')).toBe(true)
    expect(verifySendwiaSignature(body, rotating.replaceAll(',', ', '), 'whsec_new')).toBe(true)
  })

  it('accepts an old delivery that SendWia replays', () => {
    expect(verifySendwiaSignature(body, signSendwia(body, 'whsec_a', 1), 'whsec_a')).toBe(true)
  })

  it('refuses another secret, a changed body or time, and headers that are missing or malformed', () => {
    const good = signSendwia(body, 'whsec_a')
    const v1 = good.split(',')[1]
    expect(verifySendwiaSignature(body, good, 'whsec_b')).toBe(false)
    expect(verifySendwiaSignature(`${body} `, good, 'whsec_a')).toBe(false)
    for (const header of [null, '', v1, `t=1,${v1}`, `t=,${v1}`, 't=1792555000', 't=1792555000,v1=', 't=1792555000,v1=zz', good.slice(0, -2), good.replace('v1=', 'v0=')]) {
      expect(verifySendwiaSignature(body, header, 'whsec_a'), String(header)).toBe(false)
    }
  })
})

describe('message.received', () => {
  it('becomes a message on the number that received it', () => {
    expect(parse('message.received', sendwiaInbound({ text: ' Halo ' }))).toEqual({
      kind: 'message',
      from: '6281234500000',
      waMessageId: 'wamid.in1',
      body: 'Halo',
      timestamp: AT,
      accountId: 7,
      mediaUrl: null,
    })
  })

  it.each([
    ['image', 'Ini buktinya', '[Foto] Ini buktinya'],
    ['image', null, '[Foto]'],
    ['video', null, '[Video]'],
    ['audio', null, '[Pesan suara]'],
    ['voice', '', '[Pesan suara]'],
    ['document', 'penawaran.pdf', '[Dokumen] penawaran.pdf'],
    ['sticker', null, '[Stiker]'],
    ['contacts', null, '[Kontak]'],
    ['interactive', 'Tertarik', 'Tertarik'],
    ['order', null, '[order]'],
  ])('labels %s with text %j as %j', (type, text, body) => {
    expect(inboundEvent(sendwiaInbound({ type, text }), accounts, NOW)).toMatchObject({ body })
  })

  it('names a shared location', () => {
    expect(inboundEvent(sendwiaInbound({ type: 'location', text: null, location: { name: 'Toko Maju', address: 'Jl. Braga 1' } }), accounts, NOW)).toMatchObject({
      body: '[Lokasi] Toko Maju, Jl. Braga 1',
    })
  })

  it('keeps the address of photos only, and only over https', () => {
    const url = 'https://media.sendwia.com/a'
    const media = (type: string, media_url: string) => inboundEvent(sendwiaInbound({ type, media_url }), accounts, NOW)
    expect(media('image', url)).toMatchObject({ mediaUrl: url })
    expect(media('image', 'http://media.sendwia.com/a')).toMatchObject({ mediaUrl: null })
    expect(media('document', url)).toMatchObject({ mediaUrl: null })
  })

  it.each([
    ['a group message', { chat_type: 'group' }],
    ['a group message known by its id', { group_id: '1203@g.us' }],
    ['a number that is not ours or not official', { account_id: 'acc_unofficial' }],
    ['a reaction', { type: 'reaction', text: '👍' }],
    ['a system notice', { type: 'system', text: 'Nomor berubah' }],
    ['an unsupported message', { type: 'unsupported', text: null }],
    ['an empty text', { text: '  ' }],
    ['a message without id', { message_id: '' }],
    ['a message without sender', { from: '' }],
  ])('ignores %s', (_name, over) => {
    expect(parse('message.received', sendwiaInbound(over))).toBeNull()
  })

  it('uses the time it was read when none is given', () => {
    for (const received_at of [null, 'kemarin']) expect(inboundEvent(sendwiaInbound({ received_at }), accounts, NOW)).toMatchObject({ timestamp: NOW.getTime() })
  })
})

describe('message.status and message.failed', () => {
  it('passes on sent, delivered and read', () => {
    for (const status of ['sent', 'delivered', 'read']) {
      expect(parse('message.status', { message_id: 'w1', status, error: null })).toEqual({ kind: 'status', waMessageId: 'w1', status })
    }
  })

  it('reads the reason and Meta’s code of a failure, as a number or as text', () => {
    const failed = { kind: 'status', waMessageId: 'w1', status: 'failed' }
    expect(parse('message.failed', { message_id: 'w1', status: 'failed', error: { message: 'Lewat 24 jam', provider_code: 131047 } })).toEqual({ ...failed, error: 'Lewat 24 jam', errorCode: 131047 })
    expect(parse('message.failed', { message_id: 'w1', error: { message: 'x', provider_code: '131026' } })).toEqual({ ...failed, error: 'x', errorCode: 131026 })
    expect(statusEvent({ message_id: 'w1', status: 'failed', error: 'Nomor salah' })).toEqual({ ...failed, error: 'Nomor salah' })
    expect(statusEvent({ message_id: 'w1', status: 'failed', error: null })).toEqual({ ...failed, error: 'Pesan gagal terkirim' })
  })

  it('ignores other statuses and messages without id', () => {
    expect(parse('message.status', { message_id: 'w1', status: 'pending' })).toBeNull()
    expect(parse('message.status', { message_id: 'w1' })).toBeNull()
    expect(parse('message.status', { message_id: null, status: 'read' })).toBeNull()
  })
})

describe('messages a person sent outside this app', () => {
  const own = { id: 'out_1', account_id: 'acc_1', to: '6281234500000', message_id: 'w9', type: 'text', text: 'Siap, saya kirim', sent_at: '2026-10-19T06:00:00Z' }

  it.each(['message.sent_from_phone', 'message.sent_by_agent'])('%s becomes an own message', (type) => {
    expect(parse(type, own)).toEqual({ kind: 'own_message', to: '6281234500000', waMessageId: 'w9', body: 'Siap, saya kirim', timestamp: AT, accountId: 7 })
    expect(parse(type, { ...own, type: 'image', text: 'Modelnya' })).toMatchObject({ body: '[Foto] Modelnya' })
    expect(parse(type, { ...own, message_id: null })).toMatchObject({ waMessageId: 'out_1' })
    expect(parse(type, { ...own, account_id: 'acc_other' })).toBeNull()
    expect(parse(type, { ...own, to: undefined })).toBeNull()
  })
})

describe('other events', () => {
  it('reads an opt-out', () => {
    expect(parse('contact.opted_out', { phone: '6281234500000', keyword: 'STOP' })).toEqual({ kind: 'opt_out', phone: '6281234500000' })
    expect(parse('contact.opted_out', {})).toBeNull()
  })

  it('does nothing with events it does not know and payloads that make no sense', () => {
    expect(parse('message.sent_by_bot', { account_id: 'acc_1', to: '62', message_id: 'w', text: 'x' })).toBeNull()
    for (const payload of [null, 'x', 5, [], {}, { type: 'message.received' }, { type: 'message.received', data: 'x' }, { type: 'message.received', data: {} }]) {
      expect(parseSendwiaWebhook(payload, accounts, NOW)).toBeNull()
    }
  })

  it('subscribes to every event it can read, and not to SendWia’s own bot', () => {
    expect([...WEBHOOK_EVENTS].sort()).toEqual([
      'contact.opted_out',
      'message.failed',
      'message.received',
      'message.sent_by_agent',
      'message.sent_from_phone',
      'message.status',
    ])
  })
})
