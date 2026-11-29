"""
Build plate-fixed terrain for the globe from the PALEOMAP PaleoDEMs.

Source: Scotese, C.R. & Wright, N. (2018). PALEOMAP Paleodigital Elevation Models
(PaleoDEMS) for the Phanerozoic. Zenodo. https://doi.org/10.5281/zenodo.5460860 (CC BY 4.0)
Plate model used to build them: Scotese & Wright (2018), via the GPlates model repository.

Each PaleoDEM is a map of Earth *at that time* (paleo-coordinates). The globe instead
moves present-day geometry with plate rotations, so we re-project every snapshot into
present-day (plate-fixed) coordinates: for each present-day grid cell we find its plate,
rotate it to where it was at time T, and sample the PaleoDEM there. On the GPU, the
terrain then rides along with the continents and we cross-fade between snapshots.

Output (public/data/):
  terrain.json        snapshot ages, grid sizes, encoding
  terrain.bin         gzip: [N snapshots of PW x PH uint8] + [present-day DW x DH uint8]

Encoding (uint8): 0 = no data; otherwise v = 128 + sign(e) * 127 * sqrt(|e| / 6000 m),
which keeps metre-scale precision near sea level (for ice-age shorelines).

Run:  python pipeline/build_terrain.py
"""
from __future__ import annotations

import gzip
import json
import math
import re
import urllib.request
import zipfile
from pathlib import Path

import netCDF4
import numpy as np
import pygplates

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / ".cache" / "paleodem"
OUT = ROOT / "public" / "data"

DEM_URL = ("https://zenodo.org/records/5460860/files/"
           "Scotese_Wright_2018_Maps_1-88_6minX6min_PaleoDEMS_nc.zip?download=1")
MODEL_URL = "https://repo.gplates.org/webdav/pmm/scotese_and_wright2018/"

PW, PH = 720, 360  # paleo snapshots, 0.5 degree
DW, DH = 2048, 1024  # present-day terrain, ~0.18 degree
E_MAX = 6000.0


def fetch(url: str, dest: Path) -> Path:
    if not dest.exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        print(f"  downloading {dest.name} ...")
        urllib.request.urlretrieve(url, dest)
    return dest


def unzip(z: Path, d: Path) -> Path:
    if not d.exists():
        with zipfile.ZipFile(z) as zf:
            zf.extractall(d)
    return d


def encode(e: np.ndarray) -> np.ndarray:
    v = 128 + np.sign(e) * 127 * np.sqrt(np.minimum(np.abs(e), E_MAX) / E_MAX)
    return np.clip(np.round(v), 1, 255).astype(np.uint8)


def fill_gaps(frame: np.ndarray, w: int, h: int, steps: int = 6) -> np.ndarray:
    """Grow data a few cells into no-data areas (so texture filtering never blends with
    'no data'), then fill what is left with shallow sea."""
    f = frame.reshape(h, w).astype(np.float32)
    for _ in range(steps):
        empty = f == 0
        if not empty.any():
            break
        acc = np.zeros_like(f)
        cnt = np.zeros_like(f)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nb = np.roll(f, dx, axis=1)  # longitude wraps around
            nb = np.roll(nb, dy, axis=0) if dy else nb
            if dy == 1:
                nb[0] = 0
            elif dy == -1:
                nb[-1] = 0
            valid = nb > 0
            acc += np.where(valid, nb, 0)
            cnt += valid
        grow = empty & (cnt > 0)
        f[grow] = acc[grow] / cnt[grow]
    out = np.round(f).astype(np.uint8)
    out[out == 0] = encode(np.array([-200.0]))[0]
    return out.ravel()


def grid_xyz(w: int, h: int):
    lon = (np.arange(w) + 0.5) / w * 360 - 180
    lat = 90 - (np.arange(h) + 0.5) / h * 180
    LON, LAT = np.meshgrid(np.radians(lon), np.radians(lat))
    xyz = np.stack([np.cos(LAT) * np.cos(LON), np.cos(LAT) * np.sin(LON), np.sin(LAT)], axis=-1)
    return xyz.reshape(-1, 3), np.degrees(LAT).ravel(), np.degrees(LON).ravel()


