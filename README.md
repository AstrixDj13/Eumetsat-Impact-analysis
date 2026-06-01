# EUMETSAT Impact Analysis - Storm Eowyn Digital Twin

This repository contains an end-to-end data pipeline and research material for quantifying the observational impact of EUMETSAT MTG (Meteosat Third Generation) and social sensing for sub-grid disaster validation. The project specifically focuses on analyzing and visualizing the impact of **Storm Eowyn** in Ireland.

## 📂 Project Structure

### Data Fetching & Extraction
* `fetch_eumetsat.ipynb`: Notebook for retrieving raw satellite imagery and data from EUMETSAT.
* `fetch_era5.ipynb`: Notebook for retrieving atmospheric data from ECMWF's ERA5 dataset.

### Data Processing & Analysis
* `Storm_Eowyn_End_to_End_Pipeline.ipynb`: The main end-to-end processing pipeline for handling the Storm Eowyn datasets.
* `StormEowynResearchD.ipynb`: Detailed research, visual explorations, and experimental analysis of the storm.
* `process_era5_to_json.py`: Script to convert ERA5 NetCDF data into web-friendly JSON format.
* `process_citygml.ipynb`: Notebook for processing CityGML datasets.

### Digital Twin Visualization (`digital-twin-app/`)
A frontend web application (built using Vite and modern JavaScript) to provide an interactive digital twin visualization of the storm and its impacts. 
* Contains the React/Vanilla JS visualization logic (`main.js`, `style.css`).
* Consumes generated files like `storm_eowyn_digital_twin.geojson` and `era5_wind.json`.

### Research Documents
* `Quantifying the Observational Impact of EUMETSAT MTG and Social Sensing for Sub-Grid Disaster Validation.pdf`: The primary research paper detailing the methodology and goals of this project.
* `Sample Results - To reference later.docx`: Reference documentation.

## 🚀 Getting Started

### 1. Data Pipeline (Python)
The data processing scripts utilize Python and Jupyter Notebooks. You'll need libraries like `xarray`, `pandas`, `geopandas`, and `netCDF4`.
```bash
# Run the Jupyter Notebooks
jupyter notebook
```

### 2. Digital Twin Application (JavaScript)
To run the interactive web visualization locally:
```bash
cd digital-twin-app
npm install
npm run dev
```
Navigate to the localhost URL provided by Vite (usually `http://localhost:5173`) to view the application.

## ⚠️ Notes
* **Data Exclusions:** Due to GitHub's size limitations, the raw `data/` folder (including massive `.zip` and `.nc` satellite extracts) is excluded via `.gitignore`. You will need to re-run the fetching notebooks to pull down the raw datasets if they are missing locally.
