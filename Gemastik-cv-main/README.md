# AEGIS Drain — Computer Vision

- `aegis_cv/` — layanan deteksi sampah sisi server (YOLO → ONNX Runtime, FastAPI :8100) dan perhitungan
  rasio tutupan → tingkat sumbatan.
- `scripts/` — unduh & siapkan dataset TACO, latih/ekspor detektor; siapkan dataset stasiun ember,
  latih klasifikator 4 kelas (bersih/ringan/sedang/berat), ekspor ONNX/INT8 dan ESP-DL.
- `espdl_bench/` — proyek ESP-IDF untuk mengukur klasifikator di ESP32-S3 (ESP-DL).
- Dataset, hasil pelatihan, dan bobot model (`datasets/`, `runs/`, `weights/`) tidak masuk git.

## Menjalankan

```bash
pip install -r requirements-infer.txt
uvicorn aegis_cv.service:app --port 8100      # butuh weights/aegis_litter.onnx
```

Pelatihan (PyTorch CPU):

```bash
pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements-train.txt
python scripts/prepare_channel_dataset.py --videos <folder-rekaman> --out datasets/kanal_uji
python scripts/train_classifier.py --data datasets/kanal_uji --epochs 30 --out runs/blockage_cls
python -m pytest tests
```
