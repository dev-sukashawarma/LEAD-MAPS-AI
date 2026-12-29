import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/lib/db/client'
import { outlets, type Outlet } from '@/lib/db/schema'

/** An outlet as Google or the user describes it, before it is saved. */
export type OutletDraft = Pick<Outlet, 'name' | 'address' | 'country' | 'lat' | 'lng' | 'placeId'>

export const outletSchema = z.object({
  name: z.string().trim().min(1, 'Nama outlet wajib diisi').max(120),
  address: z.string().trim().max(300).nullable(),
  country: z.string().regex(/^[A-Z]{2}$/),
  lat: z.number().min(-85).max(85),
  lng: z.number().min(-180).max(180),
  placeId: z.string().min(1).max(300).nullable(),
})

export function listOutlets(db: Db): Outlet[] {
  return db.select().from(outlets).orderBy(asc(outlets.name), asc(outlets.id)).all()
}

export function getOutlet(db: Db, id: number): Outlet | undefined {
  return db.select().from(outlets).where(eq(outlets.id, id)).get()
}

/** Saves an outlet; one that was saved before is updated instead. */
export function saveOutlet(db: Db, draft: OutletDraft): Outlet {
  return db.insert(outlets).values(draft).onConflictDoUpdate({ target: outlets.placeId, set: draft }).returning().get()
}

/** Searches around it keep their results: they remember the point themselves. */
export function deleteOutlet(db: Db, id: number): boolean {
  return db.delete(outlets).where(eq(outlets.id, id)).run().changes > 0
}
