"""
Canonical building loader for the digital twin.

One internal schema, multiple sources. Today: EUBUCCO v0.2 (open, citable).
Tomorrow: real CityGML 3.0 / CityJSON drops in behind load_citygml() with the
same output contract, so the rest of the pipeline never changes.

Canonical GeoDataFrame columns (geometry in EPSG:4326 on return):
    id, height, floors, type, subtype, height_source, region_id, geometry
"""
from __future__ import annotations

import json
import re
from pathlib import Path

import geopandas as gpd
import pandas as pd
from shapely.geometry import Polygon

CANONICAL_COLS = ["id", "height", "floors", "type", "subtype", "height_source", "region_id"]
EUBUCCO_CRS = 3035  # ETRS89-LAEA Europe (metres)
WGS84 = 4326


def load_eubucco(paths, mask_3035=None) -> gpd.GeoDataFrame:
    """Load EUBUCCO v0.2 parquet partitions into the canonical schema.

    paths       : iterable of parquet file paths.
    mask_3035   : optional shapely geometry in EPSG:3035; only buildings
                  intersecting it are kept (cheap spatial pre-filter, no
                  reprojection of the full set). Returns geometry in WGS84.
    """
    read_cols = CANONICAL_COLS + ["geometry"]
    parts = []
    for p in paths:
        gdf = gpd.read_parquet(p, columns=read_cols)
        if mask_3035 is not None:
            idx = gdf.sindex.query(mask_3035, predicate="intersects")
            gdf = gdf.iloc[idx]
        parts.append(gdf)

    out = gpd.GeoDataFrame(
        pd.concat(parts, ignore_index=True), geometry="geometry", crs=f"EPSG:{EUBUCCO_CRS}"
    )
    # EUBUCCO stores height/floors as Decimal; cast to float for the canonical schema.
    for col in ("height", "floors"):
        out[col] = pd.to_numeric(out[col], errors="coerce")
    return out.to_crs(WGS84)


# --- CityGML 3.0 / CityJSON ingestion -------------------------------------
# CityGML 3.0's JSON encoding is CityJSON. Convert raw CityGML XML first with
#   citygml-tools to-cityjson model.gml
# then point load_citygml() at the .city.json. Returns the SAME canonical schema
# as load_eubucco(), so swapping the open-data layer for a real Tailte Éireann /
# AccuCities Dublin model needs no downstream change.

def _surfaces(geom):
    """Flatten a CityJSON geometry's boundaries to a list of surfaces
    (each surface = [outer_ring, *inner_rings], ring = [vertex indices])."""
    b, t = geom.get("boundaries", []), geom.get("type", "")
    if t == "Solid":
        return [s for shell in b for s in shell]
    if t == "CompositeSolid":
        return [s for solid in b for shell in solid for s in shell]
    if t in ("MultiSurface", "CompositeSurface"):
        return b
    return []


def _footprint(surfaces, V):
    """Pick the lowest near-horizontal face as the LoD1 footprint ring."""
    best, best_z = None, float("inf")
    for surf in surfaces:
        outer = [V(i) for i in surf[0]]
        zs = [c[2] for c in outer]
        if zs and (max(zs) - min(zs)) < 0.5:          # horizontal face
            mz = sum(zs) / len(zs)
            if mz < best_z:
                best_z, best = mz, outer
    if best is None and surfaces:                       # fallback: hull of all xy
        pts = [V(i) for surf in surfaces for ring in surf for i in ring]
        if len(pts) >= 3:
            return Polygon([(x, y) for x, y, _ in pts]).convex_hull.exterior.coords
    return [(x, y) for x, y, _ in best] if best else None


def load_citygml(path) -> gpd.GeoDataFrame:
    """Load a CityJSON (CityGML 3.0) file into the canonical schema (WGS84).

    Extracts each Building's LoD1 footprint + height; height = measuredHeight
    attribute when present, else the geometry's z-range.
    """
    doc = json.loads(Path(path).read_text(encoding="utf-8"))
    if doc.get("type") != "CityJSON":
        raise ValueError(
            "Expected CityJSON. Convert CityGML 3.0 XML first: "
            "`citygml-tools to-cityjson model.gml`."
        )
    sc = doc.get("transform", {}).get("scale", [1, 1, 1])
    tr = doc.get("transform", {}).get("translate", [0, 0, 0])
    verts = doc["vertices"]

    def V(i):
        v = verts[i]
        return (v[0] * sc[0] + tr[0], v[1] * sc[1] + tr[1], v[2] * sc[2] + tr[2])

    ref = (doc.get("metadata") or {}).get("referenceSystem", "") or ""
    m = re.search(r"EPSG[:/](?:0/)?(\d+)", ref)
    epsg = int(m.group(1)) if m else None

    rows = []
    for cid, obj in doc.get("CityObjects", {}).items():
        if obj.get("type") not in ("Building", "BuildingPart"):
            continue
        geoms = obj.get("geometry") or []
        if not geoms:
            continue
        g = next((x for x in geoms if str(x.get("lod", "")).startswith("1")), geoms[0])
        surfs = _surfaces(g)
        ring = _footprint(surfs, V)
        if not ring or len(ring) < 3:
            continue
        attrs = obj.get("attributes") or {}
        h = attrs.get("measuredHeight")
        if h is None:
            zs = [V(i)[2] for s in surfs for r in s for i in r]
            h = (max(zs) - min(zs)) if zs else None
        func = str(attrs.get("function", "") or "")
        rows.append({
            "id": cid,
            "height": h,
            "floors": attrs.get("storeysAboveGround"),
            "type": "residential" if "resid" in func.lower() else "building",
            "subtype": attrs.get("function"),
            "height_source": "citygml",
            "region_id": None,
            "geometry": Polygon(ring),
        })

    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs=f"EPSG:{epsg}" if epsg else None)
    gdf["height"] = pd.to_numeric(gdf["height"], errors="coerce")
    if epsg and epsg != WGS84:
        gdf = gdf.to_crs(WGS84)
    return gdf[CANONICAL_COLS + ["geometry"]]
