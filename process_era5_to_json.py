import xarray as xr
import json
import numpy as np

def process_era5():
    # Load the netCDF file
    ds = xr.open_dataset('era5_storm_eowyn_ireland.nc')
    
    # Grid parameters
    lats = ds.latitude.values
    lons = ds.longitude.values
    times = ds.valid_time.values
    
    la1 = float(lats[0])
    la2 = float(lats[-1])
    lo1 = float(lons[0])
    lo2 = float(lons[-1])
    
    dy = float(lats[0] - lats[1]) # usually positive 0.25
    dx = float(lons[1] - lons[0]) # usually positive 0.25
    ny = len(lats)
    nx = len(lons)
    
    output = {}
    
    # MapLibre-wind expects a specific header format
    # See: https://github.com/sakitam-gis/maplibre-wind
    def get_header(is_u):
        return {
            "parameterCategory": 2,
            "parameterNumber": 2 if is_u else 3,
            "lo1": lo1,
            "la1": la1,
            "lo2": lo2,
            "la2": la2,
            "nx": nx,
            "ny": ny,
            "dx": dx,
            "dy": dy,
            "refTime": str(times[0]) # arbitrary for visualization
        }

    for t in times:
        # Extract the slice for this time
        # convert back to standard python types for JSON serialization
        u_data = ds.u10.sel(valid_time=t).values
        v_data = ds.v10.sel(valid_time=t).values
        
        # Flatten the arrays (row-major order)
        # Replace NaNs with 0 or a nodata value if any exist (usually none over land in ERA5)
        u_flat = np.nan_to_num(u_data.flatten(), nan=0.0).tolist()
        v_flat = np.nan_to_num(v_data.flatten(), nan=0.0).tolist()
        
        # We need the timestamp string as ISO 8601, dropping the nanoseconds if present
        t_str = np.datetime_as_string(t, unit='s') + 'Z'
        
        output[t_str] = [
            {
                "header": get_header(is_u=True),
                "data": u_flat
            },
            {
                "header": get_header(is_u=False),
                "data": v_flat
            }
        ]
        
    # Write to public folder of our app
    with open('digital-twin-app/public/era5_wind.json', 'w') as f:
        json.dump(output, f)
        
    print(f"Processed {len(times)} timesteps into era5_wind.json")

if __name__ == '__main__':
    process_era5()
