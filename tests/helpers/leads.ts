import type { Db } from '@/lib/db/client'
import { leads, type Lead } from '@/lib/db/schema'

let counter = 0

export function insertLead(db: Db, overrides: Partial<typeof leads.$inferInsert> = {}): Lead {
  counter++
  return db
    .insert(leads)
    .values({
      placeId: `place-${counter}`,
      name: `Lead ${counter}`,
      country: 'AE',
      city: 'Dubai',
      category: 'Pemasok batu bara',
      phoneE164: `+9715${String(counter).padStart(8, '0')}`,
      phoneType: 'mobile',
      waStatus: 'new',
      ...overrides,
    })
    .returning()
    .get()
}