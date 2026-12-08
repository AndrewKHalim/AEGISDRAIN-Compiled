import { ArrowLeft, Camera, Power, RotateCw, ScanSearch, ShieldOff, Upload } from 'lucide-react'
import { useCallback, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, mediaUrl } from '../api/client'
import { useApi } from '../api/useApi'
import type { CameraSummary, CommandRecord, CvResult, CycleDoc, CycleMoment, Device, EventItem, MaintenanceLog, RiskResult, TelemetryPoint } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { WaterChart } from '../components/Charts'
import { EmptyState, ErrorState, LoadingBlock } from '../components/Feedback'
import { DemoBadge, StatusBadge } from '../components/StatusBadge'
import { useConfirm } from '../components/ConfirmDialog'
import { useToast } from '../components/Toasts'
import { fmtClock, fmtCm, fmtDateTime, fmtNum, fmtPct, fmtRelative } from '../lib/format'
import { CONTROL_LABEL, CYCLE_REASON_LABEL, DENSITY_LABEL, eventLabel, MAINTENANCE_LABEL, RAKE_LABEL, RISK_BADGE, RISK_LABEL, severityBadge, SITE_LABEL, WASTE_LABEL } from '../lib/labels'
import { draftFromDevice, siteProfileErrors, siteProfilePatch, WEEKDAYS, type SiteProfileDraft } from '../lib/siteProfile'
import { Kpi } from './OverviewPage'

const RANGES = [
  { hours: 1, label: '1 jam' },
  { hours: 6, label: '6 jam' },
  { hours: 24, label: '24 jam' },
]

