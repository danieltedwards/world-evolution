"""
Data for the Lower Manhattan diorama (public/dioramas/nyc.json).

Real data
  * Buildings standing today: footprint, roof height and year built
    (NYC Open Data "BUILDING", dataset 5zhs-2jue).
  * Buildings demolished since 1997 with build/demolition years
    (NYC Open Data "BUILDING_HISTORIC", dataset ipkp-snf6).
  * Land / water: today's shoreline from NYC Open Data "Borough Boundaries" (gthc-hcne).
Hand-added, with real dates
  * Lost landmarks: Fort Amsterdam, the Wall Street palisade, the Stadt Huys, the first
    Trinity Church, the Singer Building, the Twin Towers.
Estimated (shown in a different style in the app)
  * The early city: where today's building is younger than the time its block was first
    built up, a low brick building stands there from then until the current one rises.
  * The forest that covered the island before settlement.
  * Landfill: shoreline strips filled in step by step (Pearl St was the East River shore in
    the 1600s; Battery Park City is 1970s-80s landfill).

Run:  python pipeline/build_diorama_nyc.py
"""
from __future__ import annotations

import io
import json
import math
import random
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image
from shapely.geometry import Point, Polygon, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / ".cache" / "nyc"
OUT = ROOT / "public" / "dioramas"
UA = "WorldEvolutionBuild/1.0 (educational globe; https://github.com/danieltedwards/world-evolution)"

LAT0, LON0 = 40.713, -74.008  # local origin
BOX = (40.698, -74.022, 40.728, -73.994)  # south, west, north, east
FT = 0.3048
KX = math.cos(math.radians(LAT0)) * 111320.0
KY = 110574.0
RES = 6.0  # ground raster, metres per cell
random.seed(7)


def xy(lon: float, lat: float) -> tuple[float, float]:
    return ((lon - LON0) * KX, (lat - LAT0) * KY)


def get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=300) as r:
        return r.read()


def socrata(dataset: str, select: str) -> dict:
    f = CACHE / f"{dataset}.geojson"
    if not f.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        s, w, n, e = BOX
        q = urllib.parse.urlencode({
            "$select": select, "$limit": 50000,
            "$where": f"within_box(the_geom, {n}, {w}, {s}, {e})",
        })
        f.write_bytes(get(f"https://data.cityofnewyork.us/resource/{dataset}.geojson?{q}"))
    return json.loads(f.read_text())


def urban_year(lat: float) -> float:
    """Roughly when a block was first built up: the city grew north from the Battery."""
    keys = [(40.700, 1650), (40.7065, 1670), (40.7105, 1710), (40.7145, 1760), (40.7195, 1800), (40.7255, 1825), (40.730, 1835)]
    for (a, ya), (b, yb) in zip(keys, keys[1:]):
        if lat <= b:
            return ya + (yb - ya) * max(0.0, (lat - a) / (b - a))
    return keys[-1][1]


def ring_of(geom) -> list[list[float]] | None:
    g = shape(geom)
    if g.geom_type == "MultiPolygon":
        g = max(g.geoms, key=lambda p: p.area)
    if g.is_empty:
        return None
    pts = [xy(x, y) for x, y in g.exterior.coords]
    p = Polygon(pts).simplify(0.6, preserve_topology=True)
    if p.is_empty or p.area < 8:
        return None
    return [[round(x, 1), round(y, 1)] for x, y in list(p.exterior.coords)[:-1]]


def centroid_latlon(ring) -> tuple[float, float]:
    cx = sum(p[0] for p in ring) / len(ring)
    cy = sum(p[1] for p in ring) / len(ring)
    return (LAT0 + cy / KY, LON0 + cx / KX)


def rect(lat: float, lon: float, w: float, d: float, angle_deg: float = 29.0) -> list[list[float]]:
    """A w x d rectangle centred on lat/lon, turned to the Manhattan street grid (~29 deg)."""
    cx, cy = xy(lon, lat)
    a = math.radians(angle_deg)
    out = []
    for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        x, y = sx * w / 2, sy * d / 2
        out.append([round(cx + x * math.cos(a) - y * math.sin(a), 1), round(cy + x * math.sin(a) + y * math.cos(a), 1)])
    return out


