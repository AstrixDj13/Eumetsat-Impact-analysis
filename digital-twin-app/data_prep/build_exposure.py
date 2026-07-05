"""
Phase 2 — building-level exposure & sub-grid heterogeneity.

Extends the FINAL pipeline's place-level "100% of impact locations under
>=48 kt" claim down to individual buildings, using the SAME forcing field:
ERA5 850 hPa peak wind (knots) = hypot(u,v).sel(850).max(valid_time)*1.94384.

Adds to each building:  peak_kt (sampled nearest, matching the paper),
                        dist_pin_m (distance to nearest confirmed impact).
Adds to each pin:       peak_kt, exposed (>=48 kt), buildings_100m,
                        buildings_500m  (reproducible, replaces the app's
                        zoom-dependent basemap count).
Writes exposure_stats.json (headline numbers for the app + paper).

Run:  python data_prep/build_exposure.py
"""
from __future__ import annotations

import json
import sys
import warnings
from pathlib import Path

import geopandas as gpd
import numpy as np
import xarray as xr
from scipy.spatial import cKDTree
from shapely.geometry import shape

warnings.filterwarnings("ignore")

APP_DIR = Path(__file__).resolve().parents[1]
PROJ = Path(__file__).resolve().parents[3]
CORE = PROJ / "outputs" / "07_era5_synoptic" / "era5_storm_eowyn_core.nc"
BLD = APP_DIR / "public" / "buildings.geojson"
PINS = APP_DIR / "public" / "storm_eowyn_digital_twin.geojson"
STATS = APP_DIR / "public" / "exposure_stats.json"

KT_THRESHOLD = 48          # paper's sting-jet damaging-wind threshold
GRID = 0.25                # ERA5 grid spacing (deg) ~28 km
PIN_RADII = (100, 500)     # metres


def peak_850_kt() -> xr.DataArray:
    ds = xr.open_dataset(CORE)
    w = (np.hypot(ds["u"], ds["v"]).sel(pressure_level=850) * 1.94384).max("valid_time")
    ds.close()
    return w


def sample_kt(w, lons, lats) -> np.ndarray:
    cx = xr.DataArray(np.asarray(lons), dims="p")
    cy = xr.DataArray(np.asarray(lats), dims="p")
    return w.sel(longitude=cx, latitude=cy, method="nearest").values


def main() -> None:
    # Optional arg = an alternate buildings file (e.g. buildings_gba.geojson):
    # "buildings-only" mode stamps peak_kt + dist_pin_m onto it for a second app
    # layer, without overwriting the primary EUBUCCO pins/exposure_stats.
    bld_path = Path(sys.argv[1]) if len(sys.argv) > 1 else BLD
    buildings_only = len(sys.argv) > 1

    w850 = peak_850_kt()

    # --- buildings: peak_kt + distance to nearest impact -------------------
    b = gpd.read_file(bld_path)
    cent = b.to_crs(3035).geometry.centroid          # metric centroids
    cent_ll = cent.to_crs(4326)
    blon, blat = cent_ll.x.values, cent_ll.y.values
    bx, by = cent.x.values, cent.y.values            # metres (EPSG:3035)

    b["peak_kt"] = np.round(sample_kt(w850, blon, blat).astype("float64"), 1)

    # --- pins: load, sample, project --------------------------------------
    pins = json.loads(PINS.read_text(encoding="utf-8"))
    feats = pins["features"]
    plon = np.array([f["geometry"]["coordinates"][0] for f in feats])
    plat = np.array([f["geometry"]["coordinates"][1] for f in feats])
    pin_pts = gpd.GeoSeries([shape(f["geometry"]) for f in feats], crs=4326).to_crs(3035)
    px, py = pin_pts.x.values, pin_pts.y.values
    pin_kt = sample_kt(w850, plon, plat)

    # --- distances: nearest pin per building, building counts per pin ------
    pin_tree = cKDTree(np.c_[px, py])
    dist_pin, _ = pin_tree.query(np.c_[bx, by])
    b["dist_pin_m"] = np.round(dist_pin, 0)

    # --- write buildings (with peak_kt, dist_pin_m) -----------------------
    import pyogrio
    pyogrio.write_dataframe(b, bld_path, driver="GeoJSON", COORDINATE_PRECISION=6)

    if buildings_only:
        print(f"buildings-only: stamped peak_kt + dist_pin_m onto {bld_path.name} "
              f"({len(b):,} buildings, {int((b.dist_pin_m <= 100).sum()):,} within 100 m of an impact)")
        return

    bld_tree = cKDTree(np.c_[bx, by])
    counts = {r: [len(ix) for ix in bld_tree.query_ball_point(np.c_[px, py], r)] for r in PIN_RADII}

    # --- write pins (preserve props, add exposure) ------------------------
    for i, f in enumerate(feats):
        p = f["properties"]
        p["peak_kt"] = round(float(pin_kt[i]), 1)
        p["exposed"] = bool(pin_kt[i] >= KT_THRESHOLD)
        for r in PIN_RADII:
            p[f"buildings_{r}m"] = int(counts[r][i])
    PINS.write_text(json.dumps(pins, indent=2, ensure_ascii=False), encoding="utf-8")

    # --- sub-grid heterogeneity: buildings per ERA5 cell ------------------
    cell = (np.floor(blon / GRID).astype(int).astype(str) + "_" +
            np.floor(blat / GRID).astype(int).astype(str))
    import pandas as pd
    per_cell = pd.Series(cell).value_counts()

    stats = {
        "n_buildings": int(len(b)),
        "n_pins": len(feats),
        "kt_threshold": KT_THRESHOLD,
        "pins_pct_exposed": round(float((pin_kt >= KT_THRESHOLD).mean() * 100), 1),
        "pins_peak_kt_median": round(float(np.median(pin_kt)), 1),
        "buildings_peak_kt_min": round(float(b.peak_kt.min()), 1),
        "buildings_peak_kt_max": round(float(b.peak_kt.max()), 1),
        "buildings_within_100m_of_impact": int((b.dist_pin_m <= 100).sum()),
        "subgrid_cells_with_buildings": int(per_cell.size),
        "buildings_per_cell_median": int(per_cell.median()),
        "buildings_per_cell_max": int(per_cell.max()),
        "buildings_500m_median_per_pin": int(np.median(counts[500])),
    }
    STATS.write_text(json.dumps(stats, indent=2), encoding="utf-8")

    print(f"pins: {stats['pins_pct_exposed']:.0f}% under >={KT_THRESHOLD} kt "
          f"(median {stats['pins_peak_kt_median']:.0f} kt)")
    print(f"buildings peak_kt range: {stats['buildings_peak_kt_min']:.0f}-{stats['buildings_peak_kt_max']:.0f} kt")
    print(f"sub-grid: one ERA5 cell (~28 km) smears over up to {stats['buildings_per_cell_max']:,} "
          f"buildings (median {stats['buildings_per_cell_median']}/cell, {stats['subgrid_cells_with_buildings']} cells)")
    print(f"socially-flagged: {stats['buildings_within_100m_of_impact']:,} buildings within 100 m of a confirmed impact")
    print(f"median buildings within 500 m of a pin: {stats['buildings_500m_median_per_pin']}")
    print(f"wrote {STATS.name}, updated buildings.geojson + pins")


if __name__ == "__main__":
    main()
