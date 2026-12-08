// Format angka & waktu gaya Indonesia (zona waktu WIB).

const TZ = 'Asia/Jakarta'

export function fmtNum(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return new Intl.NumberFormat('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v)
}

/** Sampah terangkat dalam satuan kontainer penuh (dari kenaikan isi kontainer; tanpa sensor berat, D14). */
export const fmtContainers = (v: number | null | undefined, digits = 1) => (v == null ? '—' : `${fmtNum(v, digits)} kontainer`)
export const fmtCm = (v: number | null | undefined, digits = 1) => (v == null ? '—' : `${fmtNum(v, digits)} cm`)
export const fmtPct = (v: number | null | undefined, digits = 0) => (v == null ? '—' : `${fmtNum(v, digits)}%`)

/** Δh dengan tanda, gaya kartu tugas Figma: "+15cm". */
export function fmtRise(v: number | null | undefined): string {
  if (v == null) return '—'
  return `${v >= 0 ? '+' : ''}${fmtNum(v, Math.abs(v) < 10 ? 1 : 0)}cm`
}

export function fmtDuration(seconds: number | null | undefined): string {
  if (seconds == null) return '—'
  if (seconds < 60) return `${fmtNum(seconds)} dtk`
  const m = seconds / 60
  if (m < 60) return `${fmtNum(m, m < 10 ? 1 : 0)} mnt`
  return `${fmtNum(m / 60, 1)} jam`
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

/** Jam dengan detik, untuk urutan kejadian yang berjarak beberapa detik (mis. foto sebelum/sesudah siklus). */
export function fmtClock(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(iso))
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso))
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' }).format(
    new Date(iso),
  )
}

export function fmtRelative(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '—'
  const diff = (now.getTime() - new Date(iso).getTime()) / 1000
  if (diff < 0) return 'baru saja'
  if (diff < 45) return 'baru saja'
  if (diff < 3600) return `${Math.round(diff / 60)} menit lalu`
  if (diff < 86_400) return `${Math.round(diff / 3600)} jam lalu`
  if (diff < 7 * 86_400) return `${Math.round(diff / 86_400)} hari lalu`
  return fmtDate(iso)
}

export function fmtDistance(m: number | null | undefined): string {
  if (m == null) return '—'
  return m < 1000 ? `${fmtNum(m)} m` : `${fmtNum(m / 1000, 1)} km`
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('')
}

export function greeting(now: Date = new Date()): string {
  const hour = Number(new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: 'numeric', hour12: false }).format(now))
  if (hour < 11) return 'Selamat pagi'
  if (hour < 15) return 'Selamat siang'
  if (hour < 18) return 'Selamat sore'
  return 'Selamat malam'
}
