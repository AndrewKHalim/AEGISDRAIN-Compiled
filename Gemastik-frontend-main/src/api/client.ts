// Klien HTTP ke backend AEGIS Drain.

const TOKEN_KEY = 'aegis.token'
const API_BASE = import.meta.env.VITE_API_URL ?? ''

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Galat jaringan (server tak terjangkau / perangkat luring) — dibedakan dari galat HTTP. */
export class NetworkError extends Error {}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* penyimpanan diblokir — sesi hanya berlaku di memori */
  }
}

function detailMessage(body: unknown, status: number): string {
  if (body && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail: unknown }).detail
    if (typeof detail === 'string') return detail
    if (Array.isArray(detail)) {
      return detail
        .map((d) => {
          const loc = Array.isArray(d?.loc) ? d.loc.filter((x: unknown) => x !== 'body').join('.') : ''
          return loc ? `${loc}: ${d?.msg}` : String(d?.msg ?? d)
        })
        .join('; ')
    }
  }
  if (status === 0) return 'Server tidak dapat dihubungi.'
  return `Permintaan gagal (kode ${status}).`
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  form?: FormData
  signal?: AbortSignal
  auth?: boolean
}

export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {}
  const token = getToken()
  if (opts.auth !== false && token) headers.Authorization = `Bearer ${token}`
  let body: BodyInit | undefined
  if (opts.form) body = opts.form
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }

  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, { method: opts.method ?? 'GET', headers, body, signal: opts.signal })
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    throw new NetworkError('Tidak dapat terhubung ke server. Periksa koneksi internet.')
  }

  if (res.status === 401 && opts.auth !== false) {
    window.dispatchEvent(new CustomEvent('aegis:unauthorized'))
  }
  const isJson = res.headers.get('content-type')?.includes('application/json')
  const data = isJson ? await res.json().catch(() => null) : null
  // 502/504, atau 503 tanpa badan JSON dari backend, berasal dari proxy (Vite/nginx) saat
  // backend tidak berjalan — perlakukan sama dengan jaringan putus agar cache & antrean luring aktif.
  if (res.status === 502 || res.status === 504 || (res.status === 503 && !isJson)) {
    throw new NetworkError('Server tidak dapat dihubungi. Menampilkan data terakhir bila tersedia.')
  }
  if (!res.ok) throw new ApiError(res.status, detailMessage(data, res.status))
  return data as T
}

export function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null
  return path.startsWith('http') ? path : `${API_BASE}${path}`
}

export function wsUrl(token: string): string {
  const base = API_BASE || window.location.origin
  return `${base.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(token)}`
}

export async function downloadFile(path: string, filename: string): Promise<void> {
  const token = getToken()
  const res = await fetch(`${API_BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    throw new ApiError(res.status, detailMessage(data, res.status))
  }
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
