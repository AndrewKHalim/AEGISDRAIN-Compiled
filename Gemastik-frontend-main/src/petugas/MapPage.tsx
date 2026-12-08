import { AlertTriangle, MapPin, Search, SlidersHorizontal } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useApi } from '../api/useApi'
import type { Device, DeviceStatus, Task } from '../api/types'
import { DeviceMap } from '../components/DeviceMap'
import { fmtDistance } from '../lib/format'
import { haversineM, navigationUrl, sortByUrgencyThenDistance } from '../lib/geo'
import { STATUS_LABEL, TASK_PRIORITY_LABEL } from '../lib/labels'

type Pos = { lat: number; lon: number }

function useMyPosition(): { pos: Pos | null; denied: boolean } {
  const [pos, setPos] = useState<Pos | null>(null)
  const [denied, setDenied] = useState(() => !('geolocation' in navigator))
  useEffect(() => {
    if (!('geolocation' in navigator)) return
    const id = navigator.geolocation.watchPosition(
      (p) => setPos({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => setDenied(true),
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 15_000 },
    )
    return () => navigator.geolocation.clearWatch(id)
  }, [])
  return { pos, denied }
}

const ALL: DeviceStatus[] = ['kritis', 'waspada', 'normal', 'luring']

export function MapPage() {
  const devices = useApi<Device[]>('/api/devices', { refreshMs: 15_000, offline: true, realtimeKinds: ['event'] })
  const tasks = useApi<Task[]>('/api/tasks', { offline: true, realtimeKinds: ['task'] })
  const { pos, denied } = useMyPosition()
  const [q, setQ] = useState('')
  const [showFilter, setShowFilter] = useState(false)
  const [statuses, setStatuses] = useState<DeviceStatus[]>(ALL)
  const [selected, setSelected] = useState<string | null>(null)

  const located = useMemo(() => (devices.data ?? []).filter((d) => d.latitude != null && d.longitude != null), [devices.data])
  const visible = located.filter(
    (d) =>
      statuses.includes(d.status) &&
      (!q || `${d.name} ${d.location_label ?? ''} ${d.kelurahan ?? ''}`.toLowerCase().includes(q.toLowerCase())),
  )

  // Titik acuan jarak: lokasi petugas, atau pusat titik-titik bila izin lokasi ditolak.
  const origin = useMemo<Pos | null>(
    () =>
      pos ??
      (located.length
        ? { lat: located.reduce((s, d) => s + d.latitude!, 0) / located.length, lon: located.reduce((s, d) => s + d.longitude!, 0) / located.length }
        : null),
    [pos, located],
  )

  const routes = useMemo(() => {
    const byDevice = new Map<string, Task>()
    for (const t of tasks.data ?? []) if (t.device_id && !byDevice.has(t.device_id)) byDevice.set(t.device_id, t)
    const items = located
      .filter((d) => byDevice.has(d.device_id) || d.status === 'kritis' || d.status === 'waspada')
      .map((d) => {
        const task = byDevice.get(d.device_id)
        return {
          device: d,
          task,
          urgency: task?.priority ?? d.status,
          distance: origin ? haversineM(origin, { lat: d.latitude!, lon: d.longitude! }) : null,
        }
      })
    return sortByUrgencyThenDistance(items)
  }, [located, tasks.data, origin])

  return (
    <div className="pt-map">
      <div className="pt-map__search">
        <Search size={18} color="#677c91" aria-hidden="true" />
        <label htmlFor="cari" className="sr-only">
          Cari infrastruktur atau lokasi
        </label>
        <input id="cari" placeholder="Cari infrastruktur atau lokasi…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" className="btn btn--ghost btn--sm" aria-label="Filter status" aria-expanded={showFilter} onClick={() => setShowFilter((v) => !v)}>
          <SlidersHorizontal size={18} />
        </button>
      </div>
      {showFilter && (
        <div className="pt-map__filters card" style={{ padding: 10 }}>
          <div className="chips" role="group" aria-label="Tampilkan status">
            {ALL.map((s) => (
              <button key={s} type="button" className="chip" aria-pressed={statuses.includes(s)}
                onClick={() => setStatuses((xs) => (xs.includes(s) ? xs.filter((x) => x !== s) : [...xs, s]))}>
                {STATUS_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
      )}

      <DeviceMap
        height="100%"
        points={visible.map((d) => ({ id: d.device_id, lat: d.latitude!, lon: d.longitude!, status: d.status, title: d.name, subtitle: d.kelurahan ?? undefined }))}
        me={pos}
        selectedId={selected}
        onSelect={setSelected}
      />

      <section className="pt-sheet" aria-label="Rute pengambilan terdekat">
        <div className="pt-sheet__grip" aria-hidden="true" />
        <h2 className="t-h2">Rute Pengambilan Terdekat</h2>
        <p className="t-body-m" style={{ marginBottom: 10 }}>
          {routes.length
            ? `${routes.length} titik infrastruktur memerlukan tindakan segera.`
            : devices.loading
              ? 'Memuat titik…'
              : 'Tidak ada titik yang memerlukan tindakan.'}
        </p>
        {denied && routes.length > 0 && (
          <p className="t-caption" style={{ marginBottom: 8 }}>
            Izin lokasi tidak aktif — jarak dihitung dari pusat wilayah, bukan posisi Anda.
          </p>
        )}
        <div className="stack" style={{ gap: 8 }}>
          {routes.slice(0, 6).map(({ device, task, urgency, distance }, i) => (
            <div key={device.device_id} className={`pt-route${urgency === 'kritis' ? ' pt-route--kritis' : ''}`}
              onMouseEnter={() => setSelected(device.device_id)}>
              <span className={`pt-route__icon pt-route__icon--${urgency === 'kritis' ? 'kritis' : 'waspada'}`}>
                {urgency === 'kritis' ? <strong style={{ fontSize: 20 }}>!</strong> : <AlertTriangle size={20} />}
              </span>
              <div style={{ minWidth: 0 }}>
                <p style={{ fontWeight: 700, fontSize: 14 }}>{device.name}</p>
                <p className="t-caption row" style={{ gap: 4 }}>
                  <MapPin size={12} /> {fmtDistance(distance)} • {task ? TASK_PRIORITY_LABEL[task.priority] : STATUS_LABEL[device.status]}
                </p>
              </div>
              <a className={`btn btn--sm ${i === 0 ? 'btn--teal' : 'btn--outline'}`} href={navigationUrl(device.latitude!, device.longitude!)}
                target="_blank" rel="noreferrer">
                Navigasi
              </a>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
