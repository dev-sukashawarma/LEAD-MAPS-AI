import { getDb } from '@/lib/db/client'
import { requireEnv } from '@/lib/env'
import { loadCities } from '@/lib/places/cities'
import { createPlacesClient } from '@/lib/places/client'
import { tick, type WorkerContext } from '@/worker/tick'

const INTERVAL_MS = 5000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const ctx: WorkerContext = {
    db: getDb(),
    places: createPlacesClient({ apiKey: requireEnv('GOOGLE_PLACES_API_KEY') }),
    loadCities: (country) => loadCities(country),
  }

  let stopping = false
  process.on('SIGINT', () => {
    stopping = true
    console.log('Stopping worker after current tick...')
  })

  console.log('LeadMap-AI worker started')
  while (!stopping) {
    try {
      await tick(ctx)
    } catch (err) {
      console.error('Worker tick failed:', err)
    }
    await sleep(INTERVAL_MS)
  }
}

main()