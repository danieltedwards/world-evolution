"""
Build assets for the featured Places (src/places.json):

  * High-resolution present-day terrain tiles around each place from NOAA ETOPO1
    (1 arc-minute, ~1.8 km), via the CoastWatch ERDDAP subsetting service.
  * Photos: either a hand-picked Wikimedia Commons file ("file") or the lead image of a
    Wikipedia article ("wiki"), only if it is under a free licence. Author and licence
    are recorded for the in-app credits.

Output:
  public/data/tiles.json + tiles.bin   (uint8 tiles, same sqrt encoding as terrain, max 9000 m)
  public/places/<key>.jpg              (up to 1280 px wide)
  public/places/credits.json

ETOPO1: Amante, C. & Eakins, B.W. (2009), NOAA NGDC, doi:10.7289/V5C8276M
Run:  python pipeline/build_places.py
"""
from __future__ import annotations

import html
import io
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

import netCDF4
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PLACES = json.loads((ROOT / "src" / "places.json").read_text())
CACHE = ROOT / "pipeline" / ".cache" / "places"
DATA = ROOT / "public" / "data"
IMG = ROOT / "public" / "places"

TILE = 256
E_MAX = 9000.0
UA = "WorldEvolutionBuild/1.0 (educational globe; https://github.com/danieltedwards/world-evolution)"
ERDDAP = "https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180.nc?altitude%5B({}):({})%5D%5B({}):({})%5D"
FREE = re.compile(r"^(CC0|Public domain|PD|CC BY(-SA)? ?[0-9.]*|CC-BY(-SA)?-?[0-9.]*|GFDL)", re.I)


def get(url: str, tries: int = 6) -> bytes:
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=90) as r:
                return r.read()
        except Exception as e:  # rate limits and flaky networks: back off and retry
            if getattr(e, "code", None) == 404 or k == tries - 1:
                raise
            print(f"    retry ({e})")
            time.sleep(20 * (k + 1))
    raise RuntimeError("unreachable")


def encode(e: np.ndarray) -> np.ndarray:
    v = 128 + np.sign(e) * 127 * np.sqrt(np.minimum(np.abs(e), E_MAX) / E_MAX)
    return np.clip(np.round(v), 1, 255).astype(np.uint8)


def build_tiles() -> None:
    boxes, tiles = [], []
    for p in PLACES:
        d = p["tileDeg"] / 2
        lat0, lat1, lon0, lon1 = p["lat"] - d, p["lat"] + d, p["lon"] - d, p["lon"] + d
        f = CACHE / f"tile-{p['id']}.nc"
        if not f.exists():
            print(f"  terrain tile {p['id']}")
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_bytes(get(ERDDAP.format(lat0, lat1, lon0, lon1)))
        ds = netCDF4.Dataset(f)
        z = np.asarray(ds.variables["altitude"][:], dtype=np.float32)
        lat = np.asarray(ds.variables["latitude"][:])
        ds.close()
        if lat[0] < lat[-1]:
            z = z[::-1]  # north up
        im = Image.fromarray(z, mode="F").resize((TILE, TILE), Image.BICUBIC)
        tiles.append(encode(np.asarray(im)))
        boxes.append({"id": p["id"], "lat0": lat0, "lat1": lat1, "lon0": lon0, "lon1": lon1})
    (DATA / "tiles.bin").write_bytes(np.stack(tiles).tobytes())
    (DATA / "tiles.json").write_text(json.dumps({
        "size": TILE, "maxMeters": E_MAX, "tiles": boxes,
        "source": "NOAA ETOPO1 (Amante & Eakins 2009), doi:10.7289/V5C8276M",
    }, indent=1))
    print(f"  wrote {len(tiles)} tiles")


def strip_html(s: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", s or "")).strip()


def build_photos() -> None:
    IMG.mkdir(parents=True, exist_ok=True)
    credits_path = IMG / "credits.json"
    credits = json.loads(credits_path.read_text()) if credits_path.exists() else {}
    for p in PLACES:
        for ph in p["photos"]:
            key = ph["key"]
            done = key in credits and (IMG / f"{key}.jpg").exists()
            # re-fetch older 800 px downloads, and photos whose chosen file changed
            upgrade = "--upgrade" in sys.argv and credits.get(key, {}).get("width", 0) < 1000
            if done and not upgrade and (not ph.get("file") or credits[key]["file"] == ph["file"].removeprefix("File:")):
                continue
            if ph.get("file"):
                # a hand-picked Wikimedia Commons file
                fname = ph["file"].removeprefix("File:")
                print(f"  photo {key} <- {fname}")
            else:
                # the lead image of a Wikipedia article
                print(f"  photo {key} <- article {ph['wiki']}")
                try:
                    summ = json.loads(get("https://en.wikipedia.org/api/rest_v1/page/summary/" + ph["wiki"]))
                except Exception as e:
                    print(f"    could not read the article ({e}); skipped")
                    continue
                src = (summ.get("originalimage") or summ.get("thumbnail") or {}).get("source", "")
                m = re.search(r"/commons/(?:thumb/)?[0-9a-f]/[0-9a-f]{2}/([^/?]+)", src)
                if not m:
                    print("    no Commons lead image; skipped")
                    continue
                fname = urllib.parse.unquote(m.group(1))
            # en.wikipedia.org serves Commons file info too (shared file repository)
            q = ("https://en.wikipedia.org/w/api.php?action=query&format=json&prop=imageinfo"
                 "&iiprop=url|extmetadata&iiurlwidth=1280&titles=" + urllib.parse.quote("File:" + fname))
            pages = json.loads(get(q))["query"]["pages"]
            info = next(iter(pages.values())).get("imageinfo", [{}])[0]
            meta = info.get("extmetadata", {})
            lic = strip_html(meta.get("LicenseShortName", {}).get("value", ""))
            if not FREE.match(lic):
                print(f"    licence '{lic}' not free; skipped")
                continue
            # Try standard thumbnail sizes, largest first: a size Wikimedia hasn't rendered yet
            # is throttled hard, so fall back to smaller (usually cached) ones.
            img = None
            for w in (1280, 960, 500):
                url = re.sub(r"/\d+px-", f"/{w}px-", info["thumburl"])
                try:
                    img = Image.open(io.BytesIO(get(url, tries=2))).convert("RGB")
                    break
                except Exception as e:
                    print(f"    {w}px unavailable ({str(e)[:40]})")
            if img is None:
                print("    no thumbnail available right now; skipped")
                continue
            if img.width > 1280:
                img = img.resize((1280, round(img.height * 1280 / img.width)), Image.LANCZOS)
            img.save(IMG / f"{key}.jpg", quality=82, optimize=True, progressive=True)
            credits[key] = {
                "file": fname,
                "artist": strip_html(meta.get("Artist", {}).get("value", "")) or "Unknown",
                "license": lic,
                "licenseUrl": meta.get("LicenseUrl", {}).get("value", ""),
                "source": info.get("descriptionurl", ""),
                "width": img.width, "height": img.height,
            }
            credits_path.write_text(json.dumps(credits, indent=1, ensure_ascii=False))
            time.sleep(20)  # be gentle: Wikimedia rate-limits shared addresses hard
    credits_path.write_text(json.dumps(credits, indent=1, ensure_ascii=False))
    print(f"  {len(credits)} photos credited")


if __name__ == "__main__":
    print("Terrain tiles")
    build_tiles()
    if "--tiles-only" not in sys.argv:
        print("Photos")
        build_photos()
