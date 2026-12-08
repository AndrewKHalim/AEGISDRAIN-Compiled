// Tipe respons API backend (lihat docs/api.md).

export type Role = 'admin' | 'dinas' | 'petugas' | 'rtrw'

export interface User {
  id: number
  email: string
  full_name: string
  role: Role
  organization?: string | null
  shift?: string | null
  area_label?: string | null
  kelurahan?: string | null
}

export type DeviceStatus = 'normal' | 'waspada' | 'kritis' | 'luring'
export type ControlState = 'normal' | 'accumulating' | 'blocked' | 'cleaning' | 'recovering' | 'bypass'
export type RakeState = 'idle' | 'lifting' | 'lowering' | 'bypass' | 'fault'

export interface Device {
  device_id: string
  name: string
  location_label: string | null
  kelurahan: string | null
  kecamatan: string | null
  kota: string | null
  adm4_code: string | null
  site_type: string | null
  market_days: number[] | null
  latitude: number | null
  longitude: number | null
  channel_width_cm: number | null
  channel_depth_cm: number | null
  sensor_height_cm: number | null
  // Karakteristik titik dari observasi lapangan (fitur model prediksi, P Gbr 6.5.3.1)
  density_class: string | null
  distance_market_m: number | null
  distance_tps_m: number | null
  dominant_waste: string | null
  delta_h_threshold_cm: number
  delta_h_critical_cm: number
  container_capacity_l: number | null
  firmware_version: string | null
  is_active: boolean
  is_demo: boolean
  last_seen: string | null
  delta_h_cm: number | null
  h_upstream_cm: number | null
  h_downstream_cm: number | null
  container_fill_pct: number | null
  rake_state: RakeState | null
  control_state: ControlState | null
  battery_pct: number | null
  rssi_dbm: number | null
  temperature_c: number | null
  online: boolean
  critical: boolean
  blocked: boolean
  open_critical_tasks: number
  open_tasks: number
  status: DeviceStatus
}

export interface TelemetryPoint {
  ts: string
  h_upstream_cm: number | null
  h_downstream_cm: number | null
  delta_h_cm: number | null
  container_fill_pct: number | null
  rake_state: RakeState | null
  control_state: ControlState | null
  battery_pct: number | null
  buffered: boolean
}

export interface EventItem {
  ts: string
  device_id: string
  device_name: string
  location_label: string | null
  kelurahan: string | null
  event_type: string
  severity: 'info' | 'warning' | 'critical'
  delta_h_cm: number | null
  detail: Record<string, unknown> | null
  acknowledged_at: string | null
  acknowledged_by: string | null
}

export type TaskPriority = 'kritis' | 'penuh' | 'perhatian'
export type TaskStatus = 'open' | 'in_progress' | 'done' | 'cancelled'

export interface Task {
  id: number
  code: string
  device_id: string | null
  device_name: string | null
  location_label: string | null
  kelurahan: string | null
  latitude: number | null
  longitude: number | null
  task_type: string
  priority: TaskPriority
  status: TaskStatus
  title: string
  description: string | null
  delta_h_cm: number | null
  fill_pct: number | null
  photo_url: string | null
  assigned_to: number | null
  assigned_name: string | null
  created_at: string
  claimed_at: string | null
  completed_at: string | null
  completion_note: string | null
  escalation_level: number
  escalation_label: string
  age_minutes: number
  report_id: number | null
}

export interface Summary {
  total_devices: number
  online_devices: number
  open_alerts: number
  alerts_7d: number
  cycles_24h: number
  /** Sampah terangkat dalam satuan kontainer penuh (Σ kenaikan isi kontainer per siklus ÷ 100). */
  waste_today_containers: number
  waste_30d_containers: number
  pickups_today: number
  avg_delta_h_cm: number
  avg_water_level_pct: number | null
  open_tasks: number
  critical_tasks: number
}

export interface FrequencyPoint {
  day: string
  label: string
  count: number
}

export interface Frequency {
  period: 'mingguan' | 'bulanan'
  total: number
  points: FrequencyPoint[]
}

export interface RiskFactor {
  key: string
  points: number
  max_points: number
  phrase: string
}

export interface RiskResult {
  device_id: string
  device_name: string
  kelurahan: string | null
  kecamatan: string | null
  kota: string | null
  score: number
  level: 'rendah' | 'sedang' | 'tinggi' | 'sangat_tinggi'
  explanation: string
  recommendation: string
  factors: RiskFactor[]
  missing: string[]
  method: string
  weather_stale: boolean | null
  weather_source: string | null
  computed_at: string
}

export interface RiskSector {
  sector: string
  kota: string | null
  max_score: number
  level: RiskResult['level']
  devices: number
  top_device: string | null
}

export interface RiskOverview {
  method: string
  computed_at: string
  devices: RiskResult[]
  sectors: RiskSector[]
}

export interface WeatherSlot {
  utc: string
  local_datetime: string
  rain_mm: number
  temperature_c: number | null
  humidity_pct: number | null
  weather_desc: string | null
  icon_url: string | null
}

export interface Weather {
  device_id: string
  adm4_code: string
  lokasi: { desa?: string; kecamatan?: string; kotkab?: string }
  rain_next_6h_mm: number
  rain_next_24h_mm: number
  max_slot_rain_24h_mm: number
  current: WeatherSlot | null
  slots_24h: WeatherSlot[]
  fetched_at: string
  stale: boolean
  source: string
}

