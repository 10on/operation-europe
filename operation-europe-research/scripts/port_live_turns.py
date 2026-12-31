"""Unpacks the snapshots of LIVE-130 for port/tools/check-live.mjs: private/port-live/<name>.bin, 64 KB of DGROUP per turn (hub #130)."""
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
out = ROOT / "private/port-live"
out.mkdir(exist_ok=True)
for name in ("france", "normandy", "normandy-refused"):
    z = zipfile.ZipFile(ROOT / f"artifacts/experiments/LIVE-130-20261230/{name}.zip")
    shots = sorted(n for n in z.namelist() if n.startswith("turn"))
    (out / f"{name}.bin").write_bytes(b"".join(z.read(n) for n in shots))
    print(name, len(shots))
