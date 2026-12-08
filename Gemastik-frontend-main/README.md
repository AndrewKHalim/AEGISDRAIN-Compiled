# AEGIS Drain — Frontend

Aplikasi web progresif (React + TypeScript + Vite) untuk tiga peran: portal warga, aplikasi petugas
(bisa luring), dan dashboard dinas/admin. Data diambil dari API di repo `Gemastik-backend`.

## Menjalankan

```bash
npm install
npm run dev        # http://localhost:5173, API di http://localhost:8000
npm test           # uji unit (Vitest)
npm run build      # build produksi ke dist/
```

Backend harus berjalan lebih dulu (lihat `Gemastik-backend`).