export interface OverviewDevice {
  device_id: string
  name: string
  kelurahan: string | null
  kecamatan: string | null
  is_demo: boolean
  blockages: number
  cycles_ok: number
  cycles_failed: number
  bypass_count: number
  container_full_count: number
  waste_containers: number
  avg_delta_h_before: number | null
  avg_delta_h_after: number | null
  avg_recovery_s: number | null
  pickups: number
}

export interface Overview {
  days: number
  totals: {
    blockages: number
    cycles_ok: number
    cycles_failed: number
    bypass_count: number
    container_full_count: number
    waste_containers: number
    pickups: number
    avg_recovery_s: number | null
  }
  devices: OverviewDevice[]
}

export interface WasteDay {
  day: string
  waste_containers: number
  cycles: number
}

export interface MaintenanceLog {
  id: number
  device_id: string
  device_name: string
  log_type: string
  note: string | null
  performed_by_name: string | null
  performed_at: string
}

export type Verification = 'terkonfirmasi_sensor' | 'belum_terkonfirmasi' | 'tanpa_unit'
export type ReportStatus = 'diterima' | 'diteruskan' | 'ditindaklanjuti' | 'selesai' | 'ditolak'

export interface CitizenReport {
  id: number
  tracking_code: string
  category: 'genangan' | 'sumbatan' | 'sampah' | 'lainnya'
  description: string
  latitude: number
  longitude: number
  address_hint: string | null
  kelurahan: string | null
  photo_url: string | null
  reporter_name?: string | null
  reporter_contact?: string | null
  verification: Verification
  verification_note: string | null
  nearest_device_id: string | null
  nearest_device_name: string | null
  distance_m: number | null
  delta_h_at_report: number | null
  priority: 'tinggi' | 'normal'
  status: ReportStatus
  status_note: string | null
  task_id: number | null
  created_at: string
  updated_at: string
}

export interface ReportCandidate {
  lat: number
  lon: number
  report_count: number
  last_report: string
  categories: string[]
}

export interface CommandRecord {
  id: number
  device_id: string
  command: string
  params: Record<string, unknown> | null
  issued_by: string | null
  issued_at: string
  status: 'pending' | 'acked' | 'failed' | 'timeout' | 'rejected'
  acked_at: string | null
  result: Record<string, unknown> | null
}

export interface CvInference {
  id: number
  device_id: string | null
  device_name: string | null
  media_url: string | null
  model_name: string
  coverage_ratio: number | null
  blockage_level: string | null
  max_confidence: number | null
  needs_audit: boolean
  inference_ms: number | null
  detection_count: number
  created_at: string
}

/** Hasil kamera Lapis 2 (Raspberry Pi di jeruji unit, topik aegis/{id}/cv). */
export interface CameraObservation {
  id: number
  ts: string
  cv_class: 'bersih' | 'ringan' | 'sedang' | 'berat' | 'tidak_yakin'
  cv_confidence: number
  /** klasifikator 4 kelas di Pi, detektor sampah server (rasio tutupan), atau simulasi dari Δh (tanpa kamera) */
  method: 'klasifikator' | 'detektor' | 'simulasi'
  coverage_ratio: number | null
  detection_count: number | null
  probs: Record<string, number> | null
  model: string | null
  latency_ms: number | null
  media_url: string | null
}

export interface CameraSummary {
  device_id: string
  latest: CameraObservation | null
  latest_media_url: string | null
  latest_media_ts: string | null
  items: CameraObservation[]
}

/** Satu siklus pembersihan dengan foto kamera jeruji sebelum dan sesudahnya (GET /api/cv/camera/{id}/cycles). */
export interface CycleDoc {
  start_ts: string | null
  end_ts: string
  outcome: 'cycle_complete' | 'cycle_failed'
  reason: string | null
  detail: Record<string, unknown>
  before: CycleMoment
  after: CycleMoment
}

export interface CycleMoment {
  photo: { ts: string; media_url: string; method: CameraObservation['method'] | null; cv_class: string } | null
  levels: { ts: string; h_upstream_cm: number | null; h_downstream_cm: number | null; delta_h_cm: number | null } | null
}

export interface CvResult {
  id: number
  media_url: string
  coverage_ratio: number
  blockage_level: string
  detection_count: number
  detections: { bbox: number[]; confidence: number; class_name: string }[]
  image_size: [number, number]
  max_confidence: number | null
  needs_audit: boolean
  audit_reasons: string[]
  inference_ms: number
  model: { name: string; metrics?: Record<string, unknown> | null }
  catatan: string
}

export interface PublicDevice {
  device_id: string
  name: string
  location_label: string | null
  kelurahan: string | null
  kecamatan: string | null
  latitude: number | null
  longitude: number | null
  status: DeviceStatus
  status_label: string
  last_seen: string | null
  is_demo: boolean
  /** Jenis sampah dominan hasil observasi petugas (bukan deteksi otomatis). */
  dominant_waste: string | null
}

export interface RealtimeMessage {
  kind: 'telemetry' | 'event' | 'status' | 'cmd_ack' | 'task' | 'report' | 'cv' | 'media'
  device_id: string
  data: Record<string, unknown>
}
