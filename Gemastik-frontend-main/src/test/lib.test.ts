import { afterEach, describe, expect, it, vi } from 'vitest'
import { fmtDistance, fmtDuration, fmtNum, fmtRelative, fmtRise, initials } from '../lib/format'
import { haversineM, sortByUrgencyThenDistance } from '../lib/geo'

describe('format Indonesia', () => {
  it('memakai koma desimal dan titik ribuan', () => {
    expect(fmtNum(1234.5, 1)).toBe('1.234,5')
    expect(fmtNum(null)).toBe('—')
  })
  it('menampilkan kenaikan air bertanda seperti di Figma', () => {
    expect(fmtRise(15)).toBe('+15cm')
    expect(fmtRise(2)).toBe('+2,0cm')
    expect(fmtRise(null)).toBe('—')
  })
  it('format durasi, jarak, waktu relatif, inisial', () => {
    expect(fmtDuration(40)).toBe('40 dtk')
    expect(fmtDuration(150)).toBe('2,5 mnt')
    expect(fmtDistance(800)).toBe('800 m')
    expect(fmtDistance(1500)).toBe('1,5 km')
    const now = new Date('2026-10-24T03:00:00Z')
    expect(fmtRelative('2026-10-24T02:58:00Z', now)).toBe('2 menit lalu')
    expect(fmtRelative('2026-10-24T00:00:00Z', now)).toBe('3 jam lalu')
    expect(initials('Budi Santoso')).toBe('BS')
  })
})

describe('notifikasi tugas petugas', () => {
  it('memberitahukan tugas kritis, kontainer penuh, dan eskalasi saja', async () => {
    const { taskNotice } = await import('../lib/notifications')
    const base = { id: 5, code: 'TRK-0005', device_name: 'Unit 02', title: 'Sumbatan persisten' }
    expect(taskNotice({ ...base, action: 'created', priority: 'kritis' })).toMatchObject({ title: 'Tugas kritis TRK-0005', tone: 'critical' })
    expect(taskNotice({ ...base, action: 'created', priority: 'penuh' })?.title).toBe('Kontainer penuh TRK-0005')
    expect(taskNotice({ ...base, action: 'escalated', priority: 'penuh', escalation_label: 'RT/RW' })?.title).toBe('TRK-0005 dieskalasi ke RT/RW')
    expect(taskNotice({ ...base, action: 'created', priority: 'perhatian' })).toBeNull()
    expect(taskNotice({ ...base, action: 'claimed', priority: 'kritis' })).toBeNull()
  })
})

describe('rute pengambilan terdekat', () => {
  it('menghitung jarak garis lurus', () => {
    const d = haversineM({ lat: -6.2, lon: 106.8 }, { lat: -6.201, lon: 106.8 })
    expect(d).toBeGreaterThan(105)
    expect(d).toBeLessThan(117)
  })
  it('mengurutkan berdasarkan urgensi lalu jarak', () => {
    const items = [
      { id: 'a', urgency: 'penuh', distance: 100 },
      { id: 'b', urgency: 'kritis', distance: 900 },
      { id: 'c', urgency: 'kritis', distance: 300 },
      { id: 'd', urgency: 'waspada', distance: 10 },
    ]
    expect(sortByUrgencyThenDistance(items).map((x) => x.id)).toEqual(['c', 'b', 'a', 'd'])
  })
})

describe('status notifikasi sistem', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('mengaktifkan setelah izin diberikan dan menonaktifkan sesuai preferensi', async () => {
    const fake = Object.assign(vi.fn(), { permission: 'default', requestPermission: vi.fn(async () => 'granted') })
    vi.stubGlobal('Notification', fake)
    const n = await import('../lib/notifications')
    expect(n.notificationState()).toBe('disabled')
    fake.permission = 'granted'
    expect(await n.enableNotifications()).toBe('enabled')
    expect(n.notificationState()).toBe('enabled')
    expect(n.disableNotifications()).toBe('disabled')
  })

  it('melaporkan diblokir bila izin ditolak', async () => {
    vi.stubGlobal('Notification', Object.assign(vi.fn(), { permission: 'denied', requestPermission: vi.fn() }))
    const n = await import('../lib/notifications')
    expect(n.notificationState()).toBe('denied')
  })
})

