import { MapPin, Navigation, RotateCw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, ApiError, mediaUrl } from '../api/client'
import type { Task } from '../api/types'
import { useToast } from '../components/Toasts'
import { fmtCm, fmtDateTime, fmtDuration, fmtPct } from '../lib/format'
import { navigationUrl } from '../lib/geo'
import { TASK_PRIORITY_LABEL, TASK_STATUS_LABEL, TASK_TYPE_LABEL } from '../lib/labels'

interface Props {
  task: Task
  busy: boolean
  onClose: () => void
  onClaim: () => void
  onComplete: (body: { note?: string }) => void
}

export function TaskDetailDialog({ task, busy, onClose, onClaim, onComplete }: Props) {
  const toast = useToast()
  const [note, setNote] = useState('')
  const [cycleBusy, setCycleBusy] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const runCycle = async () => {
    if (!task.device_id) return
    setCycleBusy(true)
    try {
      await api(`/api/devices/${task.device_id}/commands`, { method: 'POST', body: { command: 'run_cycle' } })
      toast('Perintah siklus pembersihan terkirim ke perangkat.', 'success')
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Perintah gagal dikirim.', 'critical')
    } finally {
      setCycleBusy(false)
    }
  }

  const active = task.status === 'open' || task.status === 'in_progress'
  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <div className="dialog stack" role="dialog" aria-modal="true" aria-labelledby="task-title" onClick={(e) => e.stopPropagation()}>
        <div className="row row--between">
          <span className="row">
            <span className={`badge badge--${task.priority}`}>{TASK_PRIORITY_LABEL[task.priority]}</span>
            <span className="t-caption">#{task.code}</span>
          </span>
          <button ref={closeRef} type="button" className="btn btn--ghost btn--sm" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>
        <div>
          <h2 id="task-title" className="t-h1">
            {task.device_name ?? task.title}
          </h2>
          <p className="t-body-m row" style={{ gap: 6, marginTop: 4 }}>
            <MapPin size={15} /> {task.location_label ?? '—'}
            {task.kelurahan ? `, ${task.kelurahan}` : ''}
          </p>
        </div>
        {task.photo_url && (
          <img src={mediaUrl(task.photo_url) ?? ''} alt={`Dokumentasi ${task.device_name ?? 'titik'}`} style={{ width: '100%', borderRadius: 12, maxHeight: 220, objectFit: 'cover' }} />
        )}
        <div className="card" style={{ boxShadow: 'none', background: '#f6f8fa' }}>
          <p style={{ fontWeight: 700 }}>
            {(TASK_TYPE_LABEL[task.task_type] ?? task.task_type).toLowerCase() === task.title.toLowerCase()
              ? task.title
              : `${TASK_TYPE_LABEL[task.task_type] ?? task.task_type}: ${task.title}`}
          </p>
          {task.description && (
            <p className="t-body-m" style={{ whiteSpace: 'pre-line', marginTop: 6 }}>
              {task.description}
            </p>
          )}
        </div>
        <dl className="grid-2" style={{ margin: 0 }}>
          <Info label="Selisih muka air" value={fmtCm(task.delta_h_cm)} />
          <Info label="Isi kontainer" value={fmtPct(task.fill_pct)} />
          <Info label="Status" value={TASK_STATUS_LABEL[task.status]} />
          <Info label="Menunggu" value={fmtDuration(task.age_minutes * 60)} />
          <Info label="Dibuat" value={fmtDateTime(task.created_at)} />
          <Info label="Eskalasi" value={task.escalation_level ? `Level ${task.escalation_level} — ${task.escalation_label}` : 'Belum dieskalasi'} />
        </dl>
        {task.assigned_name && <p className="t-caption">Ditangani oleh {task.assigned_name}</p>}

        {active && task.status === 'in_progress' && (
          <div className="stack" style={{ gap: 10 }}>
            <div className="field">
              <label htmlFor="note">Catatan (opsional)</label>
              <input id="note" className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)}
                placeholder="mis. Kontainer diangkut ke TPS" />
            </div>
          </div>
        )}

        <div className="stack" style={{ gap: 10 }}>
          {task.status === 'open' && (
            <button type="button" className="btn btn--primary btn--block" disabled={busy} onClick={onClaim}>
              {busy ? <span className="spinner" /> : null}
              {task.task_type === 'container_full' ? 'Ambil Kontainer' : 'Tangani Tugas'}
            </button>
          )}
          {task.status === 'in_progress' && (
            <button type="button" className="btn btn--navy btn--block" disabled={busy}
              onClick={() => onComplete({ note: note.trim() || undefined })}>
              {busy ? <span className="spinner" /> : null} Tandai Selesai
            </button>
          )}
          <div className="grid-2">
            {task.latitude != null && task.longitude != null && (
              <a className="btn btn--outline" href={navigationUrl(task.latitude, task.longitude)} target="_blank" rel="noreferrer">
                <Navigation size={16} /> Navigasi
              </a>
            )}
            {active && task.device_id && (
              <button type="button" className="btn btn--ghost" disabled={cycleBusy} onClick={runCycle}>
                <RotateCw size={16} /> Siklus manual
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="t-caption">{label}</dt>
      <dd style={{ margin: 0, fontWeight: 700 }}>{value}</dd>
    </div>
  )
}
