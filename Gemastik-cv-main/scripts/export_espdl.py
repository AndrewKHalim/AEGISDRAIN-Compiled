#!/usr/bin/env python3
"""Konversi klasifikator 4 kelas (160×160) ke format ESP-DL untuk ESP32-S3.

Memakai esp-ppq (alat kuantisasi resmi ESP-DL). esp-ppq mensyaratkan Python 3.10–3.12,
sehingga skrip ini dijalankan di kontainer Dockerfile.espdl:

    docker build -f Dockerfile.espdl -t aegis-espdl .
    docker run --rm -v "<repo>:/work" -w /work aegis-espdl \\
      python scripts/export_espdl.py --calib datasets/taco_yolo/images/train --out weights/espdl

Tanpa --onnx, skrip membangun arsitektur rujukan (--arch mnv2 bawaan sesuai keputusan D13,
atau mnv3s sesuai proposal; backbone ImageNet, kepala 4 kelas BELUM terlatih) untuk memverifikasi toolchain: dukungan
operator ESP-DL, ukuran model, dan galat kuantisasi per lapisan. Setelah klasifikator dilatih
dengan data kanal uji (train_classifier.py), berikan --onnx ke berkas blockage_<arch>_fp32.onnx
dan --calib ke folder citra kanal uji.
"""

from __future__ import annotations

import argparse
import itertools
import json
import time
from pathlib import Path

IMGSZ = 160
MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)


def build_arch_onnx(path: Path, arch: str = "mnv2") -> None:
    import torch
    import torch.nn as nn
    from torchvision import models

    torch.manual_seed(0)  # kepala klasifikasi acak yang sama di setiap run
    if arch == "mnv3s":  # rencana proposal (P Gbr 6.5.2.1); INT8 crash di ESP32-S3
        model = models.mobilenet_v3_small(weights=models.MobileNet_V3_Small_Weights.IMAGENET1K_V1)
    else:  # bawaan (D13): arsitektur yang dipakai model zoo resmi ESP-DL
        model = models.mobilenet_v2(weights=models.MobileNet_V2_Weights.IMAGENET1K_V1)
    model.classifier[-1] = nn.Linear(model.classifier[-1].in_features, 4)
    model.eval()
    torch.onnx.export(model, torch.zeros(1, 3, IMGSZ, IMGSZ), str(path), input_names=["input"],
                      output_names=["logits"], opset_version=13, dynamo=False)


