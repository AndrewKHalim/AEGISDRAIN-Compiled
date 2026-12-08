#!/usr/bin/env python3
"""Evaluasi, ekspor ONNX, dan kuantisasi INT8 detektor sampah.

Langkah (seluruh angka dicatat dari eksekusi nyata ke reports/detector_eval.json):
1. Evaluasi bobot PyTorch terbaik (`best.pt`) pada split TEST (tidak pernah dipakai saat pelatihan).
2. Ekspor ke ONNX (FP32) dan evaluasi ulang pada split test lewat Ultralytics.
3. Kuantisasi statis INT8 (ONNX Runtime, format QDQ, kalibrasi dari citra latih), lalu evaluasi ulang.
4. Ukur ukuran berkas dan latensi CPU memakai pipeline inferensi layanan (`aegis_cv.detector`).
5. Salin model layanan ke weights/aegis_litter.onnx beserta metadata JSON.

Pemakaian:
    python scripts/export_detector.py --run runs/aegis_litter_cpu --data datasets/taco_yolo/data.yaml
"""

from __future__ import annotations

import argparse
import json
import platform
import shutil
import statistics
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image

ML_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML_DIR))

from aegis_cv.detector import OnnxDetector, letterbox  # noqa: E402


def val_metrics(model_path: Path, data: str, imgsz: int, split: str = "test") -> dict:
    from ultralytics import YOLO

    m = YOLO(str(model_path), task="detect")
    r = m.val(data=data, split=split, imgsz=imgsz, batch=8, device="cpu", plots=False, verbose=False)
    return {
        "precision": round(float(r.box.mp), 4),
        "recall": round(float(r.box.mr), 4),
        "mAP50": round(float(r.box.map50), 4),
        "mAP50_95": round(float(r.box.map), 4),
        "speed_ms_per_img": {k: round(float(v), 2) for k, v in (r.speed or {}).items()},
    }


class _Calib:
    """Pembaca data kalibrasi untuk kuantisasi statis ONNX Runtime."""

    def __init__(self, images: list[Path], input_name: str, imgsz: int) -> None:
        self.items = iter(images)
        self.input_name = input_name
        self.imgsz = imgsz

    def get_next(self):
        p = next(self.items, None)
        if p is None:
            return None
        x, _, _ = letterbox(Image.open(p).convert("RGB"), self.imgsz)
        return {self.input_name: x}

    def rewind(self):  # beberapa versi ORT memanggil ini
        pass


def head_decode_nodes(model_path: Path) -> list[str]:
    """Node dekode kepala Detect YOLO (DFL, sigmoid skor, penggabungan koordinat & skor).

    Keluaran akhir menggabungkan koordinat piksel (0–640) dan skor kelas (0–1) dalam satu
    tensor; bila ikut dikuantisasi dengan satu skala uint8, skor lenyap dan mAP jatuh ke nol.
    Konvolusi cabang cv2/cv3 tetap dikuantisasi.
    """
    import onnx

    m = onnx.load(str(model_path))
    head = [n for n in m.graph.node if n.name.startswith("/model.")]
    last = max(int(n.name.split("/")[1].split(".")[1]) for n in head)  # indeks modul Detect
    prefix = f"/model.{last}/"
    return [n.name for n in m.graph.node
            if n.name.startswith(prefix) and "/cv2" not in n.name and "/cv3" not in n.name]


def quantize_int8(fp32: Path, out: Path, calib_images: list[Path], imgsz: int) -> int:
    """Kuantisasi statis INT8 (QDQ). Mengembalikan jumlah node dekode yang dibiarkan FP32."""
    import onnxruntime as ort
    from onnxruntime.quantization import CalibrationMethod, QuantFormat, QuantType, quantize_static
    from onnxruntime.quantization.shape_inference import quant_pre_process

    pre = out.with_name(out.stem + "_pre.onnx")
    quant_pre_process(str(fp32), str(pre), skip_symbolic_shape=True)
    input_name = ort.InferenceSession(str(pre), providers=["CPUExecutionProvider"]).get_inputs()[0].name
    excluded = head_decode_nodes(pre)
    quantize_static(
        str(pre), str(out), _Calib(calib_images, input_name, imgsz),
        quant_format=QuantFormat.QDQ, activation_type=QuantType.QUInt8, weight_type=QuantType.QInt8,
        per_channel=True, calibrate_method=CalibrationMethod.MinMax, nodes_to_exclude=excluded,
    )
    pre.unlink(missing_ok=True)
    return len(excluded)


