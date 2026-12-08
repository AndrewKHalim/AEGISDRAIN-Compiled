// Web Push: langganan notifikasi tugas yang tetap sampai walau aplikasi tertutup.
//
// Butuh service worker aktif (build produksi / PWA terpasang) dan izin notifikasi. Bila salah satu
// tidak tersedia, notifikasi tetap berjalan lewat jalur realtime selama aplikasi terbuka.

import { api, getToken } from '../api/client'

const API_BASE = import.meta.env.VITE_API_URL ?? ''

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

/** Kunci VAPID base64url → byte untuk `applicationServerKey`. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4)
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function sameKey(current: ArrayBuffer | null | undefined, base64url: string): boolean {
  if (!current) return false
  const a = new Uint8Array(current)
  const b = keyBytes(base64url)
  return a.length === b.length && a.every((v, i) => v === b[i])
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  return pushSupported() ? navigator.serviceWorker.getRegistration() : undefined
}

/** Berlangganan (atau segarkan langganan) dan daftarkan ke server. true = push aktif di perangkat ini. */
export async function subscribePush(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false
  const reg = await registration()
  if (!reg?.active) return false
  const { enabled, public_key } = await api<{ enabled: boolean; public_key: string | null }>('/api/push/vapid-key')
  if (!enabled || !public_key) return false
  let sub = await reg.pushManager.getSubscription()
  if (sub && !sameKey(sub.options.applicationServerKey, public_key)) {
    await sub.unsubscribe() // kunci server berganti → langganan lama tidak berlaku
    sub = null
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(public_key) })
  const json = sub.toJSON()
  await api('/api/push/subscriptions', { method: 'POST', body: { endpoint: json.endpoint, keys: json.keys } })
  return true
}

/** Apakah perangkat ini sedang berlangganan push. */
export async function pushSubscribed(): Promise<boolean> {
  const reg = await registration()
  return Boolean(await reg?.pushManager.getSubscription())
}

/**
 * Berhenti berlangganan. `token` diberikan saat logout karena token di penyimpanan
 * sudah dihapus sebelum permintaan ini selesai.
 */
export async function unsubscribePush(token: string | null = getToken()): Promise<void> {
  const reg = await registration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return
  if (token) {
    try {
      await fetch(`${API_BASE}/api/push/subscriptions`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      })
    } catch {
      /* luring: langganan di peramban tetap dicabut; server menghapusnya saat layanan push membalas 410 */
    }
  }
  await sub.unsubscribe()
}
