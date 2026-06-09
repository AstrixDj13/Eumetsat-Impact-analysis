# EUMETSAT Impact Analysis — Storm Éowyn Sub-grid Digital Twin

End-to-end research material and an interactive **building-level digital twin** for quantifying
the observational impact of **EUMETSAT MTG (FCI)** and **social sensing** for *sub-grid* disaster
validation, applied to **Storm Éowyn** (24 Jan 2025) over Ireland.

The twin fuses five independent data streams onto an open building stock to show, at the scale of
individual structures, what a coarse (~28 km) reanalysis grid cannot resolve.

## 🌐 Digital twin (`digital-twin-app/`)
A MapLibre GL (Vite) web app. Every layer is regenerated from the research-pipeline outputs by the
reproducible scripts in `digital-twin-app/data_prep/` — see **[`digital-twin-app/README_TWIN.md`](digital-twin-app/README_TWIN.md)** for the full data lineage.

| Layer | What it shows |
|---|---|
| Social event-pins | 92 validated, geocoded Reddit impact reports (high-confidence ∩ noise-filtered) |
| 3D buildings | 78,102 EUBUCCO v0.2 LoD1 footprints, extruded, coloured by 850 hPa sting-jet peak wind; red = within 100 m of a confirmed impact |
| ERA5 wind | Animated 10 m wind field (toggle) |
| EUMETSAT FCI | MTG-I1 FCI natural-colour replay, 10:00–15:00 UTC (toggle) |
| ESB outages | "Customers without power" counter on the timeline |

**Headline result:** a single ERA5 ~28 km cell averages one wind value over up to **13,562 buildings**;
social sensing localises impact to **1,097 (1.4%)** within 100 m of a confirmed report. Social
"no power" reports peak ~08:00 UTC, ~9 h *before* ESB's 17:00 official peak.

## 📂 Repository structure
### Research & pipeline (Python / Jupyter)
* `fetch_eumetsat.ipynb`, `fetch_era5.ipynb` — retrieve raw FCI / ERA5 data.
* `Storm_Eowyn_End_to_End_Pipeline.ipynb`, `StormEowynResearchD.ipynb` — processing & analysis.
* `process_era5_to_json.py`, `process_citygml.ipynb` — data conversion / CityGML exploration.

### Digital-twin data prep (`digital-twin-app/data_prep/`)
`build_event_pins.py`, `build_buildings.py` + `buildings_io.py`, `build_exposure.py`,
`build_esb.py`, `build_social_power.py`, `build_fci_overlays.py`. These document provenance and
require the upstream §0–§8 pipeline outputs and an EUBUCCO v0.2 download (see `README_TWIN.md`).
The **generated** layers are committed under `digital-twin-app/public/`, so the app runs without re-running them.

### Research documents
* `Quantifying the Observational Impact of EUMETSAT MTG and Social Sensing for Sub-Grid Disaster Validation.pdf`

## 🚀 Run locally
```bash
cd digital-twin-app
npm install
npm run dev          # http://localhost:5173
```

## ☁️ Deployment (when ready)
The app is a static Vite build (`npm run build` → `dist/`), ready for **GitHub Pages**. It uses a
relative Vite `base` (`vite.config.js`), so it works under a project subpath
(`https://<owner>.github.io/<repo>/`) as well as at a domain root. A Pages GitHub Actions workflow
can be added when you decide to publish (not included yet).

## 🧩 CityGML 3.0 readiness
The building loader (`digital-twin-app/data_prep/buildings_io.py`) ingests **CityJSON** (CityGML 3.0's
JSON encoding) into the same canonical schema as the open-data layer — see `sample_dublin.city.json`.
A real Tailte Éireann / AccuCities Dublin model drops in by swapping the loader, with no downstream change.

## ⚠️ Caveats (also surfaced in-app)
* FCI coverage begins 10:00 UTC — *after* Ireland's 05–07 UTC peak (frames show the storm over Scotland).
* EUBUCCO building heights are ≈94% ML-estimated; footprints are OSM-sourced.
* Geocoding resolves to gazetteer place-centroids, not exact GPS — "buildings within 100 m" is a
  sub-grid *proximity proxy*, not confirmed structural damage.
* The raw `data/` folder (large `.nc` / `.zip` satellite extracts) is `.gitignore`d; re-run the fetch
  notebooks to obtain it.

## Sources
EUBUCCO v0.2 (ODbL) · ERA5 (Hersbach et al. 2020) · EUMETSAT MTG-I1 FCI L1c (EO:EUM:DAT:0662) ·
OpenStreetMap (ODbL) · ESB Networks · MapLibre GL JS · CityGML 3.0 / CityJSON.
