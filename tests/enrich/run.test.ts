import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { leads } from '@/lib/db/schema'
import { processEnrichment } from '@/lib/enrich/run'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

const lookup = async () => ['93.184.216.34']

describe('processEnrichment', () => {
  it('stores found contacts, marks failures and skips leads that are not pending', async () => {
    const db = testDb()
    const ok = insertLead(db, { website: 'https://gulfvc.example/', enrichStatus: 'pending' })
    const broken = insertLead(db, { website: 'https://down.example/', enrichStatus: 'pending' })
    const untouched = insertLead(db, { website: 'https://done.example/', enrichStatus: 'done', email: 'keep@done.example' })
    const fetchImpl = (async (url: string) =>
      url.startsWith('https://gulfvc.example')
        ? new Response('<a href="mailto:invest@gulfvc.example">x</a>', { headers: { 'content-type': 'text/html' } })
        : new Response('down', { status: 503 })) as unknown as typeof fetch

    expect(await processEnrichment(db, { fetch: fetchImpl, lookup })).toBe(2)

    const get = (id: number) => db.select().from(leads).where(eq(leads.id, id)).get()!
    expect(get(ok.id)).toMatchObject({ email: 'invest@gulfvc.example', enrichStatus: 'done' })
    expect(get(broken.id)).toMatchObject({ email: null, enrichStatus: 'failed' })
    expect(get(untouched.id)).toMatchObject({ email: 'keep@done.example', enrichStatus: 'done' })
    expect(await processEnrichment(db, { fetch: fetchImpl, lookup })).toBe(0)
  })
})

describe('processEnrichment social profiles', () => {
  it('does not fetch social media profiles', async () => {
    const db = testDb()
    const lead = insertLead(db, { website: 'https://instagram.com/acme', enrichStatus: 'pending' })
    const fetched: string[] = []
    const fetchImpl = (async (url: string) => {
      fetched.push(url)
      return new Response('')
    }) as unknown as typeof fetch
    await processEnrichment(db, { fetch: fetchImpl, lookup })
    expect(fetched).toEqual([])
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.enrichStatus).toBe('none')
  })
})

describe('processEnrichment order', () => {
  it('handles the newest pending lead first', async () => {
    const db = testDb()
    const older = insertLead(db, { website: 'https://older.example/', enrichStatus: 'pending' })
    const newer = insertLead(db, { website: 'https://newer.example/', enrichStatus: 'pending' })
    const fetchImpl = (async () => new Response('<p>hi@newer.example</p>', { headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch
    await processEnrichment(db, { fetch: fetchImpl, lookup }, 1)
    const get = (id: number) => db.select().from(leads).where(eq(leads.id, id)).get()!
    expect(get(newer.id).enrichStatus).toBe('done')
    expect(get(older.id).enrichStatus).toBe('pending')
  })
})