describe('Web Push', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('mengubah kunci VAPID base64url menjadi byte', async () => {
    const { keyBytes } = await import('../lib/push')
    expect(Array.from(keyBytes('AQAB'))).toEqual([1, 0, 1])
    expect(Array.from(keyBytes('-_8'))).toEqual([251, 255])
  })

  it('berlangganan dengan kunci server lalu mendaftarkan endpoint ke backend', async () => {
    const subscribe = vi.fn(async () => ({
      toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'p', auth: 'a' } }),
    }))
    const reg = { active: {}, pushManager: { getSubscription: vi.fn(async () => null), subscribe } }
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', Object.assign(vi.fn(), { permission: 'granted' }))
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => reg } })
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
      new Response(JSON.stringify(url.endsWith('/vapid-key') ? { enabled: true, public_key: 'AQAB' } : { subscribed: true, init }),
        { status: url.endsWith('/vapid-key') ? 200 : 201, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const { subscribePush } = await import('../lib/push')

    expect(await subscribePush()).toBe(true)
    expect(subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }))
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toMatch(/\/api\/push\/subscriptions$/)
    expect(JSON.parse(String(init?.body))).toEqual({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'p', auth: 'a' } })
  })

  it('tidak berlangganan tanpa izin notifikasi', async () => {
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', Object.assign(vi.fn(), { permission: 'default' }))
    const { subscribePush } = await import('../lib/push')
    expect(await subscribePush()).toBe(false)
  })
})

describe('karakteristik titik (observasi lapangan)', () => {
  const device = {
    device_id: 'AEGIS-01', site_type: 'pasar', market_days: [4, 1], density_class: null, distance_market_m: 120,
    distance_tps_m: null, dominant_waste: null, channel_width_cm: 60, channel_depth_cm: null, sensor_height_cm: null,
  } as unknown as import('../api/types').Device

  it('mengisi formulir dari data tersimpan dengan koma desimal', async () => {
    const { draftFromDevice } = await import('../lib/siteProfile')
    const d = draftFromDevice({ ...device, channel_width_cm: 62.5 })
    expect(d.market_days).toEqual([1, 4])
    expect(d.channel_width_cm).toBe('62,5')
    expect(d.density_class).toBe('')
  })
  it('memvalidasi rentang sama dengan backend', async () => {
    const { draftFromDevice, siteProfileErrors } = await import('../lib/siteProfile')
    const d = { ...draftFromDevice(device), channel_depth_cm: '0', distance_tps_m: '-5', sensor_height_cm: 'abc', distance_market_m: '200000' }
    const e = siteProfileErrors(d)
    expect(e.channel_depth_cm).toBe('Harus lebih dari 0.')
    expect(e.distance_tps_m).toBe('Tidak boleh negatif.')
    expect(e.sensor_height_cm).toBe('Isi angka.')
    expect(e.distance_market_m).toMatch(/Maksimum/)
    expect(siteProfileErrors(draftFromDevice(device))).toEqual({})
  })
  it('hanya mengirim isian yang berubah', async () => {
    const { draftFromDevice, siteProfilePatch } = await import('../lib/siteProfile')
    const base = draftFromDevice(device)
    expect(siteProfilePatch(base, device)).toEqual({})
    const patch = siteProfilePatch({ ...base, dominant_waste: 'plastik', distance_tps_m: '1500', channel_width_cm: '60', market_days: [1, 4, 6] }, device)
    expect(patch).toEqual({ dominant_waste: 'plastik', distance_tps_m: 1500, market_days: [1, 4, 6] })
    // Hari pasar hanya dikirim untuk lokasi pasar
    expect(siteProfilePatch({ ...base, site_type: 'permukiman', market_days: [2] }, device)).toEqual({ site_type: 'permukiman' })
  })
})
