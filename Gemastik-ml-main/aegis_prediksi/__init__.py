"""Pipeline model prediksi risiko sumbatan (P §6.5.3).

Klasifikasi biner per titik per jam: peluang kejadian sumbatan terverifikasi dalam 6, 12, dan 24 jam
ke depan. Regresi logistik menjadi baseline; model utama gradient boosting (LightGBM) hanya layak
diterapkan bila PR-AUC-nya mengungguli baseline. Keluaran disertai kalimat kontribusi fitur (SHAP).

Alur data:
    ekspor CSV backend (atau generator simulasi)  →  data.baca_folder
    →  label.kejadian_terverifikasi (PR-04)  →  fitur.bangun_observasi (Gbr 6.5.3.1)
    →  model.latih_semua (PR-01, PR-02)  →  jelaskan.kalimat (PR-03)
"""

HORIZON_JAM = (6, 12, 24)
