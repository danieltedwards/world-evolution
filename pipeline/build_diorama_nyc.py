"""
Data for the Manhattan diorama (public/dioramas/nyc/).

Real data
  * Buildings standing today: footprint, roof height, year built (NYC Open Data "BUILDING",
    5zhs-2jue), and buildings demolished since 1997 ("BUILDING_HISTORIC", ipkp-snf6).
  * Streets: NYC street centerlines ("Centerline", inkn-q76z) with their widths.
  * Shoreline: borough outlines ("Borough Boundaries", gthc-hcne); New Jersey's shore from
    AWS Terrain Tiles elevation.
Hand-added, with real dates
  * Lost landmarks (Fort Amsterdam with its bastions, the Wall Street palisade, Stadt Huys,
    first Trinity Church, Singer Building, Twin Towers) and the East River / Hudson bridges.
  * Central Park (built 1858-1873) and its reservoir.
Estimated (styled differently in the app)
  * The early city: where today's building is younger than its block, a low pitched-roof
    building stands there from the time the block was built up until today's one rises.
  * Forest, farms, and landfill pushing the shoreline out.

Files
  meta.json      sizes, origin, landmarks, sources
  buildings.bin  per building: u16 born, u16 gone, u16 height (dm), u16 base (dm), u8 kind,
                 u8 roof, u8 n, then n x (i16 x, i16 y) in half-metres from the origin
                 kind: 0 real, 1 estimated early city, 2 lost landmark, 3 bridge
                 roof: 0 flat, 1 gable
  trees.bin      per tree: i16 x, i16 y (half-metres), u16 cleared, u8 height (m), u8 type
  ground.png     RGBA: R,G = year this cell became land (0 always, 65535 water),
                 B = bits 0-1 road (1 street, 2 avenue, 3 old road), bit 2 park, bit 3 park lake

Run:  python pipeline/build_diorama_nyc.py
"""
from __future__ import annotations

import json
import math
import random
import struct
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
import shapely
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt
from shapely import affinity
from shapely.geometry import Point, Polygon, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / ".cache" / "nyc"
OUT = ROOT / "public" / "dioramas" / "nyc"
UA = "WorldEvolutionBuild/1.0 (educational globe; https://github.com/danieltedwards/world-evolution)"

LAT0, LON0 = 40.783, -73.965  # model centre (Central Park)
BOX = (40.690, -74.030, 40.882, -73.905)  # south, west, north, east
FT = 0.3048
KX = math.cos(math.radians(LAT0)) * 111320.0
KY = 110574.0
RES = 8.0  # ground metres per pixel
random.seed(11)


def xy(lon: float, lat: float) -> tuple[float, float]:
    return ((lon - LON0) * KX, (lat - LAT0) * KY)


def local(g):
    return affinity.affine_transform(g, [KX, 0, 0, KY, -LON0 * KX, -LAT0 * KY])


def get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=600) as r:
        return r.read()


def socrata(dataset: str, select: str, where: str, name: str) -> dict:
    f = CACHE / f"{name}.geojson"
    if not f.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        print(f"  downloading {name} ...", flush=True)
        q = urllib.parse.urlencode({"$select": select, "$limit": 200000, "$where": where})
        f.write_bytes(get(f"https://data.cityofnewyork.us/resource/{dataset}.geojson?{q}"))
    return json.loads(f.read_text())


# When each part of the island was first built up (latitude, year): the city grew north.
URBAN = [(40.690, 1650), (40.7065, 1670), (40.7105, 1710), (40.7145, 1760), (40.7195, 1800),
         (40.7255, 1825), (40.735, 1840), (40.750, 1855), (40.770, 1870), (40.800, 1885),
         (40.830, 1900), (40.860, 1910), (40.882, 1918)]


def urban_year(lat: float) -> float:
    for (a, ya), (b, yb) in zip(URBAN, URBAN[1:]):
        if lat <= b:
            return ya + (yb - ya) * max(0.0, (lat - a) / (b - a))
    return URBAN[-1][1]


def gable_rect(poly: Polygon) -> Polygon:
    return poly.minimum_rotated_rectangle


