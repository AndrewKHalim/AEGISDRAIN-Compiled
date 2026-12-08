"""Uji asap pipeline klasifikator 4 kelas dengan data SINTETIS.

Tujuan tes ini hanya membuktikan bahwa pipeline (latih → evaluasi → ekspor ONNX →
kuantisasi INT8 → evaluasi ONNX) berjalan utuh. Data sintetis BUKAN citra saluran
dan metrik yang dihasilkan TIDAK BERMAKNA sebagai kualitas model sumbatan.
"""

import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

torch = pytest.importorskip("torch")
pytest.importorskip("torchvision")


def _synthetic_dataset(root: Path, per_class: int = 6) -> None:
    rng = np.random.default_rng(0)
    for split in ("train", "val", "test"):
        for k, cls in enumerate(("bersih", "ringan", "sedang", "berat")):
            d = root / split / cls
            d.mkdir(parents=True)
            for i in range(per_class):
                base = 40 + 50 * k  # tiap kelas punya kecerahan rata-rata berbeda
                arr = np.clip(rng.normal(base, 15, (64, 64, 3)), 0, 255).astype(np.uint8)
                Image.fromarray(arr).save(d / f"sesi{k}_{i}.jpg")


@pytest.mark.parametrize("arch", ["mnv3s", "mnv2"])
def test_pipeline_berjalan_utuh(tmp_path, arch):
    import train_classifier as tc

    data = tmp_path / "data"
    _synthetic_dataset(data)
    report = tc.run(data, tmp_path / "out", epochs=1, batch=8, lr=1e-3, pretrained=False, arch=arch)
    assert report["model"] == tc.ARCH_NAMES[arch]
    for key in ("pytorch", "onnx_fp32", "onnx_int8"):
        m = report["metrik_test"][key]
        assert 0.0 <= m["accuracy"] <= 1.0 and m["n"] == 24
        assert len(m["confusion_matrix"]["baris_aktual_kolom_prediksi"]) == 4
    assert (tmp_path / "out" / f"blockage_{arch}_int8.onnx").exists()
    assert report["ukuran_mb"]["onnx_int8"] < report["ukuran_mb"]["onnx_fp32"]


def test_arsitektur_bawaan_mobilenetv2():
    # Keputusan D13 (docs/rencana-implementasi.md): MobileNetV3-Small INT8 crash di ESP32-S3
    import inspect

    import train_classifier as tc

    assert inspect.signature(tc.run).parameters["arch"].default == "mnv2"
    assert inspect.signature(tc.build_model).parameters["arch"].default == "mnv2"


def test_metrik_dari_confusion_matrix():
    import train_classifier as tc

    cm = np.diag([5, 5, 5, 5])
    m = tc.metrics_from_cm(cm)
    assert m["accuracy"] == 1.0 and m["macro_f1"] == 1.0


def test_split_per_sesi_tanpa_kebocoran():
    from prepare_channel_dataset import parse_name, split_sessions

    assert parse_name("sesi01_plastik_ringan_terang_jernih") == ("sesi01", "plastik", "ringan")
    assert parse_name("video_acak") is None
    # <jenis> bergaris bawah tidak terbaca — panduan rekaman (computer-vision.md) memintanya satu kata
    assert parse_name("sesi03_kemasan_makanan_sedang_terang_diam") is None
    assert parse_name("sesi04_kemasan_sedang_terang_diaduk") == ("sesi04", "kemasan", "sedang")
    sessions = [f"sesi{i:02d}" for i in range(20)]
    s = split_sessions(sessions)
    assert set(s["train"]).isdisjoint(s["test"]) and set(s["train"]).isdisjoint(s["val"])
    assert sorted(s["train"] + s["val"] + s["test"]) == sorted(sessions)


def test_peringatan_tingkat_kosong_per_split():
    from prepare_channel_dataset import missing_levels

    full = {"bersih": 5, "ringan": 4, "sedang": 3, "berat": 2}
    assert missing_levels({"train": full, "val": full, "test": {}}) == {}
    assert missing_levels({"train": full, "test": {"bersih": 2, "berat": 1}}) == {"test": ["ringan", "sedang"]}
