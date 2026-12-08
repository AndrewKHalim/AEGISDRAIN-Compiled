import { Bell, BatteryMedium, BookOpen, ChevronRight, History, LogOut, Radio, Settings2, Wifi, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useAuth } from '../auth/AuthContext'
import { useApi } from '../api/useApi'
import type { Device, EventItem, MaintenanceLog } from '../api/types'
import { DemoBadge } from '../components/StatusBadge'
import { EmptyState, LoadingBlock } from '../components/Feedback'
import { fmtDateTime, fmtPct, fmtRelative, initials } from '../lib/format'
import { MAINTENANCE_LABEL, RAKE_LABEL } from '../lib/labels'
import { disableNotifications, enableNotifications, notificationState, type NotifState } from '../lib/notifications'
import { pushSubscribed } from '../lib/push'

export function ProfilePage() {
  const { user, logout } = useAuth()
  const devices = useApi<Device[]>('/api/devices', { refreshMs: 15_000, offline: true })
  const [chosenId, setDeviceId] = useState<string>('')
  const [dialog, setDialog] = useState<'log' | 'guide' | null>(null)
  const [notif, setNotif] = useState<NotifState>(() => notificationState())
  const [pushOn, setPushOn] = useState(false)
  useEffect(() => {
    let alive = true
    pushSubscribed().then((on) => alive && setPushOn(on)).catch(() => undefined)
    return () => {
      alive = false
    }
  }, [notif])

  const deviceId = chosenId || devices.data?.[0]?.device_id || ''
  const dev = devices.data?.find((d) => d.device_id === deviceId)
  const faults = useApi<EventItem[]>(deviceId ? `/api/events?device_id=${deviceId}&event_type=sensor_fault&hours=24` : null)
  const sensorOk = !!dev?.online && dev.delta_h_cm != null && !(faults.data?.length)

  const actuator = dev?.rake_state ?? null
  const actuatorTone = actuator === 'fault' || actuator === 'bypass' ? 'kritis' : actuator === 'idle' ? 'waspada' : 'info'

  return (
    <>
      <section className="card row" style={{ gap: 14 }}>
        <span className="pt-avatar" aria-hidden="true">
          {initials(user?.full_name ?? '?')}
        </span>
        <div>
          <h1 className="t-h2">{user?.full_name}</h1>
          <p className="t-caption" style={{ textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            {user?.organization ?? user?.role}
          </p>
        </div>
      </section>

      <div className="row row--between">
        <h2 className="t-label">STATUS PERANGKAT KERAS</h2>
        {dev?.is_demo && <DemoBadge />}
      </div>
      {devices.loading && !devices.data ? (
        <LoadingBlock rows={2} />
      ) : !devices.data?.length ? (
        <div className="card">
          <EmptyState title="Belum ada unit terdaftar" />
        </div>
      ) : (
        <>
          <div className="field">
            <label htmlFor="unit">Unit</label>
            <select id="unit" className="select" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
              {devices.data.map((d) => (
                <option key={d.device_id} value={d.device_id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid-2">
            <HwCard icon={<Wifi size={18} />} label="Koneksi" tone={dev?.online ? 'normal' : 'luring'}
              value={dev?.online ? 'Online' : 'Luring'} hint={dev?.last_seen ? `data ${fmtRelative(dev.last_seen)}` : 'belum ada data'} />
            <HwCard icon={<BatteryMedium size={18} />} label="Daya" tone="neutral" value={dev?.battery_pct != null ? fmtPct(dev.battery_pct) : 'PLN'} />
            <HwCard icon={<Radio size={18} />} label="Sensor" tone={sensorOk ? 'normal' : 'kritis'} value={sensorOk ? 'Aktif' : 'Periksa'}
              hint={faults.data?.length ? 'gangguan dalam 24 jam' : undefined} />
            <HwCard icon={<Settings2 size={18} />} label="Aktuator" tone={actuatorTone} accent
              value={actuator ? RAKE_LABEL[actuator] : '—'} />
          </div>
        </>
      )}

      <section className="card pt-list" aria-label="Menu">
        <button type="button" onClick={() => setDialog('log')}>
          <History size={20} /> <span style={{ flex: 1 }}>Log Pemeliharaan Alat</span> <ChevronRight size={18} />
        </button>
        <button type="button" onClick={() => setDialog('guide')}>
          <BookOpen size={20} /> <span style={{ flex: 1 }}>Buku Panduan</span> <ChevronRight size={18} />
        </button>
        <button
          type="button"
          disabled={notif === 'unsupported' || notif === 'denied'}
          onClick={async () => setNotif(notif === 'enabled' ? disableNotifications() : await enableNotifications())}
        >
          <Bell size={20} />
          <span style={{ flex: 1 }}>
            Notifikasi tugas
            <span className="t-caption" style={{ display: 'block' }}>
              {notif === 'enabled'
                ? pushOn
                  ? 'Aktif — tugas kritis tampil di ponsel walau aplikasi tertutup'
                  : 'Aktif — tampil saat aplikasi terbuka atau di latar'
                : notif === 'denied'
                  ? 'Diblokir di pengaturan peramban'
                  : notif === 'unsupported'
                    ? 'Tidak didukung peramban ini'
                    : 'Nonaktif — ketuk untuk mengaktifkan'}
            </span>
          </span>
          <span className={`badge badge--${notif === 'enabled' ? 'normal' : 'luring'}`}>{notif === 'enabled' ? 'Aktif' : 'Mati'}</span>
        </button>
        <button type="button" onClick={logout} style={{ color: 'var(--critical)' }}>
          <LogOut size={20} /> <span style={{ flex: 1 }}>Keluar</span>
        </button>
      </section>

      {dialog === 'log' && <MaintenanceDialog deviceId={deviceId} onClose={() => setDialog(null)} />}
      {dialog === 'guide' && <GuideDialog onClose={() => setDialog(null)} />}
    </>
  )
}

function HwCard({ icon, label, value, tone, hint, accent }: { icon: ReactNode; label: string; value: string; tone: string; hint?: string; accent?: boolean }) {
  const pillDot = tone === 'normal' ? 'normal' : tone === 'kritis' ? 'kritis' : tone === 'luring' ? 'luring' : tone === 'waspada' ? 'waspada' : null
  return (
    <div className={`card pt-hw${accent ? ' pt-hw--accent' : ''}`}>
      <span className="pt-hw__icon">{icon}</span>
      <div className="stack" style={{ gap: 6 }}>
        <span className="t-caption">{label}</span>
        <span className="pill" style={{ width: 'fit-content', color: tone === 'waspada' ? 'var(--warning-ink)' : undefined }}>
          {pillDot && <span className={`dot dot--${pillDot}`} />} {value}
        </span>
        {hint && <span className="t-caption">{hint}</span>}
      </div>
    </div>
  )
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <div className="dialog stack" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="row row--between">
          <h2 className="t-h2">{title}</h2>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

function MaintenanceDialog({ deviceId, onClose }: { deviceId: string; onClose: () => void }) {
  const logs = useApi<MaintenanceLog[]>(`/api/maintenance?device_id=${deviceId}&limit=30`, { offline: true })
  return (
    <Modal title="Log Pemeliharaan Alat" onClose={onClose}>
      {logs.loading && !logs.data ? (
        <LoadingBlock rows={3} />
      ) : !logs.data?.length ? (
        <EmptyState title="Belum ada catatan">Pengambilan kontainer dan perawatan akan tercatat otomatis di sini.</EmptyState>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} className="stack">
          {logs.data.map((l) => (
            <li key={l.id} className="card" style={{ boxShadow: 'none', background: '#f6f8fa', padding: 12 }}>
              <div className="row row--between">
                <strong>{MAINTENANCE_LABEL[l.log_type] ?? l.log_type}</strong>
                <span className="t-caption">{fmtDateTime(l.performed_at)}</span>
              </div>
              <p className="t-body-m">{l.note}</p>
              <p className="t-caption">
                {l.performed_by_name ?? 'tercatat sistem'}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

// Ringkasan alur kerja petugas dari proposal (Gbr 6.8.1, peran Petugas Lapangan).
const GUIDE = [
  ['Terima notifikasi', 'Kartu tugas muncul otomatis dengan kode titik, jenis kejadian, dan urgensi.'],
  ['Buka daftar tugas', 'Tugas terurut dari yang paling mendesak: Kritis, lalu Penuh.'],
  ['Nilai kondisi', 'Periksa foto, selisih muka air, dan isi kontainer untuk menyiapkan peralatan.'],
  ['Menuju lokasi', 'Buka Peta → Rute Pengambilan Terdekat, lalu tekan Navigasi.'],
  ['Lakukan tindakan', 'Tekan Ambil Kontainer, angkut kontainer, atau jalankan siklus manual bila perlu.'],
  ['Tandai selesai', 'Tekan Tandai Selesai agar waktu respons dan pengambilan kontainer tercatat.'],
  ['Cek kesehatan alat', 'Lihat status koneksi, daya, sensor, dan aktuator di halaman Profil.'],
]

function GuideDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Buku Panduan Petugas" onClose={onClose}>
      <ol className="stack" style={{ margin: 0, paddingLeft: 20 }}>
        {GUIDE.map(([title, body]) => (
          <li key={title}>
            <strong>{title}</strong>
            <p className="t-body-m">{body}</p>
          </li>
        ))}
      </ol>
      <p className="t-caption">
        Saat koneksi buruk, aksi tetap dapat dilakukan; aplikasi menyimpan dan mengirimnya otomatis saat koneksi pulih.
      </p>
    </Modal>
  )
}
