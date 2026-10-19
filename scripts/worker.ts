import { getDb } from '@/lib/db/client'
import { defaultEnrichDeps } from '@/lib/enrich/website'
import { loadCities } from '@/lib/places/cities'
import { createPlacesClient } from '@/lib/places/client'
import { getAiResponder, getWhatsAppClient } from '@/lib/services'
import { tick, type WorkerContext } from '@/worker/tick'

const INTERVAL_MS = 5000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const placesKey = process.env.GOOGLE_PLACES_API_KEY || ''
  const hasWa = Boolean(process.env.WA_PHONE_NUMBER_ID && process.env.WA_ACCESS_TOKEN)

  const ctx: WorkerContext = {
    db: getDb(),
    places: createPlacesClient({ apiKey: placesKey }),
    loadCities: (country) => loadCities(country),
    wa: hasWa ? getWhatsAppClient() : undefined,
    ai: getAiResponder(),
    enrich: defaultEnrichDeps,
  }

  let stopping = false
  process.on('SIGINT', () => {
    stopping = true
    console.log('Stopping worker after current tick...')
  })

  console.log('LeadMap-AI worker started')
  if (hasWa) {
    console.log('WhatsApp outreach active')
  }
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