def latency(model: Path, meta: Path, images: list[Path], warmup: int = 3) -> dict:
    det = OnnxDetector(model, meta)
    imgs = [Image.open(p).convert("RGB") for p in images]
    for im in imgs[:warmup]:
        det.predict(im)
    times = []
    for im in imgs:
        t0 = time.perf_counter()
        det.predict(im)
        times.append((time.perf_counter() - t0) * 1000)
    return {"n": len(times), "mean_ms": round(statistics.mean(times), 1),
            "p95_ms": round(sorted(times)[int(0.95 * (len(times) - 1))], 1)}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", default="runs/aegis_litter_cpu")
    ap.add_argument("--data", default="datasets/taco_yolo/data.yaml")
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--calib", type=int, default=100, help="Jumlah citra latih untuk kalibrasi INT8")
    ap.add_argument("--out-dir", default=str(ML_DIR / "weights"))
    ap.add_argument("--serve", choices=["fp32", "int8", "auto"], default="auto",
                    help="Model yang dipakai layanan. auto = INT8 bila penurunan mAP50 ≤ 0,02")
    args = ap.parse_args()

    run = Path(args.run)
    best = run / "weights" / "best.pt"
    if not best.exists():
        print(f"Tidak menemukan {best}", file=sys.stderr)
        return 1
    data_root = Path(args.data).resolve().parent
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    reports = ML_DIR / "reports"
    reports.mkdir(exist_ok=True)

    print("1/5 Evaluasi best.pt pada split test …", flush=True)
    m_pt = val_metrics(best, args.data, args.imgsz)

    print("2/5 Ekspor ONNX FP32 …", flush=True)
    from ultralytics import YOLO

    onnx_path = Path(YOLO(str(best)).export(format="onnx", imgsz=args.imgsz, opset=17, simplify=True,
                                            dynamic=False, device="cpu"))
    fp32 = out_dir / "aegis_litter_fp32.onnx"
    shutil.copy(onnx_path, fp32)
    m_fp32 = val_metrics(fp32, args.data, args.imgsz)

    print("3/5 Kuantisasi INT8 statis …", flush=True)
    calib = sorted((data_root / "images" / "train").glob("*.jpg"))[: args.calib]
    int8 = out_dir / "aegis_litter_int8.onnx"
    n_excluded = quantize_int8(fp32, int8, calib, args.imgsz)
    m_int8 = val_metrics(int8, args.data, args.imgsz)

    names = ["litter"]
    meta_common = {"imgsz": args.imgsz, "names": names, "conf_thres": 0.25, "iou_thres": 0.45}
    for p in (fp32, int8):
        p.with_suffix(".json").write_text(json.dumps({"name": p.stem, **meta_common}, indent=2), encoding="utf-8")

    print("4/5 Ukur latensi pipeline layanan …", flush=True)
    test_imgs = sorted((data_root / "images" / "test").glob("*.jpg"))[:30]
    lat_fp32 = latency(fp32, fp32.with_suffix(".json"), test_imgs)
    lat_int8 = latency(int8, int8.with_suffix(".json"), test_imgs)

    drop = m_fp32["mAP50"] - m_int8["mAP50"]
    serve = args.serve if args.serve != "auto" else ("int8" if drop <= 0.02 else "fp32")
    chosen = int8 if serve == "int8" else fp32

    train_info = {}
    if (run / "train_info.json").exists():
        train_info = json.loads((run / "train_info.json").read_text(encoding="utf-8"))
    epochs_done = None
    if (run / "results.csv").exists():
        epochs_done = sum(1 for _ in (run / "results.csv").open(encoding="utf-8")) - 1

    report = {
        "dibuat": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "mesin": {"cpu": platform.processor(), "os": platform.platform()},
        "dataset": {"nama": "TACO (1 kelas 'litter')", "data_yaml": args.data,
                    "split_evaluasi": "test", "jumlah_citra_test": len(list((data_root / "images" / "test").glob("*.jpg")))},
        "pelatihan": {**train_info, "epoch_selesai": epochs_done},
        "metrik_test": {"pytorch_best_pt": m_pt, "onnx_fp32": m_fp32, "onnx_int8": m_int8},
        "ukuran_mb": {"best_pt": round(best.stat().st_size / 1e6, 2), "onnx_fp32": round(fp32.stat().st_size / 1e6, 2),
                      "onnx_int8": round(int8.stat().st_size / 1e6, 2)},
        "latensi_cpu_pipeline_layanan": {"onnx_fp32": lat_fp32, "onnx_int8": lat_int8},
        "penurunan_mAP50_int8": round(drop, 4),
        "int8_node_dekode_fp32": n_excluded,
        "int8_kalibrasi_citra": len(calib),
        "model_layanan": serve,
    }
    (reports / "detector_eval.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    print("5/5 Pasang model layanan …", flush=True)
    serve_path = out_dir / "aegis_litter.onnx"
    shutil.copy(chosen, serve_path)
    serve_meta = {"name": f"yolo11n-taco-litter-{serve}", **meta_common,
                  "metrics": {"split": "test", **(m_int8 if serve == "int8" else m_fp32)},
                  "sumber_bobot": str(best), "laporan": "reports/detector_eval.json"}
    serve_path.with_suffix(".json").write_text(json.dumps(serve_meta, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
