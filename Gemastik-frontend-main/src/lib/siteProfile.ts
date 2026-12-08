import type { Device } from '../api/types'

/** Isian formulir karakteristik titik (teks mentah dari input). */
export interface SiteProfileDraft {
  site_type: string
  market_days: number[]
  density_class: string
  distance_market_m: string
  distance_tps_m: string
  dominant_waste: string
  channel_width_cm: string
  channel_depth_cm: string
  sensor_height_cm: string
}

type NumericKey = 'distance_market_m' | 'distance_tps_m' | 'channel_width_cm' | 'channel_depth_cm' | 'sensor_height_cm'

/** Batas sama dengan validasi DeviceUpdate di backend. */
const RANGES: Record<NumericKey, { min: number; max: number; minExclusive: boolean }> = {
  distance_market_m: { min: 0, max: 100_000, minExclusive: false },
  distance_tps_m: { min: 0, max: 100_000, minExclusive: false },
  channel_width_cm: { min: 0, max: 1000, minExclusive: true },
  channel_depth_cm: { min: 0, max: 1000, minExclusive: true },
  sensor_height_cm: { min: 0, max: 1000, minExclusive: true },
}

/** Hari ISO: 1 = Senin … 7 = Minggu (sama dengan backend risk & pipeline prediksi). */
export const WEEKDAYS = [
  { value: 1, label: 'Sen' },
  { value: 2, label: 'Sel' },
  { value: 3, label: 'Rab' },
  { value: 4, label: 'Kam' },
  { value: 5, label: 'Jum' },
  { value: 6, label: 'Sab' },
  { value: 7, label: 'Min' },
]

const text = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))

export function draftFromDevice(d: Device): SiteProfileDraft {
  return {
    site_type: d.site_type ?? '',
    market_days: [...(d.market_days ?? [])].sort((a, b) => a - b),
    density_class: d.density_class ?? '',
    distance_market_m: text(d.distance_market_m),
    distance_tps_m: text(d.distance_tps_m),
    dominant_waste: d.dominant_waste ?? '',
    channel_width_cm: text(d.channel_width_cm),
    channel_depth_cm: text(d.channel_depth_cm),
    sensor_height_cm: text(d.sensor_height_cm),
  }
}

/** '' → null (tidak diisi); teks bukan angka → NaN. Menerima koma desimal. */
export function parseOptionalNumber(s: string): number | null {
  const t = s.trim()
  if (!t) return null
  return Number(t.replace(',', '.'))
}

export function siteProfileErrors(draft: SiteProfileDraft): Partial<Record<NumericKey, string>> {
  const errors: Partial<Record<NumericKey, string>> = {}
  for (const key of Object.keys(RANGES) as NumericKey[]) {
    const v = parseOptionalNumber(draft[key])
    if (v == null) continue
    const { min, max, minExclusive } = RANGES[key]
    if (Number.isNaN(v)) errors[key] = 'Isi angka.'
    else if (minExclusive ? v <= min : v < min) errors[key] = minExclusive ? 'Harus lebih dari 0.' : 'Tidak boleh negatif.'
    else if (v > max) errors[key] = `Maksimum ${max.toLocaleString('id-ID')}.`
  }
  return errors
}

/**
 * Field yang berubah dan terisi, siap dikirim lewat PATCH /api/devices/{id}. Backend mengabaikan
 * nilai kosong (null), jadi mengosongkan isian tidak menghapus data yang sudah tersimpan.
 */
export function siteProfilePatch(draft: SiteProfileDraft, device: Device): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  const choice = (key: 'site_type' | 'density_class' | 'dominant_waste') => {
    if (draft[key] && draft[key] !== (device[key] ?? '')) patch[key] = draft[key]
  }
  choice('site_type')
  choice('density_class')
  choice('dominant_waste')
  for (const key of Object.keys(RANGES) as NumericKey[]) {
    const v = parseOptionalNumber(draft[key])
    if (v != null && !Number.isNaN(v) && v !== device[key]) patch[key] = v
  }
  const days = [...draft.market_days].sort((a, b) => a - b)
  const before = [...(device.market_days ?? [])].sort((a, b) => a - b)
  if (draft.site_type === 'pasar' && days.join(',') !== before.join(',')) patch.market_days = days
  return patch
}
