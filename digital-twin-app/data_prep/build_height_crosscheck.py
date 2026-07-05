"""
Height cross-validation: EUBUCCO vs GlobalBuildingAtlas (GBA).

Two INDEPENDENT building-height products over the SAME OSM footprints in the
twin's AOI. Matching them building-to-building (nearest centroid) and comparing
heights bounds the ML-height uncertainty the paper flags as a caveat, turning
"heights are ~93% ML-estimated" into a measured agreement statistic.

Writes:  public/height_crosscheck.json   (stats for the app + paper)
         public/fig_height_crosscheck.png (scatter + difference histogram)

Run:  python data_prep/build_height_crosscheck.py
"""
from __future__ import annotations

import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd

APP_DIR = Path(__file__).resolve().parents[1]
PUB = APP_DIR / "public"
EUB = PUB / "buildings.geojson"
GBA = PUB / "buildings_gba.geojson"
STATS = PUB / "height_crosscheck.json"
FIG = PUB / "fig_height_crosscheck.png"

MATCH_TOL_M = 8.0   # max centroid distance for a building to count as "the same"
METRIC_CRS = 3035   # metric CRS for distance/centroid matching


def main() -> None:
    eub = gpd.read_file(EUB).to_crs(METRIC_CRS)
    gba = gpd.read_file(GBA).to_crs(METRIC_CRS)
    eub["h_eub"] = pd.to_numeric(eub["height"], errors="coerce")
    gba["h_gba"] = pd.to_numeric(gba["height"], errors="coerce")

    # Match by nearest centroid (both are OSM footprints, so true matches are ~0 m apart).
    e = eub.copy(); e["geometry"] = e.geometry.centroid
    g = gba.copy(); g["geometry"] = g.geometry.centroid
    m = gpd.sjoin_nearest(e[["h_eub", "geometry"]], g[["h_gba", "geometry"]],
                          how="inner", max_distance=MATCH_TOL_M, distance_col="d")
    m = m.dropna(subset=["h_eub", "h_gba"])
    # one EUBUCCO building -> nearest single GBA building (dedup ties by distance)
    m = m.sort_values("d")
    m = m[~m.index.duplicated(keep="first")]

    he, hg = m["h_eub"].to_numpy(), m["h_gba"].to_numpy()
    diff = hg - he
    stats = {
        "n_eubucco": int(len(eub)),
        "n_gba": int(len(gba)),
        "n_matched": int(len(m)),
        "match_tol_m": MATCH_TOL_M,
        "eub_median_m": round(float(np.median(he)), 2),
        "gba_median_m": round(float(np.median(hg)), 2),
        "mean_diff_gba_minus_eub_m": round(float(diff.mean()), 2),
        "median_diff_gba_minus_eub_m": round(float(np.median(diff)), 2),
        "mae_m": round(float(np.abs(diff).mean()), 2),
        "rmse_m": round(float(np.sqrt((diff ** 2).mean())), 2),
        "pearson_r": round(float(np.corrcoef(he, hg)[0, 1]), 3),
        "within_2m_pct": round(float((np.abs(diff) <= 2).mean() * 100), 1),
        "within_4m_pct": round(float((np.abs(diff) <= 4).mean() * 100), 1),
    }
    STATS.write_text(json.dumps(stats, indent=2), encoding="utf-8")
    print(json.dumps(stats, indent=2))

    # --- figure ---
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13, 5.2))
    fig.patch.set_facecolor("white")
    hb = ax1.hexbin(he, hg, gridsize=45, cmap="viridis", mincnt=1, bins="log",
                    extent=(0, 40, 0, 40))
    ax1.plot([0, 40], [0, 40], color="#D0021B", lw=1.5, ls="--", label="1:1")
    ax1.set_xlim(0, 40); ax1.set_ylim(0, 40)
    ax1.set_xlabel("EUBUCCO height (m)"); ax1.set_ylabel("GlobalBuildingAtlas height (m)")
    ax1.set_title(f"Per-building height agreement (n={len(m):,})\n"
                  f"r={stats['pearson_r']}, RMSE={stats['rmse_m']} m, "
                  f"bias={stats['mean_diff_gba_minus_eub_m']:+.1f} m",
                  fontweight="bold", fontsize=10)
    ax1.legend(loc="upper left"); fig.colorbar(hb, ax=ax1, label="log10(count)")

    ax2.hist(diff, bins=np.arange(-20, 20.5, 1), color="#4A90D9", edgecolor="white")
    ax2.axvline(0, color="#333", lw=1)
    ax2.axvline(stats["mean_diff_gba_minus_eub_m"], color="#D0021B", lw=1.5, ls="--",
                label=f"mean {stats['mean_diff_gba_minus_eub_m']:+.1f} m")
    ax2.set_xlabel("GBA - EUBUCCO height difference (m)"); ax2.set_ylabel("Buildings")
    ax2.set_title("Height-difference distribution", fontweight="bold", fontsize=10)
    ax2.legend(); ax2.spines[["top", "right"]].set_visible(False)
    plt.suptitle("EUBUCCO vs GlobalBuildingAtlas: two independent ML height models, "
                 "shared OSM footprints", fontweight="bold", y=1.02)
    plt.tight_layout()
    plt.savefig(FIG, dpi=150, bbox_inches="tight")
    print(f"\nsaved {FIG.relative_to(APP_DIR)}")


if __name__ == "__main__":
    main()
