"""
Build the LoD1 building layer for the digital twin from EUBUCCO v0.2.

Clips the whole-island building stock to a buffer around the validated event
pins (where the building-level analysis happens), normalizes to the canonical
schema, and writes a GeoJSON the app can extrude with `fill-extrusion`.

This replaces the app's previous reliance on basemap vector-tile buildings
(zoom-dependent, non-reproducible) with a controlled, citable source.

Run:  python data_prep/build_buildings.py [buffer_metres]
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import geopandas as gpd
from shapely.geometry import shape

sys.path.insert(0, str(Path(__file__).resolve().parent))
import buildings_io as bio  # noqa: E402

APP_DIR = Path(__file__).resolve().parents[1]
DATA = Path("C:/Users/joshu/StormEowynData/eubucco_v0_2")
PARTS = ["IE04", "IE05", "IE06", "UKN0", "UKN1"]
PINS = APP_DIR / "public" / "storm_eowyn_digital_twin.geojson"
OUT = APP_DIR / "public" / "buildings.geojson"

BUFFER_M = int(sys.argv[1]) if len(sys.argv) > 1 else 1000


def main() -> None:
    pins = json.loads(PINS.read_text(encoding="utf-8"))
    pts = gpd.GeoSeries(
        [shape(f["geometry"]) for f in pins["features"]], crs=bio.WGS84
    ).to_crs(bio.EUBUCCO_CRS)
    mask = pts.buffer(BUFFER_M).union_all()

    paths = [DATA / f"{n}.parquet" for n in PARTS]
    b = bio.load_eubucco(paths, mask_3035=mask)

    # Clamp zero/degenerate heights to a sane LoD1 minimum so extrusions render;
    # keep height_source so the paper can be honest about ML-estimated heights.
    b["height"] = b["height"].fillna(0).clip(lower=2.0).round(1)
    b["floors"] = b["floors"].round(1)
    b["height_source"] = b["height_source"].astype(str)

    # 6-decimal coords (~11 cm) — plenty for buildings, ~halves the file size.
    import pyogrio
    pyogrio.write_dataframe(b, OUT, driver="GeoJSON", COORDINATE_PRECISION=6)

    size_mb = OUT.stat().st_size / 1e6
    src = b.height_source.value_counts()
    src = src[src > 0].to_dict()
    print(f"buffer: {BUFFER_M} m around {len(pts)} pins")
    print(f"buildings kept: {len(b):,}")
    print(f"height: min {b.height.min():.1f}  median {b.height.median():.1f}  max {b.height.max():.1f} m")
    print(f"height_source: {src}")
    print(f"wrote {OUT.relative_to(APP_DIR)}  ({size_mb:.1f} MB)")


if __name__ == "__main__":
    main()
