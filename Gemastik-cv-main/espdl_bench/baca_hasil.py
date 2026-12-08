#!/usr/bin/env python3
"""Baca keluaran program uji ESP-DL dari port serial dan simpan ke berkas log.

Dijalankan dengan Python lingkungan ESP-IDF (punya pyserial). Program di papan menunggu
8 detik sebelum mulai, jadi jalankan skrip ini segera setelah flash, atau pakai --reset
untuk memulai ulang papan tanpa flash ulang.

    python espdl_bench/baca_hasil.py --port COM5 --out reports/espdl_bench.log --reset
"""

from __future__ import annotations

import argparse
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
    ap.add_argument("--timeout", type=float, default=600, help="Batas waktu total (detik)")
    ap.add_argument("--reset", action="store_true", help="Reset papan lewat RTS sebelum membaca")
    args = ap.parse_args()

    deadline = time.time() + args.timeout
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    results: list[str] = []
    done = False
    first_open = True
    with out.open("w", encoding="utf-8") as log:
        while time.time() < deadline and not done:
            try:
                ser = open_port(args.port)
            except serial.SerialException:
                time.sleep(0.5)  # port USB muncul kembali setelah papan reset
                continue
            try:
                if args.reset and first_open:
                    ser.rts = True
                    time.sleep(0.2)
                    ser.rts = False
                first_open = False
                while time.time() < deadline:
                    raw = ser.readline()
                    if not raw:
                        continue
                    line = raw.decode("utf-8", errors="replace").rstrip()
                    print(line, flush=True)
                    log.write(line + "\n")
                    log.flush()
                    if line.startswith("HASIL "):
                        results.append(line)
                    if line.strip() == "SELESAI":
                        done = True
                        break
            except serial.SerialException:
                time.sleep(0.5)
            finally:
                ser.close()

    print(f"\n{len(results)} baris HASIL; {'selesai' if done else 'BATAS WAKTU tercapai sebelum SELESAI'}. Log: {out}")
    return 0 if done else 1


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
