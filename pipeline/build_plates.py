"""
Build the plate-tectonic data used by the globe.

Source model: Cao et al. (2024), a 1.8-billion-year full-plate reconstruction,
distributed by EarthByte / GPlates (CC BY 4.0).
https://doi.org/10.5281/zenodo.11536686

Output (written to public/data/):
  earth.json  - manifest: times, plates, features, cities, byte offsets
  earth.bin   - packed binary blocks (rotations, meshes, outlines)

How it works:
  * Every coastline / continental-crust polygon is stored at its PRESENT-DAY
    position together with the tectonic plate it rides on.
  * For every plate we sample its absolute rotation (relative to the spin axis)
    once per million years, 0..1800 Ma, as a unit quaternion.
  * The browser slerps between the two nearest samples and rotates each
    polygon's vertices on the GPU, so motion is smooth at any time.

Run:  python pipeline/build_plates.py
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import struct
import sys
import urllib.request
import zipfile
from pathlib import Path

import mapbox_earcut as earcut
import numpy as np
import pygplates

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / ".cache"
OUT = ROOT / "public" / "data"

MODEL_URL = "https://repo.gplates.org/webdav/pmm/cao2024/"
LAYERS = ["Rotations", "Coastlines", "ContinentalPolygons", "StaticPolygons"]

MAX_TIME = 1800  # Ma, oldest time the model reconstructs
TIME_STEP = 1  # Ma
MAX_EDGE_DEG = 2.5  # refine mesh triangles until edges are shorter than this

KIND_CRUST = 0  # continental crust (incl. submerged shelves)
KIND_LAND = 1  # coastline polygons (land at present-day sea level)

# A few cities so people can see "where was my home" through time.
CITIES = [
    ("New York", 40.71, -74.01), ("Los Angeles", 34.05, -118.24), ("Mexico City", 19.43, -99.13),
    ("Rio de Janeiro", -22.91, -43.17), ("Buenos Aires", -34.60, -58.38), ("Lima", -12.05, -77.04),
    ("London", 51.51, -0.13), ("Paris", 48.86, 2.35), ("Rome", 41.90, 12.50), ("Moscow", 55.76, 37.62),
    ("Cairo", 30.04, 31.24), ("Lagos", 6.52, 3.38), ("Nairobi", -1.29, 36.82), ("Cape Town", -33.92, 18.42),
    ("Istanbul", 41.01, 28.98), ("Dubai", 25.20, 55.27), ("Delhi", 28.61, 77.21), ("Agra", 27.18, 78.04),
    ("Beijing", 39.90, 116.40), ("Tokyo", 35.68, 139.69), ("Singapore", 1.35, 103.82),
    ("Sydney", -33.87, 151.21), ("Auckland", -36.85, 174.76), ("Anchorage", 61.22, -149.90),
    ("Reykjavik", 64.15, -21.94), ("Honolulu", 21.31, -157.86), ("Denver", 39.74, -104.99),
    ("Chicago", 41.88, -87.63), ("Toronto", 43.65, -79.38), ("Madrid", 40.42, -3.70),
]


# Volcanic islands on oceanic crust: approximate age of the land itself (Ma).
ISLAND_AGES = {"Honolulu": 3.0, "Reykjavik": 16.0}


# --------------------------------------------------------------------------- download

def fetch_layer(name: str) -> Path:
    d = CACHE / name
    if d.exists():
        return d
    CACHE.mkdir(parents=True, exist_ok=True)
    z = CACHE / f"{name}.zip"
    print(f"  downloading {name} ...")
    urllib.request.urlretrieve(MODEL_URL + f"{name}.zip", z)
    with zipfile.ZipFile(z) as zf:
        zf.extractall(d)
    z.unlink()
    return d


def files(d: Path, ext: str) -> list[str]:
    return sorted(str(p) for p in d.rglob(f"*{ext}"))


# --------------------------------------------------------------------------- geometry

def to_xyz(points) -> np.ndarray:
    return np.array([p.to_xyz() for p in points], dtype=np.float64)


def frame_for(center: np.ndarray) -> np.ndarray:
    """Rotation matrix taking `center` to +Z."""
    z = center / np.linalg.norm(center)
    a = np.array([1.0, 0, 0]) if abs(z[0]) < 0.9 else np.array([0, 1.0, 0])
    x = np.cross(a, z)
    x /= np.linalg.norm(x)
    y = np.cross(z, x)
    return np.stack([x, y, z])


def azimuthal(local: np.ndarray) -> np.ndarray:
    colat = np.arccos(np.clip(local[:, 2], -1, 1))
    az = np.arctan2(local[:, 1], local[:, 0])
    return np.stack([colat * np.cos(az), colat * np.sin(az)], axis=1)


def dedupe_ring(r: np.ndarray) -> np.ndarray:
    if len(r) > 1 and np.allclose(r[0], r[-1]):
        r = r[:-1]
    keep = [0]
    for i in range(1, len(r)):
        if np.linalg.norm(r[i] - r[keep[-1]]) > 1e-9:
            keep.append(i)
    return r[keep]


def refine(verts: list, tris: list, max_edge: float) -> None:
    """Longest-edge bisection on the sphere, in place."""
    cos_max = math.cos(max_edge)
    mid_cache: dict[tuple[int, int], int] = {}

    def mid(i, j):
        k = (i, j) if i < j else (j, i)
        if k not in mid_cache:
            m = verts[i] + verts[j]
            verts.append(m / np.linalg.norm(m))
            mid_cache[k] = len(verts) - 1
        return mid_cache[k]

    out = []
    stack = list(tris)
    while stack:
        a, b, c = stack.pop()
        va, vb, vc = verts[a], verts[b], verts[c]
        dots = (float(va @ vb), float(vb @ vc), float(vc @ va))
        worst = min(range(3), key=lambda k: dots[k])
        if dots[worst] >= cos_max:
            out.append((a, b, c))
            continue
        if worst == 0:
            m = mid(a, b); stack += [(a, m, c), (m, b, c)]
        elif worst == 1:
            m = mid(b, c); stack += [(a, b, m), (a, m, c)]
        else:
            m = mid(c, a); stack += [(a, b, m), (m, b, c)]
    tris[:] = out


def triangulate(rings: list[np.ndarray]):
    """Triangulate a spherical polygon (exterior + holes). Returns (verts Nx3, tris Mx3)."""
    allpts = np.concatenate(rings)
    center = allpts.mean(axis=0)
    if np.linalg.norm(center) < 1e-6:
        center = allpts[0]
    R = frame_for(center)
    flat = [azimuthal(r @ R.T) for r in rings]
    coords = np.concatenate(flat).astype(np.float64)
    ends = np.cumsum([len(f) for f in flat]).astype(np.uint32)
    idx = earcut.triangulate_float64(coords, ends)
    if len(idx) == 0:
        return None
    verts = [v for v in allpts]
    tris = [tuple(int(i) for i in idx[k:k + 3]) for k in range(0, len(idx), 3)]
    # earcut winding is arbitrary; make all triangles face outward
    fixed = []
    for a, b, c in tris:
        n = np.cross(verts[b] - verts[a], verts[c] - verts[a])
        fixed.append((a, b, c) if n @ (verts[a] + verts[b] + verts[c]) >= 0 else (a, c, b))
    refine(verts, fixed, math.radians(MAX_EDGE_DEG))
    return np.array(verts), np.array(fixed, dtype=np.int64)


# --------------------------------------------------------------------------- rotations

def quat(rot: pygplates.FiniteRotation) -> np.ndarray:
    if rot.represents_identity_rotation():
        return np.array([0, 0, 0, 1.0])
    pole, angle = rot.get_euler_pole_and_angle()
    ax = np.array(pole.to_xyz())
    s = math.sin(angle / 2)
    return np.array([ax[0] * s, ax[1] * s, ax[2] * s, math.cos(angle / 2)])


def main() -> None:
    print("Fetching Cao et al. (2024) plate model")
    d = {name: fetch_layer(name) for name in LAYERS}
    rotation_model = pygplates.RotationModel(files(d["Rotations"], ".rot"))

    layers = [
        (KIND_CRUST, files(d["ContinentalPolygons"], ".gpmlz")),
        (KIND_LAND, files(d["Coastlines"], ".gpmlz")),
    ]

    features = []  # (plate_id, begin, end, kind, name)
    mesh_v, mesh_f, mesh_i = [], [], []
    line_v, line_f, line_i = [], [], []
    mesh_off = line_off = 0
    skipped = 0
    rings_out = []  # (kind, feature index, ring xyz)

    print("Triangulating polygons")
    for kind, paths in layers:
        for path in paths:
            for feat in pygplates.FeatureCollection(path):
                begin, end = feat.get_valid_time()
                begin = 5000.0 if math.isinf(begin) else float(begin)
                end = -1.0 if math.isinf(end) else float(end)
                pid = feat.get_reconstruction_plate_id()
                fi = len(features)
                features.append((pid, begin, end, kind, feat.get_name() or ""))
                for geom in feat.get_geometries():
                    if not isinstance(geom, pygplates.PolygonOnSphere):
                        continue
                    rings = [dedupe_ring(to_xyz(geom.get_exterior_ring_points()))]
                    for h in range(geom.get_number_of_interior_rings()):
                        rings.append(dedupe_ring(to_xyz(geom.get_interior_ring_points(h))))
                    rings = [r for r in rings if len(r) >= 3]
                    if not rings:
                        continue
                    res = triangulate(rings)
                    if res is None:
                        skipped += 1
                        continue
                    verts, tris = res
                    mesh_v.append(verts); mesh_f.append(np.full(len(verts), fi)); mesh_i.append(tris + mesh_off)
                    mesh_off += len(verts)
                    for r in rings:
                        rings_out.append((kind, fi, r))
    # Outlines: polygons are split into terranes, so adjacent polygons share internal edges.
    # Keep only edges that belong to a single polygon of a given kind (i.e. real coastlines).
    def key(a, b):
        ka, kb = tuple(np.round(a, 6)), tuple(np.round(b, 6))
        return (ka, kb) if ka < kb else (kb, ka)

    # An edge is internal if two *different* polygons that coexist in time share it.
    # (The files also contain duplicate copies of a polygon with different lifetimes;
    # those must not cancel each other out.)
    edge_users: dict = {}
    for ri, (kind, fi, r) in enumerate(rings_out):
        poly = (kind, tuple(np.round(r.mean(axis=0), 5)), len(r))
        for k in range(len(r)):
            e = (kind, key(r[k], r[(k + 1) % len(r)]))
            edge_users.setdefault(e, []).append((poly, features[fi][1], features[fi][2]))

    def internal(users) -> bool:
        for i in range(len(users)):
            for j in range(i + 1, len(users)):
                (pa, ba, ea), (pb, bb, eb) = users[i], users[j]
                if pa != pb and min(ba, bb) > max(ea, eb):
                    return True
        return False

    internal_edges = {e for e, u in edge_users.items() if len(u) > 1 and internal(u)}
    kept = total = 0
    for kind, fi, r in rings_out:
        n = len(r)
        segs = [(k, (k + 1) % n) for k in range(n) if (kind, key(r[k], r[(k + 1) % n])) not in internal_edges]
        total += n
        if not segs:
            continue
        kept += len(segs)
        # subdivide long edges along the great circle so they don't dip under the land mesh
        verts = list(r)
        out_segs = []
        for a, b in segs:
            ang = math.acos(min(1.0, float(r[a] @ r[b])))
            steps = max(1, math.ceil(ang / math.radians(0.5)))
            prev = a
            for k in range(1, steps):
                v = r[a] * (1 - k / steps) + r[b] * (k / steps)
                verts.append(v / np.linalg.norm(v))
                out_segs.append((prev, len(verts) - 1))
                prev = len(verts) - 1
            out_segs.append((prev, b))
        verts = np.array(verts)
        line_v.append(verts); line_f.append(np.full(len(verts), fi))
        line_i.append(np.array(out_segs, dtype=np.int64) + line_off)
        line_off += len(verts)
    print(f"  outline edges kept {kept}/{total}")
    print(f"  features={len(features)} mesh verts={mesh_off} lines verts={line_off} skipped={skipped}")

    # cities -> plate ids via present-day static polygons
    partitioner = pygplates.PlatePartitioner(files(d["StaticPolygons"], ".gpmlz"), rotation_model, 0)
    crust_partitioner = pygplates.PlatePartitioner(files(d["ContinentalPolygons"], ".gpmlz"), rotation_model, 0)
    cities = []
    for name, lat, lon in CITIES:
        pt = pygplates.PointOnSphere(lat, lon)
        part = partitioner.partition_point(pt)
        pid = part.get_feature().get_reconstruction_plate_id() if part else 0
        # Age of the continental crust under the city; oceanic islands get their own age.
        crust = crust_partitioner.partition_point(pt)
        age = crust.get_feature().get_valid_time()[0] if crust else 0.0
        age = ISLAND_AGES.get(name, 5000.0 if math.isinf(age) else float(age))
        cities.append({"name": name, "lat": lat, "lon": lon, "plateId": pid, "crustAge": age})

    # featured places (src/places.json) ride their plates the same way
    places = []
    for pl in json.loads((ROOT / "src" / "places.json").read_text()):
        pt = pygplates.PointOnSphere(pl["lat"], pl["lon"])
        part = partitioner.partition_point(pt)
        pid = part.get_feature().get_reconstruction_plate_id() if part else 0
        crust = crust_partitioner.partition_point(pt)
        age = crust.get_feature().get_valid_time()[0] if crust else 5000.0
        places.append({"id": pl["id"], "plateId": pid, "crustAge": 5000.0 if math.isinf(age) else float(age)})

    # rotations, deduplicated per identical series
    # every plate in the static polygons too, so anything placed on the globe (fossils, ...) can ride its plate
    static_pids = {f.get_reconstruction_plate_id() for f in pygplates.FeatureCollection(files(d["StaticPolygons"], ".gpmlz")[0])}
    plate_ids = sorted({f[0] for f in features} | {c["plateId"] for c in cities} | {p["plateId"] for p in places} | static_pids)
    times = np.arange(0, MAX_TIME + 1, TIME_STEP, dtype=np.float64)
    print(f"Sampling rotations for {len(plate_ids)} plates x {len(times)} times")
    series_blobs: list[bytes] = []
    series_index: dict[bytes, int] = {}
    plate_series: dict[int, int] = {}
    for n, pid in enumerate(plate_ids):
        qs = np.zeros((len(times), 4))
        prev = None
        for k, t in enumerate(times):
            q = quat(rotation_model.get_rotation(float(t), pid))
            if prev is not None and q @ prev < 0:
                q = -q
            qs[k] = q
            prev = q
        blob = np.round(qs * 32767).astype("<i2").tobytes()
        h = hashlib.sha1(blob).digest()
        if h not in series_index:
            series_index[h] = len(series_blobs)
            series_blobs.append(blob)
        plate_series[pid] = series_index[h]
        if n % 50 == 0:
            print(f"  {n}/{len(plate_ids)}", flush=True)
    print(f"  unique rotation series: {len(series_blobs)}")

    # ------------------------------------------------------------------ pack binary
    feat_arr = np.array([[plate_series[f[0]], f[1], f[2], f[3]] for f in features], dtype="<f4")

    def q16(v):
        return np.round(np.concatenate(v) * 32767).astype("<i2")

    blocks = {
        "rotations": b"".join(series_blobs),
        "features": feat_arr.tobytes(),
        "meshPos": q16(mesh_v).tobytes(),
        "meshFeature": np.concatenate(mesh_f).astype("<u2").tobytes(),
        "meshIndex": np.concatenate(mesh_i).astype("<u4").tobytes(),
        "linePos": q16(line_v).tobytes(),
        "lineFeature": np.concatenate(line_f).astype("<u2").tobytes(),
        "lineIndex": np.concatenate(line_i).astype("<u4").tobytes(),
    }
    OUT.mkdir(parents=True, exist_ok=True)
    offsets = {}
    with open(OUT / "earth.bin", "wb") as fh:
        pos = 0
        for name, data in blocks.items():
            pad = (-pos) % 8
            fh.write(b"\0" * pad)
            pos += pad
            offsets[name] = [pos, len(data)]
            fh.write(data)
            pos += len(data)

    for c in cities + places:
        c["series"] = plate_series[c["plateId"]]
    manifest = {
        "model": "Cao et al. (2024) 1.8 Ga full-plate model",
        "citation": "Cao, X., Collins, A.S., Pisarevsky, S., Flament, N., Li, S., Hasterok, D., Müller, R.D. (2024). "
                    "Earth's tectonic and plate boundary evolution over 1.8 billion years. Geoscience Frontiers 15, 101922. "
                    "Data: https://doi.org/10.5281/zenodo.11536686 (CC BY 4.0)",
        "maxTime": MAX_TIME,
        "timeStep": TIME_STEP,
        "numTimes": len(times),
        "numSeries": len(series_blobs),
        "numFeatures": len(features),
        "cities": cities,
        "places": places,
        "plateSeries": {str(k): v for k, v in sorted(plate_series.items())},
        "blocks": offsets,
    }
    (OUT / "earth.json").write_text(json.dumps(manifest, indent=1))
    size = (OUT / "earth.bin").stat().st_size
    print(f"Wrote {OUT/'earth.bin'} ({size/1e6:.1f} MB) and earth.json")


if __name__ == "__main__":
    sys.exit(main())
