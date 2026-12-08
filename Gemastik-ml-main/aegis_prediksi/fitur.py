"""Fitur masukan lima kelompok (P Gbr 6.5.3.1) dan label per horizon.

Satu observasi = satu titik pada akhir satu jam (`waktu`). Semua fitur hanya memakai data yang sudah
ada pada `waktu` (tanpa kebocoran masa depan); label = ada kejadian terverifikasi dalam (waktu, waktu+H].

Penyesuaian terhadap tabel proposal, dicatat apa adanya:
- Akumulasi hujan lampau memakai estimasi BMKG (prakiraan terakhir sebelum tiap slot), resolusi 3 jam,
  sehingga tersedia 3/6/12/24 jam (bukan 1 jam) sampai ada penakar hujan di lokasi.
- "Laju pertambahan berat kontainer" diganti laju pertambahan isi kontainer (%/jam), karena alat
  tidak memakai sensor berat (keputusan D14).
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from . import HORIZON_JAM
from .data import DataLatih
from .label import kejadian_terverifikasi

JENIS_LOKASI = ("pasar", "permukiman", "gorong_gorong", "tps", "lainnya")
SAMPAH = ("plastik", "daun_ranting", "styrofoam", "kemasan_makanan", "kain", "kertas", "campuran")
KEPADATAN = {"rendah": 0, "sedang": 1, "tinggi": 2, "sangat_tinggi": 3}
MUSIM_HUJAN = (11, 12, 1, 2, 3, 4)  # pola umum Jakarta; bulan transisi bisa bergeser per tahun
WIB = pd.Timedelta(hours=7)
SLOT = pd.Timedelta(hours=3)

KELOMPOK = {
    "meteorologi": ["hujan_prakiraan_6j", "hujan_prakiraan_12j", "hujan_prakiraan_24j", "hujan_lalu_3j",
                    "hujan_lalu_6j", "hujan_lalu_12j", "hujan_lalu_24j", "hujan_maks_24j"],
    "riwayat_hidrolik": ["dh_terkini", "dh_rata_24j", "dh_maks_24j", "laju_dh_3j", "sumbatan_7h"],
    "operasional": ["jeda_pembersihan_jam", "siklus_7h", "isi_kontainer", "laju_isi_24j"],
    "temporal": ["jam_sin", "jam_cos", "hari_sin", "hari_cos", "hari_pasar", "musim_hujan"],
    "karakteristik_titik": (["lebar_saluran_cm", "kedalaman_saluran_cm", "kepadatan_ord", "jarak_pasar_m",
                             "jarak_tps_m"] + [f"lokasi_{j}" for j in JENIS_LOKASI]
                            + [f"sampah_{s}" for s in SAMPAH]),
}
FITUR = [f for daftar in KELOMPOK.values() for f in daftar]


def bangun_observasi(data: DataLatih, horizon: tuple[int, ...] = HORIZON_JAM) -> pd.DataFrame:
    tel = _hidrolik_operasional(data)
    tel = _dari_kejadian(tel, data.kejadian)
    tel = _meteorologi(tel, data)
    tel = _temporal_titik(tel, data.perangkat)
    tel = _label(tel, data, horizon)
    return tel.reset_index(drop=True)


# ----------------------------------------------------------------- per kelompok
def _hidrolik_operasional(data: DataLatih) -> pd.DataFrame:
    hasil = []
    for did, g in data.telemetri_jam.groupby("device_id"):
        g = g.set_index("jam_utc").sort_index()
        g = g[~g.index.duplicated(keep="last")]
        grid = g.reindex(pd.date_range(g.index.min(), g.index.max(), freq="1h"))
        f = pd.DataFrame(index=grid.index)
        f["device_id"] = did
        f["sampel"] = grid["sampel"]
        f["dh_terkini"] = grid["dh_rata_cm"]
        f["dh_rata_24j"] = grid["dh_rata_cm"].rolling(24, min_periods=1).mean()
        f["dh_maks_24j"] = grid["dh_maks_cm"].rolling(24, min_periods=1).max()
        f["laju_dh_3j"] = (grid["dh_rata_cm"] - grid["dh_rata_cm"].shift(3)) / 3
        f["isi_kontainer"] = grid["isi_akhir_pct"]
        f["laju_isi_24j"] = grid["isi_akhir_pct"].diff().clip(lower=0).rolling(24, min_periods=1).sum() / 24
        f["waktu"] = f.index + pd.Timedelta(hours=1)  # akhir jam agregasi
        hasil.append(f[f["sampel"] > 0])
    return pd.concat(hasil, ignore_index=True)


def _dari_kejadian(tel: pd.DataFrame, kejadian: pd.DataFrame) -> pd.DataFrame:
    tel = tel.copy()
    tel["sumbatan_7h"] = 0.0
    tel["siklus_7h"] = 0.0
    tel["jeda_pembersihan_jam"] = np.nan
    minggu = np.timedelta64(7, "D")
    for did, idx in tel.groupby("device_id").groups.items():
        w = tel.loc[idx, "waktu"].to_numpy(dtype="datetime64[ns]")
        k = kejadian[kejadian["device_id"] == did]
        sumbat = np.sort(k.loc[k["jenis"] == "blockage_detected", "waktu_utc"].to_numpy(dtype="datetime64[ns]"))
        siklus = np.sort(k.loc[k["jenis"] == "cycle_complete", "waktu_utc"].to_numpy(dtype="datetime64[ns]"))
        tel.loc[idx, "sumbatan_7h"] = (np.searchsorted(sumbat, w, "right")
                                       - np.searchsorted(sumbat, w - minggu, "right"))
        tel.loc[idx, "siklus_7h"] = (np.searchsorted(siklus, w, "right")
                                     - np.searchsorted(siklus, w - minggu, "right"))
        j = np.searchsorted(siklus, w, "right") - 1
        jeda = np.full(len(w), np.nan)
        ada = j >= 0
        jeda[ada] = (w[ada] - siklus[j[ada]]) / np.timedelta64(1, "h")
        tel.loc[idx, "jeda_pembersihan_jam"] = jeda
    return tel


def _meteorologi(tel: pd.DataFrame, data: DataLatih) -> pd.DataFrame:
    kolom = KELOMPOK["meteorologi"]
    tel = tel.copy()
    tel["adm4_code"] = tel["device_id"].map(data.perangkat.set_index("device_id")["adm4_code"])
    bagian = []
    for kode, grup in data.cuaca.groupby("adm4_code"):
        waktu = np.unique(tel.loc[tel["adm4_code"] == kode, "waktu"].to_numpy())
        if not len(waktu):
            continue
        indeks = _indeks_cuaca(grup)
        nilai = np.array([_cuaca_pada(w, *indeks) for w in waktu])
        df = pd.DataFrame(nilai, columns=kolom)
        df["adm4_code"], df["waktu"] = kode, waktu
        bagian.append(df)
    cuaca = pd.concat(bagian, ignore_index=True) if bagian else pd.DataFrame(columns=kolom + ["adm4_code", "waktu"])
    return tel.merge(cuaca, on=["adm4_code", "waktu"], how="left").drop(columns="adm4_code")


def _indeks_cuaca(grup: pd.DataFrame):
    """Prakiraan per waktu pengambilan, dan estimasi hujan per slot (prakiraan terakhir sebelum slot dimulai)."""
    g = grup.sort_values(["diambil_utc", "slot_utc"])
    waktu_ambil, per_ambil = [], []
    for t, x in g.groupby("diambil_utc", sort=True):
        waktu_ambil.append(np.datetime64(t))
        per_ambil.append((x["slot_utc"].to_numpy(), x["hujan_mm"].to_numpy(dtype=float)))
    sebelum = g[g["diambil_utc"] <= g["slot_utc"]].sort_values("diambil_utc")
    estimasi = sebelum.groupby("slot_utc")["hujan_mm"].last().sort_index()
    return (np.array(waktu_ambil), per_ambil, estimasi.index.to_numpy(), estimasi.to_numpy(dtype=float))


def _cuaca_pada(w, waktu_ambil, per_ambil, est_t, est_v) -> list[float]:
    nilai = []
    i = np.searchsorted(waktu_ambil, w, "right") - 1
    for h in (6, 12, 24):
        if i < 0:
            nilai.append(np.nan)
            continue
        slot, hujan = per_ambil[i]
        # Sama dengan layanan risiko backend: slot yang belum berakhir dan dimulai sebelum w + H
        pilih = (slot + SLOT.to_timedelta64() > w) & (slot < w + np.timedelta64(h, "h"))
        nilai.append(float(hujan[pilih].sum()))
    hi = np.searchsorted(est_t, w, "left")
    for h in (3, 6, 12, 24):
        lo = np.searchsorted(est_t, w - np.timedelta64(h, "h"), "left")
        nilai.append(float(est_v[lo:hi].sum()) if hi > 0 else np.nan)
    lo24 = np.searchsorted(est_t, w - np.timedelta64(24, "h"), "left")
    nilai.append(float(est_v[lo24:hi].max()) if hi > lo24 else (0.0 if hi > 0 else np.nan))
    return nilai


def _temporal_titik(tel: pd.DataFrame, perangkat: pd.DataFrame) -> pd.DataFrame:
    tel = tel.copy()
    lokal = tel["waktu"] + WIB
    jam, hari = lokal.dt.hour, lokal.dt.day_of_week
    tel["jam_sin"], tel["jam_cos"] = np.sin(2 * np.pi * jam / 24), np.cos(2 * np.pi * jam / 24)
    tel["hari_sin"], tel["hari_cos"] = np.sin(2 * np.pi * hari / 7), np.cos(2 * np.pi * hari / 7)
    tel["musim_hujan"] = lokal.dt.month.isin(MUSIM_HUJAN).astype(float)

    p = perangkat.set_index("device_id")
    hari_pasar = p["hari_pasar"].fillna("").astype(str).map(
        lambda s: {int(x) for x in s.split("|") if x.strip().isdigit()})
    tel["hari_pasar"] = [float((h + 1) in hari_pasar.get(d, set())) for d, h in zip(tel["device_id"], hari)]
    tel["lebar_saluran_cm"] = tel["device_id"].map(p["lebar_saluran_cm"])
    tel["kedalaman_saluran_cm"] = tel["device_id"].map(p["kedalaman_saluran_cm"])
    tel["kepadatan_ord"] = tel["device_id"].map(p["kepadatan"].map(KEPADATAN))
    tel["jarak_pasar_m"] = tel["device_id"].map(p["jarak_pasar_m"])
    tel["jarak_tps_m"] = tel["device_id"].map(p["jarak_tps_m"])
    for j in JENIS_LOKASI:
        tel[f"lokasi_{j}"] = (tel["device_id"].map(p["jenis_lokasi"]) == j).astype(float)
    for s in SAMPAH:
        tel[f"sampah_{s}"] = (tel["device_id"].map(p["sampah_dominan"]) == s).astype(float)
    return tel


def _label(tel: pd.DataFrame, data: DataLatih, horizon: tuple[int, ...]) -> pd.DataFrame:
    tel = tel.copy()
    ev = kejadian_terverifikasi(data.kejadian)
    akhir_data = data.telemetri_jam["jam_utc"].max() + pd.Timedelta(hours=1)
    for h in horizon:
        tel[f"y_{h}"] = np.nan
    for did, idx in tel.groupby("device_id").groups.items():
        w = tel.loc[idx, "waktu"].to_numpy(dtype="datetime64[ns]")
        t = np.sort(ev.loc[ev["device_id"] == did, "waktu"].to_numpy(dtype="datetime64[ns]"))
        for h in horizon:
            dh = np.timedelta64(h, "h")
            y = (np.searchsorted(t, w + dh, "right") - np.searchsorted(t, w, "right")) > 0
            yv = y.astype(float)
            yv[w + dh > akhir_data.to_datetime64()] = np.nan  # jendela label melewati akhir data
            tel.loc[idx, f"y_{h}"] = yv
    return tel
