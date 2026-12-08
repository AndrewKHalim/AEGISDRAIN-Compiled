import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, getToken, setToken } from '../api/client'
import { realtime } from '../api/realtime'
import type { User } from '../api/types'
import { unsubscribePush } from '../lib/push'

interface AuthState {
  user: User | null
  ready: boolean
  login: (email: string, password: string) => Promise<User>
  logout: () => void
}

const AuthContext = createContext<AuthState | null>(null)
const USER_KEY = 'aegis.user'

function cachedUser(): User | null {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as User | null
  } catch {
    return null
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(() => (getToken() ? cachedUser() : null))
  const [ready, setReady] = useState(() => !getToken())

  const logout = useCallback(() => {
    // Perangkat yang keluar tidak boleh terus menerima notifikasi tugas akun ini
    void unsubscribePush(getToken()).catch(() => undefined)
    setToken(null)
    try {
      localStorage.removeItem(USER_KEY)
    } catch {
      /* abaikan */
    }
    realtime.disconnect()
    setUser(null)
  }, [])

  useEffect(() => {
    const token = getToken()
    if (!token) return
    realtime.connect(token)
    api<User>('/api/auth/me')
      .then((u) => {
        setUser(u)
        localStorage.setItem(USER_KEY, JSON.stringify(u))
      })
      .catch(() => {
        // Luring: tetap pakai profil tersimpan agar petugas dapat bekerja (data dari cache).
        // Token tidak valid (401) ditangani lewat event aegis:unauthorized.
      })
      .finally(() => setReady(true))
  }, [])

  useEffect(() => {
    const onUnauthorized = () => logout()
    window.addEventListener('aegis:unauthorized', onUnauthorized)
    return () => window.removeEventListener('aegis:unauthorized', onUnauthorized)
  }, [logout])

  const login = useCallback(async (email: string, password: string) => {
    const res = await api<{ access_token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      auth: false,
    })
    setToken(res.access_token)
    localStorage.setItem(USER_KEY, JSON.stringify(res.user))
    realtime.connect(res.access_token)
    setUser(res.user)
    return res.user
  }, [])

  const value = useMemo(() => ({ user, ready, login, logout }), [user, ready, login, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth harus dipakai di dalam AuthProvider')
  return ctx
}

export function homeFor(user: User): string {
  return user.role === 'petugas' ? '/petugas' : '/dinas'
}
