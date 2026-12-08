// Label antarmuka berbahasa Indonesia.

import type { ControlState, DeviceStatus, RakeState, ReportStatus, RiskResult, Role, TaskPriority, Verification } from '../api/types'

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Administrator',
  dinas: 'Staf dinas',
  petugas: 'Petugas lapangan',
  rtrw: 'Pengurus RT/RW',
}

export const STATUS_LABEL: Record<DeviceStatus, string> = {
  normal: 'Normal',
  waspada: 'Waspada',
  kritis: 'Kritis',
  luring: 'Luring',
}

export const CONTROL_LABEL: Record<ControlState, string> = {
  normal: 'Normal',
  accumulating: 'Akumulasi',
  blocked: 'Tersumbat',
  cleaning: 'Membersihkan',
  recovering: 'Pemulihan',
  bypass: 'Bypass',
}

export const RAKE_LABEL: Record<RakeState, string> = {
  idle: 'Siaga',
  lifting: 'Mengangkat',
  lowering: 'Menurunkan',
  bypass: 'Bypass',
  fault: 'Gangguan',
}

export const EVENT_LABEL: Record<string, string> = {
  blockage_detected: 'Sumbatan terdeteksi',
  cycle_start: 'Siklus pembersihan dimulai',
  cycle_complete: 'Siklus pembersihan selesai',
  cycle_failed: 'Siklus gagal 3× — perlu intervensi',
  container_full: 'Kontainer penuh',
  failsafe_bypass: 'Bypass darurat (Δh kritis)',
  power_restored: 'Unit menyala kembali',
  sensor_fault: 'Gangguan sensor',
  motor_overcurrent: 'Aktuator macet',
  tamper: 'Indikasi gangguan fisik',
}

export const CYCLE_REASON_LABEL: Record<string, string> = {
  ambang_operasi: 'ambang operasi',
  jadwal_preventif: 'jadwal preventif',
  perintah_manual: 'perintah manual',
}

export const TASK_PRIORITY_LABEL: Record<TaskPriority, string> = {
  kritis: 'Kritis',
  penuh: 'Penuh',
  perhatian: 'Perhatian',
}

export const TASK_TYPE_LABEL: Record<string, string> = {
  container_full: 'Kontainer penuh',
  blockage_persistent: 'Sumbatan persisten',
  failsafe_bypass: 'Bypass darurat',
  device_fault: 'Gangguan perangkat',
  citizen_report: 'Laporan warga',
  maintenance: 'Pemeliharaan',
}

export const TASK_STATUS_LABEL: Record<string, string> = {
  open: 'Menunggu',
  in_progress: 'Ditangani',
  done: 'Selesai',
  cancelled: 'Dibatalkan',
}

export const VERIFICATION_LABEL: Record<Verification, string> = {
  terkonfirmasi_sensor: 'Terkonfirmasi sensor',
  belum_terkonfirmasi: 'Belum terkonfirmasi',
  tanpa_unit: 'Tanpa unit di sekitar',
}

export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  diterima: 'Diterima',
  diteruskan: 'Diteruskan ke dinas',
  ditindaklanjuti: 'Sedang ditindaklanjuti',
  selesai: 'Selesai',
  ditolak: 'Ditolak',
}

export const REPORT_CATEGORY_LABEL: Record<string, string> = {
  genangan: 'Genangan',
  sumbatan: 'Saluran tersumbat',
  sampah: 'Tumpukan sampah',
  lainnya: 'Lainnya',
}

export const RISK_LABEL: Record<RiskResult['level'], string> = {
  rendah: 'Rendah',
  sedang: 'Sedang',
  tinggi: 'Tinggi',
  sangat_tinggi: 'Sangat tinggi',
}

export const RISK_BADGE: Record<RiskResult['level'], string> = {
  rendah: 'normal',
  sedang: 'perhatian',
  tinggi: 'waspada',
  sangat_tinggi: 'kritis',
}

export const SITE_LABEL: Record<string, string> = {
  pasar: 'Pasar',
  permukiman: 'Permukiman',
  gorong_gorong: 'Gorong-gorong',
  tps: 'Dekat TPS',
  lainnya: 'Lainnya',
}

export const DENSITY_LABEL: Record<string, string> = {
  rendah: 'Rendah',
  sedang: 'Sedang',
  tinggi: 'Tinggi',
  sangat_tinggi: 'Sangat tinggi',
}

export const WASTE_LABEL: Record<string, string> = {
  plastik: 'Plastik (kantong, botol)',
  daun_ranting: 'Daun & ranting',
  styrofoam: 'Styrofoam',
  kemasan_makanan: 'Kemasan makanan sekali pakai',
  kain: 'Kain',
  kertas: 'Kertas',
  campuran: 'Campuran',
}

/** Ajakan edukasi per jenis sampah dominan (portal warga, P §6.6.2). */
export const WASTE_TIP: Record<string, string> = {
  plastik: 'Kantong dan botol plastik mudah tersangkut di jeruji. Pilah dan setor ke bank sampah atau TPS.',
  daun_ranting: 'Daun dan ranting menumpuk saat musim hujan. Sapu dan kumpulkan sebelum terbawa ke saluran.',
  styrofoam: 'Styrofoam mengapung dan cepat menutup permukaan jeruji. Kurangi wadah styrofoam, bawa wadah sendiri.',
  kemasan_makanan: 'Kemasan makanan sekali pakai sering terbawa dari tempat makan. Bawa wadah sendiri dan buang kemasan ke tempat sampah tertutup.',
  kain: 'Kain dan pakaian bekas dapat membelit rake. Salurkan ke donasi atau pengepul, jangan dibuang ke saluran.',
  kertas: 'Kertas basah menggumpal dan menutup celah jeruji. Simpan kering agar bisa didaur ulang.',
  campuran: 'Sampah di titik ini bercampur. Pilah sampah rumah tangga dan pastikan tempat sampah tertutup.',
}

export const MAINTENANCE_LABEL: Record<string, string> = {
  pengambilan_kontainer: 'Pengambilan kontainer',
  perawatan_rake: 'Perawatan rake',
  perawatan_sensor: 'Perawatan sensor',
  perawatan_daya: 'Perawatan daya',
  pembersihan_manual: 'Pembersihan manual',
  lainnya: 'Lainnya',
}

export function eventLabel(type: string): string {
  return EVENT_LABEL[type] ?? type
}

export function severityBadge(sev: string): string {
  return sev === 'critical' ? 'kritis' : sev === 'warning' ? 'waspada' : 'info'
}
