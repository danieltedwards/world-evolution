# World Evolution

An interactive, time-based 3D globe of Earth's history. Scrub, zoom or play through
4.5 billion years: watch the continents drift from Nuna and Rodinia through Pangaea
to today, with ice ages, Snowball Earth and the molten Hadean along the way.

**Phase 1 (this release): the moving continents.**

## Features

- **3D globe** (three.js). Every coastline and piece of continental crust rides on its
  tectonic plate. Plate rotations are sampled every 1 million years and interpolated
  on the GPU, so motion is smooth at any time and any playback speed.
- **Zoomable timeline.** Scroll to zoom from all of Earth's history down to a decade.
  Drag to pan, click to jump, and double-click a period to zoom to it. A logarithmic
  overview strip shows where you are in the full 4.54 billion years.
- **Geologic time scale** bands (eon / era / period / epoch) in official ICS colours,
  plus clickable key events (mass extinctions, supercontinents, Snowball Earth…).
- **Playback** speed scales with the zoom level, so deep time and recent time both play
  at a watchable pace.
- **Ice** driven by the LR04 ice-volume record for the last 5.3 Myr (glacial cycles
  pulse on screen), plus the major ancient glaciations.
- **Follow continents** camera, city markers riding their plates ("where was London
  200 million years ago?"), an overlay of today's coastlines, and shareable URLs
  (`#t=<Ma>&v=<start>,<end>`).
- **Honest uncertainty.** Beyond the plate model (1.8 Ga) the globe shows a hatched
  "hypothetical" view, and the info panel always says what is data and what is a guess.

## Running locally

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/
```

The processed data is committed in `public/data/`, so you don't need Python to run the app.

## Rebuilding the data

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r pipeline/requirements.txt
python pipeline/build_plates.py    # plate model -> public/data/earth.{json,bin}
python pipeline/build_climate.py   # LR04 ice record -> public/data/lr04.json
python pipeline/build_terrain.py   # PaleoDEMs re-projected onto the plates -> public/data/terrain.{json,bin}
python pipeline/build_places.py    # place terrain tiles + Wikimedia photos -> public/data/tiles.*, public/places/
python pipeline/build_fossils.py   # PBDB fossil sites + diversity curve -> public/data/fossils.*
python pipeline/build_diorama_nyc.py  # Lower Manhattan diorama -> public/dioramas/nyc.json
```

`build_plates.py` downloads the model from the GPlates model repository, triangulates
every polygon on the sphere, removes internal terrane boundaries from the outlines, and
samples each plate's absolute rotation (as a quaternion) at 1 Myr steps from 0 to 1800 Ma.

## Deploying

`.github/workflows/pages.yml` builds and deploys to GitHub Pages on every push to `main`.
To turn it on, go to **Settings → Pages → Source: GitHub Actions**.

## Project layout

```
pipeline/          Python data pipeline (pygplates)
public/data/       processed data served to the browser
src/main.ts        app wiring, info panel, playback
src/globe.ts       three.js globe + GPU plate-rotation shaders
src/timeline.ts    zoomable geological timeline
src/geotime.ts     ICS time scale, supercontinents, formatting
src/events.ts      key events in Earth history
src/climate.ts     ice / vegetation / early-Earth look by time
src/periods.ts     write-ups for every eon, era and period
src/periodCard.ts  the period details card
src/places.json    featured places (coordinates, terrain tile size, photos)
src/places.ts      place stories and landmarks
src/placeCard.ts   the place panel
src/fossilLayer.ts fossil sites on the globe (GPU points, picking, counts)
src/fossilCard.ts  live fossil-site details (Paleobiology Database + Wikipedia)
src/detailTiles.ts streaming satellite imagery + elevation tiles
src/photos.ts      place photos (hosted or live from Wikimedia)
src/diorama.ts     tilt-shift miniature model of a place through time
src/dioramas.ts    diorama definitions (range, events, era edges)
```

## Data sources & credits

- **Plate reconstruction**: Cao, X., Collins, A.S., Pisarevsky, S., Flament, N., Li, S.,
  Hasterok, D., Müller, R.D. (2024). *Earth's tectonic and plate boundary evolution over
  1.8 billion years.* Geoscience Frontiers 15, 101922. Data:
  https://doi.org/10.5281/zenodo.11536686 (CC BY 4.0), distributed via EarthByte / GPlates.
- **Terrain & ancient coastlines**: Scotese, C.R. & Wright, N. (2018). *PALEOMAP Paleodigital
  Elevation Models (PaleoDEMS) for the Phanerozoic.* https://doi.org/10.5281/zenodo.5460860 (CC BY 4.0)
- **Place close-ups**: NOAA ETOPO1 1 arc-minute global relief (Amante & Eakins 2009),
  doi:10.7289/V5C8276M. Photos from Wikimedia Commons; author and licence are shown on each
  photo in the app and recorded in `public/places/credits.json`.
- **Fossils & diversity**: The Paleobiology Database, https://paleobiodb.org (CC BY 4.0).
- **New York diorama**: NYC Open Data (BUILDING 5zhs-2jue, BUILDING_HISTORIC ipkp-snf6,
  Borough Boundaries gthc-hcne). Early city, forest and landfill are illustrative estimates.
- **Today's satellite view**: Sentinel-2 cloudless by EOX (CC BY-NC-SA 4.0); elevation from AWS Terrain Tiles.
- **Ice volume**: Lisiecki, L. E. & Raymo, M. E. (2005). *A Pliocene–Pleistocene stack of
  57 globally distributed benthic δ18O records.* Paleoceanography 20, PA1003.
- **Geologic time scale**: International Commission on Stratigraphy, International
  Chronostratigraphic Chart v2023/09.

## Roadmap

1. ✅ **Moving continents** — plates, deep-time timeline, ice, early Earth
2. ✅ **Real geography** — ancient terrain, coastlines and seas (0–540 Ma), ice-age sea level
3. ✅ **Timeline cards & Places** — tap a period for details; six featured places with stories,
   sharp local terrain and landmarks that appear when they were built
4. ✅ **Life** — 44,000 fossil sites in 13 groups that ride their plates and appear while they lived;
   animal diversity curve on the timeline; fossil counts per period
5. **Ice ages & early humans** — sea level and land bridges, human migration out of Africa
6. **Civilisation** — borders, cities, population and landmarks (Wikidata) over the last 10,000 years
7. **Polish** — guided tours, clickable landmarks, more detail when zoomed in
