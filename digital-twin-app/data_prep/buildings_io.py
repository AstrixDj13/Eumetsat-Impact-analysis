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
GBA_CRS = 3857      # Web Mercator (GlobalBuildingAtlas polygon CRS)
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


# --- GlobalBuildingAtlas (GBA) --------------------------------------------
# Zhu et al. 2025, ESSD (doi:10.5194/essd-17-6647-2025). A second, INDEPENDENT
# building-height source. In Ireland GBA's footprints are OSM (same provenance
# as EUBUCCO), so the two layers share geometry and differ in the *height model*:
# GBA height = monocular ML regression (HTC-DC Net on PlanetScope 3 m), Europe
# RMSE 4.1 m. Two files per 5 deg tile:
#   GBA.ODbLPolygon/<region>/<tile>.geojson  -> {source,id,region}+geometry (EPSG:3857)
#   GBA.LoD1/<region>/<tile>.json            -> {source+id+region: {height,var}}
# Licence: ODbL polygons + CC BY-NC 4.0 heights (research use; non-commercial).

def load_gba_heights(lod1_paths) -> dict:
    """Merge one or more GBA.LoD1 JSON files into a single {key: (height, var)} map."""
    out = {}
    for p in lod1_paths:
        d = json.loads(Path(p).read_text(encoding="utf-8"))
        for k, v in d.items():
            if isinstance(v, dict):
                out[k] = (v.get("height"), v.get("var"))
    return out


def load_gba(poly_paths, lod1_paths, mask_3857=None, drop_invalid=True) -> gpd.GeoDataFrame:
    """Load GBA ODbL polygons + LoD1 heights into the canonical schema (WGS84).

    poly_paths  : iterable of GBA.ODbLPolygon .geojson tiles (cols source,id,region).
    lod1_paths  : iterable of GBA.LoD1 .json height tiles.
    mask_3857   : optional shapely geometry in EPSG:3857; only buildings
                  intersecting it are kept (cheap spatial pre-filter).
    drop_invalid: drop GBA nodata heights (<= 0 or the -999 sentinel).
    """
    import pyogrio

    heights = load_gba_heights(lod1_paths)
    parts = []
    for p in poly_paths:
        bbox = mask_3857.bounds if mask_3857 is not None else None
        gdf = pyogrio.read_dataframe(p, columns=["source", "id", "region"], bbox=bbox)
        if mask_3857 is not None and len(gdf):
            idx = gdf.sindex.query(mask_3857, predicate="intersects")
            gdf = gdf.iloc[idx]
        parts.append(gdf)

    gdf = gpd.GeoDataFrame(pd.concat(parts, ignore_index=True),
                           geometry="geometry", crs=f"EPSG:{GBA_CRS}")
    key = gdf["source"].astype(str) + gdf["id"].astype(str) + gdf["region"].astype(str)
    gdf["height"] = pd.to_numeric(key.map(lambda k: (heights.get(k) or (None,))[0]),
                                  errors="coerce")
    if drop_invalid:
        gdf = gdf[gdf["height"].notna() & (gdf["height"] > 0)]
    gdf["id"] = key.loc[gdf.index]
    gdf["floors"] = pd.NA
    gdf["type"] = "building"
    gdf["subtype"] = pd.NA
    gdf["height_source"] = "gba_ml"
    gdf["region_id"] = gdf["region"]
    return gdf[CANONICAL_COLS + ["geometry"]].to_crs(WGS84)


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
