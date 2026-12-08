import L from 'leaflet'
import { Camera, CheckCircle2, ChevronDown, ChevronUp, LocateFixed, Search, Send } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { MapContainer, Marker, TileLayer, useMapEvents } from 'react-leaflet'
import { Link, NavLink, Outlet, useSearchParams } from 'react-router-dom'
import { api, ApiError } from '../api/client'
import { useApi } from '../api/useApi'
import type { PublicDevice, Verification } from '../api/types'
import { HistoryChart, type HistoryDay } from '../components/Charts'
import { DeviceMap } from '../components/DeviceMap'
import { DemoNotice, EmptyState, ErrorState, LoadingBlock } from '../components/Feedback'
import { Logo } from '../components/Logo'
import { StatusBadge } from '../components/StatusBadge'
import { fmtContainers, fmtDateTime, fmtNum, fmtRelative } from '../lib/format'
import { REPORT_CATEGORY_LABEL, REPORT_STATUS_LABEL, VERIFICATION_LABEL, WASTE_LABEL, WASTE_TIP } from '../lib/labels'

export function PublicLayout() {
  return (
    <div style={{ minHeight: '100dvh', background: 'var(--off-white)' }}>
      <header style={{ background: 'var(--primary-20)', padding: '14px 20px' }}>
        <div className="row row--between" style={{ maxWidth: 980, margin: '0 auto', flexWrap: 'wrap', gap: 12 }}>
          <Link to="/warga" style={{ textDecoration: 'none' }}>
            <Logo size={26} />
          </Link>
          <nav className="chips" aria-label="Menu warga">
            <NavLink to="/warga" end className="chip" style={{ textDecoration: 'none' }}>
              Kondisi saluran
            </NavLink>
            <NavLink to="/warga/lapor" className="chip" style={{ textDecoration: 'none' }}>
              Lapor
            </NavLink>
            <NavLink to="/warga/cek" className="chip" style={{ textDecoration: 'none' }}>
              Cek laporan
            </NavLink>
            <NavLink to="/masuk" className="chip" style={{ textDecoration: 'none' }}>
              Masuk petugas
            </NavLink>
          </nav>
        </div>
      </header>
      <main style={{ maxWidth: 980, margin: '0 auto', padding: '20px 16px 48px', display: 'grid', gap: 16 }}>
        <Outlet />
      </main>
    </div>
  )
}

export function PublicHomePage() {
  const devices = useApi<PublicDevice[]>('/api/public/devices', { refreshMs: 30_000 })
  const summary = useApi<{ units: number; units_online: number; cycles_30d: number; waste_30d_containers: number; reports_30d: number }>('/api/public/summary', { refreshMs: 60_000 })
  const s = summary.data
  return (
    <>
      <section className="stack" style={{ gap: 6 }}>
        <h1 className="t-large-title">Kondisi saluran di sekitar Anda</h1>
        <p className="t-body-m">
          Unit AEGIS Drain mengangkat sampah penyumbat saluran secara otomatis. Lihat kondisinya, lalu laporkan genangan atau sumbatan yang Anda temui.
        </p>
      </section>
      {devices.data?.some((d) => d.is_demo) && <DemoNotice />}
      <section className="dn-kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        <div className="card">
          <div className="t-caption">Unit aktif</div>
          <div className="t-h1">{s ? `${s.units_online}/${s.units}` : '—'}</div>
        </div>
        <div className="card">
          <div className="t-caption">Siklus pembersihan (30 hari)</div>
          <div className="t-h1">{s ? fmtNum(s.cycles_30d) : '—'}</div>
        </div>
        <div className="card">
          <div className="t-caption">Sampah tertahan (30 hari, setara isi kontainer)</div>
          <div className="t-h1">{s ? fmtContainers(s.waste_30d_containers) : '—'}</div>
        </div>
        <div className="card">
          <div className="t-caption">Laporan warga (30 hari)</div>
          <div className="t-h1">{s ? fmtNum(s.reports_30d) : '—'}</div>
        </div>
      </section>
      <section className="card">
        {devices.loading && !devices.data ? (
          <LoadingBlock rows={1} />
        ) : devices.error && !devices.data ? (
          <ErrorState message={devices.error} onRetry={devices.refetch} />
        ) : (
          <DeviceMap
            height={360}
            points={(devices.data ?? [])
              .filter((d) => d.latitude != null && d.longitude != null)
              .map((d) => ({ id: d.device_id, lat: d.latitude!, lon: d.longitude!, status: d.status, title: d.name, subtitle: d.status_label }))}
          />
        )}
      </section>
      <section className="stack" style={{ gap: 10 }}>
        {devices.data?.map((d) => (
          <PublicDeviceCard key={d.device_id} device={d} />
        ))}
      </section>
      <section className="card stack" style={{ gap: 8 }}>
        <h2 className="t-h2">Bantu saluran tetap lancar</h2>
        <ul className="t-body-m" style={{ margin: 0, paddingLeft: 18 }}>
          <li>Jangan membuang kantong plastik, kemasan, dan styrofoam ke saluran — jenis sampah ini paling sering menahan aliran.</li>
          <li>Saat hujan lebat, jauhi saluran dan inlet gorong-gorong yang airnya meluap.</li>
          <li>Laporkan genangan lewat menu Lapor. Laporan dicocokkan dengan sensor unit terdekat agar penanganan lebih cepat.</li>
        </ul>
      </section>
    </>
  )
}

