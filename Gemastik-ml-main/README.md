# AEGIS Drain — Model Prediksi Risiko

Pipeline prediksi risiko sumbatan/limpasan per titik (LightGBM dengan baseline pembanding): pembuatan
data simulasi, pengambilan data dari API backend, rekayasa fitur, pelabelan, pelatihan, prediksi, dan
penjelasan faktor.

## Menjalankan

```bash
pip install -r requirements.txt
python scripts/prediksi_risiko.py simulasi --out datasets/prediksi_simulasi
python scripts/prediksi_risiko.py latih --data datasets/prediksi_simulasi --model weights/prediksi --laporan reports/prediksi_simulasi.json
python scripts/prediksi_risiko.py prediksi --data datasets/prediksi_simulasi --model weights/prediksi
python -m pytest tests
```

Data simulasi hanya untuk menguji pipeline, bukan bukti akurasi di lapangan.
