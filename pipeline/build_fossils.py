"""
Fossil sites for the globe, from the Paleobiology Database (PBDB).

For each life group below we download every occurrence (present-day position, age
range, genus, formation), merge occurrences at the same spot and age into "sites",
and assign each site to its tectonic plate (Cao et al. 2024 static polygons) so the
browser can carry it to its ancient position. A genus-diversity curve for animals
(PBDB diversity service, range-through genera per geological stage) is saved for the timeline.

Data: The Paleobiology Database, https://paleobiodb.org (CC BY 4.0).
Run after build_plates.py (needs public/data/earth.json for the plate -> series map):
    python pipeline/build_fossils.py
"""
from __future__ import annotations

import csv
import io
import json
import math
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import pygplates

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / ".cache" / "pbdb"
OUT = ROOT / "public" / "data"
UA = "WorldEvolutionBuild/1.0 (educational globe; https://github.com/danieltedwards/world-evolution)"
API = "https://paleobiodb.org/data1.2/"

# id, label, PBDB names ("^" excludes a subgroup), colour
GROUPS = [
    ("trilobites", "Trilobites", "Trilobita", "#e8a85f"),
    ("fish", "Armoured fish", "Placodermi", "#5fa8e8"),
    ("ammonites", "Ammonites", "Ammonoidea", "#d78bd0"),
    ("plants", "Land plants", "Tracheophyta^Angiospermae", "#6fcf5f"),
    ("flowers", "Flowering plants", "Angiospermae", "#ff9ec7"),
    ("insects", "Insects", "Insecta", "#ffe066"),
    ("synapsids", "Mammal ancestors", "Synapsida^Mammalia", "#9fb8ff"),
    ("dinosaurs", "Dinosaurs", "Dinosauria^Aves", "#ff5a4f"),
    ("pterosaurs", "Pterosaurs", "Pterosauria", "#ff9a5a"),
    ("marine-reptiles", "Marine reptiles", "Ichthyosauria,Plesiosauria,Mosasauridae", "#3fe0d0"),
    ("birds", "Birds", "Aves", "#c7f27a"),
    ("mammals", "Mammals", "Mammalia^Hominidae", "#c9a7ff"),
    ("hominids", "Apes & humans", "Hominidae", "#ffffff"),
]
# Known time span of each group (Ma, oldest..youngest). Records outside it are almost always
# misidentified or misdated in the database, so they are dropped.
SPANS = {
    "trilobites": (525, 251.5), "fish": (440, 358), "ammonites": (412, 65.5), "plants": (470, 0),
    "flowers": (140, 0), "insects": (412, 0), "synapsids": (320, 60), "dinosaurs": (245, 65.5),
    "pterosaurs": (230, 65.5), "marine-reptiles": (250, 65.5), "birds": (165, 0), "mammals": (230, 0),
    "hominids": (25, 0),
}
GRID = 0.25  # degrees: occurrences closer than this (and of the same age) merge into one site


def get(url: str, tries: int = 5) -> bytes:
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=600) as r:
                return r.read()
        except Exception as e:
            if k == tries - 1:
                raise
            print(f"    retry ({e})")
            time.sleep(15 * (k + 1))
    raise RuntimeError


def download(group: tuple) -> list[dict]:
    gid, _, names, _ = group
    f = CACHE / f"{gid}.csv"
    if not f.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        print(f"  downloading {gid} ...", flush=True)
        q = urllib.parse.urlencode({"base_name": names, "show": "coords,class,strat,loc", "limit": "all"})
        f.write_bytes(get(f"{API}occs/list.csv?{q}"))
    return list(csv.DictReader(io.StringIO(f.read_text(encoding="utf-8", errors="replace"))))