function PublicDeviceCard({ device: d }: { device: PublicDevice }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row row--between" style={{ flexWrap: 'wrap' }}>
        <div>
          <strong>{d.name}</strong>
          <p className="t-caption">
            {d.location_label} · {d.kelurahan} · diperbarui {fmtRelative(d.last_seen)}
          </p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <StatusBadge status={d.status} />
          <span className="t-caption">{d.status_label}</span>
          <button type="button" className="btn btn--ghost btn--sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />} Riwayat 30 hari
          </button>
        </div>
      </div>
      {d.dominant_waste && WASTE_LABEL[d.dominant_waste] && (
        <p className="t-caption">
          <strong>Sampah dominan (observasi petugas): {WASTE_LABEL[d.dominant_waste]}.</strong> {WASTE_TIP[d.dominant_waste]}
        </p>
      )}
      {open && <DeviceHistory deviceId={d.device_id} />}
    </div>
  )
}

function DeviceHistory({ deviceId }: { deviceId: string }) {
  const history = useApi<{ device_id: string; days: HistoryDay[] }>(`/api/public/devices/${deviceId}/history`)
  if (history.loading && !history.data) return <LoadingBlock rows={1} />
  if (history.error && !history.data) return <ErrorState message={history.error} onRetry={history.refetch} />
  const days = history.data?.days ?? []
  const total = days.reduce((s, d) => s + d.blockages, 0)
  const withBlockage = days.filter((d) => d.blockages > 0).length
  const maxWater = Math.max(0, ...days.map((d) => d.max_water_cm ?? 0))
  return (
    <div className="stack" style={{ gap: 8 }}>
      <p className="t-body-m">
        {total
          ? `${total} kejadian sumbatan dalam 30 hari terakhir, terjadi pada ${withBlockage} hari. Muka air tertinggi tercatat ${fmtNum(maxWater, 1)} cm.`
          : 'Tidak ada kejadian sumbatan dalam 30 hari terakhir.'}
      </p>
      <HistoryChart days={days} />
      <p className="t-caption">Sumbatan ditangani otomatis oleh unit; angka ini menunjukkan seberapa sering saluran ini tertahan sampah.</p>
    </div>
  )
}

const pickIcon = L.divIcon({ className: '', html: '<div class="pin pin--kritis" style="width:28px;height:28px"></div>', iconSize: [28, 28], iconAnchor: [14, 14] })

function ClickHandler({ onChange }: { onChange: (v: { lat: number; lon: number }) => void }) {
  useMapEvents({ click: (e) => onChange({ lat: e.latlng.lat, lon: e.latlng.lng }) })
  return null
}

function LocationPicker({ value, onChange }: { value: { lat: number; lon: number } | null; onChange: (v: { lat: number; lon: number }) => void }) {
  return (
    <div style={{ height: 240 }}>
      <MapContainer center={value ? [value.lat, value.lon] : [-6.2297, 106.8659]} zoom={14} className="map" style={{ height: '100%' }}>
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <ClickHandler onChange={onChange} />
        {value && <Marker position={[value.lat, value.lon]} icon={pickIcon} />}
      </MapContainer>
    </div>
  )
}

