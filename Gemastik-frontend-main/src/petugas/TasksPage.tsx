import { ClipboardCheck, ImageOff } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { mediaUrl } from '../api/client'
import { useApi } from '../api/useApi'
import type { Task } from '../api/types'
import { CachedBanner, EmptyState, ErrorState, LoadingBlock } from '../components/Feedback'
import { fmtNum, fmtPct, fmtRise } from '../lib/format'
import { TASK_PRIORITY_LABEL } from '../lib/labels'
import { TaskDetailDialog } from './TaskDetailDialog'
import { useTaskActions } from './useTaskActions'

type Category = 'semua' | 'kritis' | 'penuh'
const CATEGORIES: { key: Category; label: string }[] = [
  { key: 'semua', label: 'Semua' },
  { key: 'kritis', label: 'Kritis' },
  { key: 'penuh', label: 'Penuh' },
]

export function TasksPage() {
  const [params, setParams] = useSearchParams()
  const [category, setCategory] = useState<Category>('semua')
  const tasks = useApi<Task[]>(`/api/tasks?category=${category}`, { refreshMs: 30_000, offline: true, realtimeKinds: ['task'] })
  const refetch = tasks.refetch
  const onDone = useCallback(() => refetch(), [refetch])
  const { busy, claim, complete } = useTaskActions(onDone)

  const openId = Number(params.get('buka')) || null
  const open = useMemo(() => tasks.data?.find((t) => t.id === openId) ?? null, [tasks.data, openId])
  const setOpen = (id: number | null) => {
    const next = new URLSearchParams(params)
    if (id) next.set('buka', String(id))
    else next.delete('buka')
    setParams(next, { replace: true })
  }

  return (
    <>
      <div>
        <h1 className="t-h1">Daftar Tugas Prioritas</h1>
        <p className="t-body-m" style={{ marginTop: 2 }}>
          Kelola perbaikan dan pemeliharaan lapangan.
        </p>
      </div>
      <div className="chips" role="group" aria-label="Filter kategori tugas">
        {CATEGORIES.map((c) => (
          <button key={c.key} type="button" className="chip" aria-pressed={category === c.key} onClick={() => setCategory(c.key)}>
            {c.label}
          </button>
        ))}
      </div>
      {tasks.fromCache && <CachedBanner updatedAt={tasks.updatedAt} />}

      {tasks.loading && !tasks.data ? (
        <LoadingBlock rows={3} label="Memuat daftar tugas…" />
      ) : tasks.error && !tasks.data ? (
        <ErrorState message={tasks.error} onRetry={tasks.refetch} />
      ) : !tasks.data?.length ? (
        <div className="card">
          <EmptyState title="Tidak ada tugas" icon={<ClipboardCheck size={22} />}>
            {category === 'semua' ? 'Semua titik dalam kondisi baik. Tugas baru akan muncul otomatis.' : `Tidak ada tugas berkategori ${category}.`}
          </EmptyState>
        </div>
      ) : (
        tasks.data.map((t) => (
          <TaskCard key={t.id} task={t} busy={busy === t.id} onDetail={() => setOpen(t.id)} onClaim={() => (t.status === 'open' ? claim(t) : setOpen(t.id))} />
        ))
      )}

      {open && (
        <TaskDetailDialog
          task={open}
          busy={busy === open.id}
          onClose={() => setOpen(null)}
          onClaim={() => claim(open)}
          onComplete={async (body) => {
            await complete(open, body)
            setOpen(null)
          }}
        />
      )}
    </>
  )
}

function TaskCard({ task, busy, onDetail, onClaim }: { task: Task; busy: boolean; onDetail: () => void; onClaim: () => void }) {
  const accent = task.priority === 'kritis' ? 'card--accent-critical' : task.priority === 'penuh' ? 'card--accent-warning' : 'card--accent-primary'
  const photo = mediaUrl(task.photo_url)
  const primaryLabel =
    task.status === 'in_progress' ? 'Selesaikan' : task.task_type === 'container_full' ? 'Ambil Kontainer' : 'Tangani'
  return (
    <article className={`card ${accent} pt-task`} aria-label={`Tugas ${task.code}`}>
      <div className="pt-task__top">
        {photo ? (
          <img className="pt-task__photo" src={photo} alt={`Kondisi saluran ${task.device_name ?? ''}`} loading="lazy" />
        ) : (
          <div className="pt-task__photo" title="Belum ada dokumentasi foto">
            <ImageOff size={22} />
          </div>
        )}
        <div style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 8 }}>
            <span className={`badge badge--${task.priority}`}>{TASK_PRIORITY_LABEL[task.priority]}</span>
            <span className="t-caption">#{task.code}</span>
            {task.status === 'in_progress' && <span className="badge badge--info">Ditangani</span>}
          </div>
          <h2 className="pt-task__title">{task.device_name ?? task.title}</h2>
          <div className="grid-2" style={{ gap: 8 }}>
            <div className="pt-metric" title="Selisih muka air hulu–hilir">
              <div className="pt-metric__label">Air</div>
              <div className="pt-metric__value t-num" style={{ color: task.priority === 'kritis' ? 'var(--critical)' : 'var(--navy)' }}>
                {fmtRise(task.delta_h_cm)}
              </div>
            </div>
            <div className="pt-metric" title="Tingkat kepenuhan kontainer">
              <div className="pt-metric__label">Isi</div>
              <div className="pt-metric__value t-num" style={{ color: task.priority === 'penuh' ? 'var(--warning)' : 'var(--navy)' }}>
                {fmtPct(task.fill_pct)}
              </div>
            </div>
          </div>
        </div>
      </div>
      <p className="t-caption">
        {task.title}
        {task.escalation_level > 0 ? ` · eskalasi ke ${task.escalation_label}` : ''}
        {` · ${fmtNum(task.age_minutes)} menit menunggu`}
      </p>
      <div className="pt-task__actions">
        <button type="button" className="btn btn--ghost" onClick={onDetail}>
          Detail
        </button>
        <button type="button" className={`btn ${task.priority === 'kritis' ? 'btn--primary' : 'btn--navy'}`} disabled={busy} onClick={onClaim}>
          {busy ? <span className="spinner" /> : null}
          {primaryLabel}
        </button>
      </div>
    </article>
  )
}
