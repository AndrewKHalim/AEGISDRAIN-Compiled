import { KeyRound, Plus, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api, ApiError } from '../api/client'
import { useApi } from '../api/useApi'
import type { Role } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { useConfirm } from '../components/ConfirmDialog'
import { EmptyState, ErrorState, LoadingBlock } from '../components/Feedback'
import { useToast } from '../components/Toasts'
import { fmtRelative } from '../lib/format'
import { ROLE_LABEL } from '../lib/labels'

interface UserRecord {
  id: number
  email: string
  full_name: string
  role: Role
  organization: string | null
  shift: string | null
  area_label: string | null
  kelurahan: string | null
  is_active: boolean
  created_at: string
  last_login_at: string | null
}

export function UsersPage() {
  const { user } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const users = useApi<UserRecord[]>(user?.role === 'admin' ? '/api/users' : null)
  const [showNew, setShowNew] = useState(false)

  if (user?.role !== 'admin') {
    return <ErrorState message="Halaman ini hanya untuk administrator sistem." />
  }

  const patch = async (u: UserRecord, body: Record<string, unknown>, done: string) => {
    try {
      await api(`/api/users/${u.id}`, { method: 'PATCH', body })
      toast(done, 'success')
      users.refetch()
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Perubahan gagal disimpan.', 'critical')
    }
  }

  const toggleActive = async (u: UserRecord) => {
    const res = await confirm({
      title: u.is_active ? `Nonaktifkan ${u.full_name}?` : `Aktifkan kembali ${u.full_name}?`,
      message: u.is_active ? 'Pengguna langsung keluar dan tidak dapat masuk sampai diaktifkan kembali.' : 'Pengguna dapat masuk kembali dengan kata sandinya.',
      confirmLabel: u.is_active ? 'Nonaktifkan' : 'Aktifkan',
      tone: u.is_active ? 'danger' : 'primary',
    })
    if (res.ok) await patch(u, { is_active: !u.is_active }, u.is_active ? 'Pengguna dinonaktifkan.' : 'Pengguna diaktifkan.')
  }

  const resetPassword = async (u: UserRecord) => {
    const res = await confirm({
      title: `Atur ulang kata sandi ${u.full_name}`,
      message: 'Sampaikan kata sandi baru kepada pengguna secara langsung. Minimal 8 karakter.',
      confirmLabel: 'Simpan kata sandi',
      input: { label: 'Kata sandi baru', required: true },
    })
    if (!res.ok) return
    if (res.value.length < 8) return toast('Kata sandi minimal 8 karakter.', 'critical')
    await patch(u, { password: res.value }, 'Kata sandi diperbarui.')
  }

  return (
    <>
      <div className="dn-top">
        <div>
          <h1 className="t-h1">Pengguna &amp; hak akses</h1>
          <p className="t-body-m">Peran menentukan data dan tindakan yang tersedia. Pengurus RT/RW hanya melihat kelurahannya.</p>
        </div>
        <button type="button" className="btn btn--primary" onClick={() => setShowNew(true)}>
          <Plus size={18} /> Tambah pengguna
        </button>
      </div>
      <section className="card card--flush">
        {users.loading && !users.data ? (
          <div style={{ padding: 18 }}>
            <LoadingBlock />
          </div>
        ) : users.error && !users.data ? (
          <ErrorState message={users.error} onRetry={users.refetch} />
        ) : !users.data?.length ? (
          <EmptyState title="Belum ada pengguna" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Nama</th>
                  <th>Peran</th>
                  <th>Organisasi / wilayah</th>
                  <th>Status</th>
                  <th>Masuk terakhir</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {users.data.map((u) => (
                  <tr key={u.id} style={{ opacity: u.is_active ? 1 : 0.6 }}>
                    <td>
                      <strong>{u.full_name}</strong>
                      <div className="t-caption">{u.email}</div>
                    </td>
                    <td>
                      <label className="sr-only" htmlFor={`role-${u.id}`}>
                        Peran {u.full_name}
                      </label>
                      <select
                        id={`role-${u.id}`}
                        className="select"
                        style={{ minHeight: 34, padding: '4px 8px' }}
                        value={u.role}
                        disabled={u.id === user.id}
                        onChange={(e) => patch(u, { role: e.target.value }, `Peran ${u.full_name} diubah.`)}
                      >
                        {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="t-caption">
                      {u.organization ?? '—'}
                      {u.role === 'rtrw' ? ` · wilayah ${u.kelurahan ?? '—'}` : u.area_label ? ` · ${u.area_label}` : ''}
                    </td>
                    <td>
                      <span className={`badge badge--${u.is_active ? 'normal' : 'luring'}`}>{u.is_active ? 'Aktif' : 'Nonaktif'}</span>
                    </td>
                    <td className="t-caption">{u.last_login_at ? fmtRelative(u.last_login_at) : 'belum pernah'}</td>
                    <td>
                      <div className="row" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn--ghost btn--sm" onClick={() => resetPassword(u)} aria-label={`Atur ulang kata sandi ${u.full_name}`}>
                          <KeyRound size={15} />
                        </button>
                        {u.id !== user.id && (
                          <button type="button" className="btn btn--outline btn--sm" onClick={() => toggleActive(u)}>
                            {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {showNew && (
        <NewUserDialog
          onClose={() => setShowNew(false)}
          onCreated={() => {
            setShowNew(false)
            users.refetch()
          }}
        />
      )}
    </>
  )
}

function NewUserDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const toast = useToast()
  const [form, setForm] = useState({ email: '', full_name: '', role: 'petugas' as Role, password: '', organization: '', area_label: '', shift: '', kelurahan: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (form.password.length < 8) return setError('Kata sandi minimal 8 karakter.')
    if (form.role === 'rtrw' && !form.kelurahan.trim()) return setError('Pengurus RT/RW wajib memiliki kelurahan sebagai batas wilayah.')
    setBusy(true)
    setError(null)
    const opt = (v: string) => v.trim() || undefined
    try {
      await api('/api/users', {
        method: 'POST',
        body: {
          email: form.email.trim(),
          full_name: form.full_name.trim(),
          role: form.role,
          password: form.password,
          organization: opt(form.organization),
          area_label: opt(form.area_label),
          shift: opt(form.shift),
          kelurahan: opt(form.kelurahan),
        },
      })
      toast(`Akun ${form.email} dibuat.`, 'success')
      onCreated()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal membuat pengguna.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <form className="dialog stack" role="dialog" aria-modal="true" aria-label="Tambah pengguna" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="row row--between">
          <h2 className="t-h2">Tambah pengguna</h2>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="nu-email">Email</label>
            <input id="nu-email" className="input" type="email" value={form.email} onChange={set('email')} required />
          </div>
          <div className="field">
            <label htmlFor="nu-name">Nama lengkap</label>
            <input id="nu-name" className="input" value={form.full_name} onChange={set('full_name')} required minLength={2} />
          </div>
          <div className="field">
            <label htmlFor="nu-role">Peran</label>
            <select id="nu-role" className="select" value={form.role} onChange={set('role')}>
              {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="nu-pass">Kata sandi awal</label>
            <input id="nu-pass" className="input" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} required />
            <span className="hint">Minimal 8 karakter.</span>
          </div>
          <div className="field">
            <label htmlFor="nu-org">Organisasi</label>
            <input id="nu-org" className="input" value={form.organization} onChange={set('organization')} placeholder="mis. Satgas SDA Jakarta Timur" />
          </div>
          {form.role === 'rtrw' ? (
            <div className="field">
              <label htmlFor="nu-kel">Kelurahan (batas akses)</label>
              <input id="nu-kel" className="input" value={form.kelurahan} onChange={set('kelurahan')} required placeholder="mis. Kampung Melayu" />
            </div>
          ) : (
            <div className="field">
              <label htmlFor="nu-area">Area tugas</label>
              <input id="nu-area" className="input" value={form.area_label} onChange={set('area_label')} placeholder="mis. Jatinegara" />
            </div>
          )}
          {form.role === 'petugas' && (
            <div className="field">
              <label htmlFor="nu-shift">Sif</label>
              <input id="nu-shift" className="input" value={form.shift} onChange={set('shift')} placeholder="mis. Shift Pagi" />
            </div>
          )}
        </div>
        {error && (
          <div className="banner banner--error" role="alert">
            {error}
          </div>
        )}
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy && <span className="spinner" />} Buat akun
        </button>
      </form>
    </div>
  )
}
