"""Prediksi risiko per titik untuk observasi terbaru, beserta kalimat penjelasan."""

from __future__ import annotations

import json
from pathlib import Path

import lightgbm as lgb
import pandas as pd

from .data import DataLatih
from .fitur import FITUR, bangun_observasi
from .jelaskan import kalimat


def muat_model(folder: str | Path) -> tuple[dict, dict[int, lgb.Booster]]:
    folder = Path(folder)
    meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
    if meta["fitur"] != FITUR:
        raise ValueError("Daftar fitur model berbeda dengan versi pipeline — latih ulang model.")
    model = {int(h): lgb.Booster(model_file=str(folder / m["berkas"])) for h, m in meta["horizon"].items()}
    return meta, model


def prediksi_terbaru(data: DataLatih, folder_model: str | Path) -> pd.DataFrame:
    meta, model = muat_model(folder_model)
    obs = bangun_observasi(data, horizon=tuple(model))
    terbaru = obs.sort_values("waktu").groupby("device_id").tail(1).reset_index(drop=True)
    X = terbaru[FITUR]
    keluaran = terbaru[["device_id", "waktu"]].copy()
    for h, booster in sorted(model.items()):
        p = booster.predict(X)
        kontrib = booster.predict(X, pred_contrib=True)[:, :-1]
        prevalensi = meta["horizon"][str(h)]["prevalensi_latih"]
        keluaran[f"risiko_{h}j"] = p.round(4)
        keluaran[f"penjelasan_{h}j"] = [kalimat(pi, ci, xi, prevalensi) for pi, ci, (_, xi) in
                                        zip(p, kontrib, X.iterrows())]
    keluaran.attrs["sumber_model"] = meta["sumber_data"]
    keluaran.attrs["layak_diterapkan"] = {h: m["layak_diterapkan"] for h, m in meta["horizon"].items()}
    return keluaran
