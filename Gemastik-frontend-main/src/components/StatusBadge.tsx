import type { DeviceStatus } from '../api/types'
import { STATUS_LABEL } from '../lib/labels'

export function StatusBadge({ status }: { status: DeviceStatus }) {
  return (
    <span className={`badge badge--${status}`}>
      <span className={`dot dot--${status}`} aria-hidden="true" />
      {STATUS_LABEL[status]}
    </span>
  )
}

export function DemoBadge() {
  return <span className="badge badge--demo" title="Data dari simulator perangkat">Data demo</span>
}
