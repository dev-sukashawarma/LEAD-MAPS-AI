import { describe, expect, it } from 'vitest'
import type { SendwiaTemplate } from '@/lib/sendwia/api'
import { renderTemplate, templatesForSenders, templateView } from '@/lib/sendwia/templates'
import { TEMPLATE } from '../helpers/outreach'
import { fakeSendwia, sendwiaTemplate } from '../helpers/sendwia'

describe('renderTemplate', () => {
  it('fills the variables by name, wherever and however often they appear', () => {
    expect(renderTemplate(TEMPLATE, ['Toko Maju', 'Bandung'])).toBe('Halo Toko Maju, kami supplier di Bandung. Boleh kirim katalog?')
    expect(renderTemplate({ body: '{{2}} {{ 1 }} {{2}}', keys: ['1', '2'] }, ['a', 'b'])).toBe('b a b')
  })

  it('leaves unknown variables visible and does not read values as patterns', () => {
    expect(renderTemplate({ body: '{{1}} {{2}} {{3}}', keys: ['1', '2'] }, ['$& {{2}}'])).toBe('$& {{2}} {{2}} {{3}}')
  })
})

describe('templateView', () => {
  it('shows what the panel needs, with variables in the order Meta numbers them', () => {
    const view = templateView(
      sendwiaTemplate({
        body: 'Halo {{kota}} {{nama}}',
        variables: [
          { position: 2, key: 'kota', example: null },
          { position: 1, key: 'nama', example: 'Budi' },
        ],
        header: { format: 'IMAGE', text: null, media_url: 'https://media.sendwia.com/a.jpg', media_required: false },
        buttons: [{ type: 'QUICK_REPLY', text: 'Hadir' }, { type: 'URL', text: 'Lihat', url: 'https://toko.id' }],
      }),
    )
    expect(view).toEqual({
      id: 44,
      name: 'perkenalan',
      language: 'id',
      body: 'Halo {{kota}} {{nama}}',
      keys: ['nama', 'kota'],
      category: 'MARKETING',
      examples: ['Budi', null],
      header: { format: 'IMAGE', text: null, mediaUrl: 'https://media.sendwia.com/a.jpg' },
      footer: 'Balas STOP untuk berhenti',
      buttons: ['Hadir', 'Lihat'],
      unsupported: null,
    })
  })

  it('accepts a template without variables, header or buttons', () => {
    const view = templateView(sendwiaTemplate({ body: 'Halo Kak', variables: null, header: undefined, buttons: null, footer: null }))
    expect(view).toMatchObject({ keys: [], header: null, buttons: [], unsupported: null })
  })

  it.each<[string, Partial<SendwiaTemplate>, string]>([
    ['an OTP template', { category: 'AUTHENTICATION' }, 'OTP'],
    ['a carousel', { cards: [{}] }, 'carousel'],
    ['a variable in the title', { header: { format: 'TEXT', text: 'Promo {{1}}' } }, 'Judul'],
    ['a header whose file is missing', { header: { format: 'IMAGE', media_required: true } }, 'Header media'],
    ['a variable in a button', { buttons: [{ type: 'URL', text: 'Lihat', url: 'https://toko.id/{{1}}' }] }, 'Tombol'],
    ['a coupon button', { buttons: [{ type: 'COPY_CODE', text: 'Salin' }] }, 'Tombol'],
    ['a variable that is not declared', { body: '{{var1}} {{var2}} {{var3}}' }, 'tidak cocok'],
    ['a declared variable that is not in the text', { body: 'Halo {{var1}}' }, 'tidak cocok'],
    ['a different name for a variable', { body: 'Halo {{var1}} {{kota}}' }, 'tidak cocok'],
  ])('refuses %s', (_name, over, reason) => {
    expect(templateView(sendwiaTemplate(over)).unsupported).toContain(reason)
  })
})

describe('templatesForSenders', () => {
  it('offers only templates that every number can send', async () => {
    const byNumber: Record<string, number[]> = { acc_1: [1, 2, 3], acc_2: [3, 2, 9] }
    const s = fakeSendwia({ 'GET /templates': (req) => ({ data: byNumber[req.query.from].map((id) => sendwiaTemplate({ id })) }) })
    const ids = async (...from: string[]) => (await templatesForSenders(s.api, from)).map((t) => t.id)
    expect(await ids('acc_1')).toEqual([1, 2, 3])
    expect(await ids('acc_1', 'acc_2')).toEqual([2, 3])
    expect(await ids()).toEqual([])
  })
})
