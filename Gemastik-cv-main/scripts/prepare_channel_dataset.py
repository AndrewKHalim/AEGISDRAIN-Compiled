#!/usr/bin/env python3
"""Siapkan dataset klasifikasi tingkat sumbatan dari rekaman kanal uji (dataset lapis 2, P §6.5.2).

Konvensi nama video (label diambil dari nama berkas — tidak perlu anotasi manual):
    sesiNN_<jenis>_<tingkat>_<cahaya>_<air>.mp4
    contoh: sesi01_plastik_ringan_terang_jernih.mp4
    tingkat ∈ {bersih, ringan, sedang, berat}
    <jenis> satu kata tanpa garis bawah (mis. "kemasan", bukan "kemasan_makanan").
Rekaman dari stasiun ember (D18) dan dari model skala disimpan di folder terpisah dan disiapkan
sebagai dataset terpisah, agar akurasi lintas lingkungan dapat diukur.

Langkah:
1. Ekstraksi frame tiap N frame per video.
2. Split BERDASARKAN SESI (bukan acak per frame). Frame berurutan dari video yang
   sama nyaris identik; split acak membuat akurasi uji palsu tinggi.

Pemakaian:
    python scripts/prepare_channel_dataset.py --videos rekaman/ --out datasets/kanal_uji --every 15
"""

from __future__ import annotations

import argparse
import json
import random
import re
import sys
from collections import defaultdict
from pathlib import Path

LEVELS = ("bersih", "ringan", "sedang", "berat")
NAME_RE = re.compile(r"^(sesi\d+)_([a-z]+)_(bersih|ringan|sedang|berat)_", re.IGNORECASE)


def parse_name(stem: str) -> tuple[str, str, str] | None:
    m = NAME_RE.match(stem)
    if not m:
        return None
    sesi, jenis, tingkat = m.groups()
    return sesi.lower(), jenis.lower(), tingkat.lower()


def missing_levels(frame_per_split: dict[str, dict[str, int]]) -> dict[str, list[str]]:
    """Tingkat yang tidak punya frame sama sekali di tiap split (split kosong diabaikan)."""
    return {split: [lv for lv in LEVELS if not counts.get(lv)]
            for split, counts in frame_per_split.items()
            if counts and any(not counts.get(lv) for lv in LEVELS)}


def split_sessions(sessions: list[str], seed: int = 42, fractions=(0.7, 0.15, 0.15)) -> dict[str, list[str]]:
    s = sorted(set(sessions))
    random.Random(seed).shuffle(s)
    n = len(s)
    n_train = max(1, int(round(fractions[0] * n)))
    n_val = max(1, int(round(fractions[1] * n))) if n >= 3 else 0
    return {"train": s[:n_train], "val": s[n_train:n_train + n_val], "test": s[n_train + n_val:]}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--videos", required=True)
    ap.add_argument("--out", default="datasets/kanal_uji")
    ap.add_argument("--every", type=int, default=15, help="Ambil 1 frame tiap N frame (±2 fps pada 30 fps)")
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    import cv2

    videos = sorted(p for p in Path(args.videos).iterdir() if p.suffix.lower() in {".mp4", ".avi", ".mov", ".mkv"})
    frames_dir = Path(args.out) / "_frames"
    by_session: dict[str, list[tuple[Path, str]]] = defaultdict(list)
    skipped = []
    for vid in videos:
        parsed = parse_name(vid.stem)
        if parsed is None:
            skipped.append(vid.name)
            continue
        sesi, jenis, tingkat = parsed
        cap = cv2.VideoCapture(str(vid))
        i = saved = 0
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            if i % args.every == 0:
                dst = frames_dir / tingkat / f"{sesi}_{jenis}_{vid.stem[-12:]}_{i:05d}.jpg"
                dst.parent.mkdir(parents=True, exist_ok=True)
                cv2.imwrite(str(dst), frame)
                by_session[sesi].append((dst, tingkat))
                saved += 1
            i += 1
        cap.release()
        print(f"{vid.name}: {saved} frame → {tingkat}")

    splits = split_sessions(list(by_session), args.seed)
    counts = {k: defaultdict(int) for k in splits}
    for split, sessions in splits.items():
        for sesi in sessions:
            for src, tingkat in by_session[sesi]:
                dst = Path(args.out) / split / tingkat / src.name
                dst.parent.mkdir(parents=True, exist_ok=True)
                src.replace(dst)
                counts[split][tingkat] += 1
    frame_per_split = {k: dict(v) for k, v in counts.items()}
    gaps = missing_levels(frame_per_split)
    report = {"sesi_per_split": splits, "frame_per_split": frame_per_split,
              "video_dilewati_nama_tidak_sesuai": skipped, "tingkat_kosong_per_split": gaps}
    (Path(args.out) / "dataset_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    for name in skipped:
        print(f"PERINGATAN: {name} dilewati — nama tidak sesuai sesiNN_<jenis>_<tingkat>_<cahaya>_<air>")
    for split, levels in gaps.items():
        print(f"PERINGATAN: split {split} tidak punya frame tingkat {', '.join(levels)} — rekam tingkat itu di lebih banyak sesi")
    return 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # konsol Windows bawaan memakai cp1252
    raise SystemExit(main())