export function DeviceDetailPage() {
  const { id = '' } = useParams()
  const { user } = useAuth()
  const [hours, setHours] = useState(1)
  const device = useApi<Device>(`/api/devices/${id}`, { refreshMs: 5_000, realtimeKinds: ['telemetry', 'event'] })
  const telemetry = useApi<TelemetryPoint[]>(`/api/devices/${id}/telemetry?hours=${hours}&limit=3000`, { refreshMs: 10_000 })
  const events = useApi<EventItem[]>(`/api/events?device_id=${id}&limit=50&hours=720`, { realtimeKinds: ['event'] })
  const risk = useApi<RiskResult>(`/api/risk/${id}`, { refreshMs: 5 * 60_000 })
  const logs = useApi<MaintenanceLog[]>(`/api/maintenance?device_id=${id}&limit=20`, { realtimeKinds: ['task'] })

  if (device.error && !device.data) {
    return (
      <>
        <BackLink />
        <ErrorState message={device.error} onRetry={device.refetch} />
      </>
    )
  }
  const d = device.data
  const canCommand = user?.role === 'admin' || user?.role === 'dinas' || user?.role === 'petugas'
  const canCalibrate = user?.role === 'admin' || user?.role === 'dinas'

  return (
    <>
      <BackLink />
      {!d ? (
        <LoadingBlock rows={4} />
      ) : (
        <>
          <div className="dn-top">
            <div>
              <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                <h1 className="t-h1">{d.name}</h1>
                <StatusBadge status={d.status} />
                {d.is_demo && <DemoBadge />}
              </div>
              <p className="t-body-m">
                {d.device_id} · {d.location_label ?? '—'} · {d.kelurahan ?? '—'}
                {d.kecamatan ? `, ${d.kecamatan}` : ''} {d.site_type ? `· ${SITE_LABEL[d.site_type] ?? d.site_type}` : ''}
              </p>
            </div>
            <span className="t-caption">Data terakhir {fmtRelative(d.last_seen)}</span>
          </div>

          <section className="dn-kpis">
            <Kpi icon={null} label="Selisih muka air (Δh)" value={fmtCm(d.delta_h_cm)} hint={`ambang ${fmtCm(d.delta_h_threshold_cm)} · kritis ${fmtCm(d.delta_h_critical_cm)}`} />
            <Kpi icon={null} label="Muka air hulu / hilir" value={`${fmtNum(d.h_upstream_cm, 1)} / ${fmtNum(d.h_downstream_cm, 1)}`} hint="cm dari dasar saluran" />
            <Kpi icon={null} label="Kontainer" value={fmtPct(d.container_fill_pct)} hint="tingkat kepenuhan (sensor jarak)" />
            <Kpi icon={null} label="Kondisi" value={d.control_state ? CONTROL_LABEL[d.control_state] : '—'} hint={`rake: ${d.rake_state ? RAKE_LABEL[d.rake_state] : '—'}`} />
            <Kpi icon={null} label="Daya & sinyal" value={d.battery_pct != null ? fmtPct(d.battery_pct) : 'PLN'} hint={d.rssi_dbm != null ? `${d.rssi_dbm} dBm · ${fmtNum(d.temperature_c, 1)} °C` : undefined} />
          </section>

          {/* Dua kolom mandiri: tinggi kolom kanan tidak lagi menciptakan celah di bawah grafik.
              Di layar sempit kolom dilebur (display: contents) dan kartu diurutkan dengan `order`. */}
          <div className="dn-cols">
            <div className="dn-col stack">
              <div style={{ order: 1 }}>
                <section className="card" aria-label="Grafik muka air">
                  <div className="card__head">
                    <h2 className="t-h2">Muka air &amp; selisih (Δh)</h2>
                    <div className="segmented" role="group" aria-label="Rentang grafik">
                      {RANGES.map((r) => (
                        <button key={r.hours} type="button" aria-pressed={hours === r.hours} onClick={() => setHours(r.hours)}>
                          {r.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {telemetry.loading && !telemetry.data ? (
                    <LoadingBlock rows={1} />
                  ) : !telemetry.data?.length ? (
                    <EmptyState title="Belum ada telemetri pada rentang ini" />
                  ) : (
                    <WaterChart points={telemetry.data.filter((p) => !p.buffered)} threshold={d.delta_h_threshold_cm} critical={d.delta_h_critical_cm} />
                  )}
                  {telemetry.data?.some((p) => p.buffered) && (
                    <p className="t-caption">Sebagian data dikirim menyusul dari penyangga luring perangkat (tersimpan di riwayat, tidak ditampilkan sebagai realtime).</p>
                  )}
                </section>
              </div>
              <div style={{ order: 6 }}>
                <section className="card card--flush" aria-label="Riwayat kejadian">
                  <div className="card__head" style={{ padding: '16px 18px 0' }}>
                    <h2 className="t-h2">Riwayat kejadian (30 hari)</h2>
                  </div>
                  {!events.data?.length ? (
                    <EmptyState title="Belum ada kejadian" />
                  ) : (
                    <div className="table-wrap" style={{ maxHeight: 420 }}>
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Waktu</th>
                            <th>Kejadian</th>
                            <th>Δh</th>
                            <th>Rincian</th>
                          </tr>
                        </thead>
                        <tbody>
                          {events.data.map((e) => (
                            <tr key={`${e.ts}-${e.event_type}`}>
                              <td className="t-caption" style={{ whiteSpace: 'nowrap' }}>
                                {fmtDateTime(e.ts)}
                              </td>
                              <td>
                                <span className={`badge badge--${severityBadge(e.severity)}`}>{eventLabel(e.event_type)}</span>
                              </td>
                              <td className="mono">{fmtCm(e.delta_h_cm)}</td>
                              <td className="t-caption">{describeDetail(e)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
              <div style={{ order: 7 }}>
                <CameraPanel deviceId={d.device_id} />
              </div>
              <div style={{ order: 8 }}>
                <CycleDocPanel device={d} />
              </div>
              <div style={{ order: 8 }}>
                <MediaPanel deviceId={d.device_id} canUpload={canCommand} />
              </div>
              <div style={{ order: 9 }}>
                <section className="card" aria-label="Log pemeliharaan">
                  <h2 className="t-h2" style={{ marginBottom: 10 }}>
                    Log pemeliharaan
                  </h2>
                  {!logs.data?.length ? (
                    <p className="t-body-m">Belum ada catatan.</p>
                  ) : (
                    <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} className="stack">
                      {logs.data.map((l) => (
                        <li key={l.id}>
                          <div className="row row--between">
                            <strong>{MAINTENANCE_LABEL[l.log_type] ?? l.log_type}</strong>
                            <span className="t-caption">{fmtDateTime(l.performed_at)}</span>
                          </div>
                          <p className="t-caption">
                            {l.note}
                            {l.note ? ' · ' : ''}{l.performed_by_name ?? 'sistem'}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
            <div className="dn-col stack">
              {canCommand && (
                <div style={{ order: 2 }}>
                  <CommandPanel device={d} role={user!.role} />
                </div>
              )}
              <div style={{ order: 3 }}>
                <section className="card" aria-label="Skor risiko">
                  <div className="card__head">
                    <h2 className="t-h2">Skor risiko</h2>
                    {risk.data && (
                      <span className={`badge badge--${RISK_BADGE[risk.data.level]}`}>
                        {risk.data.score}% · {RISK_LABEL[risk.data.level]}
                      </span>
                    )}
                  </div>
                  {risk.loading && !risk.data ? (
                    <LoadingBlock rows={2} />
                  ) : risk.error ? (
                    <p className="t-body-m">{risk.error}</p>
                  ) : risk.data ? (
                    <div className="stack" style={{ gap: 10 }}>
                      <p className="t-body-m">{risk.data.explanation}</p>
                      <p style={{ fontWeight: 600 }}>{risk.data.recommendation}</p>
                      {risk.data.factors.map((f) => (
                        <div key={f.key}>
                          <div className="row row--between t-caption">
                            <span>{f.phrase}</span>
                            <span className="mono">
                              {fmtNum(f.points, 1)}/{f.max_points}
                            </span>
                          </div>
                          <div className="dn-bar">
                            <span style={{ width: `${(f.points / f.max_points) * 100}%`, background: 'var(--primary)' }} />
                          </div>
                        </div>
                      ))}
                      {risk.data.missing.map((m) => (
                        <p key={m} className="t-caption">
                          {m}
                        </p>
                      ))}
                      <p className="t-caption">{risk.data.method}</p>
                    </div>
                  ) : null}
                </section>
              </div>
              {canCalibrate && (
                <div style={{ order: 4 }}>
                  {/* key: formulir diisi ulang bila ambang tersimpan berubah (mis. setelah ack set_config) */}
                  <CalibrationForm key={`${d.device_id}:${d.delta_h_threshold_cm}:${d.delta_h_critical_cm}`} device={d} onSaved={device.refetch} />
                </div>
              )}
              {canCalibrate && (
                <div style={{ order: 5 }}>
                  {/* key: formulir diisi ulang setelah data tersimpan berubah */}
                  <SiteProfileForm key={`${d.device_id}:${JSON.stringify(draftFromDevice(d))}`} device={d} onSaved={device.refetch} />
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </>
  )
}

function BackLink() {
  return (
    <Link to="/dinas/perangkat" className="row t-caption" style={{ gap: 6, textDecoration: 'none' }}>
      <ArrowLeft size={16} /> Kembali ke daftar perangkat
    </Link>
  )
}

function describeDetail(e: EventItem): string {
  const d = e.detail ?? {}
  const parts: string[] = []
  if (typeof d.reason === 'string') parts.push(CYCLE_REASON_LABEL[d.reason] ?? d.reason)
  if (typeof d.fill_delta_pct === 'number') parts.push(`isi kontainer +${fmtPct(d.fill_delta_pct)}`)
  if (typeof d.delta_h_before === 'number' && typeof d.delta_h_after === 'number')
    parts.push(`Δh ${fmtNum(d.delta_h_before, 1)} → ${fmtNum(d.delta_h_after, 1)} cm`)
  if (typeof d.attempts === 'number') parts.push(`percobaan ${d.attempts}`)
  if (typeof d.duration_s === 'number') parts.push(`bertahan ${d.duration_s} dtk`)
  if (typeof d.cv_class === 'string') {
    const conf =
      d.cv_method === 'detektor' && typeof d.cv_coverage === 'number'
        ? `, detektor, tutupan ${fmtPct(d.cv_coverage * 100)}`
        : typeof d.cv_confidence === 'number'
          ? ` ${fmtPct(d.cv_confidence * 100)}`
          : ''
    const src = d.cv_source === 'simulasi' ? ' (simulasi)' : d.cv_source === 'kamera' ? ` (kamera${conf})` : ''
    parts.push(`CV: ${d.cv_class}${src}`)
  }
  return parts.join(' · ') || '—'
}

function CommandPanel({ device, role }: { device: Device; role: string }) {
  const toast = useToast()
  const confirm = useConfirm()
  const cmds = useApi<CommandRecord[]>(`/api/devices/${device.device_id}/commands?limit=6`, { realtimeKinds: ['cmd_ack'] })
  const [busy, setBusy] = useState<string | null>(null)
  const send = async (command: string, params: Record<string, unknown>, title: string, message: string, confirmLabel: string) => {
    if (!(await confirm({ title, message, confirmLabel, tone: command === 'reboot' ? 'danger' : 'primary' })).ok) return
    setBusy(command)
    try {
      await api(`/api/devices/${device.device_id}/commands`, { method: 'POST', body: { command, params } })
      toast('Perintah terkirim. Menunggu konfirmasi perangkat…', 'info')
      cmds.refetch()
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Perintah gagal dikirim.', 'critical')
    } finally {
      setBusy(null)
    }
  }
  const isAdmin = role === 'admin' || role === 'dinas'
  const inBypass = device.rake_state === 'bypass'
  return (
    <section className="card" aria-label="Kontrol manual">
      <h2 className="t-h2" style={{ marginBottom: 4 }}>
        Kontrol manual
      </h2>
      <p className="t-caption" style={{ marginBottom: 12 }}>
        Perintah manual berprioritas terendah — perangkat menolaknya bila Δh kritis atau kontainer penuh.
      </p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="btn btn--primary btn--sm" disabled={!!busy || !device.online}
          onClick={() => send('run_cycle', {}, 'Jalankan siklus pembersihan?', `Rake di ${device.name} akan mengangkat sampah satu kali. Perangkat menolak bila Δh kritis atau kontainer penuh.`, 'Jalankan siklus')}>
          <RotateCw size={16} /> Jalankan siklus
        </button>
        <button type="button" className="btn btn--outline btn--sm" disabled={!!busy || !device.online}
          onClick={() => send('bypass', { enable: !inBypass }, inBypass ? 'Lepas mode bypass?' : 'Aktifkan mode bypass?',
            inBypass ? `Rake di ${device.name} kembali ke posisi tangkap.` : `Rake di ${device.name} diangkat penuh dan ditahan (mis. untuk pemeliharaan). Sampah tidak tertangkap selama bypass.`,
            inBypass ? 'Lepas bypass' : 'Aktifkan bypass')}>
          <ShieldOff size={16} /> {inBypass ? 'Lepas bypass' : 'Mode bypass'}
        </button>
        {isAdmin && (
          <button type="button" className="btn btn--ghost btn--sm" disabled={!!busy || !device.online}
            onClick={() => send('reboot', {}, 'Mulai ulang perangkat?', `${device.name} akan restart dan tidak mengirim data selama beberapa detik.`, 'Mulai ulang')}>
            <Power size={16} /> Mulai ulang
          </button>
        )}
      </div>
      {!device.online && <p className="t-caption" style={{ marginTop: 8 }}>Unit luring — perintah tidak dapat dikirim.</p>}
      {cmds.data && cmds.data.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '12px 0 0', padding: 0 }} className="stack">
          {cmds.data.map((c) => (
            <li key={c.id} className="t-caption">
              <div className="row row--between">
                <span>
                  #{c.id} {c.command} · {fmtRelative(c.issued_at)}
                </span>
                <span className={`badge badge--${c.status === 'acked' ? 'normal' : c.status === 'pending' ? 'info' : 'kritis'}`}>
                  {c.status === 'acked' ? 'dikonfirmasi' : c.status === 'pending' ? 'menunggu' : c.status === 'rejected' ? 'ditolak' : 'gagal'}
                </span>
              </div>
              {c.status === 'rejected' && typeof c.result?.reason === 'string' && (
                <span style={{ color: 'var(--critical)' }}>Alasan perangkat: {c.result.reason}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function CalibrationForm({ device, onSaved }: { device: Device; onSaved: () => void }) {
  const toast = useToast()
  const [thr, setThr] = useState(String(device.delta_h_threshold_cm))
  const [crit, setCrit] = useState(String(device.delta_h_critical_cm))
  const [busy, setBusy] = useState(false)
  const t = Number(thr.replace(',', '.'))
  const c = Number(crit.replace(',', '.'))
  const error = Number.isNaN(t) || Number.isNaN(c) || t <= 0 ? 'Isi angka positif.' : c <= t ? 'Ambang kritis harus lebih besar daripada ambang operasi.' : null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (error) return
    setBusy(true)
    try {
      const res = await api<Device & { config_command: { status: string; detail?: string } | null }>(`/api/devices/${device.device_id}`, {
        method: 'PATCH',
        body: { delta_h_threshold_cm: t, delta_h_critical_cm: c },
      })
      const cmd = res.config_command
      toast(cmd?.status === 'failed' ? `Ambang tersimpan, tetapi belum terkirim ke perangkat: ${cmd.detail}` : 'Ambang tersimpan dan dikirim ke perangkat.', cmd?.status === 'failed' ? 'critical' : 'success')
      onSaved()
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Gagal menyimpan ambang.', 'critical')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="card stack" onSubmit={submit} aria-label="Kalibrasi ambang">
      <h2 className="t-h2">Kalibrasi ambang</h2>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="thr">Ambang operasi (cm)</label>
          <input id="thr" className="input" inputMode="decimal" value={thr} onChange={(e) => setThr(e.target.value)} aria-invalid={!!error} />
        </div>
        <div className="field">
          <label htmlFor="crit">Ambang kritis (cm)</label>
          <input id="crit" className="input" inputMode="decimal" value={crit} onChange={(e) => setCrit(e.target.value)} aria-invalid={!!error} />
        </div>
      </div>
      {error ? <span className="t-caption" style={{ color: 'var(--critical)' }}>{error}</span> : <span className="t-caption">Dikirim ke perangkat lewat perintah set_config tanpa flash ulang firmware.</span>}
      <button type="submit" className="btn btn--navy btn--sm" disabled={busy || !!error}>
        {busy && <span className="spinner" />} Simpan &amp; kirim
      </button>
    </form>
  )
}

/** Karakteristik titik dari observasi lapangan: fitur model prediksi (P Gbr 6.5.3.1) dan edukasi warga. */
function SiteProfileForm({ device, onSaved }: { device: Device; onSaved: () => void }) {
  const toast = useToast()
  const [draft, setDraft] = useState<SiteProfileDraft>(() => draftFromDevice(device))
  const [busy, setBusy] = useState(false)
  const errors = siteProfileErrors(draft)
  const patch = siteProfilePatch(draft, device)
  const invalid = Object.keys(errors).length > 0
  const set = (key: keyof SiteProfileDraft) => (e: { target: { value: string } }) => setDraft((v) => ({ ...v, [key]: e.target.value }))
  const toggleDay = (day: number) =>
    setDraft((v) => ({ ...v, market_days: v.market_days.includes(day) ? v.market_days.filter((x) => x !== day) : [...v.market_days, day] }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (invalid || !Object.keys(patch).length) return
    setBusy(true)
    try {
      await api<Device>(`/api/devices/${device.device_id}`, { method: 'PATCH', body: patch })
      toast('Karakteristik titik tersimpan.', 'success')
      onSaved()
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Gagal menyimpan karakteristik titik.', 'critical')
    } finally {
      setBusy(false)
    }
  }

  const numField = (key: 'channel_width_cm' | 'channel_depth_cm' | 'sensor_height_cm' | 'distance_market_m' | 'distance_tps_m', label: string) => (
    <div className="field">
      <label htmlFor={`sp-${key}`}>{label}</label>
      <input id={`sp-${key}`} className="input" inputMode="decimal" value={draft[key]} onChange={set(key)} aria-invalid={!!errors[key]} />
      {errors[key] && <span className="t-caption" style={{ color: 'var(--critical)' }}>{errors[key]}</span>}
    </div>
  )
  const choiceField = (key: 'site_type' | 'density_class' | 'dominant_waste', label: string, options: Record<string, string>) => (
    <div className="field">
      <label htmlFor={`sp-${key}`}>{label}</label>
      <select id={`sp-${key}`} className="select" value={draft[key]} onChange={set(key)}>
        <option value="">— belum diisi —</option>
        {Object.entries(options).map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  )

  return (
    <form className="card stack" onSubmit={submit} aria-label="Karakteristik titik">
      <h2 className="t-h2">Karakteristik titik</h2>
      <p className="t-caption">Diisi dari observasi lapangan. Dipakai model prediksi risiko, dan jenis sampah dominan ditampilkan di portal warga sebagai bahan edukasi.</p>
      <div className="grid-2">
        {choiceField('site_type', 'Jenis lokasi', SITE_LABEL)}
        {choiceField('density_class', 'Kepadatan permukiman', DENSITY_LABEL)}
      </div>
      {draft.site_type === 'pasar' && (
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="t-caption">Hari pasar</legend>
          <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
            {WEEKDAYS.map((w) => (
              <label key={w.value} className="row" style={{ gap: 4 }}>
                <input type="checkbox" checked={draft.market_days.includes(w.value)} onChange={() => toggleDay(w.value)} /> {w.label}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {choiceField('dominant_waste', 'Sampah dominan', WASTE_LABEL)}
      <div className="grid-2">
        {numField('distance_market_m', 'Jarak ke pasar (m)')}
        {numField('distance_tps_m', 'Jarak ke TPS (m)')}
      </div>
      <div className="grid-2">
        {numField('channel_width_cm', 'Lebar saluran (cm)')}
        {numField('channel_depth_cm', 'Kedalaman saluran (cm)')}
      </div>
      {numField('sensor_height_cm', 'Tinggi dudukan sensor dari dasar (cm)')}
      <button type="submit" className="btn btn--navy btn--sm" disabled={busy || invalid || !Object.keys(patch).length}>
        {busy && <span className="spinner" />} Simpan karakteristik
      </button>
    </form>
  )
}

/** Kamera Lapis 2 (D21): hanya cuplikan terakhir dari kamera yang menghadap jeruji unit ini. Hasil
 * klasifikasinya tetap tersimpan dan ditempelkan ke kejadian sumbatan, tetapi tidak ditampilkan di kartu ini. */
function CameraPanel({ deviceId }: { deviceId: string }) {
  const cam = useApi<CameraSummary>(`/api/cv/camera/${deviceId}?limit=1`, { refreshMs: 30_000, realtimeKinds: ['cv'] })
  const photo = cam.data?.latest_media_url
  return (
    <section className="card stack" aria-label="Kamera Lapis 2">
      <div className="row row--between">
        <h2 className="t-h2">Kamera jeruji (Lapis 2)</h2>
        {cam.data?.latest_media_ts && <span className="t-caption">{fmtRelative(cam.data.latest_media_ts)}</span>}
      </div>
      {photo ? (
        <img src={mediaUrl(photo) ?? ''} alt="Cuplikan kamera jeruji"
          style={{ width: '100%', aspectRatio: '4 / 3', maxHeight: 360, objectFit: 'contain', borderRadius: 10, display: 'block', background: 'var(--chip)' }} />
      ) : (
        <p className="t-body-m row" style={{ gap: 8 }}>
          <Camera size={16} /> Belum ada foto dari kamera untuk unit ini.
        </p>
      )}
    </section>
  )
}

/** Bukti visual satu siklus: foto kamera jeruji terakhir sebelum rake bergerak dan foto pertama sesudahnya,
 * dengan muka air hulu/hilir dan Δh pada kedua saat itu. Foto di luar jendela 2 menit tidak dipasangkan. */
function CycleDocPanel({ device }: { device: Device }) {
  const cycles = useApi<CycleDoc[]>(`/api/cv/camera/${device.device_id}/cycles?limit=5`, { refreshMs: 15_000, realtimeKinds: ['cv', 'event'] })
  const [pick, setPick] = useState(0)
  const list = cycles.data ?? []
  const c = list[Math.min(pick, list.length - 1)]
  const simSensor = device.firmware_version?.includes('+sim') ?? false
  const usesSimCamera = c && [c.before.photo, c.after.photo].some((p) => p?.method === 'simulasi')
  const dhBefore = typeof c?.detail.delta_h_before === 'number' ? c.detail.delta_h_before : c?.before.levels?.delta_h_cm
  const dhAfter = typeof c?.detail.delta_h_after === 'number' ? c.detail.delta_h_after : c?.after.levels?.delta_h_cm
  const levelRows: [string, keyof NonNullable<CycleMoment['levels']>][] = [
    ['Muka air hulu', 'h_upstream_cm'],
    ['Muka air hilir', 'h_downstream_cm'],
    ['Selisih (Δh)', 'delta_h_cm'],
  ]

  return (
    <section className="card stack" aria-label="Dokumentasi siklus">
      <div className="row row--between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <h2 className="t-h2">Dokumentasi siklus pembersihan</h2>
        {c && (
          <span className={`badge badge--${c.outcome === 'cycle_complete' ? 'normal' : 'kritis'}`}>
            {c.outcome === 'cycle_complete' ? 'Siklus terverifikasi' : 'Siklus gagal'}
          </span>
        )}
      </div>
      {!c ? (
        <p className="t-body-m row" style={{ gap: 8 }}>
          <Camera size={16} /> Belum ada siklus pembersihan dalam 30 hari terakhir.
        </p>
      ) : (
        <>
          <p className="t-caption">
            {fmtDateTime(c.start_ts ?? c.end_ts)} · {c.reason ? (CYCLE_REASON_LABEL[c.reason] ?? c.reason) : 'siklus'}
            {dhBefore != null && dhAfter != null && ` · Δh ${fmtNum(dhBefore, 2)} → ${fmtNum(dhAfter, 2)} cm`}
            {typeof c.detail.fill_delta_pct === 'number' && ` · isi kontainer +${fmtPct(c.detail.fill_delta_pct)}`}
          </p>
          <div className="grid-2">
            <CyclePhoto label="Sebelum siklus" moment={c.before} anchor={c.start_ts ?? c.end_ts} side="before" />
            <CyclePhoto label="Sesudah siklus" moment={c.after} anchor={c.end_ts} side="after" />
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th />
                  <th>Sebelum ({fmtClock(c.before.levels?.ts)})</th>
                  <th>Sesudah ({fmtClock(c.after.levels?.ts)})</th>
                </tr>
              </thead>
              <tbody>
                {levelRows.map(([label, key]) => (
                  <tr key={key}>
                    <td>{label}</td>
                    <td className="mono">{fmtCm(c.before.levels?.[key] as number | null | undefined, 2)}</td>
                    <td className="mono">{fmtCm(c.after.levels?.[key] as number | null | undefined, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(simSensor || usesSimCamera) && (
            <p className="t-caption">
              {simSensor && 'Muka air dari sensor simulasi pada firmware (berlabel simulasi), bukan pengukuran. '}
              {usesSimCamera && 'Foto berasal dari kamera simulasi (ilustrasi), bukan kamera sungguhan.'}
            </p>
          )}
          {list.length > 1 && (
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Pilih siklus">
              {list.map((x, i) => (
                <button key={x.end_ts} type="button" className={`btn btn--sm ${i === pick ? 'btn--navy' : 'btn--ghost'}`} onClick={() => setPick(i)}>
                  {fmtClock(x.start_ts ?? x.end_ts)}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function CyclePhoto({ label, moment, anchor, side }: { label: string; moment: CycleMoment; anchor: string; side: 'before' | 'after' }) {
  const p = moment.photo
  const gap = p ? Math.round(Math.abs(new Date(p.ts).getTime() - new Date(anchor).getTime()) / 1000) : null
  return (
    <figure style={{ margin: 0 }} className="stack">
      {p ? (
        <a href={mediaUrl(p.media_url) ?? '#'} target="_blank" rel="noreferrer">
          <img src={mediaUrl(p.media_url) ?? ''} alt={`Foto kamera jeruji ${label.toLowerCase()}`}
            style={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'contain', borderRadius: 10, display: 'block', background: 'var(--chip)' }} />
        </a>
      ) : (
        <div className="t-caption" style={{ aspectRatio: '4 / 3', borderRadius: 10, background: 'var(--chip)', display: 'grid', placeItems: 'center', padding: 12, textAlign: 'center' }}>
          Tidak ada foto kamera dalam 2 menit {side === 'before' ? 'sebelum siklus mulai' : 'sesudah siklus selesai'}.
        </div>
      )}
      <figcaption className="t-caption">
        <strong>{label}</strong>
        {p && ` · ${fmtClock(p.ts)} (${fmtNum(gap)} dtk ${side === 'before' ? 'sebelum rake bergerak' : 'sesudah rake kembali'})`}
      </figcaption>
    </figure>
  )
}

function MediaPanel({ deviceId, canUpload }: { deviceId: string; canUpload: boolean }) {
  const toast = useToast()
  const media = useApi<{ id: string; url: string; kind: string; caption: string | null; created_at: string }[]>(`/api/devices/${deviceId}/media`, {
    realtimeKinds: ['media', 'cv'],
  })
  const [cv, setCv] = useState<CvResult | null>(null)
  const [busy, setBusy] = useState<'upload' | 'cv' | null>(null)

  const upload = useCallback(
    async (file: File, mode: 'upload' | 'cv') => {
      setBusy(mode)
      const form = new FormData()
      form.append('file', file)
      try {
        if (mode === 'upload') {
          await api(`/api/devices/${deviceId}/media`, { method: 'POST', form })
          toast('Foto dokumentasi tersimpan.', 'success')
        } else {
          form.append('device_id', deviceId)
          setCv(await api<CvResult>('/api/cv/analyze', { method: 'POST', form }))
        }
        media.refetch()
      } catch (err) {
        toast(err instanceof ApiError ? err.message : 'Unggah gagal.', 'critical')
      } finally {
        setBusy(null)
      }
    },
    [deviceId, toast, media],
  )

  return (
    <section className="card stack" aria-label="Dokumentasi visual">
      <div className="row row--between">
        <h2 className="t-h2">Dokumentasi visual</h2>
        {canUpload && (
          <div className="row">
            <label className="btn btn--ghost btn--sm">
              <Upload size={15} /> {busy === 'upload' ? 'Mengunggah…' : 'Foto'}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], 'upload')} />
            </label>
            <label className="btn btn--primary btn--sm" title="Deteksi sampah dan rasio tutupan rake (layanan CV)">
              <ScanSearch size={15} /> {busy === 'cv' ? 'Menganalisis…' : 'Analisis CV'}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], 'cv')} />
            </label>
          </div>
        )}
      </div>
      {cv && <CvResultView result={cv} />}
      {!media.data?.length ? (
        <p className="t-body-m row" style={{ gap: 8 }}>
          <Camera size={16} /> Belum ada foto untuk titik ini.
        </p>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8 }}>
          {media.data.slice(0, 9).map((m) => (
            <a key={m.id} href={mediaUrl(m.url) ?? '#'} target="_blank" rel="noreferrer" title={`${m.caption ?? m.kind} · ${fmtDateTime(m.created_at)}`}>
              <img src={mediaUrl(m.url) ?? ''} alt={m.caption ?? 'Dokumentasi titik'} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 10 }} loading="lazy" />
            </a>
          ))}
        </div>
      )}
    </section>
  )
}

function CvResultView({ result }: { result: CvResult }) {
  const [w, h] = result.image_size
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div style={{ position: 'relative' }}>
        <img src={mediaUrl(result.media_url) ?? ''} alt="Citra yang dianalisis" style={{ width: '100%', borderRadius: 10, display: 'block' }} />
        <svg viewBox={`0 0 ${w} ${h}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} aria-hidden="true">
          {result.detections.map((d, i) => (
            <rect key={i} x={d.bbox[0]} y={d.bbox[1]} width={d.bbox[2] - d.bbox[0]} height={d.bbox[3] - d.bbox[1]}
              fill="rgba(0,180,216,.18)" stroke="#00b4d8" strokeWidth={Math.max(2, w / 300)} />
          ))}
        </svg>
      </div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <span className={`badge badge--${result.blockage_level === 'berat' ? 'kritis' : result.blockage_level === 'sedang' ? 'waspada' : 'normal'}`}>
          Tingkat: {result.blockage_level}
        </span>
        <span className="badge badge--info">Tutupan {fmtPct(result.coverage_ratio * 100)}</span>
        <span className="badge badge--info">{result.detection_count} objek</span>
        {result.needs_audit && <span className="badge badge--waspada">Perlu audit</span>}
      </div>
      <p className="t-caption">
        {result.model.name} · {fmtNum(result.inference_ms)} ms. {result.catatan}
        {result.audit_reasons.length ? ` Audit: ${result.audit_reasons.join('; ')}.` : ''}
      </p>
    </div>
  )
}
