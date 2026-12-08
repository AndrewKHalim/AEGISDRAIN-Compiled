import { Link } from 'react-router-dom'
import { useApi } from '../api/useApi'
import type { RiskOverview } from '../api/types'
import { ErrorState, LoadingBlock } from '../components/Feedback'
import { fmtDateTime, fmtNum } from '../lib/format'
import { RISK_BADGE, RISK_LABEL } from '../lib/labels'

const LEVEL_COLOR = { rendah: '#2a9d8f', sedang: '#00b4d8', tinggi: '#f4a261', sangat_tinggi: '#dc3545' }

export function RiskPage() {
  const risk = useApi<RiskOverview>('/api/risk', { refreshMs: 5 * 60_000 })
  return (
    <>
      <div className="dn-top">
        <div>
          <h1 className="t-h1">Skor risiko sumbatan</h1>
          <p className="t-body-m">Gabungan prakiraan hujan BMKG, jeda sejak pembersihan, riwayat kejadian, dan kondisi terkini tiap titik.</p>
        </div>
        {risk.data && <span className="t-caption">Dihitung {fmtDateTime(risk.data.computed_at)}</span>}
      </div>
      <div className="banner banner--info">
        {risk.data?.method ?? 'Skoring berbasis aturan (fase piloting).'} Bobot awal dapat ditinjau dinas dan akan dikalibrasi dengan data lapangan.
      </div>
      {risk.loading && !risk.data ? (
        <LoadingBlock rows={4} />
      ) : risk.error && !risk.data ? (
        <ErrorState message={risk.error} onRetry={risk.refetch} />
      ) : (
        <>
          <section className="dn-kpis" aria-label="Risiko per sektor">
            {risk.data?.sectors.map((s) => (
              <div key={s.sector} className="card dn-kpi">
                <span className="dn-kpi__label">Kecamatan {s.sector}</span>
                <span className="dn-kpi__value" style={{ color: LEVEL_COLOR[s.level] }}>
                  {s.max_score}%
                </span>
                <span className="t-caption">
                  {RISK_LABEL[s.level]} · tertinggi di {s.top_device} · {s.devices} titik
                </span>
              </div>
            ))}
          </section>
          <section className="stack">
            {risk.data?.devices.map((r) => (
              <article key={r.device_id} className="card stack" style={{ gap: 10 }}>
                <div className="row row--between" style={{ flexWrap: 'wrap' }}>
                  <Link to={`/dinas/perangkat/${r.device_id}`} className="t-h2" style={{ color: 'var(--navy)', textDecoration: 'none' }}>
                    {r.device_name}
                  </Link>
                  <span className={`badge badge--${RISK_BADGE[r.level]}`}>
                    {r.score}% · {RISK_LABEL[r.level]}
                  </span>
                </div>
                <div className="dn-bar" style={{ height: 10 }}>
                  <span style={{ width: `${r.score}%`, background: LEVEL_COLOR[r.level] }} />
                </div>
                <p className="t-body-m">{r.explanation}</p>
                <p style={{ fontWeight: 600 }}>{r.recommendation}</p>
                <details>
                  <summary className="t-caption" style={{ cursor: 'pointer' }}>
                    Rincian faktor
                  </summary>
                  <table className="table" style={{ marginTop: 8 }}>
                    <tbody>
                      {r.factors.map((f) => (
                        <tr key={f.key}>
                          <td>{f.phrase}</td>
                          <td className="mono" style={{ width: 90, textAlign: 'right' }}>
                            {fmtNum(f.points, 1)} / {f.max_points}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {r.missing.map((m) => (
                    <p key={m} className="t-caption">
                      {m}
                    </p>
                  ))}
                  {r.weather_source && (
                    <p className="t-caption">
                      {r.weather_source}
                      {r.weather_stale ? ' — data prakiraan tersimpan (belum diperbarui)' : ''}
                    </p>
                  )}
                </details>
              </article>
            ))}
          </section>
        </>
      )}
    </>
  )
}
