import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Task } from '../api/types'
import { AuthProvider } from '../auth/AuthContext'
import { LoginPage } from '../auth/LoginPage'
import { ToastProvider } from '../components/Toasts'
import { TasksPage } from '../petugas/TasksPage'

const task = (over: Partial<Task>): Task => ({
  id: 1, code: 'TRK-0001', device_id: 'AEGIS-01', device_name: 'Inlet Gorong-gorong Jl. Margonda', location_label: 'Inlet',
  kelurahan: 'Bali Mester', latitude: -6.21, longitude: 106.86, task_type: 'blockage_persistent', priority: 'kritis',
  status: 'open', title: 'Sumbatan persisten', description: null, delta_h_cm: 15, fill_pct: 90,
  photo_url: null, assigned_to: null, assigned_name: null, created_at: '2026-10-24T01:00:00Z', claimed_at: null,
  completed_at: null, completion_note: null, escalation_level: 0, escalation_label: 'Petugas', age_minutes: 12, report_id: null,
  ...over,
})

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function renderWith(ui: React.ReactNode, path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            <Route path="*" element={ui} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </MemoryRouter>,
  )
}

describe('Daftar Tugas Prioritas (Figma)', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.unstubAllGlobals())

  it('menampilkan kartu tugas dengan lencana, kode, air, isi kontainer, dan tombol utama', async () => {
    const tasks = [
      task({}),
      task({ id: 2, code: 'TRK-0002', device_name: 'Saluran Primer Jl. Juanda', task_type: 'container_full', priority: 'penuh', delta_h_cm: 2, fill_pct: 100 }),
    ]
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, tasks)))
    renderWith(<TasksPage />)

    expect(await screen.findByText('Inlet Gorong-gorong Jl. Margonda')).toBeInTheDocument()
    expect(screen.getByText('#TRK-0001')).toBeInTheDocument()
    expect(screen.getByText('+15cm')).toBeInTheDocument()
    expect(screen.getByText('90%')).toBeInTheDocument()
    expect(screen.getByText('100%')).toBeInTheDocument()
    expect(screen.queryByText(/kg$/)).not.toBeInTheDocument()  // tanpa sensor berat (D14)
    expect(screen.getByRole('button', { name: 'Ambil Kontainer' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Detail' })).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Semua' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('memuat ulang dengan kategori Kritis dan menampilkan keadaan kosong', async () => {
    const fetchMock = vi.fn(async (url: string) => jsonResponse(200, url.includes('category=kritis') ? [] : [task({})]))
    vi.stubGlobal('fetch', fetchMock)
    renderWith(<TasksPage />)
    await screen.findByText('#TRK-0001')
    await userEvent.click(screen.getByRole('button', { name: 'Kritis' }))
    expect(await screen.findByText('Tidak ada tugas')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/tasks?category=kritis', expect.anything())
  })

  it('menampilkan pesan galat yang dapat dicoba lagi', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(500, { detail: 'Basis data tidak tersedia' })))
    renderWith(<TasksPage />)
    expect(await screen.findByText('Basis data tidak tersedia')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Coba lagi/ })).toBeInTheDocument()
  })

  it('menampilkan data terakhir saat server tidak terjangkau', async () => {
    localStorage.setItem('aegis.cache:/api/tasks?category=semua', JSON.stringify({ data: [task({})], savedAt: '2026-10-24T01:30:00Z' }))
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    renderWith(<TasksPage />)
    expect(await screen.findByText(/Server tidak terjangkau/)).toBeInTheDocument()
    expect(screen.getByText('#TRK-0001')).toBeInTheDocument()
  })
})

describe('Halaman masuk', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.unstubAllGlobals())

  it('menampilkan pesan dari server saat kata sandi salah', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(401, { detail: 'Email atau kata sandi salah.' })))
    renderWith(<LoginPage />, '/masuk')
    await userEvent.type(screen.getByLabelText('Email'), 'petugas@aegis.local')
    await userEvent.type(screen.getByLabelText('Kata sandi'), 'salah')
    await userEvent.click(screen.getByRole('button', { name: /Masuk/ }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Email atau kata sandi salah.'))
  })
})
