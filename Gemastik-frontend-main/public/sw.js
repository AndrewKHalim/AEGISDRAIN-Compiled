/* Service worker AEGIS Drain.
 *
 * Tujuan: aplikasi petugas tetap terbuka saat koneksi buruk (P §3.1).
 * - Cangkang aplikasi (HTML/JS/CSS/font/ikon): cache-first, diperbarui di latar.
 * - Permintaan API: TIDAK di-cache di sini. Data terakhir disimpan aplikasi
 *   sendiri (localStorage) agar dapat diberi label "data terakhir" dengan jelas,
 *   dan aksi yang gagal terkirim masuk antrean luring di aplikasi.
 */
const CACHE = 'aegis-shell-v1'
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/logo-shield.png', '/icon-192.png', '/icon-512.png']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

// Web Push dari server: tampil walau aplikasi tertutup. Bila aplikasi sedang dilihat,
// pesan realtime sudah menampilkan toast, jadi notifikasi sistem tidak perlu.
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      if (wins.some((w) => w.visibilityState === 'visible' && w.focused)) return undefined
      return self.registration.showNotification(data.title || 'AEGIS Drain', {
        body: data.body || '',
        tag: data.tag,
        renotify: Boolean(data.tag),
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        data: { url: data.url || '/petugas/tugas' },
      })
    }),
  )
})

// Klik notifikasi tugas → buka aplikasi pada tugas tersebut.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/petugas/tugas'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin)
      if (win) {
        win.focus()
        return win.navigate(url)
      }
      return self.clients.openWindow(url)
    }),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/ws') || url.pathname.startsWith('/health')) return

  // Navigasi SPA: sajikan index.html dari cache bila jaringan gagal.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put('/index.html', copy))
          return res
        })
        .catch(() => caches.match('/index.html')),
    )
    return
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put(req, copy))
          }
          return res
        })
        .catch(() => cached)
      return cached || network
    }),
  )
})