interface SubmitResult {
  tracking_code: string
  verification: Verification
  verification_note: string
  status: string
}

export function ReportFormPage() {
  const [category, setCategory] = useState<'genangan' | 'sumbatan' | 'sampah' | 'lainnya'>('genangan')
  const [description, setDescription] = useState('')
  const [address, setAddress] = useState('')
  const [loc, setLoc] = useState<{ lat: number; lon: number } | null>(null)
  const [photo, setPhoto] = useState<File | null>(null)
  const [anonymous, setAnonymous] = useState(true)
  const [name, setName] = useState('')
  const [contact, setContact] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<SubmitResult | null>(null)
  const [locating, setLocating] = useState(false)

  const useMyLocation = () => {
    if (!('geolocation' in navigator)) return setError('Peramban tidak mendukung lokasi. Pilih titik di peta.')
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLoc({ lat: p.coords.latitude, lon: p.coords.longitude })
        setLocating(false)
      },
      () => {
        setError('Izin lokasi ditolak. Ketuk peta untuk menandai lokasi.')
        setLocating(false)
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    )
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!loc) return setError('Tandai lokasi kejadian di peta atau gunakan lokasi Anda.')
    if (description.trim().length < 5) return setError('Ceritakan kejadiannya minimal 5 karakter.')
    setBusy(true)
    setError(null)
    const form = new FormData()
    form.append('category', category)
    form.append('description', description.trim())
    form.append('latitude', String(loc.lat))
    form.append('longitude', String(loc.lon))
    if (address.trim()) form.append('address_hint', address.trim())
    if (!anonymous) {
      if (name.trim()) form.append('reporter_name', name.trim())
      if (contact.trim()) form.append('reporter_contact', contact.trim())
    }
    if (photo) form.append('photo', photo)
    try {
      setResult(await api<SubmitResult>('/api/public/reports', { method: 'POST', form, auth: false }))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (result) {
    return (
      <section className="card stack" style={{ textAlign: 'center', justifyItems: 'center' }}>
        <CheckCircle2 size={44} color="#2a9d8f" />
        <h1 className="t-h1">Laporan terkirim</h1>
        <p className="t-body-m">Simpan kode berikut untuk memantau tindak lanjut laporan Anda.</p>
        <p className="mono" style={{ fontSize: 28, fontWeight: 800, letterSpacing: '0.06em' }}>
          {result.tracking_code}
        </p>
        <span className={`badge badge--${result.verification === 'terkonfirmasi_sensor' ? 'kritis' : 'info'}`}>{VERIFICATION_LABEL[result.verification]}</span>
        <p className="t-body-m" style={{ maxWidth: 520 }}>
          {result.verification_note}
        </p>
        <Link to={`/warga/cek?kode=${result.tracking_code}`} className="btn btn--primary">
          Lihat status laporan
        </Link>
      </section>
    )
  }

  return (
    <form className="card stack" onSubmit={submit} aria-label="Formulir laporan warga">
      <div>
        <h1 className="t-h1">Laporkan genangan atau sumbatan</h1>
        <p className="t-body-m">Laporan Anda dicocokkan otomatis dengan sensor unit terdekat. Identitas pelapor tidak pernah ditampilkan ke publik.</p>
      </div>
      <div className="field">
        <span id="kat" style={{ fontSize: 13, fontWeight: 600 }}>
          Jenis kejadian
        </span>
        <div className="chips" role="group" aria-labelledby="kat">
          {(['genangan', 'sumbatan', 'sampah', 'lainnya'] as const).map((c) => (
            <button key={c} type="button" className="chip" aria-pressed={category === c} onClick={() => setCategory(c)}>
              {REPORT_CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <label htmlFor="desc">Ceritakan kejadiannya</label>
        <textarea id="desc" className="textarea" value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)}
          placeholder="mis. Air naik sampai mata kaki di depan gang sejak hujan sore ini" required />
      </div>
      <div className="field">
        <div className="row row--between">
          <span style={{ fontSize: 13, fontWeight: 600 }}>Lokasi kejadian</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={useMyLocation} disabled={locating}>
            <LocateFixed size={16} /> {locating ? 'Mencari…' : 'Gunakan lokasi saya'}
          </button>
        </div>
        <LocationPicker value={loc} onChange={setLoc} />
        <span className="hint">{loc ? `Titik terpilih: ${loc.lat.toFixed(5)}, ${loc.lon.toFixed(5)}` : 'Ketuk peta untuk menandai lokasi.'}</span>
      </div>
      <div className="field">
        <label htmlFor="addr">Patokan alamat (opsional)</label>
        <input id="addr" className="input" value={address} maxLength={200} onChange={(e) => setAddress(e.target.value)} placeholder="mis. Gang Mawar, dekat musala" />
      </div>
      <div className="field">
        <label htmlFor="photo">Foto (opsional, maks. 5 MB)</label>
        <label className="btn btn--ghost" style={{ width: 'fit-content' }}>
          <Camera size={16} /> {photo ? photo.name : 'Pilih foto'}
          <input id="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
        </label>
      </div>
      <label className="row" style={{ gap: 8 }}>
        <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} /> Kirim tanpa identitas
      </label>
      {!anonymous && (
        <div className="grid-2">
          <div className="field">
            <label htmlFor="nm">Nama</label>
            <input id="nm" className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="ct">Kontak (WA/telepon)</label>
            <input id="ct" className="input" value={contact} maxLength={100} onChange={(e) => setContact(e.target.value)} />
            <span className="hint">Hanya untuk tindak lanjut oleh dinas.</span>
          </div>
        </div>
      )}
      {error && (
        <div className="banner banner--error" role="alert">
          {error}
        </div>
      )}
      <button type="submit" className="btn btn--primary" disabled={busy}>
        {busy ? <span className="spinner" /> : <Send size={16} />} Kirim laporan
      </button>
    </form>
  )
}

interface PublicReport {
  tracking_code: string
  category: string
  status: keyof typeof REPORT_STATUS_LABEL
  status_note: string | null
  verification: Verification
  verification_note: string | null
  kelurahan: string | null
  created_at: string
  updated_at: string
}

export function CheckReportPage() {
  const [params, setParams] = useSearchParams()
  const [code, setCode] = useState(params.get('kode') ?? '')
  const [data, setData] = useState<PublicReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const lookup = async (c: string) => {
    if (!c.trim()) return
    setBusy(true)
    setError(null)
    try {
      setData(await api<PublicReport>(`/api/public/reports/${encodeURIComponent(c.trim().toUpperCase())}`, { auth: false }))
      setParams({ kode: c.trim().toUpperCase() }, { replace: true })
    } catch (err) {
      setData(null)
      setError(err instanceof ApiError ? err.message : (err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    const k = params.get('kode')
    if (k) void lookup(k)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <section className="card stack">
      <h1 className="t-h1">Cek status laporan</h1>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void lookup(code) }}>
        <label htmlFor="kode" className="sr-only">
          Kode laporan
        </label>
        <input id="kode" className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="LPR-XXXXXX" style={{ maxWidth: 260 }} />
        <button type="submit" className="btn btn--primary" disabled={busy}>
          <Search size={16} /> Cek
        </button>
      </form>
      {error && <ErrorState message={error} />}
      {!data && !error && <EmptyState title="Masukkan kode laporan">Kode diberikan saat laporan terkirim, contoh LPR-7K2Q9X.</EmptyState>}
      {data && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <strong className="mono">{data.tracking_code}</strong>
            <span className="badge badge--info">{REPORT_STATUS_LABEL[data.status]}</span>
            <span className="badge badge--luring">{VERIFICATION_LABEL[data.verification]}</span>
          </div>
          <p className="t-body-m">
            {REPORT_CATEGORY_LABEL[data.category] ?? data.category} · {data.kelurahan ?? 'wilayah belum diketahui'} · dikirim {fmtDateTime(data.created_at)}
          </p>
          {data.status_note && <p>{data.status_note}</p>}
          <p className="t-caption">{data.verification_note}</p>
          <p className="t-caption">Diperbarui {fmtRelative(data.updated_at)}</p>
        </div>
      )}
    </section>
  )
}