def main() -> None:
    manifest = json.loads((OUT / "earth.json").read_text())
    plate_series = {int(k): v for k, v in manifest["plateSeries"].items()}
    static = sorted(str(p) for p in (ROOT / "pipeline" / ".cache" / "StaticPolygons").rglob("*.gpmlz"))
    rot = sorted(str(p) for p in (ROOT / "pipeline" / ".cache" / "Rotations").rglob("*.rot"))
    partitioner = pygplates.PlatePartitioner(static, pygplates.RotationModel(rot), 0)

    sites: dict[tuple, dict] = {}
    totals = {}
    dropped: Counter = Counter()
    for gi, g in enumerate(GROUPS):
        rows = download(g)
        n = 0
        for r in rows:
            try:
                lat, lng = float(r["lat"]), float(r["lng"])
                mx, mn = float(r["max_ma"]), float(r["min_ma"])
            except (KeyError, ValueError):
                continue
            lo, hi = SPANS[g[0]][1], SPANS[g[0]][0]
            # outside the group's span, or dated too vaguely to place (e.g. "400 Ma to today")
            if mn >= hi or mx <= lo or (mx - mn) > max(25.0, 0.25 * mx):
                dropped[g[0]] += 1
                continue
            n += 1
            key = (gi, round(lat / GRID), round(lng / GRID), round(mx, 1), round(mn, 1))
            s = sites.get(key)
            if s is None:
                s = sites[key] = {"g": gi, "lat": 0.0, "lng": 0.0, "max": mx, "min": mn, "n": 0,
                                  "genera": Counter(), "fm": Counter(), "cc": Counter()}
            s["lat"] += lat
            s["lng"] += lng
            s["n"] += 1
            genus = r.get("genus") or ""
            if genus:
                s["genera"][genus] += 1
            if r.get("formation"):
                s["fm"][r["formation"]] += 1
            if r.get("cc"):
                s["cc"][r["cc"]] += 1
        totals[g[0]] = n
        print(f"  {g[0]}: {n} occurrences", flush=True)
    print(f"{len(sites)} sites; dropped outside known spans: {dict(dropped)}")

    # strings (genus / formation names) are shared in one table
    strings: list[str] = []
    index: dict[str, int] = {}

    def sid(s: str) -> int:
        if s not in index:
            index[s] = len(strings)
            strings.append(s)
        return index[s]

    print("Assigning sites to plates")
    recs = []
    missing = Counter()
    for s in sites.values():
        lat, lng = s["lat"] / s["n"], s["lng"] / s["n"]
        part = partitioner.partition_point(pygplates.PointOnSphere(lat, lng))
        pid = part.get_feature().get_reconstruction_plate_id() if part else 0
        series = plate_series.get(pid)
        if series is None:
            missing[pid] += 1
            series = plate_series.get(0, 0)
        top = [sid(gname) for gname, _ in s["genera"].most_common(3)]
        fm = sid(s["fm"].most_common(1)[0][0]) if s["fm"] else -1
        cc = s["cc"].most_common(1)[0][0] if s["cc"] else ""
        recs.append((lat, lng, s["max"], s["min"], s["g"], s["n"], series, top, fm, cc))
    if missing:
        print(f"  {sum(missing.values())} sites on plates without rotations (kept fixed)")

    # sort oldest first so the browser can binary-search by time
    recs.sort(key=lambda r: -r[2])
    n = len(recs)
    pos = np.zeros((n, 2), dtype="<f4")
    age = np.zeros((n, 2), dtype="<f4")
    meta = np.zeros((n, 4), dtype="<u2")  # group, count, series, formation+1
    gen = np.full((n, 3), 0, dtype="<u4")  # genus string ids + 1 (0 = none)
    ccs = []
    for i, (lat, lng, mx, mn, g, cnt, series, top, fm, cc) in enumerate(recs):
        pos[i] = (lat, lng)
        age[i] = (mx, mn)
        meta[i] = (g, min(cnt, 65535), series, fm + 1)
        for j, t in enumerate(top):
            gen[i, j] = t + 1
        ccs.append(cc)

    blobs = {"pos": pos.tobytes(), "age": age.tobytes(), "meta": meta.tobytes(), "genus": gen.tobytes()}
    offsets, buf = {}, bytearray()
    for k, b in blobs.items():
        buf += b"\0" * ((-len(buf)) % 8)
        offsets[k] = [len(buf), len(b)]
        buf += b
    (OUT / "fossils.bin").write_bytes(bytes(buf))

    print("Diversity curve")
    q = urllib.parse.urlencode({"base_name": "Metazoa", "count": "genera", "time_reso": "stage"})
    div = json.loads(get(f"{API}occs/diversity.json?{q}"))["records"]
    curve = sorted(
        ({"max": float(r["eag"]), "min": float(r["lag"]), "genera": sum(int(r.get(k, 0)) for k in ("xft", "xbl", "xfl", "xbt"))} for r in div),
        key=lambda r: -r["max"],
    )

    (OUT / "fossils.json").write_text(json.dumps({
        "source": "The Paleobiology Database (paleobiodb.org), CC BY 4.0",
        "downloaded": time.strftime("%Y-%m-%d"),
        "groups": [{"id": g[0], "label": g[1], "pbdb": g[2], "color": g[3], "occurrences": totals[g[0]]} for g in GROUPS],
        "count": n,
        "blocks": offsets,
        "strings": strings,
        "countries": ccs,
        "diversity": curve,
    }, separators=(",", ":"), ensure_ascii=False))
    print(f"Wrote fossils.bin ({len(buf) / 1e6:.1f} MB) and fossils.json "
          f"({(OUT / 'fossils.json').stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
