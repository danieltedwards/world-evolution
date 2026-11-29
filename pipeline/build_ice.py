"""
Northern Hemisphere ice sheets for the ice ages, as a single "threshold" map.

Source outlines: Batchelor, C.L., Margold, M., Krapp, M., Murton, D.K., Dalton, A.S.,
Gibbard, P.L., Stokes, C.R., Murton, J.B. & Manica, A. (2019). The configuration of Northern
Hemisphere ice sheets through the Quaternary. Nature Communications 10, 3713.
doi:10.1038/s41467-019-11601-2. Shapefiles: https://osf.io/7jen3/ (best-estimate outlines for
18 time slices, LGM back to 3.6 Ma).
Present-day glaciers: Natural Earth ne_10m_glaciated_areas (public domain).

How it works: each time slice is a moment with a known global ice volume (from the LR04
benthic d18O stack). For every pixel we store the *smallest* ice volume at which any slice
covers it with ice. In the browser, a pixel is ice-covered when the current LR04 ice volume
exceeds its threshold, so the ice sheets grow and shrink continuously through every glacial
cycle, with realistic shapes (e.g. Siberia stays largely ice-free).

Ice volume is normalised: v = (d18O - 3.23) / (d18O_LGM - 3.23), so today ~0 and the Last
Glacial Maximum = 1.

Output: public/data/ice.json + ice.bin (uint8 thresholds, v*100; 255 = never iced).
Run:  python pipeline/build_ice.py   (after build_climate.py)
"""
from __future__ import annotations

import io
import json
import time
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
import pyproj
import shapefile
import shapely
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / ".cache" / "ice"
OUT = ROOT / "public" / "data"
UA = "WorldEvolutionBuild/1.0 (educational globe; https://github.com/danieltedwards/world-evolution)"
OSF = "https://api.osf.io/v2/nodes/7jen3/files/osfstorage/"
NE_GLACIERS = "https://naciscdn.org/naturalearth/10m/physical/ne_10m_glaciated_areas.zip"

LAT0, LAT1, RES = 30.0, 90.0, 0.2  # grid: 30-90 N
W, H = int(360 / RES), int((LAT1 - LAT0) / RES)

# folder name -> (window in ka, "cold" = use the glacial peak in the window, "warm" = the minimum)
SLICES = {
    "LGM": ((19, 26.5), "cold"),
    "30 ka": ((29, 31), "cold"), "35 ka": ((34, 36), "cold"),
    "40 ka": ((39, 41), "cold"), "45 ka": ((44, 46), "cold"),
    "MIS 4": ((58, 72), "cold"), "MIS 5a": ((72, 86), "warm"), "MIS 5b": ((86, 92), "cold"),
    "MIS 5c": ((92, 108), "warm"), "MIS 5d": ((108, 117), "cold"), "MIS 6": ((132, 190), "cold"),
    "MIS 8": ((243, 279), "cold"), "MIS 10": ((337, 365), "cold"), "MIS 12": ((429, 477), "cold"),
    "MIS 16": ((622, 677), "cold"), "MIS 20-24": ((790, 928), "cold"),
    "Early Matuyama Chron": ((1780, 2600), "cold"), "Late Gauss Chron": ((2600, 3590), "cold"),
}


def get(url: str) -> bytes:
    for k in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=300) as r:
                return r.read()
        except Exception as e:
            if k == 4:
                raise
            print(f"    retry ({e})")
            time.sleep(10 * (k + 1))
    raise RuntimeError


def osf_list(folder_id: str = "") -> list[dict]:
    out, url = [], OSF + (f"{folder_id}/" if folder_id else "")
    while url:
        d = json.loads(get(url))
        out += d["data"]
        url = d["links"].get("next")
    return out


def fetch_slice(name: str, folder_id: str) -> Path:
    d = CACHE / name.replace(" ", "_")
    if d.exists() and list(d.glob("*_best_estimate.shp")):
        return next(d.glob("*_best_estimate.shp"))
    d.mkdir(parents=True, exist_ok=True)
    sub = next(e for e in osf_list(folder_id) if e["attributes"]["name"].startswith("hypothesised"))
    for f in osf_list(sub["id"]):
        n = f["attributes"]["name"]
        if "best_estimate" in n and n.rsplit(".", 1)[-1] in ("shp", "shx", "dbf", "prj"):
            print(f"    {n}")
            (d / n).write_bytes(get(f["links"]["download"]))
    return next(d.glob("*_best_estimate.shp"))


