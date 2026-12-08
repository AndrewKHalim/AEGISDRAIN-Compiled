#!/usr/bin/env python3
"""Konversi TACO (COCO) → format YOLO dengan satu kelas `litter`.

Alasan satu kelas: TACO memiliki 60 kategori dengan sebaran sangat timpang.
Untuk rasio tutupan (P §6.5.2) yang dibutuhkan hanyalah "bagian mana dari
bidang rake yang tertutup sampah", bukan jenis sampahnya.

Langkah pengamanan:
- Citra dibuka dengan PIL dan orientasi EXIF diterapkan, lalu disimpan ulang
  tanpa EXIF, agar Ultralytics tidak memutar ulang citra.
- Bila rasio aspek citra hasil unduhan tidak cocok dengan lebar/tinggi di
  anotasi (indikasi orientasi berbeda), citra DILEWATI dan dicatat — label
  yang salah orientasi lebih merusak daripada kehilangan satu citra.
- Split dilakukan per citra (TACO berisi foto independen) dengan seed tetap 42.

Pemakaian:
    python scripts/prepare_taco_yolo.py --taco datasets/taco --out datasets/taco_yolo
"""

from __future__ import annotations

import argparse
import json
import random
from collections import defaultdict
from pathlib import Path

from PIL import Image, ImageOps

SPLITS = (("train", 0.70), ("val", 0.15), ("test", 0.15))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--taco", default="datasets/taco")
    ap.add_argument("--out", default="datasets/taco_yolo")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--aspect-tol", type=float, default=0.03, help="Toleransi selisih rasio aspek")
    args = ap.parse_args()

    taco, out = Path(args.taco), Path(args.out)
    ann = json.loads((taco / "annotations.json").read_text(encoding="utf-8"))
    images = {im["id"]: im for im in ann["images"]}
    by_img: dict[int, list[dict]] = defaultdict(list)
    for a in ann["annotations"]:
        by_img[a["image_id"]].append(a)

    ids = sorted(by_img)
    random.Random(args.seed).shuffle(ids)
    n = len(ids)
    bounds, start = {}, 0
    for i, (name, frac) in enumerate(SPLITS):
        end = n if i == len(SPLITS) - 1 else start + int(round(frac * n))
        bounds[name] = ids[start:end]
        start = end

    stats = {"citra_dipakai": 0, "objek": 0, "hilang": 0, "orientasi_tidak_cocok": 0, "bbox_rusak": 0}
    per_split = {}
    for split, id_list in bounds.items():
        (out / "images" / split).mkdir(parents=True, exist_ok=True)
        (out / "labels" / split).mkdir(parents=True, exist_ok=True)
        kept = 0
        for iid in id_list:
            im = images[iid]
            src = taco / "images" / im["file_name"]
            if not src.exists():
                stats["hilang"] += 1
                continue
            W, H = im["width"], im["height"]
            with Image.open(src) as pil:
                pil = ImageOps.exif_transpose(pil).convert("RGB")
                w, h = pil.size
                if abs((w / h) - (W / H)) > args.aspect_tol * (W / H):
                    stats["orientasi_tidak_cocok"] += 1
                    continue
                lines = []
                for a in by_img[iid]:
                    x, y, bw, bh = a["bbox"]
                    if bw <= 1 or bh <= 1:
                        stats["bbox_rusak"] += 1
                        continue
                    xc, yc = (x + bw / 2) / W, (y + bh / 2) / H
                    nw, nh = bw / W, bh / H
                    # potong ke rentang [0, 1] — beberapa anotasi sedikit melewati tepi
                    xc, yc = min(max(xc, 0.0), 1.0), min(max(yc, 0.0), 1.0)
                    nw, nh = min(nw, 1.0), min(nh, 1.0)
                    lines.append(f"0 {xc:.6f} {yc:.6f} {nw:.6f} {nh:.6f}")
                if not lines:
                    continue
                stem = f"{iid:05d}_{Path(im['file_name']).parent.name}_{Path(im['file_name']).stem}"
                pil.save(out / "images" / split / f"{stem}.jpg", quality=92)
            (out / "labels" / split / f"{stem}.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
            kept += 1
            stats["citra_dipakai"] += 1
            stats["objek"] += len(lines)
        per_split[split] = kept

    (out / "data.yaml").write_text(
        f"path: {out.resolve().as_posix()}\n"
        "train: images/train\nval: images/val\ntest: images/test\n"
        "nc: 1\nnames: ['litter']\n",
        encoding="utf-8",
    )
    report = {"seed": args.seed, "per_split": per_split, **stats,
              "sumber": "TACO (pedropro/TACO), anotasi CC BY 4.0, citra Flickr 640px"}
    (out / "prepare_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
