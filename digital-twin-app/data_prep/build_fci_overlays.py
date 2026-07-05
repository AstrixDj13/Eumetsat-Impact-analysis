"""
Generate georeferenced MTG-FCI natural-colour overlays for the digital twin.

Replicates the FINAL pipeline's §8 cell 35 resampling (WGS84 grid, extent
[-22, 3, 50, 62], RES 0.015, natural_color), but writes CLEAN RGBA PNGs (no
axes/titles, transparent where no data) + fci_overlays.json so MapLibre can
drop them in as raster `image` sources.

Honest note: FCI has no data before 10:00 UTC, so these frames (10-15 UTC)
show the storm crossing Scotland and decaying — AFTER Ireland's 05-07 UTC peak.

Run:  python data_prep/build_fci_overlays.py
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image
from satpy import Scene
try:
    from satpy.writers import get_enhanced_image
except Exception:
    from satpy.enhancements.enhancer import get_enhanced_image
from pyresample.geometry import AreaDefinition

APP_DIR = Path(__file__).resolve().parents[1]
PROJ = Path(__file__).resolve().parents[3]
FCI_DIR = PROJ / "outputs" / "08_fci_satellite"
OUT_DIR = APP_DIR / "public" / "fci"
OUT_DIR.mkdir(parents=True, exist_ok=True)

LON_MIN, LON_MAX, LAT_MIN, LAT_MAX = -22, 3, 50, 62
RES = 0.015
NX, NY = int((LON_MAX - LON_MIN) / RES), int((LAT_MAX - LAT_MIN) / RES)
AREA = AreaDefinition("eowyn_nc", "nc", "latlon", {"proj": "longlat", "datum": "WGS84"},
                      NX, NY, (LON_MIN, LAT_MIN, LON_MAX, LAT_MAX))

HOURS = ["10", "11", "12", "13", "14", "15"]
PHASE = {"10": "crossing NW Scotland", "11": "Malin Head peak (+4h)", "12": "easing",
         "13": "easing / exits NE", "14": "recovery", "15": "recovery"}


def render_hour(hh: str):
    chunks = [str(f) for f in (FCI_DIR / f"{hh}00").glob("*.nc")]
    if not chunks:
        print(f"  {hh}:00 — no chunks, skipping", flush=True)
        return None
    scn = Scene(filenames=chunks, reader="fci_l1c_nc")
    scn.load(["natural_color"])
    local = scn.resample(AREA, resampler="nearest", radius_of_influence=5000)
    rgb = get_enhanced_image(local["natural_color"]).data.transpose("y", "x", "bands").values

    valid = np.isfinite(rgb).all(axis=2)
    rgba = np.zeros((rgb.shape[0], rgb.shape[1], 4), dtype=np.uint8)
    rgba[..., :3] = (np.clip(np.nan_to_num(rgb), 0, 1) * 255).astype(np.uint8)
    rgba[..., 3] = (valid * 255).astype(np.uint8)

    fname = f"fci_{hh}00.png"
    Image.fromarray(rgba, "RGBA").save(OUT_DIR / fname)
    cover = float(valid.mean() * 100)
    print(f"  {hh}:00 — saved {fname} ({cover:.0f}% data coverage)", flush=True)
    return {
        "time": f"2025-01-24T{hh}:00:00Z",
        "url": f"/fci/{fname}",
        "label": f"{hh}:00 UTC — {PHASE[hh]}",
    }


def main() -> None:
    print(f"FCI overlays → {NX}x{NY} grid, extent [{LON_MIN},{LON_MAX},{LAT_MIN},{LAT_MAX}]", flush=True)
    frames = []
    for hh in HOURS:
        try:
            f = render_hour(hh)
            if f:
                frames.append(f)
        except Exception as e:
            print(f"  {hh}:00 — ERROR {type(e).__name__}: {e}", flush=True)

    meta = {
        "extent": [LON_MIN, LAT_MIN, LON_MAX, LAT_MAX],
        # MapLibre image source corner order: TL, TR, BR, BL
        "coordinates": [[LON_MIN, LAT_MAX], [LON_MAX, LAT_MAX],
                        [LON_MAX, LAT_MIN], [LON_MIN, LAT_MIN]],
        "source": "EUMETSAT MTG-I1 FCI L1c natural_color (EO:EUM:DAT:0662), satpy resampled",
        "note": "FCI coverage begins 10:00 UTC (after Ireland's 05-07 UTC peak); frames show the storm over Scotland.",
        "frames": frames,
    }
    (APP_DIR / "public" / "fci_overlays.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"wrote {len(frames)} frames + fci_overlays.json", flush=True)


if __name__ == "__main__":
    main()
