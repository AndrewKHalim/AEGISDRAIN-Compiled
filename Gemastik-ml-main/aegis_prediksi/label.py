"""Label otomatis dari siklus terverifikasi (PR-04; P §6.4.2 dan §6.5.3).

Satu kejadian sumbatan terverifikasi = event `blockage_detected` (Δh melewati ambang selama periode
debounce) yang diikuti, pada perangkat yang sama dan dalam `jendela_menit`, oleh:
  - `cycle_complete` — siklus berhasil dan terverifikasi (kontainer bertambah, Δh turun), atau
  - `cycle_failed` — sumbatan persisten setelah 3 percobaan (butuh intervensi manual).
Kejadian yang konfirmasi visualnya (Lapis 2) menyatakan rake bersih (`cv_class == "bersih"`)
dianggap lonjakan debit, bukan sumbatan, dan tidak dihitung.
"""

from __future__ import annotations

import numpy as np
import pandas as pd


def kejadian_terverifikasi(kejadian: pd.DataFrame, jendela_menit: float = 30.0) -> pd.DataFrame:
    """Kembalikan DataFrame [device_id, waktu, jenis] — `waktu` = saat sumbatan terdeteksi."""
    k = kejadian.sort_values("waktu_utc")
    out = []
    jendela = pd.Timedelta(minutes=jendela_menit)
    for did, grup in k.groupby("device_id", sort=False):
        mulai = grup[grup["jenis"] == "blockage_detected"]
        akhir = grup[grup["jenis"].isin(["cycle_complete", "cycle_failed"])]
        if mulai.empty or akhir.empty:
            continue
        t_akhir = akhir["waktu_utc"].to_numpy()
        for _, b in mulai.iterrows():
            if (b["detail"] or {}).get("cv_class") == "bersih":
                continue
            i = np.searchsorted(t_akhir, b["waktu_utc"].to_datetime64(), side="left")
            if i < len(t_akhir) and t_akhir[i] - b["waktu_utc"].to_datetime64() <= jendela.to_timedelta64():
                jenis = "terverifikasi" if akhir.iloc[i]["jenis"] == "cycle_complete" else "persisten"
                out.append((did, b["waktu_utc"], jenis))
    return pd.DataFrame(out, columns=["device_id", "waktu", "jenis"])
