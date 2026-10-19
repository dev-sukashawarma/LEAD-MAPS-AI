import { describe, expect, it } from 'vitest'
import { leadsToCsv } from '@/lib/leads/csv'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

describe('leadsToCsv', () => {
  it('writes a header and escapes commas, quotes and formula-like cells', () => {
    const db = testDb()
    const lead = insertLead(db, {
      name: 'Gulf "Capital", LLC',
      kind: 'investor',
      category: '=HYPERLINK("x")',
      city: 'دبي',
      email: 'deals@gulf.example',
      linkedin: 'https://linkedin.com/company/gulf',
      website: 'https://gulf.example',
    })
    const lines = leadsToCsv([lead]).split('\r\n')
    expect(lines[0]).toBe('﻿Nama,Jenis,Kategori,Kota,Negara,Telepon,Email,LinkedIn,Website,Status WA')
    expect(lines[1]).toBe(
      `"Gulf ""Capital"", LLC",Investor,"'=HYPERLINK(""x"")",دبي,AE,${lead.phoneE164},deals@gulf.example,https://linkedin.com/company/gulf,https://gulf.example,Baru`,
    )
  })
})
