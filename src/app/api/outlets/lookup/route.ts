import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import type { OutletDraft } from '@/lib/outlets/repo'
import { describeSearchError } from '@/lib/places/errors'
import { parsePoint } from '@/lib/places/geo'
import { getPlacesClient } from '@/lib/services'

/** Outlets matching a name or address, from Google. Coordinates or a full Google Maps link need no request. */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams
  const q = (params.get('q') ?? '').trim()
  const country = /^[A-Z]{2}$/.test(params.get('country') ?? '') ? params.get('country')! : 'ID'
  if (q.length < 3 || q.length > 2000) return NextResponse.json({ error: 'Ketik nama atau alamat outlet, minimal 3 huruf' }, { status: 400 })

  const point = parsePoint(q)
  if (point) {
    const label = `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`
    return NextResponse.json([{ name: `Titik ${label}`, address: null, country, ...point, placeId: null } satisfies OutletDraft])
  }
  if (/^https?:\/\//i.test(q)) {
    return NextResponse.json({ error: 'Titik di link ini tidak terbaca. Ketik nama atau alamat outletnya, atau tempel koordinatnya.' }, { status: 400 })
  }

  const places = getPlacesClient(await getDb())
  if (!places) return NextResponse.json({ error: 'API key Google belum diisi. Buka Pengaturan → Kunci API.' }, { status: 400 })
  try {
    const found = await places.findPlaces!(q.slice(0, 200), country)
    return NextResponse.json(
      found.flatMap((p): OutletDraft[] => {
        if (!p.location) return []
        const code = p.addressComponents?.find((c) => c.types?.includes('country'))?.shortText
        return [
          {
            name: (p.displayName?.text || q).slice(0, 120),
            address: p.formattedAddress?.slice(0, 300) ?? null,
            country: code && /^[A-Z]{2}$/.test(code) ? code : country,
            lat: p.location.latitude,
            lng: p.location.longitude,
            placeId: p.id,
          },
        ]
      }),
    )
  } catch (err) {
    console.error('Looking up an outlet failed:', err)
    const { title, detail } = describeSearchError(err)
    return NextResponse.json({ error: `${title}. ${detail}` }, { status: 502 })
  }
}