def terrain() -> tuple[np.ndarray, tuple[float, float, float, float]]:
    """Elevation (m) on a local grid from AWS Terrain Tiles at zoom 15."""
    z = 15
    s, w, n, e = BOX
    def tx(lon): return (lon + 180) / 360 * 2 ** z
    def ty(lat): return (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2 ** z
    x0, x1 = int(tx(w)), int(tx(e))
    y0, y1 = int(ty(n)), int(ty(s))
    mosaic = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), dtype=np.float32)
    for X in range(x0, x1 + 1):
        for Y in range(y0, y1 + 1):
            f = CACHE / f"terrarium-{z}-{X}-{Y}.png"
            if not f.exists():
                f.write_bytes(get(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{X}/{Y}.png"))
            a = np.asarray(Image.open(f).convert("RGB"), dtype=np.float32)
            mosaic[(Y - y0) * 256:(Y - y0 + 1) * 256, (X - x0) * 256:(X - x0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    # resample onto the local metre grid
    (xmin, ymin), (xmax, ymax) = xy(w, s), xy(e, n)
    W, H = int((xmax - xmin) / RES), int((ymax - ymin) / RES)
    out = np.zeros((H, W), dtype=np.float32)
    for j in range(H):
        lat = LAT0 + (ymax - (j + 0.5) * RES) / KY
        py = (ty(lat) - y0) * 256
        for i in range(W):
            lon = LON0 + (xmin + (i + 0.5) * RES) / KX
            px = (tx(lon) - x0) * 256
            out[j, i] = mosaic[min(int(py), mosaic.shape[0] - 1), min(int(px), mosaic.shape[1] - 1)]
    return out, (xmin, ymin, xmax, ymax)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    print("Buildings")
    cur = socrata("5zhs-2jue", "the_geom,construction_year,height_roof,name,doitt_id")
    old = socrata("ipkp-snf6", "the_geom,construction_year,demolition_year,height_roof,name,doitt_id")
    buildings = []  # [built, gone, height, kind, ring]  kind: 0 real, 1 estimated early city, 2 landmark
    early = 0
    for feats, demolished in ((cur["features"], False), (old["features"], True)):
        for f in feats:
            p = f["properties"]
            ring = ring_of(f["geometry"])
            if not ring:
                continue
            lat, _ = centroid_latlon(ring)
            ub = urban_year(lat) + random.uniform(-8, 8)
            y = int(p.get("construction_year") or 0)
            if y < 1600:
                y = int(max(ub + 40, 1850))  # unknown year
            h = float(p.get("height_roof") or 0) * FT
            if h < 3:
                h = 12.0
            gone = int(p.get("demolition_year") or 0) if demolished else 9999
            if demolished and gone < y:
                continue
            buildings.append([y, gone, round(h, 1), 0, ring])
            # the low brick city that stood here before (estimated)
            if y > ub + 15:
                floors = random.choice([3, 3, 4, 4, 5])
                buildings.append([int(ub), y, floors * 3.4, 1, ring])
                early += 1
    print(f"  {len(buildings) - early} real, {early} estimated early buildings")

    landmarks = [
        ("Fort Amsterdam", 40.7040, -74.0137, 70, 70, 7, 1625, 1790),
        ("Stadt Huys (first City Hall)", 40.7041, -74.0115, 20, 14, 12, 1642, 1699),
        ("Wall Street palisade", 40.7063, -74.0098, 520, 2, 4, 1653, 1699),
        ("First Trinity Church", 40.7081, -74.0121, 30, 18, 24, 1698, 1776),
        ("Singer Building", 40.7096, -74.0105, 20, 20, 187, 1906, 1968),
        ("World Trade Center North Tower", 40.7118, -74.0131, 63.4, 63.4, 417, 1968, 2001),
        ("World Trade Center South Tower", 40.7106, -74.0137, 63.4, 63.4, 415, 1969, 2001),
    ]
    marks = []
    for name, lat, lon, w, d, h, a, b in landmarks:
        ang = 61.0 if "palisade" in name else 29.0  # the palisade ran across the island
        ring = rect(lat, lon, w, d, ang)
        buildings.append([a, b, h, 2, ring])
        x, y = xy(lon, lat)
        marks.append({"name": name, "x": round(x, 1), "y": round(y, 1), "h": h, "from": a, "to": b})

    print("Ground")
    # land = inside today's borough outlines (NYC Open Data "Borough Boundaries", clipped to the shoreline)
    bf = CACHE / "boroughs.geojson"
    if not bf.exists():
        bf.write_bytes(get("https://data.cityofnewyork.us/resource/gthc-hcne.geojson?$limit=10"))
    boros = {f["properties"]["boroname"]: shape(f["geometry"]) for f in json.loads(bf.read_text())["features"]}
    from shapely import affinity
    def local(g):
        return affinity.affine_transform(g, [KX, 0, 0, KY, -LON0 * KX, -LAT0 * KY])
    manhattan = local(boros["Manhattan"]).buffer(0)
    others = local(unary_union([g for n, g in boros.items() if n != "Manhattan"])).buffer(0)
    (xmin, ymin), (xmax, ymax) = xy(BOX[1], BOX[0]), xy(BOX[3], BOX[2])
    W, H = int((xmax - xmin) / RES), int((ymax - ymin) / RES)
    import shapely
    gx = xmin + (np.arange(W) + 0.5) * RES
    gy = ymax - (np.arange(H) + 0.5) * RES
    GX, GY = np.meshgrid(gx, gy)
    on_manhattan = shapely.contains_xy(manhattan, GX, GY)
    land = on_manhattan | shapely.contains_xy(others, GX, GY)
    # distance from water (cells), for the landfill estimate
    from scipy.ndimage import distance_transform_edt
    dist = distance_transform_edt(land) * RES  # distance to the nearest water
    fill = np.zeros((H, W), dtype=np.uint16)  # 0 = always land, 65535 = water, else year it was filled
    fill[~land] = 65535
    bpc = Polygon([xy(-74.0140, 40.7178), xy(-74.0185, 40.7178), xy(-74.0200, 40.7045), xy(-74.0172, 40.7035), xy(-74.0150, 40.7062), xy(-74.0128, 40.7150)])
    for j in range(H):
        y = ymax - (j + 0.5) * RES
        lat = LAT0 + y / KY
        for i in range(W):
            if not land[j, i]:
                continue
            x = xmin + (i + 0.5) * RES
            if bpc.contains(Point(x, y)):
                fill[j, i] = 1976 + int(14 * (lat - 40.7035) / (40.7178 - 40.7035))  # filled south to north
                continue
            d = dist[j, i]
            if on_manhattan[j, i] and lat < 40.722 and d < 290:
                # outer strips filled last: ~1690s near the old shore, ~1840s at today's edge
                yr = 1690 + (290 - d) / 290 * 160 + random.uniform(-6, 6)
                fill[j, i] = int(yr)
    # trees before settlement: sample the original island
    trees = []
    for _ in range(9000):
        j, i = random.randrange(H), random.randrange(W)
        if fill[j, i] != 0:
            continue
        x = xmin + (i + random.random()) * RES
        y = ymax - (j + random.random()) * RES
        lat = LAT0 + y / KY
        cleared = urban_year(lat) - random.uniform(5, 60)  # farms and clearings came first
        trees.append([round(x, 1), round(y, 1), int(cleared), round(random.uniform(8, 18), 1)])
    print(f"  ground {W}x{H} cells, {len(trees)} trees")

    Image.fromarray((fill >> 8).astype(np.uint8)).save(CACHE / "fill_debug.png")
    ground = {"w": W, "h": H, "res": RES, "xmin": round(xmin, 1), "ymax": round(ymax, 1),
              "fill": fill.flatten().tolist()}

    data = {
        "id": "nyc",
        "title": "Lower Manhattan",
        "origin": {"lat": LAT0, "lon": LON0},
        "range": [1600, 2026],
        "sources": [
            "Buildings: NYC Open Data, BUILDING (5zhs-2jue) and BUILDING_HISTORIC (ipkp-snf6)",
            "Shoreline: NYC Open Data, Borough Boundaries (gthc-hcne)",
            "Early city, forest and landfill: estimates for illustration",
        ],
        "buildings": buildings,
        "landmarks": marks,
        "trees": trees,
        "ground": ground,
    }
    (OUT / "nyc.json").write_text(json.dumps(data, separators=(",", ":")))
    print(f"Wrote {OUT / 'nyc.json'} ({(OUT / 'nyc.json').stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
