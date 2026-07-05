"""
Build the GlobalBuildingAtlas (GBA) LoD1 building layer for the digital twin.

A second, INDEPENDENT building layer alongside the EUBUCCO one (build_buildings.py).
In Ireland GBA's footprints are OSM (same provenance as EUBUCCO), so the layers
share geometry and differ in the *height model*: GBA height = monocular ML
regression (HTC-DC Net on PlanetScope 3 m; Zhu et al. 2025, ESSD). Toggling the
two layers in the twin visualises height-model disagreement directly.

Clips the GBA ODbL polygons (+ joined LoD1 heights) to the same 1 km buffer
around the validated event pins used by build_buildings.py.

Run:  python data_prep/build_buildings_gba.py [buffer_metres]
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
GBA_POLY = Path("C:/Users/joshu/StormEowynData/GBA_poly")
GBA_LOD1 = Path("C:/Users/joshu/StormEowynData/GBA_lod1")
TILES = ["w010_n55_w005_n50", "w010_n60_w005_n55"]  # Ireland (+ north Donegal)
PINS = APP_DIR / "public" / "storm_eowyn_digital_twin.geojson"
OUT = APP_DIR / "public" / "buildings_gba.geojson"

BUFFER_M = int(sys.argv[1]) if len(sys.argv) > 1 else 1000


def main() -> None:
    pins = json.loads(PINS.read_text(encoding="utf-8"))
    # buffer the pins in GBA's native CRS (EPSG:3857, metres) -> mask
    pts = gpd.GeoSeries(
        [shape(f["geometry"]) for f in pins["features"]], crs=bio.WGS84
    ).to_crs(bio.GBA_CRS)
    mask = pts.buffer(BUFFER_M).union_all()

    poly_paths = [GBA_POLY / f"{t}.geojson" for t in TILES if (GBA_POLY / f"{t}.geojson").exists()]
    lod1_paths = [GBA_LOD1 / f"{t}.json" for t in TILES if (GBA_LOD1 / f"{t}.json").exists()]
    print(f"buffer: {BUFFER_M} m around {len(pts)} pins")
    print(f"polygon tiles: {[p.name for p in poly_paths]}")
    print(f"height tiles : {[p.name for p in lod1_paths]}")

    b = bio.load_gba(poly_paths, lod1_paths, mask_3857=mask)

    # Clamp to a sane LoD1 minimum so extrusions render (keep height_source honest).
    b["height"] = b["height"].fillna(0).clip(lower=2.0).round(1)

    import pyogrio
    pyogrio.write_dataframe(b, OUT, driver="GeoJSON", COORDINATE_PRECISION=6)

    size_mb = OUT.stat().st_size / 1e6
    print(f"\nGBA buildings kept: {len(b):,}")
    print(f"height m: min {b.height.min():.1f}  median {b.height.median():.1f}  max {b.height.max():.1f}")
    print(f"wrote {OUT.relative_to(APP_DIR)}  ({size_mb:.1f} MB)")


if __name__ == "__main__":
    main()
