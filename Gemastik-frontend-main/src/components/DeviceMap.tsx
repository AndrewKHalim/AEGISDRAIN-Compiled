import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useMemo } from 'react'
import { CircleMarker, MapContainer, Marker, TileLayer, Tooltip, useMap } from 'react-leaflet'
import type { DeviceStatus } from '../api/types'
import { STATUS_LABEL } from '../lib/labels'

export interface MapPoint {
  id: string
  lat: number
  lon: number
  status: DeviceStatus
  title: string
  subtitle?: string
}

export interface MapReport {
  id: string | number
  lat: number
  lon: number
  label: string
}

// Ikon di dalam pin mengikuti Figma: tetes air (normal), segitiga (waspada), tanda seru (kritis).
const GLYPH: Record<DeviceStatus, string> = {
  normal: '<path d="M12 3s6 6.4 6 10.5A6 6 0 0 1 6 13.5C6 9.4 12 3 12 3z" fill="currentColor"/>',
  waspada: '<path d="M12 4 21 20H3z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M12 10v4M12 17v.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  kritis: '<path d="M12 5v9M12 18v.5" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>',
  luring: '<path d="M4 4l16 16M8.5 12.5a5 5 0 0 1 7 0M5 9a10 10 0 0 1 3-2M19 9a10 10 0 0 0-5-2.6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/>',
}

const KNOWN: DeviceStatus[] = ['normal', 'waspada', 'kritis', 'luring']

function pinIcon(raw: DeviceStatus, selected: boolean): L.DivIcon {
  // Nilai disisipkan ke HTML ikon — batasi ke status yang dikenal.
  const status: DeviceStatus = KNOWN.includes(raw) ? raw : 'luring'
  const size = selected ? 42 : 34
  return L.divIcon({
    className: '',
    html: `<div class="pin pin--${status}" style="width:${size}px;height:${size}px"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">${GLYPH[status]}</svg></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  })
}

function FitBounds({ points }: { points: { lat: number; lon: number }[] }) {
  const map = useMap()
  const key = points.map((p) => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`).join('|')
  useEffect(() => {
    if (!points.length) return
    const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lon] as [number, number]))
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map])
  return null
}

interface Props {
  points: MapPoint[]
  reports?: MapReport[]
  me?: { lat: number; lon: number } | null
  selectedId?: string | null
  onSelect?: (id: string) => void
  height?: number | string
  className?: string
}

export function DeviceMap({ points, reports = [], me, selectedId, onSelect, height = 420, className }: Props) {
  const center = useMemo<[number, number]>(
    () => (points[0] ? [points[0].lat, points[0].lon] : [-6.2297, 106.8659]),
    [points],
  )
  return (
    <div style={{ height }} className={className}>
      <MapContainer center={center} zoom={13} className="map" scrollWheelZoom style={{ height: '100%' }}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitBounds points={[...points, ...(me ? [me] : [])]} />
        {points.map((p) => (
          <Marker
            key={p.id}
            position={[p.lat, p.lon]}
            icon={pinIcon(p.status, p.id === selectedId)}
            eventHandlers={onSelect ? { click: () => onSelect(p.id) } : undefined}
            keyboard
            title={`${p.title} — ${STATUS_LABEL[p.status]}`}
          >
            <Tooltip direction="top" offset={[0, -16]}>
              <strong>{p.title}</strong>
              <br />
              {STATUS_LABEL[p.status]}
              {p.subtitle ? ` · ${p.subtitle}` : ''}
            </Tooltip>
          </Marker>
        ))}
        {reports.map((r) => (
          <CircleMarker
            key={`r-${r.id}`}
            center={[r.lat, r.lon]}
            radius={8}
            pathOptions={{ color: '#fff', weight: 2, fillColor: '#677c91', fillOpacity: 0.9 }}
          >
            <Tooltip>{r.label}</Tooltip>
          </CircleMarker>
        ))}
        {me && (
          <CircleMarker center={[me.lat, me.lon]} radius={8} pathOptions={{ color: '#fff', weight: 3, fillColor: '#00b4d8', fillOpacity: 1 }}>
            <Tooltip>Lokasi Anda</Tooltip>
          </CircleMarker>
        )}
      </MapContainer>
    </div>
  )
}
