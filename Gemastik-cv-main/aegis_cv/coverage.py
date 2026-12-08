"""Rasio tutupan rake dan tingkat sumbatan (P §6.5.2).

Rasio tutupan = proporsi luas bidang rake yang tertutup kotak deteksi sampah.
Luas dihitung sebagai GABUNGAN (union) kotak, sehingga kotak yang saling
tumpang-tindih tidak dihitung dua kali.

Ambang tingkat sumbatan di bawah adalah NILAI AWAL dan wajib dikalibrasi ulang
dengan data kanal uji (mencocokkan rasio tutupan dengan Δh terukur).
"""

from __future__ import annotations

import numpy as np

# (batas atas rasio, label) — urut naik
LEVEL_THRESHOLDS: tuple[tuple[float, str], ...] = ((0.10, "bersih"), (0.35, "ringan"), (0.65, "sedang"))
LEVELS = ("bersih", "ringan", "sedang", "berat")


def coverage_ratio(boxes_xyxy: np.ndarray, image_size: tuple[int, int],
                   rake_bbox: tuple[float, float, float, float] | None = None, grid: int = 256) -> float:
    """Hitung rasio tutupan.

    boxes_xyxy: array (N, 4) dalam piksel citra asli.
    image_size: (lebar, tinggi) citra.
    rake_bbox:  (x1, y1, x2, y2) bidang rake; ditetapkan sekali saat instalasi
                karena posisi kamera terhadap rake tetap. None = seluruh citra.
    grid:       resolusi raster untuk menghitung gabungan (cukup akurat dan cepat).
    """
    w, h = image_size
    rx1, ry1, rx2, ry2 = rake_bbox if rake_bbox is not None else (0.0, 0.0, float(w), float(h))
    rx1, ry1 = max(0.0, rx1), max(0.0, ry1)
    rx2, ry2 = min(float(w), rx2), min(float(h), ry2)
    if rx2 <= rx1 or ry2 <= ry1:
        raise ValueError("rake_bbox tidak valid atau di luar citra")
    if boxes_xyxy is None or len(boxes_xyxy) == 0:
        return 0.0

    gw = grid
    gh = max(1, int(round(grid * (ry2 - ry1) / (rx2 - rx1))))
    mask = np.zeros((gh, gw), dtype=bool)
    sx, sy = gw / (rx2 - rx1), gh / (ry2 - ry1)
    for x1, y1, x2, y2 in np.asarray(boxes_xyxy, dtype=float):
        ix1, iy1 = max(x1, rx1), max(y1, ry1)
        ix2, iy2 = min(x2, rx2), min(y2, ry2)
        if ix2 <= ix1 or iy2 <= iy1:
            continue
        c1, r1 = int(np.floor((ix1 - rx1) * sx)), int(np.floor((iy1 - ry1) * sy))
        c2, r2 = int(np.ceil((ix2 - rx1) * sx)), int(np.ceil((iy2 - ry1) * sy))
        mask[r1:r2, c1:c2] = True
    return float(mask.mean())


def blockage_level(ratio: float) -> str:
    for upper, label in LEVEL_THRESHOLDS:
        if ratio < upper:
            return label
    return "berat"


def near_level_boundary(ratio: float, margin: float = 0.05) -> bool:
    """True bila rasio dekat batas antar-tingkat — kandidat audit manusia."""
    return any(abs(ratio - upper) < margin for upper, _ in LEVEL_THRESHOLDS)


def parse_bbox(text: str | None) -> tuple[float, float, float, float] | None:
    if not text:
        return None
    parts = [float(p) for p in text.replace(";", ",").split(",")]
    if len(parts) != 4:
        raise ValueError("rake_bbox harus berformat x1,y1,x2,y2")
    x1, y1, x2, y2 = parts
    if x2 <= x1 or y2 <= y1:
        raise ValueError("rake_bbox harus memenuhi x2>x1 dan y2>y1")
    return x1, y1, x2, y2
