#!/usr/bin/env python3
"""Latih klasifikator tingkat sumbatan 4 kelas untuk perangkat (P §6.5.2, Gbr 6.5.2.1).

Model: MobileNetV2 (bawaan, keputusan D13) atau MobileNetV3-Small (--arch mnv3s, rencana
proposal), masukan 160×160, kelas: bersih · ringan · sedang · berat.
Luaran: bobot PyTorch, ONNX FP32, ONNX INT8 (kuantisasi statis pasca-pelatihan),
serta laporan metrik (akurasi, F1 makro, confusion matrix) dari split TEST.

Konversi ke format ESP-DL untuk ESP32-S3: berikan ONNX FP32 ini ke export_espdl.py
(--onnx). MobileNetV2 dipilih karena di ESP32-S3 versi INT8-nya berjalan dengan keluaran
sama dengan PC, sedangkan MobileNetV3-Small INT8 crash (docs/computer-vision.md §6,
docs/rencana-implementasi.md D13).

Struktur dataset (hasil prepare_channel_dataset.py):
    <root>/{train,val,test}/{bersih,ringan,sedang,berat}/*.jpg

Pemakaian:
    python scripts/train_classifier.py --data datasets/kanal_uji --epochs 30 --out runs/blockage_cls [--arch mnv3s]
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np

CLASSES = ("bersih", "ringan", "sedang", "berat")
IMGSZ = 160
MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)
ARCH_NAMES = {"mnv3s": "MobileNetV3-Small", "mnv2": "MobileNetV2"}


def build_model(pretrained: bool, arch: str = "mnv2"):
    import torch.nn as nn
    from torchvision import models

    if arch == "mnv2":
        model = models.mobilenet_v2(weights=models.MobileNet_V2_Weights.IMAGENET1K_V1 if pretrained else None)
    else:
        model = models.mobilenet_v3_small(weights=models.MobileNet_V3_Small_Weights.IMAGENET1K_V1 if pretrained else None)
    model.classifier[-1] = nn.Linear(model.classifier[-1].in_features, len(CLASSES))
    return model


def loaders(root: Path, batch: int, workers: int):
    import torch
    from torchvision import datasets, transforms

    train_tf = transforms.Compose([
        transforms.Resize((IMGSZ, IMGSZ)),
        transforms.ColorJitter(brightness=0.4, contrast=0.3, saturation=0.3),  # terang/redup/malam
        transforms.RandomHorizontalFlip(),
        transforms.RandomRotation(8),
        transforms.ToTensor(),
        transforms.Normalize(MEAN, STD),
    ])
    eval_tf = transforms.Compose([transforms.Resize((IMGSZ, IMGSZ)), transforms.ToTensor(),
                                  transforms.Normalize(MEAN, STD)])
    out = {}
    for split, tf in (("train", train_tf), ("val", eval_tf), ("test", eval_tf)):
        d = root / split
        if not d.exists():
            continue
        ds = datasets.ImageFolder(str(d), transform=tf)
        if tuple(ds.classes) != tuple(sorted(CLASSES)):
            missing = set(CLASSES) - set(ds.classes)
            raise SystemExit(f"Split '{split}' harus memuat keempat kelas; kurang: {sorted(missing)}")
        out[split] = torch.utils.data.DataLoader(ds, batch_size=batch, shuffle=(split == "train"),
                                                 num_workers=workers)
    return out


def _idx_map(ds) -> np.ndarray:
    """ImageFolder mengurutkan kelas alfabetis; petakan ke urutan CLASSES."""
    return np.array([CLASSES.index(c) for c in ds.classes])


def evaluate(model, loader) -> dict:
    import torch

    model.eval()
    remap = _idx_map(loader.dataset)
    cm = np.zeros((len(CLASSES), len(CLASSES)), dtype=int)
    with torch.no_grad():
        for x, y in loader:
            pred = model(x).argmax(1).numpy()
            for t, p in zip(remap[y.numpy()], pred):  # prediksi sudah berurutan CLASSES
                cm[t, p] += 1
    return metrics_from_cm(cm)


def metrics_from_cm(cm: np.ndarray) -> dict:
    total = cm.sum()
    acc = float(np.trace(cm) / total) if total else 0.0
    f1s = []
    for k in range(len(CLASSES)):
        tp = cm[k, k]
        prec = tp / cm[:, k].sum() if cm[:, k].sum() else 0.0
        rec = tp / cm[k, :].sum() if cm[k, :].sum() else 0.0
        f1s.append(2 * prec * rec / (prec + rec) if prec + rec else 0.0)
    return {"accuracy": round(acc, 4), "macro_f1": round(float(np.mean(f1s)), 4),
            "f1_per_kelas": {c: round(float(f), 4) for c, f in zip(CLASSES, f1s)},
            "confusion_matrix": {"kelas": list(CLASSES), "baris_aktual_kolom_prediksi": cm.tolist()},
            "n": int(total)}


def onnx_accuracy(onnx_path: Path, loader) -> dict:
    import onnxruntime as ort

    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    name = sess.get_inputs()[0].name
    remap = _idx_map(loader.dataset)
    cm = np.zeros((len(CLASSES), len(CLASSES)), dtype=int)
    for x, y in loader:
        logits = sess.run(None, {name: x.numpy()})[0]
        for t, p in zip(remap[y.numpy()], logits.argmax(1)):
            cm[t, p] += 1
    return metrics_from_cm(cm)


def quantize(fp32: Path, int8: Path, calib_loader, max_batches: int = 20) -> None:
    from onnxruntime.quantization import CalibrationDataReader, QuantFormat, QuantType, quantize_static

    class Reader(CalibrationDataReader):
        def __init__(self):
            self.it = iter(calib_loader)
            self.n = 0

        def get_next(self):
            if self.n >= max_batches:
                return None
            batch = next(self.it, None)
            if batch is None:
                return None
            self.n += 1
            return {"input": batch[0][:1].numpy()}

    quantize_static(str(fp32), str(int8), Reader(), quant_format=QuantFormat.QDQ,
                    activation_type=QuantType.QUInt8, weight_type=QuantType.QInt8, per_channel=True)


def run(data: Path, out: Path, epochs: int, batch: int, lr: float, pretrained: bool, workers: int = 0,
        arch: str = "mnv2") -> dict:
    import torch

    torch.manual_seed(42)
    out.mkdir(parents=True, exist_ok=True)
    dl = loaders(data, batch, workers)
    model = build_model(pretrained, arch)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    loss_fn = torch.nn.CrossEntropyLoss()
    remap_train = torch.tensor(_idx_map(dl["train"].dataset))
    best_f1, history = -1.0, []
    t0 = time.time()
    for ep in range(1, epochs + 1):
        model.train()
        total = 0.0
        for x, y in dl["train"]:
            opt.zero_grad()
            # label dipetakan ke urutan CLASSES agar kepala model konsisten dengan metadata
            loss = loss_fn(model(x), remap_train[y])
            loss.backward()
            opt.step()
            total += float(loss) * len(y)
        val = evaluate(model, dl["val"]) if "val" in dl else {"macro_f1": 0.0}
        history.append({"epoch": ep, "loss": round(total / len(dl["train"].dataset), 4), "val_macro_f1": val["macro_f1"]})
        if val["macro_f1"] >= best_f1:
            best_f1 = val["macro_f1"]
            torch.save(model.state_dict(), out / "best.pt")
    model.load_state_dict(torch.load(out / "best.pt", weights_only=True))
    test_loader = dl.get("test") or dl.get("val")
    m_pt = evaluate(model, test_loader)

    model.eval()
    fp32 = out / f"blockage_{arch}_fp32.onnx"
    torch.onnx.export(model, torch.zeros(1, 3, IMGSZ, IMGSZ), str(fp32), input_names=["input"],
                      output_names=["logits"], opset_version=17, dynamo=False)
    int8 = out / f"blockage_{arch}_int8.onnx"
    quantize(fp32, int8, dl["train"])

    single = torch.utils.data.DataLoader(test_loader.dataset, batch_size=1)
    report = {
        "model": ARCH_NAMES[arch], "imgsz": IMGSZ, "kelas": list(CLASSES), "pretrained_imagenet": pretrained,
        "epochs": epochs, "durasi_detik": round(time.time() - t0, 1), "riwayat": history,
        "metrik_test": {"pytorch": m_pt, "onnx_fp32": onnx_accuracy(fp32, single), "onnx_int8": onnx_accuracy(int8, single)},
        "ukuran_mb": {"onnx_fp32": round(fp32.stat().st_size / 1e6, 3), "onnx_int8": round(int8.stat().st_size / 1e6, 3)},
        "catatan_esp_dl": f"Konversi ke ESP-DL: export_espdl.py --onnx {fp32.name} --calib <citra kanal uji>.",
    }
    (out / "report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    return report


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", default="runs/blockage_cls")
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--no-pretrained", action="store_true")
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--arch", choices=tuple(ARCH_NAMES), default="mnv2",
                    help="mnv2 = bawaan (D13, teruji di ESP32-S3); mnv3s = rencana proposal, INT8 crash di ESP-DL")
    args = ap.parse_args()
    report = run(Path(args.data), Path(args.out), args.epochs, args.batch, args.lr, not args.no_pretrained, args.workers,
                 args.arch)
    print(json.dumps(report["metrik_test"], indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
