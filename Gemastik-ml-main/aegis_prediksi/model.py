"""Pelatihan dan evaluasi model prediksi (PR-01, PR-02; P §6.5.3).

- Pembagian data menurut WAKTU (latih → validasi → uji), dengan jeda sebesar horizon di antara
  bagian agar jendela label tidak bocor ke bagian berikutnya.
- Baseline: regresi logistik. Model utama: LightGBM (gradient boosting pohon keputusan),
  early stopping pada validasi. Tanpa pembobotan kelas, agar peluang yang ditampilkan tetap terkalibrasi.
- Metrik pada bagian uji: PR-AUC (utama), ROC-AUC, Brier, Precision@k pada pukul 06.00 WIB
  (k = jumlah titik yang sanggup didatangi dinas per hari), dan lead time peringatan.
- Aturan proposal: model utama hanya LAYAK DITERAPKAN bila PR-AUC-nya mengungguli baseline.
"""

from __future__ import annotations

import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, precision_recall_curve, roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from . import HORIZON_JAM
from .fitur import FITUR, KELOMPOK, WIB
from .label import kejadian_terverifikasi

MIN_POSITIF = 30   # kejadian positif minimum per horizon
MIN_HARI = 56      # rentang data minimum (8 minggu, mencakup variasi mingguan & beberapa episode hujan)
JAM_RENCANA = 6    # Precision@k dihitung pada pukul 06.00 WIB, saat dinas menyusun rencana harian


def cek_kecukupan(obs: pd.DataFrame, h: int, min_positif: int = MIN_POSITIF, min_hari: int = MIN_HARI) -> list[str]:
    alasan = []
    hari = (obs["waktu"].max() - obs["waktu"].min()) / pd.Timedelta(days=1) if len(obs) else 0.0
    if hari < min_hari:
        alasan.append(f"rentang data {hari:.0f} hari, minimal {min_hari} hari")
    positif = int(obs[f"y_{h}"].sum()) if len(obs) else 0
    if positif < min_positif:
        alasan.append(f"{positif} observasi positif, minimal {min_positif}")
    if obs["device_id"].nunique() < 2:
        alasan.append("kurang dari 2 titik")
    return alasan


def bagi_waktu(obs: pd.DataFrame, h: int, frac_uji: float = 0.25, frac_val: float = 0.2):
    t = obs["waktu"]
    t0, t1 = t.min(), t.max()
    batas_uji = t0 + (t1 - t0) * (1 - frac_uji)
    batas_val = t0 + (batas_uji - t0) * (1 - frac_val)
    jeda = pd.Timedelta(hours=h)
    latih = obs[t < batas_val - jeda]
    val = obs[(t >= batas_val) & (t < batas_uji - jeda)]
    uji = obs[t >= batas_uji]
    return latih, val, uji


def model_baseline():
    return make_pipeline(SimpleImputer(strategy="median", add_indicator=True), StandardScaler(),
                         LogisticRegression(C=0.5, max_iter=5000))


def model_gbm(n_estimators: int = 3000):
    return lgb.LGBMClassifier(n_estimators=n_estimators, learning_rate=0.03, num_leaves=15, min_child_samples=60,
                              subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_lambda=2.0,
                              random_state=42, verbose=-1, n_jobs=-1)


def metrik(y: np.ndarray, p: np.ndarray) -> dict:
    return {"pr_auc": round(float(average_precision_score(y, p)), 4),
            "roc_auc": round(float(roc_auc_score(y, p)), 4),
            "brier": round(float(np.mean((p - y) ** 2)), 4)}


def ambang_f1(y: np.ndarray, p: np.ndarray) -> float:
    prec, rec, thr = precision_recall_curve(y, p)
    f1 = 2 * prec[:-1] * rec[:-1] / np.clip(prec[:-1] + rec[:-1], 1e-9, None)
    return float(thr[int(np.argmax(f1))]) if len(thr) else 0.5


