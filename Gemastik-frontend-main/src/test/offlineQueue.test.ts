import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('antrean aksi luring', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.resetModules()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('menyimpan aksi saat jaringan gagal lalu mengirimnya saat pulih', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetchMock)
    const q = await import('../api/offlineQueue')

    const res = await q.performAction('POST', '/api/tasks/7/claim', {}, 'Ambil TRK-0007')
    expect(res.queued).toBe(true)
    expect(q.getQueue()).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem('aegis.offline-queue')!)).toHaveLength(1)

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { id: 7, status: 'in_progress' }))
    const flushed = await q.flushQueue()
    expect(flushed.sent).toBe(1)
    expect(q.getQueue()).toHaveLength(0)
    expect(fetchMock).toHaveBeenLastCalledWith('/api/tasks/7/claim', expect.objectContaining({ method: 'POST' }))
  })

  it('membuang aksi yang ditolak server (4xx) agar antrean tidak macet', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetchMock)
    const q = await import('../api/offlineQueue')
    await q.performAction('POST', '/api/tasks/9/claim', {}, 'Ambil TRK-0009')

    fetchMock.mockResolvedValueOnce(jsonResponse(409, { detail: "Tugas sudah berstatus 'done'." }))
    const flushed = await q.flushQueue()
    expect(flushed.sent).toBe(0)
    expect(flushed.dropped[0].lastError).toContain('done')
    expect(q.getQueue()).toHaveLength(0)
  })

  it('mengantrekan aksi saat proxy membalas 502 karena backend mati', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Bad Gateway', { status: 502 })))
    const q = await import('../api/offlineQueue')
    const res = await q.performAction('POST', '/api/tasks/3/claim', {}, 'Ambil TRK-0003')
    expect(res.queued).toBe(true)
    expect(q.getQueue()).toHaveLength(1)
  })

  it('tidak mengantrekan galat validasi; galat diteruskan ke pengguna', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(403, { detail: 'Peran tidak berwenang.' })))
    const q = await import('../api/offlineQueue')
    await expect(q.performAction('POST', '/api/tasks/1/claim', {}, 'x')).rejects.toThrow('Peran tidak berwenang.')
    expect(q.getQueue()).toHaveLength(0)
  })
})
