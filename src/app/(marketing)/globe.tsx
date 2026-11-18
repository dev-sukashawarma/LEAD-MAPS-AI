'use client'

import createGlobe from 'cobe'
import { useEffect, useRef } from 'react'

type LatLng = [number, number]
type V3 = [number, number, number]

const JAKARTA: LatLng = [-6.2088, 106.8456]

// Pins where leads are "found": dense across Indonesia, then the wider world.
const CITIES: LatLng[] = [
  JAKARTA,
  [-6.9175, 107.6191], // Bandung
  [-7.2575, 112.7521], // Surabaya
  [3.5952, 98.6722], // Medan
  [-8.6705, 115.2126], // Denpasar
  [-7.7956, 110.3695], // Yogyakarta
  [-5.1477, 119.4327], // Makassar
  [-0.0263, 109.3425], // Pontianak
  [1.3521, 103.8198], // Singapore
  [3.139, 101.6869], // Kuala Lumpur
  [13.7563, 100.5018], // Bangkok
  [14.5995, 120.9842], // Manila
  [35.6762, 139.6503], // Tokyo
  [-33.8688, 151.2093], // Sydney
  [25.2048, 55.2708], // Dubai
  [19.076, 72.8777], // Mumbai
  [51.5072, -0.1276], // London
  [40.7128, -74.006], // New York
  [37.7749, -122.4194], // San Francisco
  [34.0522, -118.2437], // Los Angeles
  [-23.5505, -46.6333], // São Paulo
]

/** Cables out of Jakarta. America gets the long, bright, frequent flashes. */
const ROUTES: { to: LatLng; travel: number; gap: number; offset: number; hot?: boolean }[] = [
  { to: [37.7749, -122.4194], travel: 3.6, gap: 0.9, offset: 0, hot: true }, // San Francisco
  { to: [40.7128, -74.006], travel: 4.2, gap: 1.2, offset: 1.6, hot: true }, // New York
  { to: [34.0522, -118.2437], travel: 3.8, gap: 1.4, offset: 2.9, hot: true }, // Los Angeles
  { to: [-23.5505, -46.6333], travel: 4.4, gap: 2.0, offset: 0.8, hot: true }, // São Paulo
  { to: [35.6762, 139.6503], travel: 2.2, gap: 1.8, offset: 0.4 }, // Tokyo
  { to: [-33.8688, 151.2093], travel: 2.3, gap: 2.2, offset: 1.9 }, // Sydney
  { to: [25.2048, 55.2708], travel: 2.4, gap: 2.0, offset: 1.1 }, // Dubai
  { to: [51.5072, -0.1276], travel: 3.2, gap: 2.4, offset: 2.4 }, // London
  { to: [1.3521, 103.8198], travel: 1.0, gap: 1.6, offset: 0.2 }, // Singapore
  { to: [-8.6705, 115.2126], travel: 1.0, gap: 1.9, offset: 1.3 }, // Bali
]

const THETA = 0.28
const RADIUS = 0.8 // cobe's globe radius in its clip space
const ELEVATION = 0.015
const SAMPLES = 72
const TAIL = 0.22 // fraction of the route the light streak spans

/** Same lat/lng → unit vector cobe uses, so overlay and globe line up exactly. */
function toVec([lat, lng]: LatLng): V3 {
  const r = (lat * Math.PI) / 180
  const a = (lng * Math.PI) / 180 - Math.PI
  const c = Math.cos(r)
  return [-c * Math.cos(a), Math.sin(r), c * Math.sin(a)]
}

/** Points along a great circle, lifted into an arch so long cables fly high. */
function buildRoute(from: LatLng, to: LatLng): V3[] {
  const a = toVec(from)
  const b = toVec(to)
  const dot = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
  const omega = Math.acos(dot)
  // Capped so even a half-world cable stays inside the canvas (radius 0.8 + lift < 1).
  const lift = 0.03 + 0.14 * (omega / Math.PI)
  const pts: V3[] = []
  for (let i = 0; i <= SAMPLES; i++) {
    const t = i / SAMPLES
    const s = Math.sin(omega) || 1
    const wa = Math.sin((1 - t) * omega) / s
    const wb = Math.sin(t * omega) / s
    const h = RADIUS + ELEVATION + lift * Math.sin(Math.PI * t)
    pts.push([(wa * a[0] + wb * b[0]) * h, (wa * a[1] + wb * b[1]) * h, (wa * a[2] + wb * b[2]) * h])
  }
  return pts
}

