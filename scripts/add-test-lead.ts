import { MAIN_WORKSPACE, workspaceDb } from '../src/lib/workspaces'
import { leads } from '../src/lib/db/schema'
import { normalizePhone } from '../src/lib/phone/normalize'

async function main() {
  const phone = process.argv[2]
  const name = process.argv[3] || 'Test Contact'
  const country = process.argv[4] || 'ID'
  const city = process.argv[5] || 'Jakarta'

  if (!phone) {
    console.error('Usage: npm run lead:add -- <phone> [name] [country] [city]')
    console.error('Example: npm run lead:add -- +6281234567890 "My Name" ID Jakarta')
    process.exit(1)
  }

  const norm = normalizePhone(phone, country)
  if (!norm.e164) {
    console.error(`Error: Invalid phone number ${phone}`)
    process.exit(1)
  }

  const db = workspaceDb(MAIN_WORKSPACE)
  const placeId = `test-${Date.now()}`
  const inserted = db
    .insert(leads)
    .values({
      placeId,
      name,
      country,
      city,
      phoneE164: norm.e164,
      phoneType: norm.type,
      waStatus: 'new',
      status: 'active',
    })
    .returning()
    .get()

  console.log(`Lead added successfully! ID: ${inserted.id}, Name: ${inserted.name}, Phone: ${inserted.phoneE164}, Status: ${inserted.waStatus}`)
}

main()