def calib_tensors(folder: Path, n: int):
    import numpy as np
    import torch
    from PIL import Image

    groups: dict[Path, list[Path]] = {}
    for f in sorted(folder.rglob("*.jpg")):
        groups.setdefault(f.parent, []).append(f)
    # Ambil bergiliran per subfolder (mis. per kelas kanal uji) agar kalibrasi mewakili semua kelas
    files = [f for batch in itertools.zip_longest(*groups.values()) for f in batch if f][:n]
    if not files:
        raise SystemExit(f"Tidak ada citra kalibrasi di {folder}")
    mean = np.array(MEAN, dtype=np.float32)[:, None, None]
    std = np.array(STD, dtype=np.float32)[:, None, None]
    out = []
    for f in files:
        img = Image.open(f).convert("RGB").resize((IMGSZ, IMGSZ), Image.BILINEAR)
        arr = (np.asarray(img, dtype=np.float32).transpose(2, 0, 1) / 255.0 - mean) / std
        out.append(torch.from_numpy(arr))
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--onnx", default=None, help="ONNX FP32 hasil train_classifier.py (kosong = arsitektur rujukan)")
    ap.add_argument("--calib", required=True, help="Folder citra kalibrasi")
    ap.add_argument("--calib-n", type=int, default=64)
    ap.add_argument("--out", default="weights/espdl")
    ap.add_argument("--target", default="esp32s3")
    ap.add_argument("--bits", type=int, choices=(8, 16), default=8)
    ap.add_argument("--equalization", action="store_true", help="Layerwise equalization sebelum kuantisasi")
    ap.add_argument("--int16-se", action="store_true",
                    help="Presisi campuran: lapisan squeeze-excitation (fc1/fc2) dan kepala klasifikasi INT16")
    ap.add_argument("--tag", default="", help="Akhiran nama berkas keluaran")
    ap.add_argument("--arch", choices=("mnv3s", "mnv2"), default="mnv2", help="Arsitektur rujukan bila --onnx kosong")
    ap.add_argument("--test-values", action="store_true",
                    help="Tanam citra kalibrasi pertama + keluaran yang diharapkan di .espdl untuk model->test() di perangkat")
    args = ap.parse_args()

    import onnx
    import torch
    from esp_ppq import QuantizationSettingFactory
    from esp_ppq.api import espdl_quantize_onnx, get_target_platform
    from esp_ppq.quantization.analyse import graphwise_error_analyse

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    onnx_path = Path(args.onnx) if args.onnx else out / f"{args.arch}_160_4kelas_rujukan.onnx"
    if not args.onnx:
        build_arch_onnx(onnx_path, args.arch)

    data = calib_tensors(Path(args.calib), args.calib_n)
    loader = torch.utils.data.DataLoader(data, batch_size=1, shuffle=False)
    suffix = f"_{args.target}_int{args.bits}" + ("_eq" if args.equalization else "") + ("_se16" if args.int16_se else "") + args.tag
    espdl_path = out / (onnx_path.stem + suffix + ".espdl")

    setting = QuantizationSettingFactory.espdl_setting()
    if args.equalization:
        setting.equalization = True
        setting.equalization_setting.iterations = 4
        setting.equalization_setting.value_threshold = 0.4
        setting.equalization_setting.opt_level = 2
    int16_layers: list[str] = []
    if args.int16_se:
        names = [n.name for n in onnx.load(str(onnx_path)).graph.node]
        int16_layers = [n for n in names if "/fc1/" in n or "/fc2/" in n or n.startswith("/classifier/")]
        for name in int16_layers:
            setting.dispatching_table.append(name, get_target_platform(args.target, 16))

    t0 = time.time()
    graph = espdl_quantize_onnx(
        onnx_import_file=str(onnx_path),
        espdl_export_file=str(espdl_path),
        calib_dataloader=loader,
        calib_steps=len(data),
        input_shape=[1, 3, IMGSZ, IMGSZ],
        # Citra nyata (bukan derau acak) sebagai masukan uji yang ditanam bila --test-values
        inputs=[data[0].unsqueeze(0)] if args.test_values else None,
        target=args.target,
        num_of_bits=args.bits,
        collate_fn=lambda x: x.to("cpu"),
        setting=setting,
        device="cpu",
        error_report=False,
        skip_export=False,
        export_test_values=args.test_values,
        verbose=1,
    )
    # Galat kumulatif (graphwise) per lapisan: rasio daya derau terhadap sinyal keluaran.
    errors = graphwise_error_analyse(graph, running_device="cpu", dataloader=loader,
                                     collate_fn=lambda x: x.to("cpu"), steps=16, verbose=False)
    nodes = onnx.load(str(onnx_path)).graph.node
    final_op = [n.name for n in nodes if n.op_type == "Gemm"][-1]
    # Konvolusi terakhir backbone — tidak dipengaruhi kepala klasifikasi yang belum terlatih.
    feature_op = [n.name for n in nodes if n.op_type == "Conv"][-1]
    report = {
        "onnx": str(onnx_path),
        "espdl": str(espdl_path),
        "target": args.target,
        "bit": args.bits,
        "equalization": args.equalization,
        "lapisan_int16": len(int16_layers),
        "nilai_uji_tertanam": args.test_values,
        "galat_graphwise_lapisan_akhir_pct": round(100 * float(errors.get(final_op, float("nan"))), 1),
        "galat_graphwise_maks_pct": round(100 * max(float(v) for v in errors.values()), 1),
        "galat_graphwise_fitur_backbone_pct": round(100 * float(errors.get(feature_op, float("nan"))), 1),
        "lapisan_fitur": feature_op,
        "lapisan_akhir": final_op,
        "citra_kalibrasi": len(data),
        "folder_kalibrasi": args.calib,
        "ukuran_onnx_mb": round(onnx_path.stat().st_size / 1e6, 3),
        "ukuran_espdl_mb": round(espdl_path.stat().st_size / 1e6, 3),
        "jumlah_operasi_graf": len(graph.operations),
        "jenis_operasi": sorted({op.type for op in graph.operations.values()}),
        "durasi_detik": round(time.time() - t0, 1),
        "catatan": ("Arsitektur rujukan dengan kepala 4 kelas belum terlatih — memverifikasi toolchain, "
                    "bukan kualitas model." if not args.onnx else "Model terlatih."),
    }
    (out / (espdl_path.stem + "_report.json")).write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