def bastion_fort(lat: float, lon: float, size: float, angle: float) -> list[tuple[float, float]]:
    """A square fort with pointed bastions at the corners (like Fort Amsterdam)."""
    cx, cy = xy(lon, lat)
    a = math.radians(angle)
    s = size / 2
    pts = []
    for k in range(4):
        th = a + k * math.pi / 2
        corner = (cx + s * 1.25 * math.cos(th + math.pi / 4) * math.sqrt(2) / 1.2, cy + s * 1.25 * math.sin(th + math.pi / 4) * math.sqrt(2) / 1.2)
        side_a = (cx + s * math.cos(th) + s * 0.45 * math.cos(th + math.pi / 2), cy + s * math.sin(th) + s * 0.45 * math.sin(th + math.pi / 2))
        nxt = th + math.pi / 2
        side_b = (cx + s * math.cos(nxt) + s * 0.45 * math.cos(nxt - math.pi / 2), cy + s * math.sin(nxt) + s * 0.45 * math.sin(nxt - math.pi / 2))
        pts += [side_a, corner, side_b]
    return pts


def rect(lat: float, lon: float, w: float, d: float, angle_deg: float = 29.0) -> list[tuple[float, float]]:
    cx, cy = xy(lon, lat)
    a = math.radians(angle_deg)
    return [(cx + x * math.cos(a) - y * math.sin(a), cy + x * math.sin(a) + y * math.cos(a))
            for x, y in ((-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2))]


