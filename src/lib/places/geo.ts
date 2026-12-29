export type Point = { lat: number; lng: number }
/** A rectangle on the map: south-west and north-east corner. */
export type Box = { low: Point; high: Point }

const EARTH_M = 6_371_000
const METERS_PER_DEGREE = (Math.PI / 180) * EARTH_M
const rad = (deg: number) => (deg * Math.PI) / 180

/** Metres between two points, as the crow flies. */
export function distanceM(a: Point, b: Point): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** The smallest box around a circle. */
export function boxAround(center: Point, radiusM: number): Box {
  const lat = radiusM / METERS_PER_DEGREE
  const lng = lat / Math.max(0.01, Math.cos(rad(center.lat)))
  return { low: { lat: center.lat - lat, lng: center.lng - lng }, high: { lat: center.lat + lat, lng: center.lng + lng } }
}

export function quarters({ low, high }: Box): Box[] {
  const mid = { lat: (low.lat + high.lat) / 2, lng: (low.lng + high.lng) / 2 }
  return [
    { low, high: mid },
    { low: { lat: low.lat, lng: mid.lng }, high: { lat: mid.lat, lng: high.lng } },
    { low: { lat: mid.lat, lng: low.lng }, high: { lat: high.lat, lng: mid.lng } },
    { low: mid, high },
  ]
}

const NUMBER = String.raw`(-?\d{1,3}\.\d+)`

/** Coordinates typed as "-6.2088, 106.8456" or inside a full Google Maps link; null when there are none. */
export function parsePoint(text: string): Point | null {
  const m =
    new RegExp(`^\\s*${NUMBER}\\s*[,\\s]\\s*${NUMBER}\\s*$`).exec(text) ??
    // The place itself comes first; "@" is only where the map was centred.
    new RegExp(`!3d${NUMBER}!4d${NUMBER}`).exec(text) ??
    new RegExp(`@${NUMBER},${NUMBER}`).exec(text)
  if (!m) return null
  const point = { lat: Number(m[1]), lng: Number(m[2]) }
  return Math.abs(point.lat) <= 85 && Math.abs(point.lng) <= 180 ? point : null
}