class Dem:
    """Bilinear sampler for a 6-arcminute global grid."""

    def __init__(self, path: Path):
        d = netCDF4.Dataset(path)
        self.lat = np.asarray(d.variables["latitude"][:], dtype=np.float64)
        self.lon = np.asarray(d.variables["longitude"][:], dtype=np.float64)
        self.z = np.asarray(np.ma.filled(d.variables["z"][:], np.nan), dtype=np.float32)
        d.close()

    def sample(self, lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
        fy = (lat - self.lat[0]) / (self.lat[1] - self.lat[0])
        fx = (lon - self.lon[0]) / (self.lon[1] - self.lon[0])
        ny, nx = self.z.shape
        y0 = np.clip(np.floor(fy).astype(int), 0, ny - 2)
        x0 = np.clip(np.floor(fx).astype(int), 0, nx - 2)
        ty = np.clip(fy - y0, 0, 1)
        tx = np.clip(fx - x0, 0, 1)
        z = self.z
        a = z[y0, x0] * (1 - tx) + z[y0, x0 + 1] * tx
        b = z[y0 + 1, x0] * (1 - tx) + z[y0 + 1, x0 + 1] * tx
        return a * (1 - ty) + b * ty


def box_downsample(dem: Dem, w: int, h: int) -> np.ndarray:
    """Area-average the 0.1 degree grid onto a w x h equirectangular grid (north up)."""
    z = dem.z[:-1, :-1]  # drop duplicated edge row/column -> 1800 x 3600
    if dem.lat[0] < dem.lat[-1]:
        z = z[::-1]
    ys = np.linspace(0, z.shape[0], h + 1).astype(int)
    xs = np.linspace(0, z.shape[1], w + 1).astype(int)
    rows = np.add.reduceat(np.nan_to_num(z), ys[:-1], axis=0) / np.diff(ys)[:, None]
    return np.add.reduceat(rows, xs[:-1], axis=1) / np.diff(xs)[None, :]


def main() -> None:
    print("Fetching PaleoDEMs and the Scotese & Wright plate model")
    dem_dir = unzip(fetch(DEM_URL, CACHE / "dem6.zip"), CACHE / "dem6")
    model = {}
    for layer in ["Rotations", "StaticPolygons"]:
        model[layer] = unzip(fetch(MODEL_URL + f"{layer}.zip", CACHE / f"{layer}.zip"), CACHE / layer)
    rot_model = pygplates.RotationModel([str(p) for p in model["Rotations"].rglob("*.rot")])
    static = [str(p) for p in model["StaticPolygons"].rglob("*.gpml")]

    # snapshot files, one per age (the age is the plate-model age in the file name)
    snaps = {}
    for p in dem_dir.rglob("Map*_PALEOMAP_6min_*Ma.nc"):
        if "__MACOSX" in p.parts:
            continue
        age = float(re.search(r"_([0-9.]+)Ma\.nc$", p.name).group(1))
        snaps.setdefault(age, p)
    ages = sorted(snaps)
    print(f"  {len(ages)} snapshots, {ages[0]}..{ages[-1]} Ma")

    # which plate each present-day cell belongs to
    xyz, lat, lon = grid_xyz(PW, PH)
    print(f"Assigning {len(xyz)} grid cells to plates")
    partitioner = pygplates.PlatePartitioner(static, rot_model, 0)
    plate = np.zeros(len(xyz), dtype=np.int64)
    begin = np.full(len(xyz), -1.0)
    for i in range(len(xyz)):
        part = partitioner.partition_point(pygplates.PointOnSphere(float(lat[i]), float(lon[i])))
        if part is not None:
            f = part.get_feature()
            plate[i] = f.get_reconstruction_plate_id()
            b = f.get_valid_time()[0]
            begin[i] = 1e9 if math.isinf(b) else b
    plate_ids = np.unique(plate[begin >= 0])
    print(f"  {len(plate_ids)} plates")

    frames = np.zeros((len(ages), PH * PW), dtype=np.uint8)
    for k, age in enumerate(ages):
        dem = Dem(snaps[age])
        out_lat = np.full(len(xyz), np.nan)
        out_lon = np.full(len(xyz), np.nan)
        for pid in plate_ids:
            m = (plate == pid) & (begin >= age)
            if not m.any():
                continue
            pole_angle = rot_model.get_rotation(float(age), int(pid))
            if pole_angle.represents_identity_rotation():
                r = xyz[m]
            else:
                pole, ang = pole_angle.get_euler_pole_and_angle()
                axis = np.array(pole.to_xyz())
                v = xyz[m]
                # Rodrigues rotation
                r = (v * math.cos(ang) + np.cross(axis, v) * math.sin(ang)
                     + np.outer(v @ axis, axis) * (1 - math.cos(ang)))
            out_lat[m] = np.degrees(np.arcsin(np.clip(r[:, 2], -1, 1)))
            out_lon[m] = np.degrees(np.arctan2(r[:, 1], r[:, 0]))
        ok = ~np.isnan(out_lat)
        e = np.full(len(xyz), np.nan)
        e[ok] = dem.sample(out_lat[ok], out_lon[ok])
        ok &= ~np.isnan(e)
        frames[k, ok] = encode(e[ok])
        frames[k] = fill_gaps(frames[k], PW, PH)
        if k % 10 == 0:
            print(f"  {k + 1}/{len(ages)}  {age} Ma  ({ok.mean() * 100:.0f}% of cells have data)", flush=True)

    print("Present-day terrain")
    present = encode(box_downsample(Dem(snaps[0.0]), DW, DH)).ravel()

    OUT.mkdir(parents=True, exist_ok=True)
    raw = frames.tobytes() + present.tobytes()
    (OUT / "terrain.bin").write_bytes(gzip.compress(raw, 9))
    (OUT / "terrain.json").write_text(json.dumps({
        "source": "Scotese & Wright (2018) PALEOMAP PaleoDEMs, doi:10.5281/zenodo.5460860 (CC BY 4.0)",
        "ages": ages,
        "paleo": {"width": PW, "height": PH},
        "present": {"width": DW, "height": DH},
        "encoding": {"zero": "no data", "center": 128, "scale": 127, "maxMeters": E_MAX},
    }, indent=1))
    print(f"Wrote terrain.bin ({(OUT / 'terrain.bin').stat().st_size / 1e6:.1f} MB gzip, "
          f"{len(raw) / 1e6:.1f} MB raw)")


if __name__ == "__main__":
    main()
