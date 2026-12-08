#!/usr/bin/env python3
"""Periksa bahwa pipeline inferensi layanan (aegis_cv.detector) mereproduksi kualitas model.

Menghitung AP@0.5 (interpolasi 101 titik, gaya COCO) pada split test memakai
pra/pasca-proses milik layanan sendiri, lalu menyimpannya ke reports/serving_check.json
untuk dibandingkan dengan mAP50 dari Ultralytics atas berkas ONNX yang sama.

Pemakaian:
    python scripts/check_serving_pipeline.py --model weights/aegis_litter.onnx --data datasets/taco_yolo
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ML_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML_DIR))

from aegis_cv.detector import OnnxDetector  # noqa: E402


def iou(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """IoU antara satu kotak a (4,) dan banyak kotak b (N,4)."""
    x1 = np.maximum(a[0], b[:, 0])
    y1 = np.maximum(a[1], b[:, 1])
    x2 = np.minimum(a[2], b[:, 2])
    y2 = np.minimum(a[3], b[:, 3])
    inter = (x2 - x1).clip(0) * (y2 - y1).clip(0)
    area_a = (a[2] - a[0]) * (a[3] - a[1])
    area_b = (b[:, 2] - b[:, 0]) * (b[:, 3] - b[:, 1])
    return inter / (area_a + area_b - inter + 1e-9)


def load_gt(label: Path, w: int, h: int) -> np.ndarray:
    rows = [list(map(float, ln.split()))[1:] for ln in label.read_text().splitlines() if ln.strip()]
    if not rows:
        return np.zeros((0, 4))
    arr = np.array(rows)
    xc, yc, bw, bh = arr[:, 0] * w, arr[:, 1] * h, arr[:, 2] * w, arr[:, 3] * h
    return np.stack([xc - bw / 2, yc - bh / 2, xc + bw / 2, yc + bh / 2], axis=1)


def average_precision(tp: np.ndarray, conf: np.ndarray, n_gt: int) -> tuple[float, float, float]:
    order = np.argsort(-conf)
    tp = tp[order]
    fp = 1 - tp
    tpc, fpc = np.cumsum(tp), np.cumsum(fp)
    recall = tpc / max(n_gt, 1)
    precision = tpc / np.maximum(tpc + fpc, 1e-9)
    # amplop presisi monoton lalu interpolasi 101 titik
    mpre = np.concatenate([[1.0], precision, [0.0]])
    mrec = np.concatenate([[0.0], recall, [1.0]])
    mpre = np.flip(np.maximum.accumulate(np.flip(mpre)))
    x = np.linspace(0, 1, 101)
    ap = float(np.trapezoid(np.interp(x, mrec, mpre), x))
    return ap, float(recall[-1]) if len(recall) else 0.0, float(precision[-1]) if len(precision) else 0.0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=str(ML_DIR / "weights" / "aegis_litter.onnx"))
    ap.add_argument("--data", default=str(ML_DIR / "datasets" / "taco_yolo"))
    ap.add_argument("--split", default="test")
    args = ap.parse_args()

    model = Path(args.model)
    det = OnnxDetector(model, model.with_suffix(".json"), conf_thres=0.001)
    det.iou_thres = 0.7  # sama dengan pengaturan validasi Ultralytics
    root = Path(args.data)
    images = sorted((root / "images" / args.split).glob("*.jpg"))
    tps, confs, n_gt, times = [], [], 0, []
    for p in images:
        img = Image.open(p).convert("RGB")
        gt = load_gt(root / "labels" / args.split / (p.stem + ".txt"), *img.size)
        n_gt += len(gt)
        dets, ms = det.predict(img)
        times.append(ms)
        matched = np.zeros(len(gt), dtype=bool)
        for d in sorted(dets, key=lambda d: -d.confidence)[:300]:
            hit = 0
            if len(gt):
                ious = iou(np.array(d.xyxy), gt)
                ious[matched] = 0
                j = int(ious.argmax())
                if ious[j] >= 0.5:
                    matched[j] = True
                    hit = 1
            tps.append(hit)
            confs.append(d.confidence)
    ap50, rec, _ = average_precision(np.array(tps, dtype=float), np.array(confs), n_gt)
    report = {
        "model": str(model),
        "split": args.split,
        "citra": len(images),
        "objek_gt": n_gt,
        "AP50_pipeline_layanan": round(ap50, 4),
        "recall_maks": round(rec, 4),
        "latensi_rata2_ms": round(float(np.mean(times)), 1),
        "catatan": "AP50 dihitung dengan pra/pasca-proses layanan (letterbox PIL, NMS numpy); "
                   "bandingkan dengan mAP50 Ultralytics di detector_eval.json.",
    }
    out = ML_DIR / "reports" / "serving_check.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
