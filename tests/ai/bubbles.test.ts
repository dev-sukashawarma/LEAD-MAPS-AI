import { describe, expect, it } from 'vitest'
import { splitIntoBubbles, typingDelayMs } from '@/lib/ai/bubbles'

describe('splitIntoBubbles', () => {
  it('splits on blank lines and keeps a list together', () => {
    expect(splitIntoBubbles('Halo Kak\n\nAda dua paket:\n- A\n- B')).toEqual(['Halo Kak', 'Ada dua paket:\n- A\n- B'])
  })

  it('keeps a single line as one bubble', () => {
    expect(splitIntoBubbles('  Siap Kak  ')).toEqual(['Siap Kak'])
  })

  it('folds extra paragraphs into the last bubble', () => {
    expect(splitIntoBubbles('1\n\n2\n\n3\n\n4', 3)).toEqual(['1', '2', '3\n\n4'])
  })
})

describe('typingDelayMs', () => {
  it('grows with length within 1.2 to 6 seconds', () => {
    expect(typingDelayMs('ok')).toBe(1200)
    expect(typingDelayMs('x'.repeat(1000))).toBe(6000)
    expect(typingDelayMs('x'.repeat(60))).toBe(800 + 60 * 35)
  })
})
