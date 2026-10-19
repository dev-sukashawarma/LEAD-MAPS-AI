import type { Db } from '@/lib/db/client'
import type { City, PlacesClient } from '@/lib/places/types'
import { claimNextSearch, runSearchJob } from '@/lib/searches/run'

export type WorkerContext = {
  db: Db
  places: PlacesClient
  loadCities: (country: string) => City[]
}

export async function tick(ctx: WorkerContext): Promise<void> {
  const searchId = claimNextSearch(ctx.db)
  if (searchId !== null) await runSearchJob(ctx.db, searchId, ctx)
}