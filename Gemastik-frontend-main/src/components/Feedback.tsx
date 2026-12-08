import { AlertTriangle, CloudOff, Inbox, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { fmtDateTime } from '../lib/format'

export function Skeleton({ height = 16, width = '100%' }: { height?: number; width?: number | string }) {
  return <div className="skeleton" style={{ height, width }} aria-hidden="true" />
}

export function LoadingBlock({ rows = 3, label = 'Memuat data…' }: { rows?: number; label?: string }) {
  return (
    <div className="stack" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} height={i === 0 ? 22 : 64} />
      ))}
    </div>
  )
}

export function EmptyState({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="state">
      <div className="state__icon">{icon ?? <Inbox size={22} />}</div>
      <p className="t-body-l" style={{ color: 'var(--navy)' }}>
        {title}
      </p>
      {children && <p className="t-body-m">{children}</p>}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="state state--error" role="alert">
      <div className="state__icon">
        <AlertTriangle size={22} />
      </div>
      <p className="t-body-l" style={{ color: 'var(--navy)' }}>
        Data belum dapat dimuat
      </p>
      <p className="t-body-m">{message}</p>
      {onRetry && (
        <button type="button" className="btn btn--ghost btn--sm" onClick={onRetry}>
          <RefreshCw size={16} /> Coba lagi
        </button>
      )}
    </div>
  )
}

export function CachedBanner({ updatedAt }: { updatedAt: string | null }) {
  return (
    <div className="banner banner--offline" role="status">
      <CloudOff size={18} />
      <span>Server tidak terjangkau. Menampilkan data terakhir ({fmtDateTime(updatedAt)}).</span>
    </div>
  )
}

export function DemoNotice({ compact = false }: { compact?: boolean }) {
  return (
    <div className="banner banner--demo" role="note">
      <span>
        {compact
          ? 'Data simulasi — bukan pembacaan sensor lapangan.'
          : 'Titik bertanda DATA DEMO berisi data dari simulator perangkat, bukan pembacaan sensor lapangan.'}
      </span>
    </div>
  )
}
