// Koneksi WebSocket realtime dengan sambung ulang otomatis.

import { useEffect, useState, useSyncExternalStore } from 'react'
import { wsUrl } from './client'
import type { RealtimeMessage } from './types'

export type ConnectionState = 'connecting' | 'open' | 'closed'
type Listener = (msg: RealtimeMessage) => void

class Realtime {
  private ws: WebSocket | null = null
  private token: string | null = null
  private listeners = new Set<Listener>()
  private stateListeners = new Set<() => void>()
  private retry = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  state: ConnectionState = 'closed'

  connect(token: string): void {
    if (this.token === token && this.ws) return
    this.disconnect()
    this.token = token
    this.open()
  }

  disconnect(): void {
    this.token = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.ws) {
      this.ws.onclose = null
      this.ws.close()
    }
    this.ws = null
    this.setState('closed')
  }

  private open(): void {
    if (!this.token || typeof WebSocket === 'undefined') return
    this.setState('connecting')
    const ws = new WebSocket(wsUrl(this.token))
    this.ws = ws
    ws.onopen = () => {
      this.retry = 0
      this.setState('open')
    }
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data) as RealtimeMessage
        this.listeners.forEach((fn) => fn(msg))
      } catch {
        /* abaikan pesan rusak */
      }
    }
    ws.onclose = () => {
      this.ws = null
      this.setState('closed')
      if (!this.token) return
      const delay = Math.min(30_000, 1000 * 2 ** this.retry++)
      this.timer = setTimeout(() => this.open(), delay)
    }
  }

  private setState(s: ConnectionState): void {
    this.state = s
    this.stateListeners.forEach((fn) => fn())
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  onState(fn: () => void): () => void {
    this.stateListeners.add(fn)
    return () => this.stateListeners.delete(fn)
  }
}

export const realtime = new Realtime()

export function useRealtime(handler: Listener, kinds?: RealtimeMessage['kind'][]): void {
  const key = kinds?.join(',') ?? '*'
  useEffect(() => {
    return realtime.subscribe((msg) => {
      if (!kinds || kinds.includes(msg.kind)) handler(msg)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handler, key])
}

export function useConnectionState(): ConnectionState {
  return useSyncExternalStore(
    (cb) => realtime.onState(cb),
    () => realtime.state,
    () => 'closed',
  )
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}
