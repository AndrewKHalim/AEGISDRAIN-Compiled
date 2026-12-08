import { useState } from 'react'
import { api, ApiError, mediaUrl } from '../api/client'
import { useApi } from '../api/useApi'
import type { CitizenReport, ReportStatus, Verification } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { EmptyState, ErrorState, LoadingBlock } from '../components/Feedback'
import { useConfirm } from '../components/ConfirmDialog'
import { useToast } from '../components/Toasts'
import { fmtCm, fmtDateTime, fmtDistance } from '../lib/format'
import { REPORT_CATEGORY_LABEL, REPORT_STATUS_LABEL, VERIFICATION_LABEL } from '../lib/labels'

const VERIF_BADGE: Record<Verification, string> = {
  terkonfirmasi_sensor: 'kritis',
  belum_terkonfirmasi: 'waspada',
  tanpa_unit: 'luring',
}

export function ReportsPage() {
  const { user } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [verification, setVerification] = useState<'' | Verification>('')
  const reports = useApi<CitizenReport[]>(`/api/reports${verification ? `?verification=${verification}` : ''}`, {
    refreshMs: 30_000,
    realtimeKinds: ['report', 'task'],
  })

  const setStatus = async (r: CitizenReport, status: ReportStatus) => {
    let note: string | undefined
    if (status === 'ditolak') {
      const res = await confirm({
        title: `Tolak laporan ${r.tracking_code}?`,
        message: 'Alasan penolakan akan terlihat oleh pelapor saat memeriksa status laporan.',
        confirmLabel: 'Tolak laporan',
        tone: 'danger',
        input: { label: 'Alasan penolakan', placeholder: 'mis. Lokasi di luar wilayah layanan', required: true },
      })
      if (!res.ok) return
      note = res.value
    }
    try {
      await api(`/api/reports/${r.id}`, { method: 'PATCH', body: { status, status_note: note } })
      toast(`Status ${r.tracking_code} diperbarui.`, 'success')
      reports.refetch()
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Gagal memperbarui status.', 'critical')
    }
  }
  const isDinas = user?.role === 'admin' || user?.role === 'dinas'

  return (
    <>
      <div className="dn-top">
        <div>
          <h1 className="t-h1">Laporan warga</h1>
          <p className="t-body-m">Setiap laporan diperiksa silang dengan data sensor unit terdekat (radius 300 m).</p>
        </div>
        <div className="chips" role="group" aria-label="Filter verifikasi">
          {(['', 'terkonfirmasi_sensor', 'belum_terkonfirmasi', 'tanpa_unit'] as const).map((v) => (
            <button key={v || 'semua'} type="button" className="chip" aria-pressed={verification === v} onClick={() => setVerification(v)}>
              {v ? VERIFICATION_LABEL[v] : 'Semua'}
            </button>
          ))}
        </div>
      </div>
      {reports.loading && !reports.data ? (
        <LoadingBlock rows={4} />
      ) : reports.error && !reports.data ? (
        <ErrorState message={reports.error} onRetry={reports.refetch} />
      ) : !reports.data?.length ? (
        <div className="card">
          <EmptyState title="Belum ada laporan">Laporan dari portal warga akan muncul di sini.</EmptyState>
        </div>
      ) : (
        <div className="stack">
          {reports.data.map((r) => (
            <article key={r.id} className={`card ${r.priority === 'tinggi' ? 'card--accent-critical' : ''}`}>
              <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
                {r.photo_url && (
                  <a href={mediaUrl(r.photo_url) ?? '#'} target="_blank" rel="noreferrer">
                    <img src={mediaUrl(r.photo_url) ?? ''} alt="Foto laporan" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 10 }} />
                  </a>
                )}
                <div className="stack" style={{ gap: 6, flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <strong className="mono">{r.tracking_code}</strong>
                    <span className={`badge badge--${VERIF_BADGE[r.verification]}`}>{VERIFICATION_LABEL[r.verification]}</span>
                    <span className="badge badge--info">{REPORT_CATEGORY_LABEL[r.category]}</span>
                    <span className="t-caption">{fmtDateTime(r.created_at)}</span>
                  </div>
                  <p>{r.description}</p>
                  <p className="t-caption">{r.verification_note}</p>
                  <p className="t-caption">
                    {r.kelurahan ?? 'Wilayah tidak diketahui'}
                    {r.address_hint ? ` · ${r.address_hint}` : ''}
                    {r.nearest_device_name ? ` · unit terdekat ${r.nearest_device_name} (${fmtDistance(r.distance_m)}, Δh ${fmtCm(r.delta_h_at_report)})` : ''}
                  </p>
                  {isDinas && (r.reporter_name || r.reporter_contact) && (
                    <p className="t-caption">
                      Pelapor: {r.reporter_name ?? 'tanpa nama'} {r.reporter_contact ? `· ${r.reporter_contact}` : ''} (rahasia, tidak tampil di publik)
                    </p>
                  )}
                </div>
                <div className="stack" style={{ gap: 6, minWidth: 170 }}>
                  <span className="t-caption">Status: {REPORT_STATUS_LABEL[r.status]}</span>
                  {user?.role === 'rtrw' && r.status === 'diterima' && (
                    <button type="button" className="btn btn--outline btn--sm" onClick={() => setStatus(r, 'diteruskan')}>
                      Teruskan ke dinas
                    </button>
                  )}
                  {isDinas && r.status !== 'selesai' && r.status !== 'ditolak' && (
                    <>
                      {r.status !== 'ditindaklanjuti' && (
                        <button type="button" className="btn btn--primary btn--sm" onClick={() => setStatus(r, 'ditindaklanjuti')}>
                          Tindak lanjuti
                        </button>
                      )}
                      <button type="button" className="btn btn--navy btn--sm" onClick={() => setStatus(r, 'selesai')}>
                        Tandai selesai
                      </button>
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setStatus(r, 'ditolak')}>
                        Tolak
                      </button>
                    </>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  )
}
