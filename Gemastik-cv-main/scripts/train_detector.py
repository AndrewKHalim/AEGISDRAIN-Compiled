#!/usr/bin/env python3
"""Latih detektor sampah YOLO (satu kelas `litter`) untuk deteksi sisi server.

Sesuai P §6.5.2 (Gbr 6.5.2.1): YOLO11n/YOLOv8n berjalan di server untuk
menghitung rasio tutupan rake. Bobot awal memakai `yolo11n.pt` (pra-latih COCO).

Konfigurasi bawaan disetel untuk CPU (mesin pengembangan tim tidak memiliki
GPU CUDA). Di Colab/GPU, naikkan `--epochs` dan `--batch`.

Pemakaian:
    python scripts/train_detector.py --data datasets/taco_yolo/data.yaml \
        --epochs 40 --imgsz 640 --name aegis_litter_cpu
"""

from __future__ import annotations

import argparse
import json
import platform
import time
from pathlib import Path


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="datasets/taco_yolo/data.yaml")
    ap.add_argument("--model", default="yolo11n.pt")
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--patience", type=int, default=15)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--project", default="runs")
    ap.add_argument("--name", default="aegis_litter")
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    from ultralytics import YOLO  # impor di sini agar --help tetap cepat

    t0 = time.time()
    model = YOLO(args.model)
    model.train(
        data=args.data,
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        workers=args.workers,
        patience=args.patience,
        device=args.device,
        project=str(Path(args.project).resolve()),
        name=args.name,
        exist_ok=True,
        seed=args.seed,
        deterministic=True,
        cache="ram",
        # Augmentasi menyerupai kondisi lapangan: cahaya berubah, kamera basah, sudut miring
        hsv_v=0.4,
        degrees=10,
        scale=0.5,
        fliplr=0.5,
        mosaic=1.0,
        erasing=0.4,
        plots=True,
    )
    elapsed = time.time() - t0

    run_dir = Path(args.project).resolve() / args.name
    info = {
        "model_awal": args.model,
        "data": args.data,
        "epochs_diminta": args.epochs,
        "imgsz": args.imgsz,
        "batch": args.batch,
        "device": args.device,
        "cpu": platform.processor(),
        "durasi_detik": round(elapsed, 1),
        "seed": args.seed,
    }
    (run_dir / "train_info.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
    print(json.dumps(info, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
