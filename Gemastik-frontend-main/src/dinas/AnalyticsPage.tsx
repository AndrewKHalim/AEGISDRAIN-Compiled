import { Download } from 'lucide-react'
import { useState } from 'react'
import { ApiError, downloadFile } from '../api/client'
import { useApi } from '../api/useApi'
import type { Frequency, Overview, WasteDay } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { FrequencyChart, WasteChart } from '../components/Charts'
import { EmptyState, ErrorState, LoadingBlock } from '../components/Feedback'
import { DemoBadge } from '../components/StatusBadge'
import { useToast } from '../components/Toasts'
import { fmtCm, fmtContainers, fmtDuration, fmtNum } from '../lib/format'
import { Kpi } from './OverviewPage'

export function AnalyticsPage() {
  const { user } = useAuth()
  const toast = useToast()
  const [days, setDays] = useState(30)
  const overview = useApi<Overview>(`/api/analytics/overview?days=${days}`)
  const waste = useApi<WasteDay[]>(`/api/analytics/waste?days=${days}`)
  const freq = useApi<Frequency>(`/api/analytics/blockage-frequency?period=${days <= 7 ? 'mingguan' : 'bulanan'}`)
  const t = overview.data?.totals
  const canExport = user?.role === 'admin' || user?.role === 'dinas'

  const download = async (kind: 'ringkasan' | 'kejadian') => {
    try {
      await downloadFile(`/api/analytics/export.csv?kind=${kind}&days=${days}`, `aegis-${kind}-${days}hari.csv`)
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Unduhan gagal.', 'critical')
    }
  }

  return (
    <>
      <div className="dn-top">
        <div>
          <h1 className="t-h1">Analitik &amp; laporan</h1>
          <p className="t-body-m">Dasar penjadwalan berbasis data dan penyusunan anggaran pemeliharaan.</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <div className="segmented" role="group" aria-label="Rentang">
            {[7, 30, 90].map((d) => (
              <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>
                {d} hari
              </button>
            ))}
          </div>
          {canExport && (
            <>
              <button type="button" className="btn btn--outline btn--sm" onClick={() => download('ringkasan')}>
                <Download size={16} /> Ringkasan CSV
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => download('kejadian')}>
                <Download size={16} /> Kejadian CSV
              </button>
            </>
          )}
        </div>
      </div>

      <section className="dn-kpis">
        <Kpi icon={null} label="Kejadian sumbatan" value={t ? fmtNum(t.blockages) : '—'} />
        <Kpi icon={null} label="Siklus berhasil" value={t ? fmtNum(t.cycles_ok) : '—'} hint={t ? `${t.cycles_failed} gagal 3×` : undefined} />
        <Kpi icon={null} label="Bypass darurat" value={t ? fmtNum(t.bypass_count) : '—'} />
        <Kpi icon={null} label="Sampah terangkat" value={t ? fmtContainers(t.waste_containers) : '—'} hint={t ? `setara isi kontainer · ${t.pickups} pengambilan` : undefined} />
        <Kpi icon={null} label="Rata-rata pemulihan" value={t ? fmtDuration(t.avg_recovery_s) : '—'} hint="sumbatan terdeteksi → siklus terverifikasi" />
      </section>

      <div className="dn-grid">
        <section className="card">
          <h2 className="t-h2" style={{ marginBottom: 8 }}>
            Frekuensi sumbatan harian
          </h2>
          {freq.error ? <ErrorState message={freq.error} onRetry={freq.refetch} /> : <FrequencyChart points={freq.data?.points ?? []} height={240} />}
        </section>
        <section className="card">
          <h2 className="t-h2" style={{ marginBottom: 8 }}>
            Sampah terangkat per hari
          </h2>
          <p className="t-caption" style={{ marginBottom: 8 }}>
            Dalam satuan kontainer penuh, dari kenaikan isi kontainer tiap siklus (sensor jarak).
          </p>
          {waste.loading && !waste.data ? (
            <LoadingBlock rows={1} />
          ) : !waste.data?.length ? (
            <EmptyState title="Belum ada siklus pembersihan terverifikasi" />
          ) : (
            <WasteChart days={waste.data} height={240} />
          )}
        </section>
      </div>

      <section className="card card--flush">
        <div className="card__head" style={{ padding: '16px 18px 0' }}>
          <h2 className="t-h2">Rekap per titik ({days} hari)</h2>
        </div>
        {overview.loading && !overview.data ? (
          <div style={{ padding: 18 }}>
            <LoadingBlock />
          </div>
        ) : overview.error ? (
          <ErrorState message={overview.error} onRetry={overview.refetch} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Titik</th>
                  <th>Sumbatan</th>
                  <th>Siklus OK / gagal</th>
                  <th>Bypass</th>
                  <th>Kontainer penuh</th>
                  <th>Sampah (kontainer)</th>
                  <th>Pemulihan</th>
                  <th>Δh sebelum → sesudah</th>
                </tr>
              </thead>
              <tbody>
                {overview.data?.devices.map((d) => (
                  <tr key={d.device_id}>
                    <td>
                      <strong>{d.name}</strong> {d.is_demo && <DemoBadge />}
                      <div className="t-caption">{d.kelurahan ?? '—'}</div>
                    </td>
                    <td className="mono">{d.blockages}</td>
                    <td className="mono">
                      {d.cycles_ok} / {d.cycles_failed}
                    </td>
                    <td className="mono">{d.bypass_count}</td>
                    <td className="mono">{d.container_full_count}</td>
                    <td className="mono">{fmtNum(d.waste_containers, 2)}</td>
                    <td className="mono">{fmtDuration(d.avg_recovery_s)}</td>
                    <td className="mono">
                      {fmtCm(d.avg_delta_h_before)} → {fmtCm(d.avg_delta_h_after)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}
