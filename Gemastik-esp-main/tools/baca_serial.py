#!/usr/bin/env python3
"""Baca log serial papan ESP32-S3 dan simpan ke berkas, sampai pola tertentu muncul atau waktu habis.

Jalankan dengan Python lingkungan ESP-IDF (punya pyserial). Di Windows, reset lewat RTS membawa
ESP32-S3 (USB-Serial-JTAG) kembali ke mode unduh, jadi mulai ulang aplikasi dengan reset watchdog:

    python -m esptool --chip esp32s3 -p COM5 --before no_reset --after watchdog_reset chip_id
    python tools/baca_serial.py --port COM5 --out build/log/uji_unity.log --until "^SELESAI$"
    python tools/baca_serial.py --port COM5 --out build/log/node.log --seconds 120
"""

from __future__ import annotations

import argparse
import re
import sys
import time
from pathlib import Path

import serial


def open_port(port: str) -> serial.Serial:
    ser = serial.Serial()
    ser.port = port
    ser.baudrate = 115200
    ser.timeout = 1
    # DTR/RTS dimatikan sebelum dibuka agar membuka port tidak mereset/masuk mode unduh
    ser.dtr = False
    ser.rts = False
    ser.open()
    return ser


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--until", default=None, help="Regex baris penanda selesai (mis. ^SELESAI$)")
    ap.add_argument("--seconds", type=float, default=600, help="Batas waktu total (detik)")
    args = ap.parse_args()

    until = re.compile(args.until) if args.until else None
    deadline = time.time() + args.seconds
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    matched = False
    with out.open("w", encoding="utf-8") as log:
        while time.time() < deadline and not matched:
            try:
                ser = open_port(args.port)
            except serial.SerialException:
                time.sleep(0.5)  # port USB muncul kembali setelah papan reset
                continue
            try:
                while time.time() < deadline:
                    raw = ser.readline()
                    if not raw:
                        continue
                    line = raw.decode("utf-8", errors="replace").rstrip()
                    print(line, flush=True)
                    log.write(line + "\n")
                    log.flush()
                    if until and until.search(line):
                        matched = True
                        break
            except serial.SerialException:
                time.sleep(0.5)
            finally:
                ser.close()

    if until:
        print(f"\nPola {'ditemukan' if matched else 'TIDAK ditemukan sebelum batas waktu'}. Log: {out}")
        return 0 if matched else 1
    print(f"\nSelesai merekam. Log: {out}")
    return 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
