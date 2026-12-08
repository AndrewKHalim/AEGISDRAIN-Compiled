import { useCallback, useState } from 'react'
import { ApiError } from '../api/client'
import { performAction } from '../api/offlineQueue'
import type { Task } from '../api/types'
import { useToast } from '../components/Toasts'

/** Aksi kartu tugas dengan dukungan luring: bila jaringan gagal, aksi masuk antrean. */
export function useTaskActions(onDone?: () => void) {
  const toast = useToast()
  const [busy, setBusy] = useState<number | null>(null)

  const run = useCallback(
    async (task: Task, kind: 'claim' | 'complete', body?: { note?: string }) => {
      setBusy(task.id)
      const label = kind === 'claim' ? `Ambil ${task.code}` : `Selesaikan ${task.code}`
      try {
        const res = await performAction<Task>('POST', `/api/tasks/${task.id}/${kind}`, body ?? {}, label)
        if (res.queued) toast(`${label}: tersimpan, akan dikirim saat koneksi pulih.`, 'info')
        else toast(kind === 'claim' ? `${task.code} sedang Anda tangani.` : `${task.code} selesai. Terima kasih!`, 'success')
        onDone?.()
      } catch (err) {
        toast(err instanceof ApiError ? err.message : 'Aksi gagal dikirim.', 'critical')
      } finally {
        setBusy(null)
      }
    },
    [toast, onDone],
  )

  return { busy, claim: (t: Task) => run(t, 'claim'), complete: (t: Task, body?: { note?: string }) => run(t, 'complete', body) }
}
