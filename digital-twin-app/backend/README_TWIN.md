# Storm Éowyn Sub-grid Digital Twin (§9)

Interactive building-level digital twin fusing social sensing + ERA5 + EUMETSAT MTG-FCI +
EUBUCCO buildings + ESB outages, to demonstrate **sub-grid disaster validation** for Storm
Éowyn (24 Jan 2025). Built on the FINAL pipeline outputs (`../../outputs/`, §0–§8).

## What it shows
- **92 validated social event-pins** (high-confidence geocoding ∩ noise-filtered confirmed impacts).
- **78,102 EUBUCCO LoD1 buildings**, extruded and coloured by 850 hPa sting-jet peak wind;
  buildings within 100 m of a confirmed impact are flagged red.
- **Animated ERA5 10 m winds** (toggle), rendered beneath the cityscape.
- **MTG-FCI natural-colour replay** 10:00–15:00 UTC (toggle).
- **ESB outage counter** on the timeline (peak 768k @ 17:00 UTC).
- Headline sub-grid stat: *one ERA5 ~28 km cell ≈ up to 13,562 buildings; social localises impact to 1.4%.*

## Data lineage (`data_prep/` → `public/`)
| Script | Reads (from `../../outputs/`) | Writes (`public/`) |
|---|---|---|
| `build_event_pins.py` | `03_geocoded/…geocoded.csv`, `05_impact_signals/…confirmed_impacts.csv` | `storm_eowyn_digital_twin.geojson` |
| `buildings_io.py` + `build_buildings.py` | EUBUCCO v0.2 parquet (`C:/Users/joshu/StormEowynData/eubucco_v0_2`) | `buildings.geojson` |
| `build_exposure.py` | `07_era5_synoptic/era5_storm_eowyn_core.nc` | adds `peak_kt`/`dist_pin_m`; `exposure_stats.json` |
| `process_era5_to_json.py` | `era5_storm_eowyn_ireland.nc` (10 m winds) | `era5_wind.json` |
| `build_fci_overlays.py` | `08_fci_satellite/{1000..1500}/*.nc` (satpy) | `fci/fci_*.png`, `fci_overlays.json` |
| `build_esb.py` | `05_impact_signals/esb_outage_data.csv` | `esb_outage.json` |
| `build_social_power.py` | `03_geocoded/…geocoded.csv` | `social_power.json` |

Regenerate everything:
```bash
cd data_prep
python build_event_pins.py && python build_buildings.py && python build_exposure.py
python build_esb.py && python build_social_power.py && python build_fci_overlays.py
```
(Python env: numpy-2 with geopandas, pyarrow, xarray, satpy[fci], shapely, scipy, Pillow.)

## Run the app
```bash
npm install
npm run dev        # http://localhost:5173
```

## CityGML 3.0 readiness
`buildings_io.load_citygml()` ingests **CityJSON** (the JSON encoding of CityGML 3.0) into the
same canonical schema as `load_eubucco()` — see `sample_dublin.city.json`. A real Tailte Éireann /
AccuCities Dublin model drops in by swapping the loader, with no downstream change. Convert raw
CityGML XML first: `citygml-tools to-cityjson model.gml`.

## Caveats (also surfaced in-app, ℹ︎ panel)
- FCI coverage begins 10:00 UTC — *after* Ireland's 05–07 UTC peak (frames show the storm over Scotland).
- EUBUCCO heights ≈94% ML-estimated; footprints OSM-sourced.
- Pins are gazetteer place-centroids, not exact GPS — "buildings within 100 m" is a sub-grid
  proximity proxy, **not** confirmed structural damage.

## Sources
EUBUCCO v0.2 (ODbL) · ERA5 (Hersbach et al. 2020) · EUMETSAT MTG-I1 FCI L1c (EO:EUM:DAT:0662) ·
OpenStreetMap (ODbL) · ESB Networks · MapLibre GL JS · CityGML 3.0 / CityJSON.
