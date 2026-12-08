import { AlertTriangle, Droplet, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useApi } from '../api/useApi'
import type { Frequency, RiskOverview, Summary } from '../api/types'
import { FrequencyChart } from '../components/Charts'
import { CachedBanner, ErrorState, LoadingBlock } from '../components/Feedback'
import { fmtNum } from '../lib/format'
import { RISK_LABEL } from '../lib/labels'

export function EvaluationPage() {
  const [period, setPeriod] = useState<'mingguan' | 'bulanan'>('mingguan')
  const freq = useApi<Frequency>(`/api/analytics/blockage-frequency?period=${period}`, { offline: true, realtimeKinds: ['event'] })
  const risk = useApi<RiskOverview>('/api/risk', { refreshMs: 5 * 60_000, offline: true })
  const summary = useApi<Summary>('/api/summary', { refreshMs: 30_000, offline: true })
  const top = risk.data?.sectors[0]
  const topDevice = risk.data?.devices[0]

  return (
    <>
      <div className="row row--between" style={{ alignItems: 'flex-start' }}>
        <h1 className="t-h1" style={{ maxWidth: 170 }}>
          Evaluasi &amp; Prediksi
        </h1>
        <div className="segmented" role="group" aria-label="Rentang waktu">
          <button type="button" aria-pressed={period === 'mingguan'} onClick={() => setPeriod('mingguan')}>
            Mingguan
          </button>
          <button type="button" aria-pressed={period === 'bulanan'} onClick={() => setPeriod('bulanan')}>
            Bulanan
          </button>
        </div>
      </div>
      {freq.fromCache && <CachedBanner updatedAt={freq.updatedAt} />}

      <section className="card" aria-label="Frekuensi sumbatan">
        <div className="card__head">
          <h2 className="t-caption" style={{ fontWeight: 600, color: 'var(--navy)' }}>
            Frekuensi Sumbatan
          </h2>
          <span className="t-caption">{freq.data ? `${freq.data.total} kejadian` : ''}</span>
        </div>
        {freq.loading && !freq.data ? (
          <LoadingBlock rows={1} />
        ) : freq.error && !freq.data ? (
          <ErrorState message={freq.error} onRetry={freq.refetch} />
        ) : (
          <FrequencyChart points={freq.data?.points ?? []} />
        )}
      </section>

      <section className="card card--accent-primary" aria-label="Prediksi risiko">
        <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
          <span className="pt-stat__icon" style={{ marginBottom: 0, borderRadius: '50%', background: 'var(--primary-10)' }}>
            <Sparkles size={18} />
          </span>
          <div className="stack" style={{ gap: 6 }}>
            <h2 className="t-body-l" style={{ fontWeight: 700 }}>
              Prediksi Risiko
            </h2>
            {risk.loading && !risk.data ? (
              <p className="t-body-m">Menghitung skor risiko…</p>
            ) : risk.error && !risk.data ? (
              <p className="t-body-m">{risk.error}</p>
            ) : top && topDevice ? (
              <>
                <p className="t-body-m">
                  Risiko sumbatan{' '}
                  <strong style={{ color: top.max_score >= 60 ? 'var(--critical)' : 'var(--navy)' }}>{top.max_score}%</strong> pada sektor{' '}
                  {top.sector} ({RISK_LABEL[top.level].toLowerCase()}). {topDevice.recommendation}
                </p>
                <p className="t-caption">{topDevice.explanation}</p>
                <p className="t-caption">
                  Skor berbasis aturan (fase piloting) — bukan model pembelajaran mesin.
                  {topDevice.weather_source ? ' Data hujan: BMKG.' : ' Prakiraan BMKG belum tersedia.'}
                </p>
              </>
            ) : (
              <p className="t-body-m">Belum ada titik aktif untuk dihitung.</p>
            )}
          </div>
        </div>
      </section>

      <section className="grid-2" aria-label="Ringkasan">
        <div className="card pt-stat">
          <Droplet size={18} color="#415c76" />
          <span className="pt-stat__value t-num">
            {summary.data?.avg_water_level_pct != null ? fmtNum(summary.data.avg_water_level_pct) : '—'}
            <span style={{ fontSize: 14, fontWeight: 700 }}>%</span>
          </span>
          <span className="t-caption" style={{ fontWeight: 600, color: 'var(--navy)' }}>
            Volume Air Rata-rata
          </span>
          <span className="t-caption">tinggi muka air hulu ÷ kedalaman saluran</span>
        </div>
        <div className="card pt-stat">
          <AlertTriangle size={18} color="#f4a261" />
          <span className="pt-stat__value t-num">{summary.data ? fmtNum(summary.data.alerts_7d) : '—'}</span>
          <span className="t-caption" style={{ fontWeight: 600, color: 'var(--navy)' }}>
            Total Peringatan
          </span>
          <span className="t-caption">7 hari terakhir</span>
        </div>
      </section>
    </>
  )
}
