"""Tes pipeline model prediksi risiko (PR-01..PR-04).

Data uji kecil dibuat langsung di tes atau dengan generator SIMULASI; metriknya tidak bermakna sebagai
kinerja lapangan. Yang diuji: label benar, tanpa kebocoran waktu, format kalimat, aturan kecukupan
data, dan jalur ujung ke ujung (CSV → fitur → model → prediksi).
"""

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

pytest.importorskip("lightgbm")
pytest.importorskip("sklearn")

from aegis_prediksi import data as data_mod  # noqa: E402
from aegis_prediksi import fitur, jelaskan, label, model, prediksi, simulasi  # noqa: E402

T0 = pd.Timestamp("2026-01-05 00:00:00")  # Senin, UTC tanpa zona


def _kejadian(baris):
    return pd.DataFrame([(T0 + pd.Timedelta(minutes=m), d, d, j, "info", 0.0, det or {})
                         for m, d, j, det in baris],
                        columns=["waktu_utc", "device_id", "nama", "jenis", "tingkat", "delta_h_cm", "detail"])


def _data_kecil(kejadian_baris, cuaca_baris=(), jam=72, market="1"):
    perangkat = pd.DataFrame([{"device_id": "A", "nama": "A", "kelurahan": "K", "adm4_code": "X",
                               "jenis_lokasi": "pasar", "hari_pasar": market, "lebar_saluran_cm": 40.0,
                               "kedalaman_saluran_cm": 60.0, "ambang_dh_cm": 5.0, "kepadatan": "tinggi",
                               "jarak_pasar_m": 50.0, "jarak_tps_m": 900.0, "sampah_dominan": "plastik",
                               "data_demo": "ya"}])
    tel = pd.DataFrame({"jam_utc": pd.date_range(T0, periods=jam, freq="1h"), "device_id": "A",
                        "dh_rata_cm": np.linspace(1, 4, jam), "dh_maks_cm": np.linspace(1.5, 4.5, jam),
                        "isi_maks_pct": 10.0, "isi_akhir_pct": 10.0, "sampel": 720})
    cuaca = pd.DataFrame(list(cuaca_baris), columns=["adm4_code", "slot_utc", "diambil_utc", "hujan_mm", "suhu_c",
                                                     "kelembapan_pct"])
    return data_mod.DataLatih(perangkat, tel, _kejadian(kejadian_baris), cuaca, "uji")


# ------------------------------------------------------------------ PR-04 label
def test_label_kejadian_terverifikasi():
    k = _kejadian([
        (60, "A", "blockage_detected", {"cv_class": "sedang"}), (62, "A", "cycle_complete", None),     # terverifikasi
        (300, "A", "blockage_detected", None), (303, "A", "cycle_failed", None),                       # persisten
        (600, "A", "blockage_detected", {"cv_class": "bersih"}), (602, "A", "cycle_complete", None),   # lonjakan debit
        (900, "A", "blockage_detected", None), (990, "A", "cycle_complete", None),                     # lewat 30 menit
    ])
    ev = label.kejadian_terverifikasi(k)
    assert list(ev["jenis"]) == ["terverifikasi", "persisten"]
    assert list(ev["waktu"]) == [T0 + pd.Timedelta(minutes=60), T0 + pd.Timedelta(minutes=300)]


# -------------------------------------------------------------- fitur & waktu
def test_fitur_tanpa_kebocoran_dan_label_jendela():
    cuaca = [("X", T0 + pd.Timedelta(hours=3), T0 + pd.Timedelta(minutes=5), 7.0, 28.0, 80.0),
             # prakiraan yang baru diambil jam 10 tidak boleh dipakai observasi sebelum jam 10
             ("X", T0 + pd.Timedelta(hours=12), T0 + pd.Timedelta(hours=10), 50.0, 28.0, 80.0)]
    d = _data_kecil([(9 * 60 + 30, "A", "blockage_detected", None), (9 * 60 + 32, "A", "cycle_complete", None)], cuaca)
    obs = fitur.bangun_observasi(d).set_index("waktu")
    jam = lambda h: T0 + pd.Timedelta(hours=h)  # noqa: E731
    # observasi akhir jam ke-2: slot 03–06 masuk 6 jam ke depan; prakiraan jam 10 belum ada
    assert obs.loc[jam(2), "hujan_prakiraan_6j"] == 7.0 and obs.loc[jam(2), "hujan_prakiraan_24j"] == 7.0
    assert obs.loc[jam(11), "hujan_prakiraan_6j"] == 50.0  # setelah jam 10, prakiraan baru dipakai
    # kejadian 09.30 belum terhitung pada jam 9, sudah pada jam 10
    assert obs.loc[jam(9), "sumbatan_7h"] == 0 and obs.loc[jam(10), "sumbatan_7h"] == 1
    assert np.isnan(obs.loc[jam(9), "jeda_pembersihan_jam"]) and obs.loc[jam(10), "jeda_pembersihan_jam"] < 1
    # label 6 jam: positif untuk waktu 04..09 (kejadian 09.30 dalam (w, w+6]), negatif setelahnya
    assert obs.loc[jam(4), "y_6"] == 1 and obs.loc[jam(9), "y_6"] == 1
    assert obs.loc[jam(3), "y_6"] == 0 and obs.loc[jam(10), "y_6"] == 0
    # jendela label yang melewati akhir data tidak diberi label
    assert np.isnan(obs.loc[jam(70), "y_6"])


