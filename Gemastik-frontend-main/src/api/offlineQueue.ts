// Antrean aksi luring untuk petugas (P §3.1: satu tindakan utama yang tetap
// berfungsi saat koneksi buruk). Aksi yang gagal karena jaringan disimpan, lalu
// dikirim ulang otomatis saat koneksi pulih. Endpoint backend bersifat idempoten
// untuk klaim/penyelesaian tugas, sehingga pengiriman ulang aman.

import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { api, ApiError, NetworkError } from './client'

const KEY = 'aegis.offline-queue'

export interface QueuedAction {
  id: string
  method: 'POST' | 'PATCH'
  path: string
  body?: unknown
  label: string
  createdAt: string
  lastError?: string
}

type Listener = () => void
const listeners = new Set<Listener>()
let snapshot: QueuedAction[] = load()

function load(): QueuedAction[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as QueuedAction[]
  } catch {
    return []
  }
}

function save(items: QueuedAction[]): void {
  snapshot = items
  try {
    localStorage.setItem(KEY, JSON.stringify(items))
  } catch {
    /* penyimpanan diblokir */
  }
  listeners.forEach((fn) => fn())
}

export function getQueue(): QueuedAction[] {
  return snapshot
}

export function enqueue(action: Omit<QueuedAction, 'id' | 'createdAt'>): QueuedAction {
  const item: QueuedAction = {
    ...action,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
  }
  save([...snapshot, item])
  return item
}

let flushing = false

/** Kirim antrean berurutan. Berhenti pada galat jaringan; buang aksi yang ditolak server (4xx). */
export async function flushQueue(): Promise<{ sent: number; dropped: QueuedAction[] }> {
  if (flushing) return { sent: 0, dropped: [] }
  flushing = true
  let sent = 0
  const dropped: QueuedAction[] = []
  try {
    for (const item of [...snapshot]) {
      try {
        await api(item.path, { method: item.method, body: item.body })
        sent++
        save(snapshot.filter((x) => x.id !== item.id))
      } catch (err) {
        if (err instanceof NetworkError) break
        if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
          dropped.push({ ...item, lastError: err.message })
          save(snapshot.filter((x) => x.id !== item.id))
        } else {
          save(snapshot.map((x) => (x.id === item.id ? { ...x, lastError: (err as Error).message } : x)))
          break
        }
      }
    }
  } finally {
    flushing = false
  }
  return { sent, dropped }
}

/** Jalankan aksi sekarang; bila jaringan gagal, simpan ke antrean. */
export async function performAction<T>(
  method: 'POST' | 'PATCH',
  path: string,
  body: unknown,
  label: string,
): Promise<{ queued: false; result: T } | { queued: true }> {
  try {
    const result = await api<T>(path, { method, body })
    return { queued: false, result }
  } catch (err) {
    if (err instanceof NetworkError) {
      enqueue({ method, path, body, label })
      return { queued: true }
    }
    throw err
  }
}

export function useOfflineQueue(onFlushed?: (sent: number) => void) {
  const items = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => snapshot,
    () => snapshot,
  )

  const flush = useCallback(async () => {
    const { sent } = await flushQueue()
    if (sent > 0) onFlushed?.(sent)
  }, [onFlushed])

  useEffect(() => {
    const onOnline = () => void flush()
    window.addEventListener('online', onOnline)
    const id = setInterval(() => {
      if (snapshot.length) void flush()
    }, 15_000)
    return () => {
      window.removeEventListener('online', onOnline)
      clearInterval(id)
    }
  }, [flush])

  return { items, flush }
}