def precision_at_k(uji: pd.DataFrame, p: np.ndarray, h: int, k: int) -> dict:
    lokal = uji["waktu"] + WIB
    df = pd.DataFrame({"tanggal": lokal.dt.date, "p": p, "y": uji[f"y_{h}"].to_numpy()})[
        (lokal.dt.hour == JAM_RENCANA).to_numpy()]
    if df.empty:
        return {"k": k, "hari": 0, "precision_at_k": None, "acak": None}
    pilih = df.sort_values("p", ascending=False).groupby("tanggal").head(k)
    return {"k": k, "hari": int(df["tanggal"].nunique()),
            "precision_at_k": round(float(pilih.groupby("tanggal")["y"].mean().mean()), 4),
            "acak": round(float(df.groupby("tanggal")["y"].mean().mean()), 4)}


def lead_time(uji: pd.DataFrame, p: np.ndarray, h: int, ambang: float, kejadian: pd.DataFrame) -> dict:
    """Untuk tiap kejadian di periode uji: berapa jam sebelumnya peluang pertama kali melewati ambang."""
    df = uji[["device_id", "waktu"]].assign(p=p)
    ev = kejadian[(kejadian["waktu"] > uji["waktu"].min() + pd.Timedelta(hours=h))
                  & (kejadian["waktu"] <= uji["waktu"].max())]
    lead, total = [], 0
    for did, e in zip(ev["device_id"], ev["waktu"]):
        sebelum = df[(df["device_id"] == did) & (df["waktu"] >= e - pd.Timedelta(hours=h)) & (df["waktu"] < e)]
        if sebelum.empty:
            continue
        total += 1
        alarm = sebelum[sebelum["p"] >= ambang]
        if len(alarm):
            lead.append((e - alarm["waktu"].min()) / pd.Timedelta(hours=1))
    return {"ambang_peluang": round(ambang, 4), "kejadian": total, "terperingatkan": len(lead),
            "recall": round(len(lead) / total, 4) if total else None,
            "lead_rata_jam": round(float(np.mean(lead)), 2) if lead else None,
            "lead_median_jam": round(float(np.median(lead)), 2) if lead else None}


def latih_horizon(obs: pd.DataFrame, h: int, k: int, kejadian: pd.DataFrame) -> tuple[dict, lgb.LGBMClassifier | None]:
    data = obs[obs[f"y_{h}"].notna()]
    alasan = cek_kecukupan(data, h)
    if alasan:
        return {"status": "data_belum_cukup", "alasan": alasan}, None
    latih, val, uji = bagi_waktu(data, h)
    if min(latih[f"y_{h}"].sum(), val[f"y_{h}"].sum(), uji[f"y_{h}"].sum()) < 5:
        return {"status": "data_belum_cukup", "alasan": ["kurang dari 5 positif di salah satu bagian waktu"]}, None
    X = {n: d[FITUR] for n, d in (("latih", latih), ("val", val), ("uji", uji))}
    y = {n: d[f"y_{h}"].to_numpy(dtype=int) for n, d in (("latih", latih), ("val", val), ("uji", uji))}

    lr = model_baseline().fit(X["latih"], y["latih"])
    gbm = model_gbm().fit(X["latih"], y["latih"], eval_X=X["val"], eval_y=y["val"], eval_metric="average_precision",
                          callbacks=[lgb.early_stopping(150, verbose=False)])
    iterasi = int(gbm.best_iteration_ or gbm.n_estimators)
    p = {"lr": {n: lr.predict_proba(X[n])[:, 1] for n in ("val", "uji")},
         "gbm": {n: gbm.predict_proba(X[n], num_iteration=iterasi)[:, 1] for n in ("val", "uji")}}

    hasil = {"status": "dilatih", "horizon_jam": h,
             "data": {b: {"observasi": len(d), "positif": int(d[f"y_{h}"].sum()),
                          "prevalensi": round(float(d[f"y_{h}"].mean()), 4),
                          "dari": str(d["waktu"].min()), "sampai": str(d["waktu"].max())}
                      for b, d in (("latih", latih), ("validasi", val), ("uji", uji))},
             "iterasi_gbm": iterasi}
    for nama in ("lr", "gbm"):
        ambang = ambang_f1(y["val"], p[nama]["val"])
        hasil[nama] = {**metrik(y["uji"], p[nama]["uji"]),
                       "precision_at_k": precision_at_k(uji, p[nama]["uji"], h, k),
                       "lead_time": lead_time(uji, p[nama]["uji"], h, ambang, kejadian)}
    hasil["layak_diterapkan"] = bool(hasil["gbm"]["pr_auc"] > hasil["lr"]["pr_auc"]
                                     and hasil["gbm"]["pr_auc"] > hasil["data"]["uji"]["prevalensi"])
    hasil["kontribusi_kelompok"] = kontribusi_kelompok(gbm, X["uji"], iterasi)

    # Model akhir untuk dipakai: dilatih ulang pada seluruh data berlabel dengan jumlah iterasi terbaik
    akhir = model_gbm(n_estimators=iterasi).fit(data[FITUR], data[f"y_{h}"].to_numpy(dtype=int))
    hasil["ambang_peluang"] = round(ambang_f1(y["val"], p["gbm"]["val"]), 4)
    return hasil, akhir


