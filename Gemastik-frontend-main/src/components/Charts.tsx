import { Area, AreaChart, Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { FrequencyPoint, TelemetryPoint, WasteDay } from '../api/types'
import { fmtDate, fmtNum, fmtTime } from '../lib/format'

const AXIS = { fontSize: 11, fill: '#677c91' }

/** Frekuensi sumbatan — kurva halus cyan dengan isian gradien (Figma "Evaluasi & Prediksi"). */
export function FrequencyChart({ points, height = 200 }: { points: FrequencyPoint[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={points} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
        <defs>
          <linearGradient id="freqFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#00b4d8" stopOpacity={0.28} />
            <stop offset="100%" stopColor="#00b4d8" stopOpacity={0.04} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="#eef1f4" />
        <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} interval="preserveStartEnd" />
        <YAxis allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} width={44} />
        <Tooltip
          formatter={(v) => [`${fmtNum(Number(v))} kejadian`, 'Sumbatan']}
          labelFormatter={(_, p) => (p?.[0]?.payload?.day ? fmtDate(p[0].payload.day) : '')}
        />
        <Area type="monotone" dataKey="count" stroke="#2ac1df" strokeWidth={3} fill="url(#freqFill)" />
      </AreaChart>
    </ResponsiveContainer>
  )
}

/** Muka air hulu/hilir dan Δh dengan garis ambang. */
export function WaterChart({
  points,
  threshold,
  critical,
  height = 240,
}: {
  points: TelemetryPoint[]
  threshold: number
  critical: number
  height?: number
}) {
  const data = points.map((p) => ({ ...p, t: new Date(p.ts).getTime() }))
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#eef1f4" />
        <XAxis
          dataKey="t"
          type="number"
          domain={['dataMin', 'dataMax']}
          tickFormatter={(t) => fmtTime(new Date(t).toISOString())}
          tick={AXIS}
          axisLine={false}
          tickLine={false}
        />
        <YAxis tick={AXIS} axisLine={false} tickLine={false} unit=" cm" width={56} />
        <Tooltip
          labelFormatter={(t) => fmtTime(new Date(Number(t)).toISOString())}
          formatter={(v, name) => [`${fmtNum(Number(v), 1)} cm`, String(name)]}
        />
        <ReferenceLine y={threshold} stroke="#f4a261" strokeDasharray="5 4" label={{ value: 'Ambang', fontSize: 10, fill: '#b85f17', position: 'insideTopLeft' }} />
        <ReferenceLine y={critical} stroke="#dc3545" strokeDasharray="5 4" label={{ value: 'Kritis', fontSize: 10, fill: '#dc3545', position: 'insideTopLeft' }} />
        <Line type="monotone" dataKey="delta_h_cm" name="Δh (hulu − hilir)" stroke="#1b3b5a" strokeWidth={2.4} dot={false} isAnimationActive={false} />
        <Line type="monotone" dataKey="h_upstream_cm" name="Muka air hulu" stroke="#00b4d8" strokeWidth={1.6} dot={false} isAnimationActive={false} />
        <Line type="monotone" dataKey="h_downstream_cm" name="Muka air hilir" stroke="#8d9dad" strokeWidth={1.6} dot={false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  )
}

export interface HistoryDay {
  day: string
  blockages: number
  avg_delta_h: number | null
  max_water_cm: number | null
}

/** Riwayat publik per titik: kejadian sumbatan (batang) dan muka air tertinggi (garis). */
export function HistoryChart({ days, height = 220 }: { days: HistoryDay[]; height?: number }) {
  const data = days.map((d) => ({ ...d, label: fmtDate(d.day).replace(/ \d{4}$/, '') }))
  // Dengan sedikit titik data, garis tidak terlihat — tampilkan penanda titik.
  const sparse = days.filter((d) => d.max_water_cm != null).length <= 3
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 8, right: 4, left: -20, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#eef1f4" />
        <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} interval="preserveStartEnd" />
        <YAxis yAxisId="n" allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} width={40} />
        <YAxis yAxisId="cm" orientation="right" tick={AXIS} axisLine={false} tickLine={false} unit=" cm" width={52} />
        <Tooltip
          formatter={(v, name) => (name === 'Sumbatan' ? [`${fmtNum(Number(v))} kejadian`, name] : [`${fmtNum(Number(v), 1)} cm`, name])}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar yAxisId="n" dataKey="blockages" name="Sumbatan" fill="#f4a261" radius={[4, 4, 0, 0]} />
        <Line yAxisId="cm" type="monotone" dataKey="max_water_cm" name="Muka air tertinggi" stroke="#00b4d8" strokeWidth={2} dot={sparse} connectNulls />
      </ComposedChart>
    </ResponsiveContainer>
  )
}

export function WasteChart({ days, height = 200 }: { days: WasteDay[]; height?: number }) {
  const data = days.map((d) => ({ ...d, label: fmtDate(d.day).replace(/ \d{4}$/, '') }))
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#eef1f4" />
        <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis tick={AXIS} axisLine={false} tickLine={false} width={40} allowDecimals />
        <Tooltip formatter={(v) => [`${fmtNum(Number(v), 2)} kontainer`, 'Sampah terangkat']} />
        <Bar dataKey="waste_containers" fill="#1b3b5a" radius={[6, 6, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}
