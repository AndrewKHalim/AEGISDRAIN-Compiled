#!/usr/bin/env python3
"""Provisi data per unit (ID, Wi-Fi, broker) ke partisi NVS papan — tanpa kompilasi ulang.

Data diambil dari berkas CSV lokal (bawaan: provisi.local.csv, tidak masuk git), diubah menjadi
image NVS, ditulis ke partisi `nvs`, lalu image sementaranya dihapus karena memuat kata sandi.
Isi CSV dan kata sandi tidak pernah dicetak.

Jalankan dengan Python lingkungan ESP-IDF (punya esptool & esp_idf_nvs_partition_gen):

    copy provisi.contoh.csv provisi.local.csv   # lalu isi sendiri
    python provisi.py --port COM5

Catatan: menulis partisi NVS juga menimpa ambang yang pernah diubah lewat set_config.
"""

from __future__ import annotations

import argparse
import csv
import re
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REQUIRED = ("device_id", "wifi_ssid", "wifi_pass", "mqtt_uri")
PLACEHOLDER = re.compile(r"KATA-SANDI|NAMA-WIFI|GANTI", re.IGNORECASE)


def nvs_partition() -> tuple[str, str]:
    """Offset & ukuran partisi nvs dari partitions.csv (satu sumber kebenaran)."""
    for line in (HERE / "partitions.csv").read_text(encoding="utf-8").splitlines():
        cols = [c.strip() for c in line.split(",")]
        if cols and cols[0] == "nvs":
            return cols[3], cols[4]
    raise SystemExit("Partisi 'nvs' tidak ditemukan di partitions.csv")


def check_csv(path: Path) -> None:
    if not path.exists():
        raise SystemExit(f"{path.name} belum ada. Salin provisi.contoh.csv menjadi {path.name} lalu isi.")
    with path.open(encoding="utf-8", newline="") as f:
        rows = {r["key"]: (r.get("value") or "") for r in csv.DictReader(line for line in f if not line.startswith("#"))}
    if rows.get("aegis", None) is None:
        raise SystemExit("Baris namespace 'aegis,namespace,,' wajib ada di baris kedua CSV")
    for key in REQUIRED:
        if not rows.get(key):
            raise SystemExit(f"Kunci '{key}' kosong di {path.name}")
        if PLACEHOLDER.search(rows[key]):
            raise SystemExit(f"Kunci '{key}' masih berisi contoh — isi dengan nilai sebenarnya")
    if not re.fullmatch(r"AEGIS-\d{2,4}", rows["device_id"]):
        raise SystemExit("device_id harus berpola AEGIS-NN (mis. AEGIS-05)")
    if not re.match(r"mqtts?://[^/:]+(:\d+)?$", rows["mqtt_uri"]):
        raise SystemExit("mqtt_uri harus berbentuk mqtt://<host>:<port> atau mqtts://<host>:<port>")
    if rows["mqtt_uri"].startswith("mqtts://") and "mqtt_ca" not in rows:
        raise SystemExit("mqtts:// butuh baris mqtt_ca (file ca.crt) agar sertifikat broker bisa diverifikasi")
    if len(rows["wifi_pass"]) not in range(8, 64):
        raise SystemExit("Panjang kata sandi WPA2 harus 8–63 karakter")
    print(f"CSV sah: {rows['device_id']} · Wi-Fi \"{rows['wifi_ssid']}\" · broker {rows['mqtt_uri']}"
          f"{' · dengan autentikasi' if rows.get('mqtt_pass') else ''}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", required=True)
    ap.add_argument("--csv", default=str(HERE / "provisi.local.csv"))
    args = ap.parse_args()

    src = Path(args.csv)
    check_csv(src)
    offset, size = nvs_partition()
    with tempfile.TemporaryDirectory() as tmp:
        image = Path(tmp) / "nvs_provisi.bin"
        subprocess.run([sys.executable, "-m", "esp_idf_nvs_partition_gen", "generate", str(src), str(image), size],
                       check=True, cwd=src.parent, stdout=subprocess.DEVNULL)
        print(f"Menulis image NVS ({size}) ke offset {offset} …")
        subprocess.run([sys.executable, "-m", "esptool", "--chip", "esp32s3", "-p", args.port,
                        "--before", "default_reset", "--after", "no_reset", "write_flash", offset, str(image)],
                       check=True)
    print("Provisi selesai; image sementara sudah dihapus. Mulai ulang papan untuk memakai data baru.")
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")  # konsol Windows bawaan memakai cp1252
    raise SystemExit(main())
