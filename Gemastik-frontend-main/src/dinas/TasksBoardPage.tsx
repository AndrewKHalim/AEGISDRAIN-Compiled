import { Plus, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api, ApiError } from '../api/client'
import { useApi } from '../api/useApi'
import type { Device, Task } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { EmptyState, ErrorState, LoadingBlock } from '../components/Feedback'
import { useToast } from '../components/Toasts'
import { fmtCm, fmtDateTime, fmtDuration } from '../lib/format'
import { TASK_PRIORITY_LABEL, TASK_STATUS_LABEL, TASK_TYPE_LABEL } from '../lib/labels'

export function TasksBoardPage() {
  const { user } = useAuth()
  const [state, setState] = useState<'aktif' | 'selesai'>('aktif')
  const [showNew, setShowNew] = useState(false)
  const tasks = useApi<Task[]>(`/api/tasks?state=${state}&limit=200`, { refreshMs: 20_000, realtimeKinds: ['task'] })
  const canCreate = user?.role === 'admin' || user?.role === 'dinas'

  return (
    <>
      <div className="dn-top">
        <div>
          <h1 className="t-h1">Tugas lapangan</h1>
          <p className="t-body-m">Kartu tugas dibuat otomatis dari kejadian perangkat dan laporan warga terkonfirmasi.</p>
        </div>
        <div className="row">
          <div className="segmented" role="group" aria-label="Status tugas">
            <button type="button" aria-pressed={state === 'aktif'} onClick={() => setState('aktif')}>
              Aktif
            </button>
            <button type="button" aria-pressed={state === 'selesai'} onClick={() => setState('selesai')}>
              Selesai
            </button>
          </div>
          {canCreate && (
            <button type="button" className="btn btn--primary btn--sm" onClick={() => setShowNew(true)}>
              <Plus size={16} /> Tugas pemeliharaan
            </button>
          )}
        </div>
      </div>
      <section className="card card--flush">
        {tasks.loading && !tasks.data ? (
          <div style={{ padding: 18 }}>
            <LoadingBlock />
          </div>
        ) : tasks.error && !tasks.data ? (
          <ErrorState message={tasks.error} onRetry={tasks.refetch} />
        ) : !tasks.data?.length ? (
          <EmptyState title={state === 'aktif' ? 'Tidak ada tugas aktif' : 'Belum ada tugas selesai'} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Kode</th>
                  <th>Prioritas</th>
                  <th>Titik</th>
                  <th>Jenis</th>
                  <th>Δh</th>
                  <th>Status</th>
                  <th>{state === 'aktif' ? 'Menunggu' : 'Waktu respons'}</th>
                  <th>Eskalasi</th>
                  <th>Petugas</th>
                </tr>
              </thead>
              <tbody>
                {tasks.data.map((t) => (
                  <tr key={t.id}>
                    <td className="mono">{t.code}</td>
                    <td>
                      <span className={`badge badge--${t.priority}`}>{TASK_PRIORITY_LABEL[t.priority]}</span>
                    </td>
                    <td>
                      <strong>{t.device_name ?? '—'}</strong>
                      <div className="t-caption">{t.kelurahan ?? ''}</div>
                    </td>
                    <td>
                      {TASK_TYPE_LABEL[t.task_type] ?? t.task_type}
                      <div className="t-caption">{fmtDateTime(t.created_at)}</div>
                    </td>
                    <td className="mono">{fmtCm(t.delta_h_cm)}</td>
                    <td>{TASK_STATUS_LABEL[t.status]}</td>
                    <td className="mono">{fmtDuration(t.age_minutes * 60)}</td>
                    <td>{t.escalation_level ? <span className="badge badge--waspada">{t.escalation_label}</span> : <span className="t-caption">—</span>}</td>
                    <td className="t-caption">{t.assigned_name ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="t-caption">
        Eskalasi otomatis: kontainer penuh yang belum diambil naik ke RT/RW (2 jam), kelurahan (6 jam), lalu dinas (12 jam); tugas kritis lebih cepat.
      </p>
      {showNew && <NewTaskDialog onClose={() => setShowNew(false)} onCreated={() => { setShowNew(false); tasks.refetch() }} />}
    </>
  )
}

function NewTaskDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const toast = useToast()
  const devices = useApi<Device[]>('/api/devices')
  const [deviceId, setDeviceId] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<'perhatian' | 'kritis' | 'penuh'>('perhatian')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/api/tasks', { method: 'POST', body: { device_id: deviceId, title, description: description || undefined, priority } })
      toast('Tugas dibuat dan dikirim ke petugas.', 'success')
      onCreated()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal membuat tugas.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <form className="dialog stack" role="dialog" aria-modal="true" aria-label="Tugas pemeliharaan baru" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="row row--between">
          <h2 className="t-h2">Tugas pemeliharaan baru</h2>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>
        <div className="field">
          <label htmlFor="nt-dev">Titik</label>
          <select id="nt-dev" className="select" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} required>
            <option value="">Pilih titik…</option>
            {devices.data?.map((d) => (
              <option key={d.device_id} value={d.device_id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="nt-title">Judul</label>
          <input id="nt-title" className="input" value={title} minLength={3} maxLength={120} onChange={(e) => setTitle(e.target.value)} required placeholder="mis. Periksa baut dudukan aktuator" />
        </div>
        <div className="field">
          <label htmlFor="nt-desc">Keterangan</label>
          <textarea id="nt-desc" className="textarea" maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="nt-pri">Prioritas</label>
          <select id="nt-pri" className="select" value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)}>
            <option value="perhatian">Perhatian</option>
            <option value="kritis">Kritis</option>
            <option value="penuh">Penuh</option>
          </select>
        </div>
        {error && <div className="banner banner--error">{error}</div>}
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy && <span className="spinner" />} Buat tugas
        </button>
      </form>
    </div>
  )
}
