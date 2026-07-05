"""
Hourly social 'no power' mention series for the lead/lag chart vs ESB.
Source: outputs/03_geocoded/storm_eowyn_geocoded.csv (impact_power_outage, created_utc).
Shows social power-outage reports peak HOURS before ESB's official peak.
"""
from __future__ import annotations

import csv
import json
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

APP_DIR = Path(__file__).resolve().parents[1]
PROJ = Path(__file__).resolve().parents[3]
SRC = PROJ / "outputs" / "03_geocoded" / "storm_eowyn_geocoded.csv"
OUT = APP_DIR / "public" / "social_power.json"


def truthy(v: str) -> bool:
    return str(v).strip().lower() in ("true", "1", "yes")


counts: Counter = Counter()
for r in csv.DictReader(open(SRC, encoding="utf-8-sig")):
    if not truthy(r.get("impact_power_outage", "")):
        continue
    dt = datetime.fromtimestamp(float(r["created_utc"]), tz=timezone.utc)
    counts[dt.replace(minute=0, second=0, microsecond=0)] += 1

start = datetime(2025, 1, 23, 0, tzinfo=timezone.utc)
end = datetime(2025, 1, 26, 0, tzinfo=timezone.utc)
series, t = [], start
while t < end:
    series.append({"t": t.strftime("%Y-%m-%dT%H:%M:%SZ"), "n": counts.get(t, 0)})
    t += timedelta(hours=1)

day24 = [s for s in series if s["t"].startswith("2025-01-24")]
peak = max(day24, key=lambda s: s["n"])
out = {"series": series, "peak_t": peak["t"], "peak_n": peak["n"]}
OUT.write_text(json.dumps(out, indent=2), encoding="utf-8")
print(f"wrote {OUT.name}: {sum(c for c in counts.values())} power posts; "
      f"24 Jan peak {peak['n']} @ {peak['t'][11:16]} UTC")
