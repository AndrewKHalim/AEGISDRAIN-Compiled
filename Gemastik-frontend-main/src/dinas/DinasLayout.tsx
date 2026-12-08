import { BarChart3, ClipboardList, Gauge, LayoutDashboard, LogOut, Map as MapIcon, MessageSquareWarning, Radio, Smartphone, Users } from 'lucide-react'
import { useCallback } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useConnectionState, useRealtime } from '../api/realtime'
import { useApi } from '../api/useApi'
import type { RealtimeMessage, Summary } from '../api/types'
import { Logo } from '../components/Logo'
import { useToast } from '../components/Toasts'
import { eventLabel, ROLE_LABEL } from '../lib/labels'
import './dinas.css'

export function DinasLayout() {
  const { user, logout } = useAuth()
  const ws = useConnectionState()
  const toast = useToast()
  const summary = useApi<Summary>('/api/summary', { refreshMs: 30_000, realtimeKinds: ['task'] })

  // Notifikasi realtime untuk kejadian penting (P §2.2.3: notifikasi real-time).
  const onEvent = useCallback(
    (msg: RealtimeMessage) => {
      if (msg.kind === 'event' && (msg.data.severity === 'critical' || msg.data.type === 'container_full')) {
        toast(`${msg.device_id}: ${eventLabel(String(msg.data.type))}`, msg.data.severity === 'critical' ? 'critical' : 'info')
      }
      if (msg.kind === 'task' && msg.data.action === 'escalated') {
        toast(`${msg.data.code} belum ditangani — dieskalasi ke ${msg.data.escalation_label}`, 'critical')
      }
      if (msg.kind === 'report' && msg.data.verification === 'terkonfirmasi_sensor') {
        toast(`Laporan warga ${msg.data.tracking_code} terkonfirmasi sensor`, 'critical')
      }
    },
    [toast],
  )
  useRealtime(onEvent, ['event', 'report', 'task'])

  const critical = summary.data?.critical_tasks ?? 0
  return (
    <div className="dn-shell">
      <aside className="dn-side">
        <Logo size={28} light />
        <nav aria-label="Menu dashboard">
          <NavLink to="/dinas" end>
            <LayoutDashboard size={18} /> Ringkasan
          </NavLink>
          <NavLink to="/dinas/peta">
            <MapIcon size={18} /> Peta titik rawan
          </NavLink>
          <NavLink to="/dinas/perangkat">
            <Radio size={18} /> Perangkat
          </NavLink>
          <NavLink to="/dinas/tugas">
            <ClipboardList size={18} /> Tugas lapangan {critical > 0 && <span className="count">{critical}</span>}
          </NavLink>
          <NavLink to="/dinas/risiko">
            <Gauge size={18} /> Skor risiko
          </NavLink>
          <NavLink to="/dinas/laporan">
            <MessageSquareWarning size={18} /> Laporan warga
          </NavLink>
          <NavLink to="/dinas/analitik">
            <BarChart3 size={18} /> Analitik &amp; laporan
          </NavLink>
          {user?.role === 'admin' && (
            <NavLink to="/dinas/pengguna">
              <Users size={18} /> Pengguna
            </NavLink>
          )}
          {user?.role !== 'rtrw' && (
            <NavLink to="/petugas">
              <Smartphone size={18} /> Tampilan petugas
            </NavLink>
          )}
        </nav>
        <div className="dn-side__foot">
          <span className="row" style={{ gap: 6 }}>
            <span className={`dot dot--${ws === 'open' ? 'normal' : 'waspada'}`} />
            {ws === 'open' ? 'Realtime terhubung' : 'Menyambung realtime…'}
          </span>
          <span>
            <strong style={{ color: '#fff' }}>{user?.full_name}</strong>
            <br />
            {user ? ROLE_LABEL[user.role] : ''}
            {user?.role === 'rtrw' && user.kelurahan ? ` · ${user.kelurahan}` : ''}
          </span>
          <button type="button" className="btn btn--sm" style={{ background: 'rgba(255,255,255,.08)', color: '#fff' }} onClick={logout}>
            <LogOut size={16} /> Keluar
          </button>
        </div>
      </aside>
      <main className="dn-main">
        <Outlet />
      </main>
    </div>
  )
}
