import { ClipboardCheck, CloudOff, Home, MapPin, ReceiptText, UserRound, Wifi } from 'lucide-react'
import { useCallback, useEffect } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useOfflineQueue } from '../api/offlineQueue'
import { useConnectionState, useOnline, useRealtime } from '../api/realtime'
import { useApi } from '../api/useApi'
import type { RealtimeMessage, Summary } from '../api/types'
import { Logo } from '../components/Logo'
import { useToast } from '../components/Toasts'
import { notificationState, showSystemNotification, taskNotice } from '../lib/notifications'
import { subscribePush } from '../lib/push'
import './petugas.css'

export function PetugasLayout() {
  const online = useOnline()
  // Segarkan langganan push tiap aplikasi dibuka (langganan bisa kedaluwarsa atau kunci server berganti)
  useEffect(() => {
    if (notificationState() === 'enabled') void subscribePush().catch(() => false)
  }, [])
  const ws = useConnectionState()
  const toast = useToast()
  const { pathname } = useLocation()
  const onFlushed = useCallback((n: number) => toast(`${n} aksi tersimpan berhasil dikirim.`, 'success'), [toast])
  const { items } = useOfflineQueue(onFlushed)
  const summary = useApi<Summary>('/api/summary', { refreshMs: 30_000, offline: true, realtimeKinds: ['task'] })
  // Tugas baru (kritis/penuh) dan eskalasi diberitahukan tanpa harus membuka daftar tugas.
  const onTask = useCallback(
    (msg: RealtimeMessage) => {
      const notice = taskNotice(msg.data)
      if (!notice) return
      toast(`${notice.title} — ${notice.body}`, notice.tone)
      void showSystemNotification(notice.title, notice.body, `tugas-${msg.data.id}`, `/petugas/tugas?buka=${msg.data.id}`)
    },
    [toast],
  )
  useRealtime(onTask, ['task'])

  const critical = summary.data?.critical_tasks ?? 0
  const isMap = pathname.startsWith('/petugas/peta')

  return (
    <div className="pt-shell">
      <header className="pt-header">
        <Logo size={26} />
        <span
          className="row"
          title={online && ws === 'open' ? 'Terhubung realtime' : 'Tidak terhubung realtime'}
          style={{ color: online && ws === 'open' ? 'var(--safe-ink)' : 'var(--warning-ink)', fontSize: 12, fontWeight: 600 }}
        >
          {online && ws === 'open' ? <Wifi size={16} /> : <CloudOff size={16} />}
          {online ? (ws === 'open' ? 'Langsung' : 'Menyambung…') : 'Luring'}
        </span>
      </header>
      {(items.length > 0 || !online) && !isMap && (
        <div style={{ padding: '12px 16px 0' }}>
          <div className="banner banner--offline" role="status">
            <CloudOff size={18} />
            <span>
              {!online ? 'Perangkat sedang luring. ' : ''}
              {items.length > 0
                ? `${items.length} aksi menunggu dikirim otomatis saat koneksi pulih.`
                : 'Aksi yang Anda lakukan akan disimpan dan dikirim otomatis.'}
            </span>
          </div>
        </div>
      )}
      <main className={isMap ? 'pt-main pt-main--map' : 'pt-main'}>
        <Outlet />
      </main>
      <nav className="pt-nav" aria-label="Navigasi utama">
        <NavLink to="/petugas/tugas" aria-label="Daftar tugas">
          <ClipboardCheck size={24} />
          {critical > 0 && <span className="count">{critical}</span>}
        </NavLink>
        <NavLink to="/petugas/peta" aria-label="Peta titik rawan">
          <MapPin size={24} />
        </NavLink>
        <NavLink to="/petugas" end className="pt-nav__home" aria-label="Beranda">
          <Home size={28} strokeWidth={2.4} />
        </NavLink>
        <NavLink to="/petugas/evaluasi" aria-label="Evaluasi dan prediksi">
          <ReceiptText size={24} />
        </NavLink>
        <NavLink to="/petugas/profil" aria-label="Profil dan status perangkat">
          <UserRound size={24} />
        </NavLink>
      </nav>
    </div>
  )
}
