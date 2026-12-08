"""Kalimat penjelasan dari kontribusi fitur SHAP (PR-03; P §6.5.3).

LightGBM menghitung nilai SHAP pohon secara bawaan (`pred_contrib=True`), sehingga tidak perlu
pustaka `shap`. Tiga fitur dengan kontribusi positif terbesar diubah menjadi frasa yang dapat dipahami
petugas, mengikuti contoh proposal: "Risiko titik ini meningkat menjadi 78% karena prakiraan hujan 40 mm
dalam 6 jam ke depan, jeda 6 hari sejak pembersihan terakhir, dan bertepatan dengan hari pasar."
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd

from .fitur import FITUR, JENIS_LOKASI, SAMPAH

_KEPADATAN = {0: "rendah", 1: "sedang", 2: "tinggi", 3: "sangat tinggi"}
_LABEL_LOKASI = {"pasar": "kawasan pasar", "permukiman": "permukiman padat", "gorong_gorong": "inlet gorong-gorong",
                 "tps": "dekat TPS", "lainnya": "lokasi lainnya"}


def _angka(v: float, digit: int = 0) -> str:
    return f"{v:,.{digit}f}".replace(",", "X").replace(".", ",").replace("X", ".")


def frasa(fitur: str, v: float) -> str | None:
    """Frasa untuk satu fitur bernilai `v`; None bila fitur tidak layak disebut (mis. penanda bernilai 0)."""
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return None
    if fitur.startswith("hujan_prakiraan_"):
        jam = fitur.rsplit("_", 1)[1].rstrip("j")
        return f"prakiraan hujan {_angka(v)} mm dalam {jam} jam ke depan" if v > 0 else None
    if fitur.startswith("hujan_lalu_"):
        jam = fitur.rsplit("_", 1)[1].rstrip("j")
        return f"hujan sekitar {_angka(v)} mm dalam {jam} jam terakhir" if v > 0 else None
    if fitur == "hujan_maks_24j":
        return f"hujan hingga {_angka(v)} mm per 3 jam dalam sehari terakhir" if v > 0 else None
    if fitur == "jeda_pembersihan_jam":
        return (f"jeda {_angka(v / 24)} hari sejak pembersihan terakhir" if v >= 48
                else f"jeda {_angka(v)} jam sejak pembersihan terakhir")
    teks = {
        "dh_terkini": f"selisih muka air saat ini {_angka(v, 1)} cm",
        "dh_rata_24j": f"selisih muka air rata-rata {_angka(v, 1)} cm dalam 24 jam",
        "dh_maks_24j": f"selisih muka air sempat {_angka(v, 1)} cm dalam 24 jam",
        "laju_dh_3j": f"selisih muka air naik {_angka(v, 1)} cm per jam" if v > 0 else None,
        "sumbatan_7h": f"{_angka(v)} kejadian sumbatan dalam 7 hari terakhir" if v > 0 else None,
        "siklus_7h": f"{_angka(v)} siklus pembersihan dalam 7 hari terakhir",
        "isi_kontainer": f"kontainer terisi {_angka(v)}%",
        "laju_isi_24j": f"isi kontainer bertambah {_angka(v, 1)}% per jam" if v > 0 else None,
        "hari_pasar": "bertepatan dengan hari pasar" if v >= 0.5 else None,
        "musim_hujan": "sedang musim hujan" if v >= 0.5 else None,
        "kepadatan_ord": f"permukiman berkepadatan {_KEPADATAN.get(int(round(v)), '?')}",
        "jarak_pasar_m": f"berjarak {_angka(v)} m dari pasar",
        "jarak_tps_m": f"berjarak {_angka(v)} m dari TPS",
        "lebar_saluran_cm": f"saluran selebar {_angka(v)} cm",
        "kedalaman_saluran_cm": f"saluran sedalam {_angka(v)} cm",
    }
    if fitur in teks:
        return teks[fitur]
    for j in JENIS_LOKASI:
        if fitur == f"lokasi_{j}":
            return f"berada di {_LABEL_LOKASI[j]}" if v >= 0.5 else None
    for s in SAMPAH:
        if fitur == f"sampah_{s}":
            return f"sampah dominan {s.replace('_', ' ')}" if v >= 0.5 else None
    return None  # fitur siklus jam/hari (sin/cos) tidak diterjemahkan


def kalimat(peluang: float, kontribusi: np.ndarray, x: pd.Series, prevalensi: float, maks: int = 3) -> str:
    """`kontribusi` = satu baris keluaran pred_contrib tanpa kolom bias, urutan `FITUR`."""
    urut = np.argsort(-kontribusi)
    alasan = []
    for i in urut:
        if kontribusi[i] <= 0 or len(alasan) >= maks:
            break
        f = frasa(FITUR[i], float(x[FITUR[i]]))
        if f and f not in alasan:
            alasan.append(f)
    persen = f"{_angka(peluang * 100)}%"
    if peluang <= prevalensi or not alasan:
        return f"Risiko titik ini {persen}, tidak di atas rata-rata ({_angka(prevalensi * 100)}%)."
    daftar = alasan[0] if len(alasan) == 1 else ", ".join(alasan[:-1]) + (", dan " if len(alasan) > 2 else " dan ") + alasan[-1]
    return f"Risiko titik ini meningkat menjadi {persen} karena {daftar}."
