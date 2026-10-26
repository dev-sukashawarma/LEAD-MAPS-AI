import { describe, expect, it } from 'vitest'
import { messageText, phoneFromKey, toInboundEvents, type InboundMessage, toOwnMessageEvents } from '@/lib/wa-linked/messages'

const msg = (over: Partial<InboundMessage> = {}): InboundMessage => ({
  key: { remoteJid: '971501234567@s.whatsapp.net', fromMe: false, id: 'ABC1' },
  message: { conversation: 'Hi, price?' },
  messageTimestamp: 1760860800,
  ...over,
})

describe('phoneFromKey', () => {
  it('reads phone JIDs, LID alternates and drops device suffixes', () => {
    expect(phoneFromKey({ remoteJid: '971501234567@s.whatsapp.net' })).toBe('971501234567')
    expect(phoneFromKey({ remoteJid: '1234567890123@lid', remoteJidAlt: '628123456789:12@s.whatsapp.net' })).toBe('628123456789')
    expect(phoneFromKey({ remoteJid: '1234567890123@lid' })).toBeNull()
  })
})

describe('messageText', () => {
  it('reads plain, extended, caption and button replies, else names the type', () => {
    expect(messageText({ conversation: 'hello' })).toBe('hello')
    expect(messageText({ extendedTextMessage: { text: 'link https://x' } })).toBe('link https://x')
    expect(messageText({ imageMessage: { caption: 'our catalog' } })).toBe('[Foto] our catalog')
    expect(messageText({ buttonsResponseMessage: { selectedDisplayText: 'Interested' } })).toBe('Interested')
    expect(messageText({ audioMessage: {} })).toBe('[Pesan suara]')
    expect(messageText({ someFutureMessage: {} })).toBe('[someFutureMessage]')
    expect(messageText(undefined)).toBeNull()
  })

  it('reads the text and options of WhatsApp Business menus', () => {
    expect(
      messageText({
        buttonsMessage: {
          contentText: 'Welcome to Markette!\nPlease choose one of the options below:',
          buttons: [{ buttonText: { displayText: 'Reservation' } }, { buttonText: { displayText: 'Customer Service' } }],
        },
      }),
    ).toBe('Welcome to Markette!\nPlease choose one of the options below:\n\n[Reservation] [Customer Service]')
    expect(
      messageText({
        interactiveMessage: {
          body: { text: 'Halo, pilih menu:' },
          nativeFlowMessage: { buttons: [{ buttonParamsJson: '{"display_text":"Pesan"}' }, { buttonParamsJson: 'oops' }] },
        },
      }),
    ).toBe('Halo, pilih menu:\n\n[Pesan]')
    expect(messageText({ templateMessage: { hydratedTemplate: { hydratedContentText: 'Terima kasih' } } })).toBe('Terima kasih')
    expect(messageText({ ephemeralMessage: { message: { conversation: 'hilang' } } })).toBe('hilang')
  })
})

describe('toInboundEvents', () => {
  it('ignores WhatsApp system notices such as disappearing-message settings', () => {
    expect(messageText({ protocolMessage: { type: 3 }, messageContextInfo: {} })).toBeNull()
    expect(messageText({ senderKeyDistributionMessage: {} })).toBeNull()
    expect(toInboundEvents([msg({ message: { protocolMessage: { type: 0 } } })])).toEqual([])
    expect(messageText({ conversation: 'Halo', messageContextInfo: {} })).toBe('Halo')
  })

  it('keeps only incoming one-to-one messages', () => {
    const events = toInboundEvents([
      msg(),
      msg({ key: { remoteJid: '971501234567@s.whatsapp.net', fromMe: true, id: 'MINE' } }),
      msg({ key: { remoteJid: '120363000000@g.us', fromMe: false, id: 'GROUP', participant: '9715@s.whatsapp.net' } }),
      msg({ key: { remoteJid: 'status@broadcast', fromMe: false, id: 'STATUS' } }),
      msg({ key: { remoteJid: '99999@lid', fromMe: false, id: 'LIDONLY' } }),
      msg({ key: { remoteJid: '971509999999@s.whatsapp.net', fromMe: false, id: 'EMPTY' }, message: undefined }),
    ])
    expect(events).toEqual([
      { kind: 'message', from: '971501234567', waMessageId: 'ABC1', body: 'Hi, price?', timestamp: 1760860800000 },
    ])
  })
})

describe('toOwnMessageEvents', () => {
  it('turns messages typed on the linked phone into own_message events, skipping groups', () => {
    const events = toOwnMessageEvents([
      { key: { remoteJid: '6285710303705@s.whatsapp.net', fromMe: true, id: 'OWN1' }, message: { imageMessage: { caption: 'Ini untuk model nya ka' } }, messageTimestamp: 1792555000 },
      { key: { remoteJid: '6285710303705@s.whatsapp.net', fromMe: false, id: 'IN1' }, message: { conversation: 'halo' } },
      { key: { remoteJid: '1203@g.us', fromMe: true, id: 'G1' }, message: { conversation: 'grup' } },
    ])
    expect(events).toEqual([
      { kind: 'own_message', to: '6285710303705', waMessageId: 'OWN1', body: '[Foto] Ini untuk model nya ka', timestamp: 1792555000000 },
    ])
  })
})
