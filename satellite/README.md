# Copernicus imagery downloader

This local Python tool retrieves georeferenced imagery for SAOL. It supports Sentinel-1 GRD VV radar and Sentinel-2 L2A natural-colour or six-band reflectance imagery. The [SAOL models](../ml/README.md#publish-an-estimate-to-saol) use the reflectance download.

An evalscript tells Sentinel Hub which values to return. The VV script preserves calibrated backscatter in band 1 and the validity mask in band 2. The true-colour script scales Sentinel-2 bands B04, B03 and B02 into an 8-bit RGB image. GeoTIFF stores the pixel values along with the information needed to place the image on a map. See the [Flutter app plan](../app/PLAN.md) for the flood footprint handoff.

## Workflow

```mermaid
flowchart TD
    A[request.json] --> B[Validate input in Python]
    B --> C[Exchange OAuth client credentials for a token]
    C --> D[Search Catalog by bounds, dates and collection]
    D --> E[Select an acquisition by time and product ID]
    E --> F[Send bounds, acquisition window and evalscript to Process API]
    F --> G[Validate GeoTIFF bands, dimensions and coverage]
    G --> H[Save GeoTIFF and metadata locally]
```

## Setup

Install Python 3.10 or later. You need internet access for authentication, search and new downloads.

1. Register for a free [Copernicus Data Space account](https://dataspace.copernicus.eu/).
2. Sign in to the [Sentinel Hub Dashboard](https://shapps.dataspace.copernicus.eu/dashboard/). In User Settings, create an OAuth client and copy the client ID and secret. Each team member can use their own credentials. [Official OAuth setup](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Overview/Authentication.html)
3. Clone the SAOL GitHub repository and run these commands from its root.

Windows PowerShell

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

macOS or Linux

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
cp .env.example .env
```

If a local `.env` already exists, keep it. Set `CDSE_CLIENT_ID` and `CDSE_CLIENT_SECRET` in that file. Git ignores `.env` and the generated imagery. Keep credentials private. Small samples may be shared with attribution.

## Usage

Edit [request.json](../request.json). The example covers Kherson, Ukraine, from 6 to 10 June 2023.

| Field | Type | Value |
| --- | --- | --- |
| `region` | String | Lowercase output folder name, such as `kherson` |
| `bbox` | Array of four numbers | West longitude, south latitude, east longitude, north latitude in degrees |
| `start_date` | String | First UTC date, inclusive, in `YYYY-MM-DD` |
| `end_date` | String | Last UTC date, inclusive, in `YYYY-MM-DD` |
| `collection` | String | `sentinel-1-grd` or `sentinel-2-l2a` |
| `image_type` | String | `VV` for Sentinel-1 or `true_color` or `reflectance` for Sentinel-2 |
| `width` | Integer | Output pixels across, 1 to 2500 |
| `height` | Integer | Output pixels down, 1 to 2500 |
| `format` | String | `tiff` |
| `speckle_filter` | Optional boolean | Set to `true` for a 3 × 3 Lee filter on Sentinel-1 VV. Defaults to `false`. |

For a smoother radar view, add `"speckle_filter": true` to a Sentinel-1 VV request. Copernicus applies the filter before returning the GeoTIFF. Larger changes in pixel values near sharp edges are possible, so use the same setting when comparing scenes. [Sentinel-1 speckle filtering](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/S1GRD.html#speckle-filtering)

For inference, set `collection` to `sentinel-2-l2a` and `image_type` to `reflectance`. The GeoTIFF stores B02, B03, B04, B08, B11 and B12 in that order as 16-bit reflectance scaled by 10,000. The evalscript keeps pixels classified as vegetation, bare soil or water. The acquisition sidecar records usable pixel coverage. For a flood pair, select separate before and after acquisitions with the same footprint and image dimensions. [Sentinel-2 bands and scene classification](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/S2L2A.html)

Run `python main.py` and choose a numbered acquisition. You can pass a different request file as a positional argument. An illustrative terminal session follows.

```text
1. 2023-06-09T15:45:00Z  <catalog product ID>
Select an acquisition number (or q to quit): 1
Saved image: <repo>/satellite_images/kherson/2023-06-09/VV.tiff
Metadata: <repo>/satellite_images/kherson/2023-06-09/VV_metadata.json
```

## Output

The output folder uses the selected acquisition's UTC date. JSON records the selected Catalog product and timestamp, processing parameters, output grid, and download time. VV includes valid pixel coverage from its mask. True colour records the selected tile's catalog cloud cover when available. That percentage describes the whole tile. The TIFF response does not identify the source tiles, so `confirmed_process_sources` is null. The Process API uses the requested time window and filters to select imagery and can mosaic overlapping tiles. [Catalog API](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Catalog.html) · [Sentinel-1 GRD](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/S1GRD.html) · [Sentinel-2 L2A](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/S2L2A.html)

Identical valid downloads are reused. Different requests for the same region and date get unique filenames. Open the local GeoTIFF in QGIS to inspect it offline. For shared outputs, credit the applicable acquisition year with “Contains modified Copernicus Sentinel data [year].” [Copernicus Data Space terms](https://dataspace.copernicus.eu/terms-and-conditions)

## Project files

```text
main.py                     Request validation and terminal workflow
request.json                Editable example request
satellite/
  auth.py                   OAuth and API transport
  catalog.py                Search, filter and paginate acquisitions
  download.py               Process request, GeoTIFF validation and storage
  evalscripts/vv.js         VV and validity mask
  evalscripts/true_color.js Natural-colour RGB
  evalscripts/reflectance.js Six bands for model inference
satellite_images/           Local downloads
tests/                     Downloader tests
```

To add an imagery type later, define its collection and validation rules, add an evalscript, and configure its Process filters and output bands. VH requires a compatible Sentinel-1 product. NDWI and NDMI need the appropriate Sentinel-2 bands. [Evalscript reference and examples](https://custom-scripts.sentinel-hub.com/)

## Troubleshooting

- **Credentials rejected** · Check the local values and whether the OAuth client is active.
- **No captures or empty image** · Check coordinate order, widen the date range, or select a capture covering the area. Sentinel-1 does not cover every site daily.
- **Rate or quota limit** · Check account usage in the Dashboard. A smaller area or fewer output pixels reduces work. [Current quotas](https://documentation.dataspace.copernicus.eu/Quotas.html)
- **Missing package** · Activate the virtual environment and install from `requirements.txt` again.

Run `python -m unittest discover -s tests -v` from the repository root. The tests use mocked API responses and synthetic rasters.
