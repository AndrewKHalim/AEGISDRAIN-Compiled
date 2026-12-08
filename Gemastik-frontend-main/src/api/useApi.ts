// Hook pengambilan data dengan pembaruan berkala, pemicu realtime, dan cache luring.

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, NetworkError } from './client'
import { useRealtime } from './realtime'
import type { RealtimeMessage } from './types'

const CACHE_PREFIX = 'aegis.cache:'

interface Cached<T> {
  data: T
  savedAt: string
}

function readCache<T>(key: string): Cached<T> | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key)
    return raw ? (JSON.parse(raw) as Cached<T>) : null
  } catch {
    return null
  }
}

function writeCache<T>(key: string, data: T): void {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ data, savedAt: new Date().toISOString() }))
  } catch {
    /* kuota penuh atau penyimpanan diblokir */
  }
}

export interface UseApiOptions {
  /** Interval pembaruan otomatis (ms). */
  refreshMs?: number
  /** Simpan respons terakhir agar tetap tampil saat luring. */
  offline?: boolean
  /** Jenis pesan realtime yang memicu pengambilan ulang. */
  realtimeKinds?: RealtimeMessage['kind'][]
}

export interface UseApiResult<T> {
  data: T | null
  error: string | null
  errorStatus: number | null
  loading: boolean
  /** true bila data berasal dari cache karena server tak terjangkau. */
  fromCache: boolean
  updatedAt: string | null
  refetch: () => void
}

export function useApi<T>(path: string | null, opts: UseApiOptions = {}): UseApiResult<T> {
  const { refreshMs, offline = false, realtimeKinds } = opts
  const [data, setData] = useState<T | null>(() => (path && offline ? readCache<T>(path)?.data ?? null : null))
  const [error, setError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  // Path yang pemuatan terakhirnya selesai; loading = path aktif belum selesai dimuat.
  const [settledPath, setSettledPath] = useState<string | null>(null)
  const [fromCache, setFromCache] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)
  const pathRef = useRef(path)
  const inflight = useRef<AbortController | null>(null)
  const lastRealtime = useRef(0)

  const load = useCallback(async () => {
    const current = pathRef.current
    if (!current) return
    inflight.current?.abort()
    const ctrl = new AbortController()
    inflight.current = ctrl
    try {
      const result = await api<T>(current, { signal: ctrl.signal })
      if (pathRef.current !== current) return
      setData(result)
      setError(null)
      setErrorStatus(null)
      setFromCache(false)
      setUpdatedAt(new Date().toISOString())
      if (offline) writeCache(current, result)
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      if (offline && err instanceof NetworkError) {
        const cached = readCache<T>(current)
        if (cached) {
          setData(cached.data)
          setFromCache(true)
          setUpdatedAt(cached.savedAt)
          setError(null)
          return
        }
      }
      setError((err as Error).message)
      setErrorStatus(err instanceof ApiError ? err.status : null)
    } finally {
      if (pathRef.current === current) setSettledPath(current)
    }
  }, [offline])

  useEffect(() => {
    pathRef.current = path
    if (!path) return
    void load()
    return () => inflight.current?.abort()
  }, [path, load])

  useEffect(() => {
    if (!path || !refreshMs) return
    const id = setInterval(() => void load(), refreshMs)
    return () => clearInterval(id)
  }, [path, refreshMs, load])

  // Pemicu realtime dibatasi maksimal sekali per 1,5 detik agar tidak membanjiri API.
  const onRealtime = useCallback(() => {
    const now = Date.now()
    if (now - lastRealtime.current < 1500) return
    lastRealtime.current = now
    void load()
  }, [load])
  useRealtime(onRealtime, realtimeKinds ?? ['__none__' as RealtimeMessage['kind']])

  const loading = !!path && settledPath !== path
  return { data, error, errorStatus, loading, fromCache, updatedAt, refetch: () => void load() }
}
