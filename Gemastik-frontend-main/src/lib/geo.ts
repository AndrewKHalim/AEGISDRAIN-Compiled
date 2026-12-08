// Jarak garis lurus (haversine) — dipakai untuk "Rute Pengambilan Terdekat".

export interface LatLon {
  lat: number
  lon: number
}

export function haversineM(a: LatLon, b: LatLon): number {
  const R = 6_371_000
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Tautan navigasi ke aplikasi peta di ponsel. */
export function navigationUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=driving`
}

const URGENCY: Record<string, number> = { kritis: 0, penuh: 1, waspada: 2, perhatian: 3, normal: 4, luring: 5 }

/** Urutkan titik: paling mendesak dulu, lalu yang paling dekat. */
export function sortByUrgencyThenDistance<T extends { urgency: string; distance: number | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const u = (URGENCY[a.urgency] ?? 9) - (URGENCY[b.urgency] ?? 9)
    if (u !== 0) return u
    return (a.distance ?? Infinity) - (b.distance ?? Infinity)
  })
}
