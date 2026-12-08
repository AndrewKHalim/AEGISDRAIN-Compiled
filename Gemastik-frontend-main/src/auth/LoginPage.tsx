import { LogIn } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { ApiError } from '../api/client'
import { Logo } from '../components/Logo'
import { homeFor, useAuth } from './AuthContext'

const DEMO = [
  ['petugas@aegis.local', 'Petugas lapangan'],
  ['dinas@aegis.local', 'Staf dinas'],
  ['rtrw@aegis.local', 'Pengurus RT/RW'],
  ['admin@aegis.local', 'Administrator'],
]

export function LoginPage() {
  const { user, login } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (user) return <Navigate to={homeFor(user)} replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const u = await login(email.trim(), password)
      navigate(homeFor(u), { replace: true })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16, background: 'linear-gradient(180deg, var(--primary-20), var(--off-white) 55%)' }}>
      <form className="card stack" onSubmit={submit} style={{ width: 'min(420px, 100%)', padding: 26 }} aria-label="Masuk">
        <Logo size={34} />
        <div>
          <h1 className="t-h1">Masuk</h1>
          <p className="t-body-m">Untuk petugas lapangan, staf dinas, dan pengurus RT/RW.</p>
        </div>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="password">Kata sandi</label>
          <input id="password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        {error && (
          <div className="banner banner--error" role="alert">
            {error}
          </div>
        )}
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy ? <span className="spinner" /> : <LogIn size={18} />} Masuk
        </button>
        <details>
          <summary className="t-caption" style={{ cursor: 'pointer' }}>
            Akun demo (pengembangan lokal)
          </summary>
          <ul className="t-caption" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
            {DEMO.map(([e, r]) => (
              <li key={e}>
                <button type="button" className="btn btn--ghost btn--sm" style={{ margin: '2px 0' }} onClick={() => setEmail(e)}>
                  {e}
                </button>{' '}
                — {r}
              </li>
            ))}
          </ul>
          <p className="t-caption" style={{ marginTop: 6 }}>
            Kata sandi demo diatur lewat <code>DEMO_PASSWORD</code> di berkas <code>.env</code>.
          </p>
        </details>
        <Link to="/warga" className="t-caption" style={{ textAlign: 'center' }}>
          Warga? Lihat kondisi saluran atau kirim laporan tanpa akun
        </Link>
      </form>
    </div>
  )
}
