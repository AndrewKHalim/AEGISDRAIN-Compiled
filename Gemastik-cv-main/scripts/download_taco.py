#!/usr/bin/env python3
"""Unduh dataset TACO (Trash Annotations in Context).

Sumber anotasi: https://github.com/pedropro/TACO (lisensi anotasi CC BY 4.0).
Citra di-host di Flickr; tiap citra memiliki lisensi Creative Commons masing-masing.

Skrip ini mengunduh versi citra 640 px (`flickr_640_url`) agar ukuran total
jauh lebih kecil daripada citra asli. Rasio aspek tetap sama dengan citra asli,
sehingga koordinat bbox COCO cukup dinormalisasi dengan lebar/tinggi asli.

Hanya memakai pustaka standar Python, sehingga dapat dijalankan sebelum
dependensi pelatihan terpasang.

Pemakaian:
    python scripts/download_taco.py --out datasets/taco --workers 16
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ANNOTATIONS_URL = "https://raw.githubusercontent.com/pedropro/TACO/master/data/annotations.json"
USER_AGENT = "AEGIS-Drain-dataset-fetch/1.0 (riset GEMASTIK; kontak via repositori)"


def fetch(url: str, dest: Path, retries: int = 3, timeout: float = 30.0) -> bool:
    """Unduh satu berkas dengan retry. Lewati bila berkas sudah ada."""
    if dest.exists() and dest.stat().st_size > 0:
        return True
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    for attempt in range(1, retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = resp.read()
            if not data:
                raise ValueError("respons kosong")
            tmp.write_bytes(data)
            tmp.replace(dest)
            return True
        except Exception:  # noqa: BLE001 — URL Flickr sebagian sudah mati, itu wajar
            time.sleep(attempt)
    return False


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default="datasets/taco", help="Folder tujuan")
    ap.add_argument("--workers", type=int, default=16)
    ap.add_argument("--full-res", action="store_true", help="Unduh citra resolusi asli (jauh lebih besar)")
    args = ap.parse_args()

    out = Path(args.out)
    ann_path = out / "annotations.json"
    if not fetch(ANNOTATIONS_URL, ann_path):
        print("Gagal mengunduh annotations.json", file=sys.stderr)
        return 1

    ann = json.loads(ann_path.read_text(encoding="utf-8"))
    images = ann["images"]
    key = "flickr_url" if args.full_res else "flickr_640_url"

    jobs = []
    for im in images:
        url = im.get(key) or im.get("flickr_url")
        if not url:
            continue
        jobs.append((url, out / "images" / im["file_name"]))

    print(f"{len(jobs)} citra akan diunduh ke {out / 'images'} ({key})", flush=True)
    ok = fail = 0
    failed: list[str] = []
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futures = {ex.submit(fetch, url, dest): (url, dest) for url, dest in jobs}
        for i, fut in enumerate(as_completed(futures), start=1):
            if fut.result():
                ok += 1
            else:
                fail += 1
                failed.append(str(futures[fut][1].relative_to(out)))
            if i % 100 == 0 or i == len(jobs):
                print(f"  {i}/{len(jobs)} — berhasil {ok}, gagal {fail}", flush=True)

    report = {"total": len(jobs), "berhasil": ok, "gagal": fail, "variant": key, "gagal_daftar": failed}
    (out / "download_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Selesai. Berhasil {ok}, gagal {fail}. Laporan: {out / 'download_report.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
