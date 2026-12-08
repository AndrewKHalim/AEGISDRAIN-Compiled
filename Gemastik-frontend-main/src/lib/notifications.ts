// Notifikasi sistem untuk petugas (Notification API + Web Push).
//
// Saat aplikasi terbuka atau di latar: dari pesan realtime (showSystemNotification).
// Saat aplikasi tertutup: Web Push dari server (lib/push.ts, handler `push` di sw.js).

import { subscribePush, unsubscribePush } from './push'

const PREF_KEY = 'aegis.notif-enabled'

export type NotifState = 'unsupported' | 'denied' | 'enabled' | 'disabled'

export function notificationState(): NotifState {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  let pref = false
  try {
    pref = localStorage.getItem(PREF_KEY) === '1'
  } catch {
    /* penyimpanan diblokir */
  }
  return Notification.permission === 'granted' && pref ? 'enabled' : 'disabled'
}

export async function enableNotifications(): Promise<NotifState> {
  if (!('Notification' in window)) return 'unsupported'
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'disabled'
  try {
    localStorage.setItem(PREF_KEY, '1')
  } catch {
    /* abaikan */
  }
  await subscribePush().catch(() => false) // tanpa SW/server push, notifikasi realtime tetap berjalan
  return 'enabled'
}

export function disableNotifications(): NotifState {
  try {
    localStorage.removeItem(PREF_KEY)
  } catch {
    /* abaikan */
  }
  void unsubscribePush().catch(() => undefined)
  return notificationState()
}

/** Tampilkan notifikasi sistem bila diaktifkan dan aplikasi tidak sedang dilihat. */
export async function showSystemNotification(title: string, body: string, tag: string, url: string): Promise<boolean> {
  if (notificationState() !== 'enabled' || document.visibilityState === 'visible') return false
  const options: NotificationOptions = { body, tag, icon: '/icon-192.png', badge: '/icon-192.png', data: { url } }
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined
    if (reg) await reg.showNotification(title, options)
    else new Notification(title, options).onclick = () => window.focus()
    return true
  } catch {
    return false
  }
}

export interface TaskNotice {
  title: string
  body: string
  tone: 'critical' | 'info'
}

/** Isi notifikasi untuk pesan realtime tugas, atau null bila tidak perlu diberitahukan. */
export function taskNotice(data: Record<string, unknown>): TaskNotice | null {
  const action = data.action
  const code = String(data.code ?? '')
  const device = String(data.device_name ?? data.device_id ?? 'unit')
  if (action === 'escalated') {
    return { title: `${code} dieskalasi ke ${data.escalation_label}`, body: `${device}: ${data.title} belum ditangani.`, tone: 'critical' }
  }
  if (action !== 'created') return null
  if (data.priority === 'kritis') return { title: `Tugas kritis ${code}`, body: `${device}: ${data.title}`, tone: 'critical' }
  if (data.priority === 'penuh') return { title: `Kontainer penuh ${code}`, body: `${device} perlu diangkut.`, tone: 'info' }
  return null
}
