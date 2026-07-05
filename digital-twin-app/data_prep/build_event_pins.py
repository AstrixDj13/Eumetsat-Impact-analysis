"""
Build the digital-twin event-pin GeoJSON from the FINAL pipeline outputs.

Rebases the twin on the *validated* data: the honest 401 high-confidence
geocoded records (Harrigian gazetteer + Berragan spaCy NER, 98% precision),
intersected with the noise-filtered confirmed-impact set. This replaces the
legacy 904 high-conf set (NLTK + nominatim, ~27% bogus) that the original
app shipped with.

Output schema matches what digital-twin-app/main.js expects, so the app keeps
working with no JS changes for this step.

Run:  python data_prep/build_event_pins.py
"""
from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path

# --- paths -----------------------------------------------------------------
# data_prep/ -> digital-twin-app/ -> debjit-repo/ -> CodeBase/
APP_DIR = Path(__file__).resolve().parents[1]
BASE = Path(__file__).resolve().parents[3]

GEOCODED = BASE / "outputs" / "03_geocoded" / "storm_eowyn_geocoded.csv"
CONFIRMED = BASE / "outputs" / "05_impact_signals" / "storm_eowyn_confirmed_impacts.csv"
OUT = APP_DIR / "public" / "storm_eowyn_digital_twin.geojson"

# --- storm reference -------------------------------------------------------
# Landfall reference = 2025-01-24 07:00 UTC (Irish peak window 05-07 UTC).
# Matches the original app's hours_from_landfall convention.
LANDFALL = datetime(2025, 1, 24, 7, 0, 0, tzinfo=timezone.utc).timestamp()

# Impact priority (most severe first); also drives marker colour.
IMPACTS = [
    ("impact_injury_death", "InjuryDeath", "#D0021B"),
    ("impact_roof_damage", "RoofDamage", "#BD10E0"),
    ("impact_flooding", "Flooding", "#4A90E2"),
    ("impact_power_outage", "PowerOutage", "#F5A623"),
    ("impact_fallen_tree", "FallenTree", "#7ED321"),
    ("impact_road_blocked", "RoadBlocked", "#F8E71C"),
    ("impact_transport_hit", "TransportDisruption", "#50E3C2"),
]
DEFAULT_COLOR = "#9B9B9B"


def truthy(v: str) -> bool:
    return str(v).strip().lower() in ("true", "1", "yes")


def read_csv(path: Path) -> list[dict]:
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def classify_impacts(row: dict) -> tuple[str, list[str], str]:
    present = [(label, color) for col, label, color in IMPACTS if truthy(row.get(col, ""))]
    if not present:
        return "Report", [], DEFAULT_COLOR
    primary_label, primary_color = present[0]
    return primary_label, [lbl for lbl, _ in present], primary_color


def main() -> None:
    geocoded = read_csv(GEOCODED)
    confirmed_ids = {r["record_id"] for r in read_csv(CONFIRMED)}

    # Validated pin set: high-confidence geocoding AND a noise-filtered impact.
    pins = [
        r for r in geocoded
        if r.get("geo_confidence") == "high" and r["record_id"] in confirmed_ids
    ]

    features = []
    for r in pins:
        lon, lat = r.get("lon_resolved"), r.get("lat_resolved")
        if not lon or not lat:
            continue
        ts = float(r["created_utc"])
        primary, all_impacts, color = classify_impacts(r)
        text = (r.get("text_content") or r.get("full_text") or "").strip()
        if len(text) > 280:
            text = text[:277].rstrip() + "..."

        features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [float(lon), float(lat)]},
            "properties": {
                "record_id": r["record_id"],
                "timestamp_utc": datetime.fromtimestamp(ts, tz=timezone.utc)
                                          .strftime("%Y-%m-%dT%H:%M:%SZ"),
                "storm_phase": r.get("storm_phase", ""),
                "hours_from_landfall": round((ts - LANDFALL) / 3600.0, 2),
                "location": r.get("primary_location") or r.get("geo_resolved_name", "").title(),
                "subreddit": "r/" + r.get("subreddit", ""),
                "primary_impact": primary,
                "all_impacts": all_impacts,
                "impact_count": int(float(r.get("impact_count") or 0)),
                "sentiment_label": r.get("vader_label", ""),
                "sentiment_score": float(r.get("vader_compound") or 0.0),
                "record_type": r.get("record_type", ""),         # comment | submission
                "thread_title": (r.get("thread_title") or "").strip(),  # parent discussion
                "text_excerpt": text,
                "permalink": r.get("permalink", ""),
                "marker_color": color,
                "geo_method": r.get("geo_method", ""),  # provenance, for the paper
            },
        })

    # Sort chronologically so the timeline reveals pins in event order.
    features.sort(key=lambda f: f["properties"]["timestamp_utc"])

    fc = {
        "type": "FeatureCollection",
        "name": "Storm_Eowyn_Digital_Twin_EventPins_FINAL",
        "crs": {"type": "name", "properties": {"name": "urn:ogc:def:crs:EPSG::4326"}},
        "features": features,
    }
    OUT.write_text(json.dumps(fc, indent=2, ensure_ascii=False), encoding="utf-8")

    # --- summary -----------------------------------------------------------
    from collections import Counter
    print(f"Wrote {len(features)} validated event pins -> {OUT.relative_to(BASE)}")
    print("  by primary impact:", dict(Counter(f["properties"]["primary_impact"] for f in features)))
    print("  by storm phase   :", dict(Counter(f["properties"]["storm_phase"] for f in features)))
    print("  by geo_method    :", dict(Counter(f["properties"]["geo_method"] for f in features)))


if __name__ == "__main__":
    main()
