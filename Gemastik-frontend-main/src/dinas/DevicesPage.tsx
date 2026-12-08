import { Plus, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, ApiError } from '../api/client'
import { useApi } from '../api/useApi'
import type { Device } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { DeviceMap } from '../components/DeviceMap'
import { DemoNotice, EmptyState, ErrorState, LoadingBlock } from '../components/Feedback'
import { DemoBadge, StatusBadge } from '../components/StatusBadge'
import { useToast } from '../components/Toasts'
import { fmtCm, fmtPct, fmtRelative } from '../lib/format'
import { CONTROL_LABEL, RAKE_LABEL, SITE_LABEL } from '../lib/labels'

export function DevicesPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const devices = useApi<Device[]>('/api/devices', { refreshMs: 10_000, realtimeKinds: ['event', 'status'] })
  const [showNew, setShowNew] = useState(false)

  return (
    <>
      <div className="dn-top">
        <div>
          <h1 className="t-h1">Perangkat</h1>
          <p className="t-body-m">Kesehatan unit, geometri saluran, dan ambang kalibrasi per titik.</p>
        </div>
        {user?.role === 'admin' && (
          <button type="button" className="btn btn--primary" onClick={() => setShowNew(true)}>
            <Plus size={18} /> Daftarkan unit
          </button>
        )}
      </div>
      {devices.data?.some((d) => d.is_demo) && <DemoNotice />}
      <section className="card card--flush">
        {devices.loading && !devices.data ? (
          <div style={{ padding: 18 }}>
            <LoadingBlock />
          </div>
        ) : devices.error && !devices.data ? (
          <ErrorState message={devices.error} onRetry={devices.refetch} />
        ) : !devices.data?.length ? (
          <EmptyState title="Belum ada perangkat">Unit baru akan terdaftar otomatis saat pertama kali mengirim data.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Unit</th>
                  <th>Lokasi</th>
                  <th>Status</th>
                  <th>Kondisi</th>
                  <th>Rake</th>
                  <th>Δh / ambang</th>
                  <th>Kontainer</th>
                  <th>Baterai</th>
                  <th>Firmware</th>
                  <th>Data terakhir</th>
                </tr>
              </thead>
              <tbody>
                {devices.data.map((d) => (
                  <tr key={d.device_id} data-clickable="true" onClick={() => navigate(`/dinas/perangkat/${d.device_id}`)}>
                    <td>
                      <strong>{d.name}</strong>
                      <div className="t-caption">{d.device_id}</div>
                    </td>
                    <td>
                      {d.kelurahan ?? '—'}
                      <div className="t-caption">
                        {d.site_type ? SITE_LABEL[d.site_type] ?? d.site_type : ''} {d.is_demo && <DemoBadge />}
                      </div>
                    </td>
                    <td>
                      <StatusBadge status={d.status} />
                    </td>
                    <td>{d.control_state ? CONTROL_LABEL[d.control_state] : '—'}</td>
                    <td>{d.rake_state ? RAKE_LABEL[d.rake_state] : '—'}</td>
                    <td className="mono">
                      {fmtCm(d.delta_h_cm)} / {fmtCm(d.delta_h_threshold_cm)}
                    </td>
                    <td className="mono">{fmtPct(d.container_fill_pct)}</td>
                    <td className="mono">{d.battery_pct != null ? fmtPct(d.battery_pct) : 'PLN'}</td>
                    <td className="t-caption">{d.firmware_version ?? '—'}</td>
                    <td className="t-caption">{fmtRelative(d.last_seen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {showNew && <NewDeviceDialog onClose={() => setShowNew(false)} onCreated={(id) => navigate(`/dinas/perangkat/${id}`)} />}
    </>
  )
}

export function MapFullPage() {
  const navigate = useNavigate()
  const devices = useApi<Device[]>('/api/devices', { refreshMs: 10_000, realtimeKinds: ['event', 'status'] })
  return (
    <>
      <div className="dn-top">
        <div>
          <h1 className="t-h1">Peta titik rawan</h1>
          <p className="t-body-m">Klik pin untuk membuka detail dan riwayat titik.</p>
        </div>
      </div>
      <section className="card" style={{ padding: 10 }}>
        <DeviceMap
          height="calc(100dvh - 180px)"
          points={(devices.data ?? [])
            .filter((d) => d.latitude != null && d.longitude != null)
            .map((d) => ({ id: d.device_id, lat: d.latitude!, lon: d.longitude!, status: d.status, title: d.name, subtitle: d.kelurahan ?? undefined }))}
          onSelect={(id) => navigate(`/dinas/perangkat/${id}`)}
        />
      </section>
    </>
  )
}

function NewDeviceDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast()
  const [form, setForm] = useState({ device_id: 'AEGIS-', name: '', kelurahan: '', latitude: '', longitude: '', delta_h_threshold_cm: '5', delta_h_critical_cm: '12' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const idValid = /^AEGIS-\d{2,4}$/.test(form.device_id)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!idValid) return setError('ID perangkat harus berpola AEGIS-NN, misalnya AEGIS-05.')
    setBusy(true)
    setError(null)
    try {
      const num = (v: string) => (v.trim() ? Number(v.replace(',', '.')) : undefined)
      await api('/api/devices', {
        method: 'POST',
        body: {
          device_id: form.device_id,
          name: form.name,
          kelurahan: form.kelurahan || undefined,
          latitude: num(form.latitude),
          longitude: num(form.longitude),
          delta_h_threshold_cm: num(form.delta_h_threshold_cm),
          delta_h_critical_cm: num(form.delta_h_critical_cm),
        },
      })
      toast(`${form.device_id} terdaftar.`, 'success')
      onCreated(form.device_id)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal mendaftarkan unit.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <form className="dialog stack" role="dialog" aria-modal="true" aria-label="Daftarkan unit" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="row row--between">
          <h2 className="t-h2">Daftarkan unit baru</h2>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="nd-id">ID perangkat</label>
            <input id="nd-id" className="input" value={form.device_id} onChange={set('device_id')} aria-invalid={!idValid} required />
          </div>
          <div className="field">
            <label htmlFor="nd-name">Nama</label>
            <input id="nd-name" className="input" value={form.name} onChange={set('name')} required placeholder="Unit 05 — Pasar …" />
          </div>
          <div className="field">
            <label htmlFor="nd-kel">Kelurahan</label>
            <input id="nd-kel" className="input" value={form.kelurahan} onChange={set('kelurahan')} />
          </div>
          <div className="field" />
          <div className="field">
            <label htmlFor="nd-lat">Lintang</label>
            <input id="nd-lat" className="input" inputMode="decimal" value={form.latitude} onChange={set('latitude')} placeholder="-6.2195" />
          </div>
          <div className="field">
            <label htmlFor="nd-lon">Bujur</label>
            <input id="nd-lon" className="input" inputMode="decimal" value={form.longitude} onChange={set('longitude')} placeholder="106.8663" />
          </div>
          <div className="field">
            <label htmlFor="nd-thr">Ambang operasi Δh (cm)</label>
            <input id="nd-thr" className="input" inputMode="decimal" value={form.delta_h_threshold_cm} onChange={set('delta_h_threshold_cm')} />
          </div>
          <div className="field">
            <label htmlFor="nd-crit">Ambang kritis Δh (cm)</label>
            <input id="nd-crit" className="input" inputMode="decimal" value={form.delta_h_critical_cm} onChange={set('delta_h_critical_cm')} />
          </div>
        </div>
        <p className="t-caption">Ambang awal akan dikalibrasi ulang saat instalasi di titik.</p>
        {error && (
          <div className="banner banner--error" role="alert">
            {error}
          </div>
        )}
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy && <span className="spinner" />} Daftarkan
        </button>
      </form>
    </div>
  )
}
