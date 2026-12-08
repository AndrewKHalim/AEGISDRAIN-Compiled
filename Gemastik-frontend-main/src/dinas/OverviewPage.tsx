import { AlertTriangle, ClipboardList, RadioTower, RotateCw, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useApi } from '../api/useApi'
import type { Device, EventItem, ReportCandidate, RiskOverview, Summary } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { DeviceMap } from '../components/DeviceMap'
import { DemoNotice, EmptyState, ErrorState, LoadingBlock } from '../components/Feedback'
import { DemoBadge, StatusBadge } from '../components/StatusBadge'
import { fmtCm, fmtContainers, fmtNum, fmtPct, fmtRelative } from '../lib/format'
import { CONTROL_LABEL, eventLabel, RISK_BADGE, RISK_LABEL, severityBadge } from '../lib/labels'

export function Kpi({ icon, label, value, hint }: { icon: ReactNode; label: string; value: string; hint?: string }) {
  return (
    <div className="card dn-kpi">
      <span className="dn-kpi__label">
        {icon}
        {label}
      </span>
      <span className="dn-kpi__value t-num">{value}</span>
      {hint && <span className="t-caption">{hint}</span>}
    </div>
  )
}

export function OverviewPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const summary = useApi<Summary>('/api/summary', { refreshMs: 15_000, realtimeKinds: ['event', 'task'] })
  const devices = useApi<Device[]>('/api/devices', { refreshMs: 10_000, realtimeKinds: ['event', 'status'] })
  const events = useApi<EventItem[]>('/api/events?limit=25&hours=72', { realtimeKinds: ['event'] })
  const risk = useApi<RiskOverview>('/api/risk', { refreshMs: 5 * 60_000 })
  const candidates = useApi<ReportCandidate[]>(user?.role === 'rtrw' ? null : '/api/reports/candidates')
  const s = summary.data
  const anyDemo = devices.data?.some((d) => d.is_demo)

  return (
    <>
      <div className="dn-top">
        <div>
          <h1 className="t-h1">Ringkasan Kondisi {user?.role === 'rtrw' ? `Wilayah ${user.kelurahan ?? ''}` : 'Kota'}</h1>
          <p className="t-body-m">Pemantauan seluruh unit AEGIS Drain secara realtime.</p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => { summary.refetch(); devices.refetch(); events.refetch() }}>
          <RotateCw size={16} /> Muat ulang
        </button>
      </div>
      {anyDemo && <DemoNotice />}

      <section className="dn-kpis" aria-label="Indikator utama">
        <Kpi icon={<RadioTower size={16} />} label="Unit aktif" value={s ? `${s.online_devices}/${s.total_devices}` : '—'} hint="mengirim data 30 detik terakhir" />
        <Kpi icon={<AlertTriangle size={16} />} label="Peringatan terbuka" value={s ? fmtNum(s.open_alerts) : '—'} hint="7 hari, belum ditangani" />
        <Kpi icon={<ClipboardList size={16} />} label="Tugas aktif" value={s ? `${s.open_tasks}` : '—'} hint={s ? `${s.critical_tasks} kritis` : undefined} />
        <Kpi icon={<RotateCw size={16} />} label="Siklus 24 jam" value={s ? fmtNum(s.cycles_24h) : '—'} hint="pembersihan terverifikasi" />
        <Kpi icon={<Trash2 size={16} />} label="Sampah terangkat" value={s ? fmtContainers(s.waste_30d_containers) : '—'} hint="30 hari · setara isi kontainer" />
      </section>

      <div className="dn-grid">
        <section className="card" aria-label="Peta titik">
          <div className="card__head">
            <h2 className="t-h2">Peta titik rawan</h2>
            <Link to="/dinas/peta" className="t-caption">
              Buka peta penuh
            </Link>
          </div>
          {devices.loading && !devices.data ? (
            <LoadingBlock rows={1} />
          ) : (
            <DeviceMap
              height={360}
              points={(devices.data ?? [])
                .filter((d) => d.latitude != null && d.longitude != null)
                .map((d) => ({ id: d.device_id, lat: d.latitude!, lon: d.longitude!, status: d.status, title: d.name, subtitle: d.kelurahan ?? undefined }))}
              reports={(candidates.data ?? []).map((c, i) => ({ id: i, lat: Number(c.lat), lon: Number(c.lon), label: `${c.report_count} laporan warga tanpa unit` }))}
              onSelect={(id) => navigate(`/dinas/perangkat/${id}`)}
            />
          )}
          <p className="t-caption" style={{ marginTop: 8 }}>
            Pin hijau normal · oranye waspada · merah kritis · abu-abu luring. Titik bulat abu-abu = laporan warga di lokasi tanpa unit (kandidat pemasangan).
          </p>
        </section>

        <section className="card" aria-label="Kejadian terbaru">
          <div className="card__head">
            <h2 className="t-h2">Kejadian terbaru</h2>
            <span className="t-caption">realtime</span>
          </div>
          {events.loading && !events.data ? (
            <LoadingBlock rows={4} />
          ) : events.error && !events.data ? (
            <ErrorState message={events.error} onRetry={events.refetch} />
          ) : !events.data?.length ? (
            <EmptyState title="Belum ada kejadian" />
          ) : (
            <ul className="dn-feed">
              {events.data.map((e) => (
                <li key={`${e.device_id}-${e.ts}-${e.event_type}`}>
                  <span className={`dot dot--${severityBadge(e.severity) === 'info' ? 'normal' : severityBadge(e.severity)}`} style={{ marginTop: 6 }} />
                  <div>
                    <Link to={`/dinas/perangkat/${e.device_id}`} style={{ fontWeight: 700, color: 'var(--navy)', textDecoration: 'none' }}>
                      {eventLabel(e.event_type)}
                    </Link>
                    <p className="t-caption">
                      {e.device_name}
                      {e.delta_h_cm != null ? ` · Δh ${fmtCm(e.delta_h_cm)}` : ''}
                    </p>
                  </div>
                  <span className="t-caption">{fmtRelative(e.ts)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="dn-grid">
        <section className="card card--flush" aria-label="Status unit">
          <div className="card__head" style={{ padding: '16px 18px 0' }}>
            <h2 className="t-h2">Status unit</h2>
            <Link to="/dinas/perangkat" className="t-caption">
              Semua perangkat
            </Link>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Unit</th>
                  <th>Status</th>
                  <th>Kondisi</th>
                  <th>Δh</th>
                  <th>Kontainer</th>
                  <th>Data terakhir</th>
                </tr>
              </thead>
              <tbody>
                {(devices.data ?? []).map((d) => (
                  <tr key={d.device_id} data-clickable="true" onClick={() => navigate(`/dinas/perangkat/${d.device_id}`)}>
                    <td>
                      <strong>{d.name}</strong>
                      <div className="t-caption">
                        {d.device_id} · {d.kelurahan ?? '—'} {d.is_demo && <DemoBadge />}
                      </div>
                    </td>
                    <td>
                      <StatusBadge status={d.status} />
                    </td>
                    <td>{d.control_state ? CONTROL_LABEL[d.control_state] : '—'}</td>
                    <td className="mono">{fmtCm(d.delta_h_cm)}</td>
                    <td className="mono">{fmtPct(d.container_fill_pct)}</td>
                    <td className="t-caption">{fmtRelative(d.last_seen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card" aria-label="Risiko tertinggi">
          <div className="card__head">
            <h2 className="t-h2">Risiko sumbatan tertinggi</h2>
            <Link to="/dinas/risiko" className="t-caption">
              Detail
            </Link>
          </div>
          {risk.loading && !risk.data ? (
            <LoadingBlock rows={3} />
          ) : risk.error && !risk.data ? (
            <ErrorState message={risk.error} onRetry={risk.refetch} />
          ) : (
            <div className="stack">
              {risk.data?.devices.slice(0, 3).map((r) => (
                <div key={r.device_id} className="stack" style={{ gap: 6 }}>
                  <div className="row row--between">
                    <strong>{r.device_name}</strong>
                    <span className={`badge badge--${RISK_BADGE[r.level]}`}>
                      {r.score}% · {RISK_LABEL[r.level]}
                    </span>
                  </div>
                  <p className="t-caption">{r.explanation}</p>
                </div>
              ))}
              <p className="t-caption">{risk.data?.method}</p>
            </div>
          )}
        </section>
      </div>
    </>
  )
}
