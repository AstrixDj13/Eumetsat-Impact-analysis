"""
Convert ESB Networks outage data to a web JSON time series for the timeline.
Source: outputs/05_impact_signals/esb_outage_data.csv (t, cust).
"""
from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path

APP_DIR = Path(__file__).resolve().parents[1]
PROJ = Path(__file__).resolve().parents[3]
SRC = PROJ / "outputs" / "05_impact_signals" / "esb_outage_data.csv"
OUT = APP_DIR / "public" / "esb_outage.json"

rows = list(csv.DictReader(open(SRC, encoding="utf-8-sig")))
series = [
    {
        "t": datetime.strptime(r["t"], "%Y-%m-%d %H:%M:%S")
                     .replace(tzinfo=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "cust": int(r["cust"]),
    }
    for r in rows
]
series.sort(key=lambda x: x["t"])
OUT.write_text(json.dumps({"peak": max(s["cust"] for s in series), "series": series}, indent=2), encoding="utf-8")
print(f"wrote {OUT.name}: {len(series)} points, peak {max(s['cust'] for s in series):,}")