def test_fitur_temporal_hari_pasar_wib():
    obs = fitur.bangun_observasi(_data_kecil([], jam=48, market="1")).set_index("waktu")
    # 2026-01-05 adalah Senin; jam 17.00 UTC Senin = 00.00 WIB Selasa → bukan hari pasar (1 = Senin)
    assert obs.loc[T0 + pd.Timedelta(hours=16), "hari_pasar"] == 1
    assert obs.loc[T0 + pd.Timedelta(hours=17), "hari_pasar"] == 0
    assert obs["musim_hujan"].eq(1).all() and obs["lokasi_pasar"].eq(1).all()


def test_bagi_waktu_berjeda_sebesar_horizon():
    obs = pd.DataFrame({"waktu": pd.date_range(T0, periods=1000, freq="1h"), "device_id": "A"})
    latih, val, uji = model.bagi_waktu(obs, 24)
    assert val["waktu"].min() - latih["waktu"].max() > pd.Timedelta(hours=24)
    assert uji["waktu"].min() - val["waktu"].max() > pd.Timedelta(hours=24)


def test_data_belum_cukup_ditolak():
    obs = fitur.bangun_observasi(_data_kecil([(60, "A", "blockage_detected", None), (61, "A", "cycle_complete", None)]))
    alasan = model.cek_kecukupan(obs[obs["y_6"].notna()], 6)
    assert any("hari" in a for a in alasan) and any("positif" in a for a in alasan) and any("titik" in a for a in alasan)


# ------------------------------------------------------------------ PR-03 kalimat
def test_kalimat_mengikuti_contoh_proposal():
    x = pd.Series(0.0, index=fitur.FITUR)
    x["hujan_prakiraan_6j"], x["jeda_pembersihan_jam"], x["hari_pasar"] = 40.0, 144.0, 1.0
    kontrib = np.zeros(len(fitur.FITUR))
    for f, v in (("hujan_prakiraan_6j", 0.9), ("jeda_pembersihan_jam", 0.6), ("hari_pasar", 0.3), ("musim_hujan", -0.2)):
        kontrib[fitur.FITUR.index(f)] = v
    assert jelaskan.kalimat(0.78, kontrib, x, prevalensi=0.1) == (
        "Risiko titik ini meningkat menjadi 78% karena prakiraan hujan 40 mm dalam 6 jam ke depan, "
        "jeda 6 hari sejak pembersihan terakhir, dan bertepatan dengan hari pasar.")
    assert jelaskan.kalimat(0.05, kontrib, x, prevalensi=0.1) == "Risiko titik ini 5%, tidak di atas rata-rata (10%)."
    assert jelaskan.frasa("hari_pasar", 0.0) is None and jelaskan.frasa("jam_sin", 0.5) is None


# ------------------------------------------------------- ujung ke ujung (SIMULASI)
def test_pipeline_ujung_ke_ujung_dengan_data_simulasi(tmp_path):
    d = simulasi.buat(hari=100, unit=6, seed=7)
    assert d.simulasi and d.perangkat["nama"].str.contains("SIMULASI").all()
    data_mod.tulis_folder(d, tmp_path / "data")
    d2 = data_mod.baca_folder(tmp_path / "data")  # jalur CSV yang sama dengan ekspor backend
    assert d2.simulasi and len(d2.kejadian) == len(d.kejadian)

    laporan = model.latih_semua(d2, k=2, folder_model=tmp_path / "model")
    assert laporan["data_simulasi"] and "SIMULASI" in laporan["catatan"]
    dilatih = [r for r in laporan["horizon"].values() if r["status"] == "dilatih"]
    assert dilatih, laporan["horizon"]
    for r in dilatih:
        for kunci in ("pr_auc", "roc_auc", "brier", "precision_at_k", "lead_time"):
            assert kunci in r["gbm"] and kunci in r["lr"]
        assert isinstance(r["layak_diterapkan"], bool)
        assert set(r["kontribusi_kelompok"]["per_kelompok"]) == set(fitur.KELOMPOK)

    hasil = prediksi.prediksi_terbaru(d2, tmp_path / "model")
    assert len(hasil) == 6 and hasil.filter(like="risiko_").stack().between(0, 1).all()
    assert hasil.filter(like="penjelasan_").stack().str.startswith("Risiko titik ini").all()