def load_polygons(shp: Path, to_proj) -> shapely.Geometry:
    r = shapefile.Reader(str(shp))
    geoms = [shape(s.__geo_interface__) for s in r.shapes() if s.points]
    g = shapely.union_all([shapely.make_valid(x) for x in geoms])
    return g if to_proj is None else shapely.ops.transform(to_proj, g)


def lr04():
    d = json.loads((OUT / "lr04.json").read_text())
    return np.array(d["ka"]), np.array(d["d18o"])


def main() -> None:
    import shapely.ops  # noqa: F401  (used via shapely.ops.transform)

    ka, d18 = lr04()
    lgm_peak = d18[(ka >= 19) & (ka <= 26.5)].max()
    vol = lambda d: (d - 3.23) / (lgm_peak - 3.23)  # noqa: E731

    print("Listing ice-sheet reconstructions")
    folders = {e["attributes"]["name"]: e["id"] for e in osf_list() if e["attributes"]["kind"] == "folder"}

    # grid points (lon, lat) and their position in the shapefiles' polar projection
    lons = (np.arange(W) + 0.5) * RES - 180
    lats = LAT1 - (np.arange(H) + 0.5) * RES
    LON, LAT = np.meshgrid(lons, lats)
    thresh = np.full(LON.shape, 255.0)

    summary = []
    for name, ((a, b), kind) in SLICES.items():
        if name not in folders:
            print(f"  missing {name}")
            continue
        shp = fetch_slice(name, folders[name])
        prj = shp.with_suffix(".prj").read_text()
        tr = pyproj.Transformer.from_crs("EPSG:4326", pyproj.CRS.from_wkt(prj), always_xy=True)
        X, Y = tr.transform(LON, LAT)
        poly = load_polygons(shp, None)
        inside = shapely.contains_xy(poly, X, Y)
        window = d18[(ka >= a) & (ka <= b)]
        v = float(vol(window.max() if kind == "cold" else window.min()))
        thresh[inside] = np.minimum(thresh[inside], max(0.05, v) * 100)
        summary.append({"slice": name, "ka": [a, b], "iceVolume": round(v, 3), "areaFraction": round(float(inside.mean()), 4)})
        print(f"  {name:22s} v={v:.2f}  cells={inside.sum()}")

    print("Present-day glaciers (Natural Earth)")
    z = CACHE / "ne_glaciers.zip"
    if not z.exists():
        z.write_bytes(get(NE_GLACIERS))
    with zipfile.ZipFile(z) as zf:
        shp_name = next(n for n in zf.namelist() if n.endswith(".shp"))
        base = shp_name[:-4]
        r = shapefile.Reader(shp=io.BytesIO(zf.read(base + ".shp")), shx=io.BytesIO(zf.read(base + ".shx")),
                             dbf=io.BytesIO(zf.read(base + ".dbf")))
        glaciers = shapely.union_all([shapely.make_valid(shape(s.__geo_interface__)) for s in r.shapes() if s.points])
    present = shapely.contains_xy(glaciers, LON, LAT)
    thresh[present] = 0
    print(f"  {present.sum()} cells of present-day ice")

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "ice.bin").write_bytes(np.clip(np.round(thresh), 0, 255).astype(np.uint8).tobytes())
    (OUT / "ice.json").write_text(json.dumps({
        "source": "Batchelor et al. (2019) Nature Communications 10, 3713, doi:10.1038/s41467-019-11601-2 "
                  "(best-estimate NH ice-sheet outlines, https://osf.io/7jen3/); present-day glaciers: Natural Earth",
        "width": W, "height": H, "lat0": LAT0, "lat1": LAT1,
        "encoding": "threshold ice volume x100 (0 = ice today, 255 = never iced); v = (d18O-3.23)/(d18O_LGM-3.23)",
        "lgmD18O": float(lgm_peak),
        "slices": summary,
    }, indent=1))
    print(f"Wrote ice.bin ({W}x{H})")


if __name__ == "__main__":
    main()