def kontribusi_kelompok(gbm: lgb.LGBMClassifier, X: pd.DataFrame, iterasi: int) -> dict:
    """Rata-rata |SHAP| per kelompok fitur Gbr 6.5.3.1 dan lima fitur teratas (porsi dari total)."""
    kontrib = np.abs(gbm.predict(X, num_iteration=iterasi, pred_contrib=True)[:, :-1]).mean(axis=0)
    per_fitur = pd.Series(kontrib, index=FITUR)
    total = float(per_fitur.sum()) or 1.0
    return {"per_kelompok": {g: round(float(per_fitur[f].sum()) / total, 3) for g, f in KELOMPOK.items()},
            "fitur_teratas": {f: round(float(v) / total, 3) for f, v in per_fitur.nlargest(5).items()}}


def latih_semua(data, k: int = 3, folder_model: str | Path | None = None,
                horizon: tuple[int, ...] = HORIZON_JAM) -> dict:
    from .fitur import bangun_observasi

    obs = bangun_observasi(data, horizon)
    kejadian = kejadian_terverifikasi(data.kejadian)
    laporan = {
        "sumber_data": data.sumber,
        "data_simulasi": data.simulasi,
        "catatan": ("DATA SIMULASI — metrik hanya membuktikan pipeline berjalan, bukan kinerja di saluran."
                    if data.simulasi else "Data dari sistem. Periksa SUMBER untuk porsi titik DATA DEMO/simulator."),
        "ringkasan_data": {"titik": int(obs["device_id"].nunique()), "observasi": len(obs),
                           "dari": str(obs["waktu"].min()), "sampai": str(obs["waktu"].max()),
                           "kejadian_terverifikasi": int((kejadian["jenis"] == "terverifikasi").sum()),
                           "kejadian_persisten": int((kejadian["jenis"] == "persisten").sum())},
        "fitur": KELOMPOK,
        "k_titik_per_hari": k,
        "horizon": {},
    }
    dilatih = {}
    for h in horizon:
        hasil, model = latih_horizon(obs, h, k, kejadian)
        laporan["horizon"][str(h)] = hasil
        if model is not None:
            dilatih[h] = model
    # Folder model hanya disentuh bila ada model baru, agar model lama yang masih dipakai tidak tertimpa kosong
    laporan["model_disimpan"] = bool(dilatih and folder_model is not None)
    if laporan["model_disimpan"]:
        folder = Path(folder_model)
        folder.mkdir(parents=True, exist_ok=True)
        for h, model in dilatih.items():
            model.booster_.save_model(str(folder / f"risiko_{h}j.txt"))
        meta = {"fitur": FITUR, "sumber_data": data.sumber, "data_simulasi": data.simulasi,
                "horizon": {h: {"berkas": f"risiko_{h}j.txt", "ambang_peluang": r.get("ambang_peluang"),
                                "prevalensi_latih": r["data"]["latih"]["prevalensi"],
                                "layak_diterapkan": r.get("layak_diterapkan")}
                            for h, r in laporan["horizon"].items() if r["status"] == "dilatih"}}
        Path(folder_model, "meta.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    return laporan