def bridge(lat0, lon0, lat1, lon1, width, deck_m):
    (x0, y0), (x1, y1) = xy(lon0, lat0), xy(lon1, lat1)
    dx, dy = x1 - x0, y1 - y0
    L = math.hypot(dx, dy)
    nx, ny = -dy / L * width / 2, dx / L * width / 2
    deck = [(x0 + nx, y0 + ny), (x1 + nx, y1 + ny), (x1 - nx, y1 - ny), (x0 - nx, y0 - ny)]
    towers = []
    for f in (0.25, 0.75):
        cx, cy = x0 + dx * f, y0 + dy * f
        towers.append([(cx + nx * 1.4 + dx / L * 8, cy + ny * 1.4 + dy / L * 8), (cx - nx * 1.4 + dx / L * 8, cy - ny * 1.4 + dy / L * 8),
                       (cx - nx * 1.4 - dx / L * 8, cy - ny * 1.4 - dy / L * 8), (cx + nx * 1.4 - dx / L * 8, cy + ny * 1.4 - dy / L * 8)])
    return deck, towers


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    s, w, n, e = BOX
    manhattan_where = "starts_with(base_bbl, '1')"

    print("Buildings")
    cur = socrata("5zhs-2jue", "the_geom,construction_year,height_roof,name", manhattan_where, "manhattan-buildings")
    old = socrata("ipkp-snf6", "the_geom,construction_year,demolition_year,height_roof,name", manhattan_where, "manhattan-historic")
    recs = []  # (born, gone, height, base, kind, roof, ring)
    stats = {"real": 0, "estimated": 0, "gable": 0}
    for feats, demolished in ((cur["features"], False), (old["features"], True)):
        for f in feats:
            p = f["properties"]
            if not f.get("geometry"):
                continue
            g = shape(f["geometry"])
            if g.geom_type == "MultiPolygon":
                g = max(g.geoms, key=lambda q: q.area)
            g = local(g)
            if g.is_empty or g.area < 12:
                continue
            c = g.centroid
            lat = LAT0 + c.y / KY
            ub = urban_year(lat) + random.uniform(-6, 6)
            y = int(p.get("construction_year") or 0)
            if y < 1600:
                y = int(max(ub + 40, 1850))
            h = float(p.get("height_roof") or 0) * FT
            if h < 3:
                h = 12.0
            gone = int(p.get("demolition_year") or 0) if demolished else 9999
            if demolished and gone < y:
                continue
            small_old = h <= 22 and y < 1900 and g.area < 600
            if small_old:
                ring, roof = list(gable_rect(g).exterior.coords)[:-1], 1
                stats["gable"] += 1
            else:
                simp = g.simplify(0.8, preserve_topology=True)
                ring, roof = list(simp.exterior.coords)[:-1], 0
            if len(ring) < 3 or len(ring) > 250:
                ring, roof = list(gable_rect(g).exterior.coords)[:-1], 0
            recs.append((y, gone, h, 0.0, 0, roof, ring))
            stats["real"] += 1
            # the low city that stood here before (estimated), with a pitched roof
            if y > ub + 15:
                # a row of house-sized buildings across the lot (colonial houses were ~7 x 12 m)
                rr = gable_rect(g)
                pts = list(rr.exterior.coords)[:4]
                e1 = (pts[1][0] - pts[0][0], pts[1][1] - pts[0][1])
                e2 = (pts[3][0] - pts[0][0], pts[3][1] - pts[0][1])
                l1, l2 = math.hypot(*e1), math.hypot(*e2)
                if l1 < l2:
                    e1, e2, l1, l2 = e2, e1, l2, l1
                n1 = max(1, min(8, round(l1 / 9)))
                d2 = min(l2, 14.0)
                for k in range(n1):
                    a0, a1 = k / n1 + 0.04 / n1, (k + 1) / n1 - 0.04 / n1
                    o = (pts[0][0], pts[0][1])
                    corner = lambda u, v: (o[0] + e1[0] * u + e2[0] * v * d2 / l2, o[1] + e1[1] * u + e2[1] * v * d2 / l2)
                    house = [corner(a0, 0), corner(a1, 0), corner(a1, 1), corner(a0, 1)]
                    floors = random.choice([2, 2, 3, 3, 4])
                    recs.append((int(ub + random.uniform(-4, 10)), y, floors * 3.3, 0.0, 1, 1, house))
                    stats["estimated"] += 1
    print(f"  {stats}")

    # lost landmarks and bridges
    landmarks = []
    def add_mark(name, ring, born, gone, h, base=0.0, kind=2, roof=0, label=True, lat=None, lon=None):
        recs.append((born, gone, h, base, kind, roof, ring))
        if label:
            cx = sum(p[0] for p in ring) / len(ring)
            cy = sum(p[1] for p in ring) / len(ring)
            landmarks.append({"name": name, "x": round(cx, 1), "y": round(cy, 1), "h": round(h + base, 1), "from": born, "to": gone})
    add_mark("Fort Amsterdam", bastion_fort(40.7040, -74.0137, 90, 29), 1625, 1790, 7)
    add_mark("Wall Street palisade", rect(40.7063, -74.0098, 520, 2, 61), 1653, 1699, 4)
    add_mark("Stadt Huys (first City Hall)", rect(40.7041, -74.0115, 20, 14), 1642, 1699, 12, roof=1)
    add_mark("First Trinity Church", rect(40.7081, -74.0121, 30, 18), 1698, 1776, 24, roof=1)
    add_mark("Singer Building", rect(40.7096, -74.0105, 20, 20), 1906, 1968, 187)
    add_mark("World Trade Center North Tower", rect(40.7118, -74.0131, 63.4, 63.4), 1968, 2001, 417)
    add_mark("World Trade Center South Tower", rect(40.7106, -74.0137, 63.4, 63.4), 1969, 2001, 415)
    bridges = [
        ("Brooklyn Bridge", (40.7088, -74.0007), (40.7022, -73.9928), 26, 41, 84, 1869, 1883),
        ("Manhattan Bridge", (40.7135, -73.9935), (40.7031, -73.9886), 37, 41, 102, 1901, 1909),
        ("Williamsburg Bridge", (40.7160, -73.9800), (40.7108, -73.9640), 36, 41, 102, 1896, 1903),
        ("Queensboro Bridge", (40.7600, -73.9640), (40.7537, -73.9450), 27, 41, 107, 1903, 1909),
        ("George Washington Bridge", (40.8517, -73.9527), (40.8525, -73.9640), 36, 65, 184, 1927, 1931),
    ]
    for name, (la0, lo0), (la1, lo1), width, deck_m, tower_h, born, built in bridges:
        deck, towers = bridge(la0, lo0, la1, lo1, width, deck_m)
        add_mark(name, deck, born, 9999, 3, base=deck_m, kind=3, label=True)
        for t in towers:
            add_mark(name, t, born, 9999, tower_h, kind=3, label=False)

    print("Ground")
    bf = CACHE / "boroughs.geojson"
    if not bf.exists():
        bf.write_bytes(get("https://data.cityofnewyork.us/resource/gthc-hcne.geojson?$limit=10"))
    boros = {f["properties"]["boroname"]: local(shape(f["geometry"])).buffer(0) for f in json.loads(bf.read_text())["features"]}
    nyc_all = unary_union(list(boros.values()))
    (xmin, ymin), (xmax, ymax) = xy(w, s), xy(e, n)
    W, H = int((xmax - xmin) / RES), int((ymax - ymin) / RES)
    gx = xmin + (np.arange(W) + 0.5) * RES
    gy = ymax - (np.arange(H) + 0.5) * RES
    GX, GY = np.meshgrid(gx, gy)
    on_man = shapely.contains_xy(boros["Manhattan"], GX, GY)
    land = on_man | shapely.contains_xy(nyc_all, GX, GY)
    # New Jersey (outside NYC): land from elevation
    z = 13
    def tx(lon): return (lon + 180) / 360 * 2 ** z
    def ty(lat): return (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2 ** z
    X0, X1, Y0, Y1 = int(tx(w)), int(tx(e)), int(ty(n)), int(ty(s))
    mosaic = np.zeros(((Y1 - Y0 + 1) * 256, (X1 - X0 + 1) * 256), dtype=np.float32)
    for X in range(X0, X1 + 1):
        for Y in range(Y0, Y1 + 1):
            f = CACHE / f"terrarium-{z}-{X}-{Y}.png"
            if not f.exists():
                f.write_bytes(get(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{X}/{Y}.png"))
            a = np.asarray(Image.open(f).convert("RGB"), dtype=np.float32)
            mosaic[(Y - Y0) * 256:(Y - Y0 + 1) * 256, (X - X0) * 256:(X - X0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    LAT = LAT0 + GY / KY
    LON = LON0 + GX / KX
    py = np.clip(((np.vectorize(ty)(LAT) - Y0) * 256).astype(int), 0, mosaic.shape[0] - 1)
    px = np.clip(((np.vectorize(tx)(LON) - X0) * 256).astype(int), 0, mosaic.shape[1] - 1)
    elev = mosaic[py, px]
    in_nyc_box = shapely.contains_xy(nyc_all.envelope, GX, GY)
    # New Jersey = high ground west of Manhattan's shoreline, row by row
    west_edge = np.full(H, GX.max())
    last = GX.max()
    for j in range(H):
        cols = np.nonzero(on_man[j])[0]
        if len(cols):
            last = gx[cols.min()]
        west_edge[j] = last
    nj = (elev > 3.0) & ~shapely.contains_xy(nyc_all.buffer(400), GX, GY) & (GX < west_edge[:, None])
    land |= nj
    del in_nyc_box

    fill = np.zeros((H, W), dtype=np.uint16)
    fill[~land] = 65535
    dist = distance_transform_edt(land) * RES
    bpc = Polygon([xy(-74.0140, 40.7178), xy(-74.0185, 40.7178), xy(-74.0200, 40.7045), xy(-74.0172, 40.7035), xy(-74.0150, 40.7062), xy(-74.0128, 40.7150)])
    in_bpc = shapely.contains_xy(bpc, GX, GY)
    fill[in_bpc & land] = (1976 + 14 * (LAT[in_bpc & land] - 40.7035) / (40.7178 - 40.7035)).astype(np.uint16)
    # landfill strips along Manhattan's shores: wide downtown (1690s-1840s), narrower elsewhere (1800s)
    jitter = np.random.default_rng(3).uniform(-6, 6, size=(H, W))
    down = on_man & ~in_bpc & (LAT < 40.722) & (dist < 290)
    fill[down] = (1690 + (290 - dist[down]) / 290 * 160 + jitter[down]).astype(np.uint16)
    up = on_man & ~in_bpc & (LAT >= 40.722) & (dist < 140)
    fill[up] = (1800 + (140 - dist[up]) / 140 * 90 + jitter[up]).astype(np.uint16)

    # streets
    print("Streets")
    streets = socrata("inkn-q76z", "the_geom,streetwidth,full_street_name,rw_type", "boroughcode='1'", "manhattan-streets")
    road = Image.new("L", (W, H), 0)
    dr = ImageDraw.Draw(road)
    def to_px(x, y): return ((x - xmin) / RES, (ymax - y) / RES)
    n_streets = 0
    for f in streets["features"]:
        if not f.get("geometry"):
            continue
        p = f["properties"]
        name = (p.get("full_street_name") or "").upper()
        width_m = max(8.0, float(p.get("streetwidth") or 30) * FT)
        cls = 3 if name == "BROADWAY" else (2 if width_m >= 22 or "AVE" in name else 1)
        g = shape(f["geometry"])
        lines = g.geoms if g.geom_type == "MultiLineString" else [g]
        for ln in lines:
            pts = [to_px(*xy(lo, la)) for lo, la in ln.coords]
            dr.line(pts, fill=cls, width=max(1, int(round(width_m / RES))))
            n_streets += 1
    roads = np.asarray(road, dtype=np.uint8)
    print(f"  {n_streets} street segments")

    # Central Park (1858-1873) and its reservoir / lakes
    cp = Polygon([xy(-73.9730, 40.7644), xy(-73.9819, 40.7681), xy(-73.9581, 40.8006), xy(-73.9493, 40.7969)])
    in_cp = shapely.contains_xy(cp, GX, GY)
    res_c = xy(-73.9620, 40.7856)
    reservoir = Point(res_c).buffer(1.0)
    reservoir = affinity.scale(affinity.rotate(reservoir, 29, origin=res_c), 230, 380, origin=res_c)
    lake = affinity.scale(Point(xy(-73.9742, 40.7754)).buffer(1.0), 160, 90)
    in_lake = shapely.contains_xy(reservoir, GX, GY) | shapely.contains_xy(lake, GX, GY)
    blue = (roads & 3) | (in_cp.astype(np.uint8) << 2) | ((in_cp & in_lake).astype(np.uint8) << 3)
    blue[~land] = 0
    blue[in_cp & ((roads & 3) == 1)] &= np.uint8(0xFC)  # no street grid inside the park

    rgba = np.zeros((H, W, 4), dtype=np.uint8)
    rgba[..., 0] = fill >> 8
    rgba[..., 1] = fill & 255
    rgba[..., 2] = blue
    rgba[..., 3] = 255
    Image.fromarray(rgba, "RGBA").save(OUT / "ground.png", optimize=True)

    # trees on the original island (and in the park later)
    print("Trees")
    trees = []
    rng = random.Random(5)
    for _ in range(140000):
        j, i = rng.randrange(H), rng.randrange(W)
        if not on_man[j, i] or fill[j, i] != 0:
            continue
        x = xmin + (i + rng.random()) * RES
        y = ymax - (j + rng.random()) * RES
        lat = LAT0 + y / KY
        if in_cp[j, i]:
            if in_lake[j, i]:
                continue
            trees.append((x, y, 9999, rng.uniform(9, 16), 1 if rng.random() < 0.8 else 0))  # park trees (planted ~1860s)
            continue
        cleared = urban_year(lat) - rng.uniform(5, 70)
        trees.append((x, y, int(cleared), rng.uniform(8, 18), 1 if rng.random() < 0.55 else 0))
        if len(trees) > 26000:
            break
    tb = bytearray()
    for x, y, c, h, t in trees:
        tb += struct.pack("<hhHBB", int(round(x * 2)), int(round(y * 2)), c, int(round(h)), t)
    (OUT / "trees.bin").write_bytes(bytes(tb))

    bb = bytearray()
    for born, gone, h, base, kind, roof, ring in recs:
        bb += struct.pack("<HHHHBBB", max(0, min(65535, born)), max(0, min(65535, gone)), int(round(h * 10)), int(round(base * 10)), kind, roof, len(ring))
        for x, y in ring:
            bb += struct.pack("<hh", int(round(x * 2)), int(round(y * 2)))
    (OUT / "buildings.bin").write_bytes(bytes(bb))

    meta = {
        "id": "nyc", "title": "Manhattan", "origin": {"lat": LAT0, "lon": LON0},
        "range": [1600, 2026], "unit": 0.5,
        "ground": {"w": W, "h": H, "res": RES, "xmin": round(xmin, 1), "ymax": round(ymax, 1)},
        "counts": {"buildings": len(recs), "trees": len(trees)},
        "urban": [[round((lat - LAT0) * KY), y] for lat, y in URBAN],
        "park": {"built": [1858, 1873]},
        "landmarks": landmarks,
        "sources": [
            "Buildings, streets and shoreline: NYC Open Data (BUILDING, BUILDING_HISTORIC, Centerline, Borough Boundaries)",
            "New Jersey shore: AWS Terrain Tiles",
            "Early city, forest, farms and landfill: estimates for illustration",
        ],
    }
    (OUT / "meta.json").write_text(json.dumps(meta, separators=(",", ":")))
    sizes = {p.name: f"{p.stat().st_size / 1e6:.1f} MB" for p in OUT.iterdir()}
    print(f"Wrote {OUT}: {sizes}")


if __name__ == "__main__":
    main()
