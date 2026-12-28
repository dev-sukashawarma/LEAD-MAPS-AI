import { describe, expect, it } from 'vitest'
import { isOptOut, OPT_OUT_CONFIRMATION, optOutConfirmation } from '@/lib/ai/optout'

describe('opt-out detection', () => {
  it('detects English and Indonesian opt-out keywords', () => {
    expect(isOptOut('stop')).toBe(true)
    expect(isOptOut('STOP')).toBe(true)
    expect(isOptOut(' Please STOP messaging me ')).toBe(true)
    expect(isOptOut('unsubscribe')).toBe(true)
    expect(isOptOut('berhenti')).toBe(true)
    expect(isOptOut('jangan kirim lagi')).toBe(true)
    expect(isOptOut('cancel')).toBe(true)
  })

  it.each(['Stop.', 'STOP!!', 'stop ya', 'berhenti kak', 'tolong stop', 'jangan chat lagi', 'jangan wa saya lagi', 'jangan ganggu'])('detects the everyday wording %s', (text) => {
    expect(isOptOut(text)).toBe(true)
  })

  it.each(['boleh', 'ya boleh kak', 'stoknya ada?', 'nonstop ya bukanya?', 'berhenti langganan yang lama gimana caranya?'])('does not trigger on %s', (text) => {
    expect(isOptOut(text)).toBe(false)
  })

  it('does not trigger on normal business inquiries', () => {
    expect(isOptOut('Can you stop by our office tomorrow?')).toBe(false)
    expect(isOptOut('What is your price for charcoal?')).toBe(false)
    expect(isOptOut('Hello, interested!')).toBe(false)
  })

  it('provides a confirmation text', () => {
    expect(OPT_OUT_CONFIRMATION).toBeTruthy()
  })
})
describe('optOutConfirmation', () => {
  it('answers Indonesian leads in Indonesian and others in English', () => {
    expect(optOutConfirmation('ID')).toMatch(/tidak akan menghubungi/)
    expect(optOutConfirmation('AE')).toMatch(/unsubscribed/)
  })
})
