import { describe, expect, it } from 'vitest'
import { messageText, phoneFromKey, toInboundEvents, type InboundMessage } from '@/lib/wa-linked/messages'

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
    expect(messageText({ imageMessage: { caption: 'our catalog' } })).toBe('our catalog')
    expect(messageText({ buttonsResponseMessage: { selectedDisplayText: 'Interested' } })).toBe('Interested')
    expect(messageText({ audioMessage: {} })).toBe('[audioMessage]')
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
