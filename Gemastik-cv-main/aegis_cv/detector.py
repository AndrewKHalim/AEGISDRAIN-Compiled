"""Inferensi detektor YOLO (ekspor ONNX Ultralytics) dengan ONNX Runtime.

Tidak membutuhkan PyTorch/Ultralytics saat inferensi, sehingga image layanan CV ringan.

Format keluaran ONNX deteksi YOLOv8/YOLO11 dari Ultralytics: tensor (1, 4 + nc, N)
dengan 4 baris pertama berupa (cx, cy, w, h) dalam piksel citra masukan model, dan
baris berikutnya skor kelas (sudah melalui sigmoid).
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps


@dataclass
class Detection:
    xyxy: tuple[float, float, float, float]
    confidence: float
    class_id: int
    class_name: str

    def to_dict(self) -> dict:
        return {"bbox": [round(v, 1) for v in self.xyxy], "confidence": round(self.confidence, 4),
                "class_id": self.class_id, "class_name": self.class_name}


def letterbox(img: Image.Image, size: int) -> tuple[np.ndarray, float, tuple[float, float]]:
    """Ubah ukuran dengan rasio tetap lalu beri bantalan abu-abu (114) — sama dengan Ultralytics."""
    w, h = img.size
    r = min(size / w, size / h)
    nw, nh = int(round(w * r)), int(round(h * r))
    resized = img.resize((nw, nh), Image.BILINEAR)
    canvas = Image.new("RGB", (size, size), (114, 114, 114))
    pad_x, pad_y = (size - nw) / 2, (size - nh) / 2
    canvas.paste(resized, (int(round(pad_x - 0.1)), int(round(pad_y - 0.1))))
    arr = np.asarray(canvas, dtype=np.float32) / 255.0
    return arr.transpose(2, 0, 1)[None], r, (int(round(pad_x - 0.1)), int(round(pad_y - 0.1)))


def nms(boxes: np.ndarray, scores: np.ndarray, iou_thres: float) -> list[int]:
    """Non-maximum suppression sederhana (numpy)."""
    order = scores.argsort()[::-1]
    keep: list[int] = []
    areas = (boxes[:, 2] - boxes[:, 0]).clip(0) * (boxes[:, 3] - boxes[:, 1]).clip(0)
    while order.size:
        i = order[0]
        keep.append(int(i))
        if order.size == 1:
            break
        rest = order[1:]
        xx1 = np.maximum(boxes[i, 0], boxes[rest, 0])
        yy1 = np.maximum(boxes[i, 1], boxes[rest, 1])
        xx2 = np.minimum(boxes[i, 2], boxes[rest, 2])
        yy2 = np.minimum(boxes[i, 3], boxes[rest, 3])
        inter = (xx2 - xx1).clip(0) * (yy2 - yy1).clip(0)
        iou = inter / (areas[i] + areas[rest] - inter + 1e-9)
        order = rest[iou <= iou_thres]
    return keep


def postprocess(output: np.ndarray, ratio: float, pad: tuple[float, float], orig_size: tuple[int, int],
                conf_thres: float, iou_thres: float, class_names: list[str], max_det: int = 300) -> list[Detection]:
    pred = np.asarray(output)
    if pred.ndim == 3:
        pred = pred[0]
    rows = 4 + len(class_names)
    if pred.shape[0] == rows and pred.shape[1] != rows:  # (4+nc, N) → (N, 4+nc)
        pred = pred.T
    elif pred.shape[1] != rows:
        raise ValueError(f"Bentuk keluaran model {pred.shape} tidak cocok dengan {len(class_names)} kelas")
    boxes_cxcywh, cls_scores = pred[:, :4], pred[:, 4:]
    class_ids = cls_scores.argmax(axis=1)
    conf = cls_scores[np.arange(len(cls_scores)), class_ids]
    m = conf >= conf_thres
    if not m.any():
        return []
    boxes_cxcywh, conf, class_ids = boxes_cxcywh[m], conf[m], class_ids[m]
    cx, cy, bw, bh = boxes_cxcywh.T
    boxes = np.stack([cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2], axis=1)
    # kembalikan ke koordinat citra asli
    boxes[:, [0, 2]] = (boxes[:, [0, 2]] - pad[0]) / ratio
    boxes[:, [1, 3]] = (boxes[:, [1, 3]] - pad[1]) / ratio
    w, h = orig_size
    boxes[:, [0, 2]] = boxes[:, [0, 2]].clip(0, w)
    boxes[:, [1, 3]] = boxes[:, [1, 3]].clip(0, h)

    keep: list[int] = []
    for c in np.unique(class_ids):  # NMS per kelas
        idx = np.where(class_ids == c)[0]
        keep += [int(idx[k]) for k in nms(boxes[idx], conf[idx], iou_thres)]
    keep = sorted(keep, key=lambda i: -conf[i])[:max_det]
    return [
        Detection(tuple(float(v) for v in boxes[i]), float(conf[i]), int(class_ids[i]),
                  class_names[int(class_ids[i])] if int(class_ids[i]) < len(class_names) else str(class_ids[i]))
        for i in keep
    ]


class OnnxDetector:
    def __init__(self, model_path: str | Path, meta_path: str | Path | None = None,
                 conf_thres: float | None = None, iou_thres: float = 0.45) -> None:
        import onnxruntime as ort

        self.model_path = Path(model_path)
        meta = {}
        if meta_path and Path(meta_path).exists():
            meta = json.loads(Path(meta_path).read_text(encoding="utf-8"))
        self.meta = meta
        self.session = ort.InferenceSession(str(self.model_path), providers=["CPUExecutionProvider"])
        inp = self.session.get_inputs()[0]
        self.input_name = inp.name
        shape = inp.shape
        self.imgsz = int(meta.get("imgsz") or (shape[2] if isinstance(shape[2], int) else 640))
        self.class_names = list(meta.get("names") or ["litter"])
        self.conf_thres = float(conf_thres if conf_thres is not None else meta.get("conf_thres", 0.25))
        self.iou_thres = float(meta.get("iou_thres", iou_thres))
        self.name = meta.get("name", self.model_path.stem)

    def predict(self, img: Image.Image) -> tuple[list[Detection], float]:
        img = ImageOps.exif_transpose(img).convert("RGB")
        x, ratio, pad = letterbox(img, self.imgsz)
        t0 = time.perf_counter()
        out = self.session.run(None, {self.input_name: x})[0]
        ms = (time.perf_counter() - t0) * 1000
        dets = postprocess(out, ratio, pad, img.size, self.conf_thres, self.iou_thres, self.class_names)
        return dets, ms