/** Rotation that puts a longitude facing the viewer. */
const phiFor = (lng: number) => Math.PI - ((lng * Math.PI) / 180 - Math.PI / 2)

const GOLD: [number, number, number] = [0.95, 0.78, 0.45]

/**
 * A slowly turning dotted Earth with gold lead pins and light racing along cables; drag to spin it.
 * `lite` is for a decorative copy (the footer horizon): lower resolution, fewer dots, 30 fps.
 */
export function Globe({ className = '', lite = false }: { className?: string; lite?: boolean }) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const box = wrap.current
    const el = canvas.current
    const fx = overlay.current
    const ctx = fx?.getContext('2d')
    if (!box || !el || !fx || !ctx) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    // Pixels cost GPU time on every frame: 1.5x is sharp enough, the decorative copy gets 1x.
    const dpr = lite ? 1 : Math.min(window.devicePixelRatio || 1, 1.5)
    const minFrameMs = lite ? 1000 / 30 : 0
    const size = box.offsetWidth
    let phi = phiFor(JAKARTA[1])
    let dragX: number | null = null
    let dragDelta = 0
    let velocity = 0
    let visible = true
    let raf = 0
    let t = 0
    let last = 0
    let frameNo = 0

    fx.width = size * dpr
    fx.height = size * dpr
    ctx.scale(dpr, dpr)

    const routes = ROUTES.map((r) => ({ ...r, pts: buildRoute(JAKARTA, r.to) }))

    const markers = () =>
      CITIES.map((location, i) => ({
        location,
        // Each pin breathes on its own beat, so the map feels alive.
        size: (i === 0 ? 0.075 : 0.035) + 0.022 * Math.max(0, Math.sin(t * 2 + i * 1.7)),
      }))

    const globe = createGlobe(el, {
      devicePixelRatio: dpr,
      width: size,
      height: size,
      phi,
      theta: THETA,
      dark: 1,
      diffuse: 1.25,
      mapSamples: lite ? 9000 : 14000,
      mapBrightness: 9,
      mapBaseBrightness: 0.02,
      baseColor: [0.2, 0.16, 0.11],
      markerColor: GOLD,
      glowColor: [0.42, 0.32, 0.16],
      markers: markers(),
      markerElevation: ELEVATION,
      opacity: 0.95,
    })

    // Mirrors cobe's own projection: rotate by phi/theta, drop what is behind the globe.
    const ct = Math.cos(THETA)
    const st = Math.sin(THETA)
    const project = (p: V3, cp: number, sp: number, out: { x: number; y: number; on: boolean }) => {
      const x = cp * p[0] + sp * p[2]
      const y = sp * st * p[0] + ct * p[1] - cp * st * p[2]
      const depth = -sp * ct * p[0] + st * p[1] + cp * ct * p[2]
      out.x = ((x + 1) / 2) * size
      out.y = ((1 - y) / 2) * size
      out.on = depth >= 0 || x * x + y * y >= RADIUS * RADIUS
    }

    // Projected points are reused every frame instead of allocating hundreds of objects.
    const projected = routes.map((r) => r.pts.map(() => ({ x: 0, y: 0, on: false })))

    const drawOverlay = (ph: number) => {
      ctx.clearRect(0, 0, size, size)
      ctx.lineCap = 'round'
      const cp = Math.cos(ph)
      const sp = Math.sin(ph)
      routes.forEach((r, ri) => {
        const pts = projected[ri]
        r.pts.forEach((p, i) => project(p, cp, sp, pts[i]))

        // The cable itself: a faint gold thread, broken where it passes behind the Earth.
        ctx.beginPath()
        let pen = false
        for (const p of pts) {
          if (!p.on) {
            pen = false
            continue
          }
          if (pen) ctx.lineTo(p.x, p.y)
          else ctx.moveTo(p.x, p.y)
          pen = true
        }
        ctx.strokeStyle = r.hot ? 'rgba(242,219,163,0.30)' : 'rgba(211,176,108,0.18)'
        ctx.lineWidth = r.hot ? 1.1 : 0.8
        ctx.stroke()

        if (reduced) return

        // The flash: a bright head with a fading tail running from Jakarta outwards.
        const cycle = r.travel + r.gap
        const local = (t + r.offset) % cycle
        const head = local / r.travel
        const color = r.hot ? '255,236,190' : '242,219,163'

        // No canvas shadowBlur here: blurring dozens of segments every frame made scrolling stutter.
        // The glow is a soft dot drawn once at the head instead.
        ctx.save()
        ctx.globalCompositeOperation = 'lighter'
        if (head <= 1 + TAIL) {
          const from = Math.max(0, head - TAIL)
          const to = Math.min(1, head)
          const i0 = Math.floor(from * SAMPLES)
          const i1 = Math.ceil(to * SAMPLES)
          for (let i = i0; i < i1; i++) {
            const a = pts[i]
            const b = pts[i + 1]
            if (!a?.on || !b?.on) continue
            const k = (i / SAMPLES - from) / TAIL // 0 at the tail end, 1 at the head
            ctx.strokeStyle = `rgba(${color},${Math.min(1, Math.max(0, k)).toFixed(3)})`
            ctx.lineWidth = (r.hot ? 1.2 : 0.8) + k * (r.hot ? 2.4 : 1.6)
            ctx.beginPath()
            ctx.moveTo(a.x, a.y)
            ctx.lineTo(b.x, b.y)
            ctx.stroke()
          }
          const h = pts[Math.min(SAMPLES, Math.round(to * SAMPLES))]
          if (head <= 1 && h.on) {
            ctx.fillStyle = `rgba(${color},0.18)`
            ctx.beginPath()
            ctx.arc(h.x, h.y, r.hot ? 9 : 6, 0, Math.PI * 2)
            ctx.fill()
            ctx.fillStyle = `rgba(${color},1)`
            ctx.beginPath()
            ctx.arc(h.x, h.y, r.hot ? 3 : 2.2, 0, Math.PI * 2)
            ctx.fill()
          }
        }

        // Arrival: a ring bursts out of the destination city.
        const since = local - r.travel
        const end = pts[SAMPLES]
        if (since >= 0 && since < 1 && end.on) {
          const q = since
          ctx.strokeStyle = `rgba(${color},${(1 - q).toFixed(3)})`
          ctx.lineWidth = 1.6
          ctx.beginPath()
          ctx.arc(end.x, end.y, 3 + q * (r.hot ? 26 : 16), 0, Math.PI * 2)
          ctx.stroke()
          ctx.fillStyle = `rgba(${color},${(0.8 * (1 - q)).toFixed(3)})`
          ctx.beginPath()
          ctx.arc(end.x, end.y, 4 * (1 - q) + 2, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      })
    }

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      if (!visible || document.hidden) {
        last = 0
        return
      }
      if (last && now - last < minFrameMs) return
      // Advance by real time, so a dropped frame keeps the motion steady instead of stalling it.
      const steps = last ? Math.min(now - last, 100) / (1000 / 60) : 1
      last = now
      t += steps / 60
      if (dragX === null) {
        velocity *= 0.95 ** steps
        phi += ((reduced ? 0 : 0.0024) + velocity) * steps
      }
      // Pins breathe slowly; re-sending them to the GPU every few frames is enough.
      const pinsDue = !lite && frameNo++ % 4 === 0
      globe.update(pinsDue ? { phi: phi + dragDelta, markers: markers() } : { phi: phi + dragDelta })
      drawOverlay(phi + dragDelta)
    }
    raf = requestAnimationFrame(frame)
    requestAnimationFrame(() => {
      el.style.opacity = '1'
      fx.style.opacity = '1'
    })

    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting))
    io.observe(box)

    const down = (e: PointerEvent) => {
      dragX = e.clientX - dragDelta * 200
      el.setPointerCapture(e.pointerId)
      el.style.cursor = 'grabbing'
    }
    const move = (e: PointerEvent) => {
      if (dragX === null) return
      const next = (e.clientX - dragX) / 200
      velocity = (next - dragDelta) * 0.25
      dragDelta = next
    }
    const up = () => {
      dragX = null
      el.style.cursor = 'grab'
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)

    return () => {
      cancelAnimationFrame(raf)
      io.disconnect()
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      globe.destroy()
    }
  }, [lite])

  const fade = 'opacity-0 transition-opacity duration-[1600ms]'
  return (
    <div ref={wrap} className={`relative aspect-square w-full ${className}`}>
      <canvas
        ref={canvas}
        aria-label="Bola bumi 3D: kilatan cahaya mengalir dari Indonesia ke Amerika dan kota-kota dunia"
        role="img"
        className={`h-full w-full cursor-grab [contain:layout_paint_size] touch-pan-y ${fade}`}
      />
      <canvas ref={overlay} aria-hidden="true" className={`pointer-events-none absolute inset-0 h-full w-full ${fade}`} />
    </div>
  )
}
