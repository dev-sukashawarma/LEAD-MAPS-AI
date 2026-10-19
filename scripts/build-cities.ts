import { createReadStream, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { buildCityIndex } from '../src/lib/places/cities'

async function main() {
  const input = process.argv[2]
  if (!input) {
    console.error('Usage: npm run cities -- <path/to/cities15000.txt>')
    process.exit(1)
  }
  const lines: string[] = []
  const rl = createInterface({ input: createReadStream(input, 'utf8'), crlfDelay: Infinity })
  for await (const line of rl) lines.push(line)

  const index = buildCityIndex(lines)
  const outDir = path.join(process.cwd(), 'data', 'cities')
  mkdirSync(outDir, { recursive: true })
  for (const [country, cities] of Object.entries(index)) {
    writeFileSync(path.join(outDir, `${country}.json`), JSON.stringify(cities))
  }
  console.log(`Wrote ${Object.keys(index).length} country files to ${outDir}`)
}

main()