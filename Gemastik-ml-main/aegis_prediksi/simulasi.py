"""Generator data SIMULASI untuk menguji pipeline prediksi ujung ke ujung.

BUKAN data lapangan. Data dibangkitkan dari model sederhana yang dikarang untuk pengujian:
- hujan per kelurahan: kejadian hujan regional berpola musim (Nov–Apr lebih basah) dan sore hari;
- prakiraan BMKG tiruan: diambil tiap beberapa jam, galatnya membesar dengan jarak waktu prakiraan,
  dengan alarm palsu dan kejadian terlewat;
- sampah di rake bertambah lebih cepat saat hujan, hari pasar, kepadatan tinggi, dan saluran sempit,
  ditambah sumbatan mendadak oleh benda besar yang sulit diprediksi dari tren;
  Δh naik seiring sampah; sumbatan terdeteksi bila Δh > ambang; siklus pembersihan berhasil ~92%;
  sebagian unit punya siklus preventif terjadwal; kontainer penuh lalu diangkut petugas.

Keluarannya memakai skema ekspor backend yang sama persis (`data.TABEL`), sehingga jalur
ekspor → label → fitur → model yang diuji di sini sama dengan jalur untuk data piloting.
Metrik model dari data ini hanya membuktikan pipeline berjalan; TIDAK mencerminkan kinerja di saluran.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from .data import DataLatih
from .fitur import MUSIM_HUJAN, WIB

SUMBER = ("SIMULASI — dibuat aegis_prediksi.simulasi (seed={seed}, {hari} hari, {unit} unit, mulai {mulai}). "
          "BUKAN data lapangan; metrik darinya tidak mencerminkan kinerja di saluran.")

_KEPADATAN = {"pasar": ["tinggi", "sangat_tinggi"], "permukiman": ["sedang", "tinggi", "sangat_tinggi"],
              "gorong_gorong": ["sedang", "tinggi"], "tps": ["sedang", "tinggi"]}
_SAMPAH = {"pasar": ["kemasan_makanan", "plastik", "campuran"], "permukiman": ["plastik", "kemasan_makanan", "campuran"],
           "gorong_gorong": ["daun_ranting", "plastik"], "tps": ["campuran", "plastik"]}
_KALI_JENIS = {"pasar": 1.5, "permukiman": 1.0, "gorong_gorong": 0.8, "tps": 1.4}
_KALI_PADAT = {"sedang": 0.8, "tinggi": 1.1, "sangat_tinggi": 1.4}
_KALI_SAMPAH = {"kemasan_makanan": 1.2, "plastik": 1.1, "campuran": 1.15, "daun_ranting": 0.9}
AMBANG = 5.0


def buat(hari: int = 240, unit: int = 12, seed: int = 42, mulai: str = "2025-10-01", kelurahan: int = 4,
         jam_ambil: int = 3) -> DataLatih:
    rng = np.random.default_rng(seed)
    jam = pd.date_range(pd.Timestamp(mulai), periods=hari * 24, freq="1h")  # UTC tanpa zona
    lokal = jam + WIB
    basah = np.asarray(lokal.month.isin(MUSIM_HUJAN))
    jam_lokal = lokal.hour.to_numpy()
    hari_lokal = lokal.day_of_week.to_numpy()

    kode = [f"SIM.{i:02d}" for i in range(1, kelurahan + 1)]
    hujan = _hujan(rng, len(jam), basah, jam_lokal, len(kode))
    cuaca = _prakiraan(rng, jam, hujan, kode, jam_ambil)

    perangkat, tel, kej = [], [], []
    for i in range(unit):
        p = _titik(rng, i, kode[i % len(kode)])
        perangkat.append(p)
        t, k = _jalankan_titik(rng, p, jam, hujan[i % len(kode)], jam_lokal, hari_lokal)
        tel.extend(t)
        kej.extend(k)

    sumber = SUMBER.format(seed=seed, hari=hari, unit=unit, mulai=mulai)
    return DataLatih(
        perangkat=pd.DataFrame(perangkat),
        telemetri_jam=pd.DataFrame(tel, columns=["jam_utc", "device_id", "dh_rata_cm", "dh_maks_cm", "isi_maks_pct",
                                                 "isi_akhir_pct", "sampel"]),
        kejadian=pd.DataFrame(kej, columns=["waktu_utc", "device_id", "nama", "jenis", "tingkat", "delta_h_cm",
                                            "detail"]).sort_values("waktu_utc", ignore_index=True),
        cuaca=cuaca,
        sumber=sumber,
    )


def _hujan(rng, n: int, basah, jam_lokal, k: int) -> np.ndarray:
    """Hujan per jam (mm) per kelurahan: kejadian regional + hujan lokal."""
    regional = np.zeros(n)
    sisa, intensitas = 0, 0.0
    for t in range(n):
        if sisa > 0:
            regional[t] = intensitas * rng.lognormal(0, 0.35)
            sisa -= 1
            continue
        peluang = (0.030 if basah[t] else 0.007) * (2.6 if 13 <= jam_lokal[t] <= 20 else 0.5)
        if rng.random() < peluang:
            sisa = int(rng.integers(1, 6))
            intensitas = rng.gamma(1.6, 4.5 if basah[t] else 2.5)
    out = np.zeros((k, n))
    for a in range(k):
        ikut = rng.random(n) < 0.75
        lokal = (rng.random(n) < 0.004) * rng.gamma(1.2, 2.0, n)
        out[a] = np.round(regional * ikut * rng.lognormal(0, 0.3, n) + lokal, 1)
    return out


def _prakiraan(rng, jam: pd.DatetimeIndex, hujan: np.ndarray, kode: list[str], jam_ambil: int) -> pd.DataFrame:
    n = len(jam)
    slot_hujan = hujan[:, : n - n % 3].reshape(len(kode), -1, 3).sum(axis=2)
    baris = []
    for t in range(0, n, jam_ambil):
        diambil = jam[t] + pd.Timedelta(minutes=5)
        s0 = t // 3
        for a, kd in enumerate(kode):
            for s in range(s0, min(s0 + 24, slot_hujan.shape[1])):  # ±3 hari, slot 3 jam
                jarak = max(0.0, (s * 3 - t))
                benar = slot_hujan[a, s]
                if benar > 0:
                    nilai = 0.0 if rng.random() < 0.12 + 0.004 * jarak else benar * rng.lognormal(0, 0.25 + 0.012 * jarak)
                else:
                    nilai = rng.gamma(1.2, 1.5) if rng.random() < 0.03 + 0.0015 * jarak else 0.0
                slot = jam[0] + pd.Timedelta(hours=3 * s)
                suhu = 28.0 + 3.5 * np.sin(2 * np.pi * ((slot + WIB).hour - 9) / 24) - 0.15 * benar
                baris.append((kd, slot, diambil, round(float(nilai), 1), round(float(suhu), 1),
                              round(float(min(98.0, 70 + 2.0 * benar + rng.normal(0, 4))), 1)))
    return pd.DataFrame(baris, columns=["adm4_code", "slot_utc", "diambil_utc", "hujan_mm", "suhu_c",
                                        "kelembapan_pct"])


def _titik(rng, i: int, adm4: str) -> dict:
    jenis = str(rng.choice(["pasar", "permukiman", "gorong_gorong", "tps"], p=[0.25, 0.45, 0.15, 0.15]))
    hari_pasar = "|".join(str(d) for d in sorted(rng.choice(range(1, 8), size=2, replace=False))) \
        if jenis == "pasar" else ""
    return {
        "device_id": f"SIM-{i + 1:02d}",
        "nama": f"Unit SIM-{i + 1:02d} (SIMULASI)",
        "kelurahan": f"Kelurahan {adm4}",
        "adm4_code": adm4,
        "jenis_lokasi": jenis,
        "hari_pasar": hari_pasar,
        "lebar_saluran_cm": float(rng.integers(30, 61)),
        "kedalaman_saluran_cm": float(rng.integers(40, 101)),
        "ambang_dh_cm": AMBANG,
        "kepadatan": str(rng.choice(_KEPADATAN[jenis])),
        "jarak_pasar_m": float(rng.integers(20, 150) if jenis == "pasar" else rng.integers(200, 2500)),
        "jarak_tps_m": float(rng.integers(10, 120) if jenis == "tps" else rng.integers(150, 2000)),
        "sampah_dominan": str(rng.choice(_SAMPAH[jenis])),
        "data_demo": "ya",
        "_preventif": bool(rng.random() < 0.5),
    }


def _jalankan_titik(rng, p: dict, jam, hujan, jam_lokal, hari_lokal):
    did, nama = p["device_id"], p["nama"]
    pasar = {int(x) for x in p["hari_pasar"].split("|") if x}
    laju_dasar = (0.030 * _KALI_JENIS[p["jenis_lokasi"]] * _KALI_PADAT[p["kepadatan"]]
                  * _KALI_SAMPAH[p["sampah_dominan"]] * (45.0 / p["lebar_saluran_cm"]))
    sampah, isi = rng.uniform(0, 2), rng.uniform(0, 30)
    angkut_pada, manual_pada, penuh_dilapor = None, None, False
    putus = set(rng.choice(len(jam), size=max(1, len(jam) // 200), replace=False).tolist())
    tel, kej = [], []

    def ev(t, menit, jenis, tingkat, dh, detail):
        kej.append((jam[t] + pd.Timedelta(minutes=menit), did, nama, jenis, tingkat, round(dh, 2), detail))

    for t in range(len(jam)):
        h3 = hujan[max(0, t - 3):t].sum()
        ramai = (hari_lokal[t] + 1) in pasar and 6 <= jam_lokal[t] <= 15
        masuk = laju_dasar * (1 + 1.2 * ramai) * (1 + 0.15 * hujan[t]) + 0.010 * _KALI_PADAT[p["kepadatan"]] * h3
        sampah += max(0.0, masuk * (1 + rng.normal(0, 0.3)))
        # Sumbatan mendadak oleh benda besar (kantong plastik, styrofoam) — sulit diprediksi dari tren
        if rng.random() < 0.004 * (1 + hujan[t] / 5) * (1 + ramai):
            sampah += rng.gamma(2.0, 3.0)
        lonjakan = 0.12 * hujan[t] if hujan[t] > 15 else 0.0
        dh_awal = max(0.1, 0.4 + 0.55 * sampah * (1 + 0.08 * hujan[t]) + lonjakan + rng.normal(0, 0.12))
        dh_akhir, isi_awal = dh_awal, isi

        if manual_pada is not None and t >= manual_pada:  # pembersihan manual setelah sumbatan persisten
            angkat = sampah * 0.9
            sampah -= angkat
            isi = min(100.0, isi + angkat * 3.0)
            ev(t, 20, "cycle_complete", "info", dh_awal, {"reason": "perintah_manual", "attempts": 1,
                                                          "fill_delta_pct": round(angkat * 3.0, 1)})
            manual_pada = None
            dh_akhir = max(0.1, 0.4 + 0.55 * sampah)
        elif dh_awal > AMBANG and manual_pada is None:
            menit = int(rng.integers(5, 45))
            bersih = sampah < 4 and lonjakan > 0
            kelas = "bersih" if bersih else ("berat" if sampah > 12 else "sedang")
            ev(t, menit, "blockage_detected", "warning", dh_awal,
               {"threshold_cm": AMBANG, "duration_s": int(rng.integers(30, 90)), "cv_class": kelas,
                "cv_confidence": round(float(rng.uniform(0.55, 0.95)), 2), "cv_source": "simulasi"})
            ev(t, menit + 1, "cycle_start", "info", dh_awal, {"reason": "ambang_operasi", "attempt": 1})
            if rng.random() < max(0.6, 0.92 - 0.02 * max(0.0, sampah - 10)):
                angkat = sampah * rng.uniform(0.85, 0.95)
                sampah -= angkat
                isi = min(100.0, isi + angkat * 3.0)
                dh_akhir = max(0.1, 0.4 + 0.55 * sampah + rng.normal(0, 0.1))
                ev(t, menit + 2, "cycle_complete", "info", dh_akhir,
                   {"reason": "ambang_operasi", "attempts": 1, "fill_delta_pct": round(isi - isi_awal, 1),
                    "delta_h_before": round(dh_awal, 2), "delta_h_after": round(dh_akhir, 2)})
            else:
                ev(t, menit + 3, "cycle_failed", "critical", dh_awal, {"attempts": 3, "reason": "dh_tidak_turun"})
                manual_pada = t + int(rng.integers(2, 9))
        elif p["_preventif"] and jam_lokal[t] == 5 and (t // 24) % 3 == 0:
            angkat = sampah * 0.8
            sampah -= angkat
            isi = min(100.0, isi + angkat * 3.0)
            dh_akhir = max(0.1, 0.4 + 0.55 * sampah)
            ev(t, 0, "cycle_start", "info", dh_awal, {"reason": "jadwal_preventif", "attempt": 1})
            ev(t, 1, "cycle_complete", "info", dh_akhir, {"reason": "jadwal_preventif", "attempts": 1,
                                                          "fill_delta_pct": round(isi - isi_awal, 1)})

        if isi >= 100.0 and not penuh_dilapor:
            ev(t, 50, "container_full", "warning", dh_akhir, {"fill_pct": round(isi, 1), "threshold_pct": 100.0})
            penuh_dilapor, angkut_pada = True, t + int(rng.integers(3, 13))
        if angkut_pada is not None and t >= angkut_pada:
            isi, penuh_dilapor, angkut_pada = 0.0, False, None

        if t in putus:
            continue
        rata = (dh_awal + dh_akhir) / 2
        tel.append((jam[t], did, round(rata, 2), round(max(dh_awal, rata) + abs(rng.normal(0, 0.2)), 2),
                    round(max(isi, isi_awal), 1), round(isi, 1), 720))
    return tel, kej
