import { AlertTriangle, CheckCircle2, Cloud, CloudRain, RadioTower, Sun, Trash2, Wrench, Zap } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useApi } from '../api/useApi'
import type { Device, EventItem, Summary, Task, Weather } from '../api/types'
import { CachedBanner, EmptyState, ErrorState, LoadingBlock } from '../components/Feedback'
import { fmtNum, fmtRelative } from '../lib/format'
import { eventLabel, TASK_TYPE_LABEL } from '../lib/labels'

function WeatherChip() {
  const { data, error } = useApi<Weather>('/api/weather/current', { refreshMs: 15 * 60_000, offline: true })
  const cur = data?.current
  if (error && !data) {
    return (
      <div className="pt-weather" title={error}>
        <Cloud size={22} color="#8d9dad" />
        <div className="pt-weather__desc">Cuaca belum tersedia</div>
      </div>
    )
  }
  // Ikon mengikuti deskripsi BMKG; curah hujan hanya dipakai bila deskripsi kosong.
  const desc = cur?.weather_desc ?? ''
  const rainy = desc ? /hujan|petir/i.test(desc) : (cur?.rain_mm ?? 0) > 0
  const Icon = rainy ? CloudRain : /cerah/i.test(desc) && !/berawan/i.test(desc) ? Sun : Cloud
  return (
    <div className="pt-weather" title={data ? `${data.source}${data.stale ? ' (data lama)' : ''}` : undefined}>
      <Icon size={24} color="#1b3b5a" />
      <div>
        <div className="pt-weather__temp">{cur?.temperature_c != null ? `${fmtNum(cur.temperature_c)}°C` : '—'}</div>
        <div className="pt-weather__desc">{cur?.weather_desc ?? 'Memuat…'}</div>
      </div>
    </div>
  )
}

function attentionFrom(tasks: Task[] | null, devices: Device[] | null) {
  const crit = tasks?.find((t) => t.priority === 'kritis')
  if (crit) {
    return {
      text: `${crit.device_name ?? 'Unit'} ${crit.location_label ? `(${crit.location_label}) ` : ''}kritis. ${crit.title}.`,
      taskId: crit.id,
    }
  }
  const full = tasks?.find((t) => t.priority === 'penuh')
  if (full) return { text: `Kontainer ${full.device_name ?? 'unit'} penuh dan perlu diangkut.`, taskId: full.id }
  const warn = devices?.find((d) => d.status === 'waspada')
  if (warn) return { text: `${warn.name}: sampah mulai menumpuk, selisih muka air naik.`, taskId: null }
  return null
}

const EVENT_ICON: Record<string, typeof CheckCircle2> = {
  cycle_complete: CheckCircle2,
  container_full: Trash2,
  failsafe_bypass: Zap,
  cycle_failed: AlertTriangle,
  blockage_detected: AlertTriangle,
}

export function HomePage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const summary = useApi<Summary>('/api/summary', { refreshMs: 20_000, offline: true, realtimeKinds: ['event', 'task'] })
  const tasks = useApi<Task[]>('/api/tasks', { offline: true, realtimeKinds: ['task'] })
  const devices = useApi<Device[]>('/api/devices', { refreshMs: 20_000, offline: true })
  const events = useApi<EventItem[]>('/api/events?limit=6&hours=72', { offline: true, realtimeKinds: ['event'] })

  const s = summary.data
  const attention = attentionFrom(tasks.data, devices.data)

  return (
    <>
      {(summary.fromCache || tasks.fromCache) && <CachedBanner updatedAt={summary.updatedAt} />}

      <section className="card pt-greet" aria-label="Sapaan">
        <div>
          <p className="t-body-l" style={{ fontWeight: 500 }}>
            Halo,
          </p>
          <h1 className="t-h1">{user?.role === 'petugas' ? `Petugas ${user.full_name.split(' ')[0]}` : user?.full_name}</h1>
          <p className="t-caption" style={{ marginTop: 4 }}>
            {[user?.shift, user?.area_label ? `Area ${user.area_label}` : null].filter(Boolean).join(' • ') || user?.organization}
          </p>
        </div>
        <WeatherChip />
      </section>

      <section className="grid-2" aria-label="Ringkasan hari ini">
        <div className="card pt-stat">
          <span className="pt-stat__icon">
            <Trash2 size={18} />
          </span>
          <span className="pt-stat__value t-num">{s ? fmtNum(s.waste_today_containers, 1) : '—'}</span>
          <span className="t-caption">Sampah terangkat hari ini (kontainer)</span>
        </div>
        <div className="card pt-stat">
          <span className="pt-stat__icon">
            <RadioTower size={18} />
          </span>
          <span className="pt-stat__value t-num">{s ? `${s.online_devices}/${s.total_devices}` : '—'}</span>
          <span className="t-caption">Unit Aktif</span>
        </div>
      </section>

      {attention ? (
        <section className="card card--accent-critical pt-alert" aria-label="Perhatian">
          <span className="pt-alert__icon">
            <AlertTriangle size={20} />
          </span>
          <div className="stack" style={{ gap: 8 }}>
            <h2 className="t-h2">Perhatian!</h2>
            <p className="t-body-m">{attention.text}</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => navigate(attention.taskId ? `/petugas/tugas?buka=${attention.taskId}` : '/petugas/peta')}
              >
                Lihat Detail
              </button>
            </div>
          </div>
        </section>
      ) : (
        !tasks.loading && (
          <section className="card pt-alert pt-alert--ok" aria-label="Status">
            <span className="pt-alert__icon">
              <CheckCircle2 size={20} />
            </span>
            <div>
              <h2 className="t-h2">Semua aman</h2>
              <p className="t-body-m">Tidak ada tugas kritis atau kontainer penuh saat ini.</p>
            </div>
          </section>
        )
      )}

      <section className="card" aria-label="Aktivitas terakhir">
        <div className="card__head">
          <h2 className="t-h2">Aktivitas Terakhir</h2>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => navigate('/petugas/evaluasi')}>
            Lihat semua
          </button>
        </div>
        {events.loading && !events.data ? (
          <LoadingBlock rows={3} />
        ) : events.error && !events.data ? (
          <ErrorState message={events.error} onRetry={events.refetch} />
        ) : !events.data?.length ? (
          <EmptyState title="Belum ada aktivitas" icon={<Wrench size={22} />}>
            Kejadian dari unit di lapangan akan muncul di sini.
          </EmptyState>
        ) : (
          <ul className="pt-timeline" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {events.data.map((e) => {
              const Icon = EVENT_ICON[e.event_type] ?? CheckCircle2
              const tone = e.severity === 'critical' ? ' pt-timeline__dot--critical' : e.severity === 'warning' ? ' pt-timeline__dot--warning' : ''
              return (
                <li key={`${e.device_id}-${e.ts}-${e.event_type}`} className="pt-timeline__item">
                  <span className={`pt-timeline__dot${tone}`}>
                    <Icon size={15} />
                  </span>
                  <div>
                    <p style={{ fontWeight: 700, fontSize: 14 }}>{eventLabel(e.event_type)}</p>
                    <p className="t-caption">
                      {e.device_name}
                      {e.kelurahan ? ` · ${e.kelurahan}` : ''}
                    </p>
                  </div>
                  <span className="t-caption">{fmtRelative(e.ts)}</span>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {tasks.data && tasks.data.length > 0 && (
        <p className="t-caption" style={{ textAlign: 'center' }}>
          {tasks.data.length} tugas aktif · {TASK_TYPE_LABEL[tasks.data[0].task_type] ?? tasks.data[0].task_type} paling mendesak
        </p>
      )}
    </>
  )
}
