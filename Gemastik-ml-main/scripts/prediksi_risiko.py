#!/usr/bin/env python3
"""Pipeline model prediksi risiko sumbatan (P §6.5.3) — satu pintu untuk empat langkah.

    # 1. Data SIMULASI untuk menguji pipeline (bukan data lapangan)
    python scripts/prediksi_risiko.py simulasi --out datasets/prediksi_simulasi
    # 1'. Data sistem: unduh ekspor CSV dari backend (akun dinas/admin)
    python scripts/prediksi_risiko.py ambil --base http://localhost:8000 --email dinas@aegis.local \\
        --password <sandi> --out datasets/prediksi_sistem
    # 2. Latih & evaluasi (baseline regresi logistik vs LightGBM, horizon 6/12/24 jam)
    python scripts/prediksi_risiko.py latih --data datasets/prediksi_simulasi \\
        --model weights/prediksi --laporan reports/prediksi_simulasi.json
    # 3. Prediksi + kalimat penjelasan untuk kondisi terbaru tiap titik
    python scripts/prediksi_risiko.py prediksi --data datasets/prediksi_simulasi --model weights/prediksi
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from aegis_prediksi import data as data_mod  # noqa: E402
from aegis_prediksi import model as model_mod  # noqa: E402
from aegis_prediksi import prediksi as prediksi_mod  # noqa: E402
from aegis_prediksi import simulasi  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="perintah", required=True)

    s = sub.add_parser("simulasi", help="Bangkitkan data SIMULASI berskema ekspor backend")
    s.add_argument("--out", required=True)
    s.add_argument("--hari", type=int, default=240)
    s.add_argument("--unit", type=int, default=12)
    s.add_argument("--seed", type=int, default=42)

    a = sub.add_parser("ambil", help="Unduh data latih dari backend")
    a.add_argument("--base", default="http://localhost:8000")
    a.add_argument("--email", required=True)
    a.add_argument("--password", required=True)
    a.add_argument("--out", required=True)
    a.add_argument("--hari", type=int, default=365)

    t = sub.add_parser("latih", help="Latih & evaluasi model per horizon")
    t.add_argument("--data", required=True)
    t.add_argument("--model", required=True, help="Folder keluaran model (tidak masuk git)")
    t.add_argument("--laporan", required=True, help="Berkas JSON laporan metrik")
    t.add_argument("--k", type=int, default=3, help="Jumlah titik yang sanggup didatangi dinas per hari")

    p = sub.add_parser("prediksi", help="Risiko & penjelasan untuk kondisi terbaru tiap titik")
    p.add_argument("--data", required=True)
    p.add_argument("--model", required=True)
    args = ap.parse_args()

    if args.perintah == "simulasi":
        d = simulasi.buat(hari=args.hari, unit=args.unit, seed=args.seed)
        data_mod.tulis_folder(d, args.out)
        print(f"{d.sumber}\nDitulis ke {args.out}: " + ", ".join(f"{n}={len(getattr(d, n))}" for n in data_mod.TABEL))
    elif args.perintah == "ambil":
        folder = data_mod.ambil_dari_api(args.base, args.email, args.password, args.out, args.hari)
        print((folder / "SUMBER.txt").read_text(encoding="utf-8"))
    elif args.perintah == "latih":
        d = data_mod.baca_folder(args.data)
        laporan = model_mod.latih_semua(d, k=args.k, folder_model=args.model)
        Path(args.laporan).parent.mkdir(parents=True, exist_ok=True)
        Path(args.laporan).write_text(json.dumps(laporan, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"Sumber: {d.sumber}")
        for h, r in laporan["horizon"].items():
            if r["status"] != "dilatih":
                print(f"  {h:>2} jam: DATA BELUM CUKUP — {'; '.join(r['alasan'])}")
                continue
            lr, gbm = r["lr"], r["gbm"]
            print(f"  {h:>2} jam: prevalensi uji {r['data']['uji']['prevalensi']:.3f} | PR-AUC LR {lr['pr_auc']:.3f} "
                  f"vs LightGBM {gbm['pr_auc']:.3f} | ROC-AUC {gbm['roc_auc']:.3f} | "
                  f"P@{args.k} {gbm['precision_at_k']['precision_at_k']} (acak {gbm['precision_at_k']['acak']}) | "
                  f"lead median {gbm['lead_time']['lead_median_jam']} jam | "
                  f"{'LAYAK' if r['layak_diterapkan'] else 'TIDAK LAYAK'} diterapkan")
        print(f"Laporan: {args.laporan}")
    else:
        d = data_mod.baca_folder(args.data)
        hasil = prediksi_mod.prediksi_terbaru(d, args.model)
        print(f"Model dilatih dari: {hasil.attrs['sumber_model']}")
        for _, r in hasil.iterrows():
            print(f"\n{r['device_id']} (data s.d. {r['waktu']} UTC)")
            for kol in [c for c in hasil.columns if c.startswith("risiko_")]:
                h = kol.split("_")[1]
                print(f"  {h:>3}: {r[kol] * 100:5.1f}% — {r[f'penjelasan_{h}']}")
    return 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
