"""
Resample the LR04 benthic d18O stack (Lisiecki & Raymo 2005) for the globe's ice caps.

d18O tracks global ice volume over the last 5.3 million years. The globe maps it to
the latitude where ice sheets / sea ice begin, so glacial cycles pulse on screen.

Source: https://lorraine-lisiecki.com/LR04stack.txt
Cite:   Lisiecki, L. E., and M. E. Raymo (2005), Paleoceanography 20, PA1003,
        doi:10.1029/2004PA001071
Run:    python pipeline/build_climate.py
"""
import json
import urllib.request
from pathlib import Path

URL = "https://lorraine-lisiecki.com/LR04stack.txt"
OUT = Path(__file__).resolve().parent.parent / "public" / "data" / "lr04.json"

text = urllib.request.urlopen(URL, timeout=60).read().decode("latin-1")
ka, d18o = [], []
for line in text.splitlines():
    parts = line.split()
    if len(parts) >= 2:
        try:
            t, d = float(parts[0]), float(parts[1])
        except ValueError:
            continue
        if ka and t <= ka[-1]:
            continue
        ka.append(t)
        d18o.append(d)
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps({
    "source": "LR04 benthic d18O stack, Lisiecki & Raymo (2005), doi:10.1029/2004PA001071",
    "ka": ka, "d18o": d18o,
}, separators=(",", ":")))
print(f"wrote {OUT} with {len(ka)} samples, 0..{ka[-1]} ka")
