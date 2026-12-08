"""Layanan CV — deteksi sampah dan rasio tutupan rake (P §6.5.2, deteksi sisi server).

Jalankan:
    uvicorn aegis_cv.service:app --host 0.0.0.0 --port 8100

Environment:
    CV_MODEL_PATH   berkas ONNX (bawaan: weights/aegis_litter.onnx)
    CV_MODEL_META   berkas JSON metadata model (nama kelas, imgsz, ambang, metrik)
    CV_AUDIT_CONF   keyakinan di bawah nilai ini ditandai perlu audit (bawaan 0.5)
"""

from __future__ import annotations

import io
import logging
import os
from pathlib import Path
from typing import Annotated, Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError

from .coverage import blockage_level, coverage_ratio, near_level_boundary, parse_bbox
from .detector import OnnxDetector

log = logging.getLogger("aegis.cv")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(name)s | %(message)s")

_ML_DIR = Path(__file__).resolve().parents[1]
MODEL_PATH = Path(os.environ.get("CV_MODEL_PATH", _ML_DIR / "weights" / "aegis_litter.onnx"))
META_PATH = Path(os.environ.get("CV_MODEL_META", MODEL_PATH.with_suffix(".json")))
AUDIT_CONF = float(os.environ.get("CV_AUDIT_CONF", "0.5"))
MAX_BYTES = 8 * 1024 * 1024

app = FastAPI(title="AEGIS Drain — Layanan CV", version="0.1.0")
_detector: OnnxDetector | None = None
_load_error: str | None = None


def get_detector() -> OnnxDetector | None:
    global _detector, _load_error
    if _detector is None and _load_error is None:
        if not MODEL_PATH.exists():
            _load_error = f"Berkas model tidak ditemukan: {MODEL_PATH}"
        else:
            try:
                _detector = OnnxDetector(MODEL_PATH, META_PATH)
                log.info("Model dimuat: %s (imgsz %d)", _detector.name, _detector.imgsz)
            except Exception as exc:  # noqa: BLE001
                _load_error = f"Model gagal dimuat: {exc}"
        if _load_error:
            log.error(_load_error)
    return _detector


def analyze_image(det: OnnxDetector, img: Image.Image, rake_bbox) -> dict[str, Any]:
    detections, ms = det.predict(img)
    boxes = [d.xyxy for d in detections]
    import numpy as np

    ratio = coverage_ratio(np.array(boxes) if boxes else np.zeros((0, 4)), img.size, rake_bbox)
    level = blockage_level(ratio)
    max_conf = max((d.confidence for d in detections), default=None)
    low_conf = any(d.confidence < AUDIT_CONF for d in detections)
    reasons = []
    if low_conf:
        reasons.append(f"ada deteksi dengan keyakinan < {AUDIT_CONF}")
    if near_level_boundary(ratio):
        reasons.append("rasio tutupan dekat batas antar-tingkat")
    return {
        "model": {"name": det.name, "imgsz": det.imgsz, "classes": det.class_names,
                  "conf_thres": det.conf_thres, "metrics": det.meta.get("metrics")},
        "image_size": list(img.size),
        "rake_bbox": list(rake_bbox) if rake_bbox else None,
        "detections": [d.to_dict() for d in detections],
        "detection_count": len(detections),
        "coverage_ratio": round(ratio, 4),
        "blockage_level": level,
        "max_confidence": round(max_conf, 4) if max_conf is not None else None,
        "needs_audit": bool(reasons),
        "audit_reasons": reasons,
        "inference_ms": round(ms, 1),
        "catatan": "Ambang tingkat sumbatan adalah nilai awal dan belum dikalibrasi dengan data kanal uji.",
    }


@app.get("/health")
def health() -> dict[str, Any]:
    det = get_detector()
    return {
        "model_loaded": det is not None,
        "model_path": str(MODEL_PATH),
        "model_name": det.name if det else None,
        "error": _load_error,
        "metrics": det.meta.get("metrics") if det else None,
    }


@app.post("/analyze")
def analyze(
    file: Annotated[UploadFile, File()],
    rake_bbox: Annotated[str | None, Form()] = None,
) -> dict[str, Any]:
    det = get_detector()
    if det is None:
        raise HTTPException(503, _load_error or "Model belum tersedia")
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "Ukuran citra melebihi 8 MB")
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, OSError) as exc:
        raise HTTPException(415, "Berkas bukan citra yang dapat dibaca") from exc
    try:
        bbox = parse_bbox(rake_bbox)
        return analyze_image(det, img, bbox)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
