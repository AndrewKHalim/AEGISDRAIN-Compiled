"""Tes paket inferensi CV — tidak butuh bobot hasil pelatihan.

Layanan diuji dengan model ONNX tiruan yang keluarannya konstan, sehingga
pra/pasca-pemrosesan dan kontrak API teruji tanpa bergantung pada kualitas model.
"""

import io
import json
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from aegis_cv.coverage import blockage_level, coverage_ratio, near_level_boundary, parse_bbox  # noqa: E402
from aegis_cv.detector import letterbox, nms, postprocess  # noqa: E402


# ---------------------------------------------------------------- coverage
def test_rasio_tutupan_tanpa_deteksi():
    assert coverage_ratio(np.zeros((0, 4)), (640, 480)) == 0.0


def test_rasio_tutupan_kotak_setengah_citra():
    r = coverage_ratio(np.array([[0, 0, 320, 480]]), (640, 480))
    assert abs(r - 0.5) < 0.01


def test_kotak_tumpang_tindih_tidak_dihitung_ganda():
    boxes = np.array([[0, 0, 320, 480], [0, 0, 320, 480], [160, 0, 320, 480]])
    assert abs(coverage_ratio(boxes, (640, 480)) - 0.5) < 0.01


def test_rasio_terhadap_bidang_rake():
    # rake menempati separuh kanan; kotak menutupi separuh rake
    r = coverage_ratio(np.array([[320, 0, 480, 480]]), (640, 480), rake_bbox=(320, 0, 640, 480))
    assert abs(r - 0.5) < 0.01
    # kotak di luar rake tidak dihitung
    assert coverage_ratio(np.array([[0, 0, 300, 480]]), (640, 480), rake_bbox=(320, 0, 640, 480)) == 0.0


@pytest.mark.parametrize("ratio,level", [(0.0, "bersih"), (0.09, "bersih"), (0.10, "ringan"),
                                         (0.5, "sedang"), (0.65, "berat"), (1.0, "berat")])
def test_tingkat_sumbatan(ratio, level):
    assert blockage_level(ratio) == level


def test_batas_tingkat_dan_parse_bbox():
    assert near_level_boundary(0.34) and not near_level_boundary(0.5)
    assert parse_bbox("10,20,110,220") == (10, 20, 110, 220)
    assert parse_bbox(None) is None
    with pytest.raises(ValueError):
        parse_bbox("10,20,5,220")


# ------------------------------------------------------------ pasca-proses
def test_nms_membuang_duplikat():
    boxes = np.array([[0, 0, 10, 10], [1, 1, 10, 10], [50, 50, 60, 60]], dtype=float)
    keep = nms(boxes, np.array([0.9, 0.8, 0.7]), 0.5)
    assert keep == [0, 2]


def test_letterbox_dan_postprocess_mengembalikan_koordinat_asli():
    img = Image.new("RGB", (1280, 640))
    x, r, pad = letterbox(img, 640)
    assert x.shape == (1, 3, 640, 640) and r == 0.5 and pad == (0, 160)
    # Satu kotak di ruang masukan model: pusat (320, 320), ukuran 100x50 → di citra asli ×2 dan geser pad
    out = np.zeros((1, 5, 3), dtype=np.float32)
    out[0, :, 0] = [320, 320, 100, 50, 0.9]
    out[0, :, 1] = [322, 321, 100, 50, 0.8]   # duplikat → dibuang NMS
    out[0, :, 2] = [100, 200, 20, 20, 0.1]    # di bawah ambang
    dets = postprocess(out, r, pad, img.size, conf_thres=0.25, iou_thres=0.45, class_names=["litter"])
    assert len(dets) == 1
    x1, y1, x2, y2 = dets[0].xyxy
    assert (round(x1), round(y1), round(x2), round(y2)) == (540, 270, 740, 370)
    assert dets[0].class_name == "litter"


# ------------------------------------------------------- layanan (model tiruan)
@pytest.fixture
def dummy_model(tmp_path, monkeypatch):
    onnx = pytest.importorskip("onnx")
    from onnx import TensorProto, helper, numpy_helper

    out = np.zeros((1, 5, 4), dtype=np.float32)
    out[0, :, 0] = [160, 160, 320, 320, 0.95]   # menutupi separuh lebar masukan 320×320
    out[0, :, 1] = [80, 80, 40, 40, 0.30]       # keyakinan rendah → perlu audit
    const = helper.make_node("Constant", [], ["output0"], value=numpy_helper.from_array(out))
    graph = helper.make_graph(
        [const], "dummy",
        [helper.make_tensor_value_info("images", TensorProto.FLOAT, [1, 3, 320, 320])],
        [helper.make_tensor_value_info("output0", TensorProto.FLOAT, [1, 5, 4])],
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)])
    model.ir_version = 8
    path = tmp_path / "dummy.onnx"
    onnx.save(model, path)
    (tmp_path / "dummy.json").write_text(json.dumps({"name": "dummy-uji", "imgsz": 320, "names": ["litter"]}))

    from aegis_cv import service
    monkeypatch.setattr(service, "MODEL_PATH", path)
    monkeypatch.setattr(service, "META_PATH", tmp_path / "dummy.json")
    monkeypatch.setattr(service, "_detector", None)
    monkeypatch.setattr(service, "_load_error", None)
    return service


def _png(w=320, h=320) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (40, 90, 120)).save(buf, format="PNG")
    return buf.getvalue()


def test_layanan_analisis_end_to_end(dummy_model):
    from fastapi.testclient import TestClient

    client = TestClient(dummy_model.app)
    assert client.get("/health").json()["model_loaded"] is True
    r = client.post("/analyze", files={"file": ("a.png", _png(), "image/png")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["detection_count"] == 2 and body["model"]["name"] == "dummy-uji"
    assert abs(body["coverage_ratio"] - 1.0) < 0.02   # kotak 320×320 menutupi seluruh citra
    assert body["blockage_level"] == "berat"
    assert body["needs_audit"] is True and body["audit_reasons"]

    bad = client.post("/analyze", files={"file": ("a.txt", b"bukan citra", "text/plain")})
    assert bad.status_code == 415
    wrong = client.post("/analyze", files={"file": ("a.png", _png(), "image/png")}, data={"rake_bbox": "1,2,3"})
    assert wrong.status_code == 422


def test_layanan_tanpa_model(monkeypatch, tmp_path):
    from fastapi.testclient import TestClient

    from aegis_cv import service
    monkeypatch.setattr(service, "MODEL_PATH", tmp_path / "tidak-ada.onnx")
    monkeypatch.setattr(service, "_detector", None)
    monkeypatch.setattr(service, "_load_error", None)
    client = TestClient(service.app)
    assert client.get("/health").json()["model_loaded"] is False
    assert client.post("/analyze", files={"file": ("a.png", _png(), "image/png")}).status_code == 503
