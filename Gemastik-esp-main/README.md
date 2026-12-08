# AEGIS Drain — Firmware ESP32-S3

Firmware ESP-IDF v5.5.6 untuk pengendali unit: membaca muka air hulu/hilir (Δh), mesin keadaan dan
fail-safe, penggerak rake, MQTT (QoS 1, sesi persisten, LWT, login + TLS), dan penyangga luring di flash.

- `components/aegis_core` — logika kendali dan payload MQTT (tanpa ketergantungan perangkat keras).
- `components/aegis_outbox` — penyangga luring.
- `main/` — tugas kendali & I/O, Wi-Fi, MQTT, HAL (`hal_sim.c` simulasi, `hal_hw.c` kerangka driver nyata).
- `test_app/` — uji Unity yang dijalankan di papan.

## Build

Simpan proyek di path pendek (batas 260 karakter Windows).

```bash
idf.py set-target esp32s3
idf.py build flash monitor
```

Data per unit (Wi-Fi, broker, ID) diprovisi dari `provisi.local.csv` (salin dari `provisi.contoh.csv`;
berkas lokal tidak masuk git) dengan `provisi.py`. Driver sensor dan aktuator nyata belum diisi; pin dan
wiring mengikuti rangkaian yang dirakit tim.
