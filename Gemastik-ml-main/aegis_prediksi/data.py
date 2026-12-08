"""Baca/tulis data latih dalam format ekspor CSV backend (`/api/analytics/export.csv`).

Empat tabel, pemisah `;`, desimal koma, waktu ISO UTC:
    perangkat.csv      karakteristik titik
    telemetri_jam.csv  agregat Δh dan isi kontainer per jam
    kejadian.csv       event perangkat (detail JSON)
    cuaca.csv          riwayat slot prakiraan BMKG beserta waktu pengambilannya
Berkas SUMBER.txt di folder yang sama menyatakan asal data (sistem atau SIMULASI).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import pandas as pd

TABEL = ("perangkat", "telemetri_jam", "kejadian", "cuaca")
_WAKTU = {"telemetri_jam": ["jam_utc"], "kejadian": ["waktu_utc"], "cuaca": ["slot_utc", "diambil_utc"]}


@dataclass
class DataLatih:
    perangkat: pd.DataFrame
    telemetri_jam: pd.DataFrame
    kejadian: pd.DataFrame
    cuaca: pd.DataFrame
    sumber: str

    @property
    def simulasi(self) -> bool:
        return self.sumber.upper().startswith("SIMULASI")


def baca_folder(folder: str | Path) -> DataLatih:
    folder = Path(folder)
    tabel = {}
    for nama in TABEL:
        path = folder / f"{nama}.csv"
        if not path.exists():
            raise FileNotFoundError(f"{path} tidak ada — ekspor keempat tabel ({', '.join(TABEL)}) dulu")
        df = pd.read_csv(path, sep=";", decimal=",", encoding="utf-8-sig", dtype={"hari_pasar": str})
        for kol in _WAKTU.get(nama, []):
            # Disimpan sebagai UTC tanpa zona agar operasi numpy (searchsorted) tetap datetime64
            df[kol] = pd.to_datetime(df[kol], utc=True, format="ISO8601").dt.tz_convert(None)
        tabel[nama] = df
    k = tabel["kejadian"]
    k["detail"] = k["detail"].fillna("").map(lambda s: json.loads(s) if isinstance(s, str) and s.strip() else {})
    sumber_txt = folder / "SUMBER.txt"
    sumber = sumber_txt.read_text(encoding="utf-8").strip() if sumber_txt.exists() else "tidak diketahui"
    return DataLatih(sumber=sumber, **tabel)


def tulis_folder(data: DataLatih, folder: str | Path) -> None:
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    for nama in TABEL:
        df = getattr(data, nama).copy()
        for kol in _WAKTU.get(nama, []):
            df[kol] = df[kol].map(lambda t: (t if t.tzinfo else t.tz_localize("UTC")).isoformat())
        if nama == "kejadian":
            df["detail"] = df["detail"].map(lambda d: json.dumps(d, ensure_ascii=False) if d else "")
        df.to_csv(folder / f"{nama}.csv", sep=";", decimal=",", index=False, encoding="utf-8-sig")
    (folder / "SUMBER.txt").write_text(data.sumber + "\n", encoding="utf-8")


def ambil_dari_api(base_url: str, email: str, password: str, folder: str | Path, hari: int = 365) -> Path:
    """Unduh keempat tabel dari backend (peran dinas/admin) ke `folder`."""
    import httpx

    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    with httpx.Client(base_url=base_url.rstrip("/"), timeout=120) as c:
        r = c.post("/api/auth/login", json={"email": email, "password": password})
        r.raise_for_status()
        auth = {"Authorization": f"Bearer {r.json()['access_token']}"}
        for nama in TABEL:
            resp = c.get("/api/analytics/export.csv", params={"kind": nama, "days": hari}, headers=auth)
            resp.raise_for_status()
            (folder / f"{nama}.csv").write_text(resp.text, encoding="utf-8")
    perangkat = pd.read_csv(folder / "perangkat.csv", sep=";", encoding="utf-8-sig")
    demo = int((perangkat["data_demo"] == "ya").sum())
    stamp = pd.Timestamp.now(tz="UTC").isoformat(timespec="seconds")
    (folder / "SUMBER.txt").write_text(
        f"sistem: {base_url}, diunduh {stamp}, {len(perangkat)} titik ({demo} berlabel DATA DEMO/simulator)\n",
        encoding="utf-8")
    return folder
