// Loads the packed plate model produced by pipeline/build_plates.py.

export interface City {
  name: string;
  lat: number;
  lon: number;
  plateId: number;
  series: number;
  crustAge: number; // Ma — the ground under the city exists back to this time
}

export interface Manifest {
  model: string;
  citation: string;
  maxTime: number;
  timeStep: number;
  numTimes: number;
  numSeries: number;
  numFeatures: number;
  cities: City[];
  places?: { id: string; plateId: number; series: number; crustAge: number }[];
  blocks: Record<string, [number, number]>;
}

export interface EarthData {
  manifest: Manifest;
  rotations: Int16Array; // [series][time][xyzw], scaled by 32767
  features: Float32Array; // [feature][series, begin, end, kind]
  meshPos: Int16Array;
  meshFeature: Uint16Array;
  meshIndex: Uint32Array;
  linePos: Int16Array;
  lineFeature: Uint16Array;
  lineIndex: Uint32Array;
  lr04: { ka: number[]; d18o: number[] };
}

async function fetchWithProgress(url: string, onProgress: (f: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Failed to load ${url}: ${res.status}`);
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) onProgress(Math.min(1, got / total));
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out.buffer;
}

export async function loadEarth(onProgress: (f: number) => void): Promise<EarthData> {
  const base = import.meta.env.BASE_URL + "data/";
  const [manifest, lr04, buf] = await Promise.all([
    fetch(base + "earth.json").then((r) => r.json() as Promise<Manifest>),
    fetch(base + "lr04.json").then((r) => r.json()),
    // the file name can be overridden at build time for hosts that only serve known extensions
    fetchWithProgress(base + (import.meta.env.VITE_EARTH_BIN || "earth.bin"), onProgress),
  ]);
  const b = manifest.blocks;
  const view = <T>(C: { new (b: ArrayBuffer, o: number, n: number): T; BYTES_PER_ELEMENT: number }, k: string) =>
    new C(buf, b[k][0], b[k][1] / C.BYTES_PER_ELEMENT);
  return {
    manifest,
    rotations: view(Int16Array, "rotations"),
    features: view(Float32Array, "features"),
    meshPos: view(Int16Array, "meshPos"),
    meshFeature: view(Uint16Array, "meshFeature"),
    meshIndex: view(Uint32Array, "meshIndex"),
    linePos: view(Int16Array, "linePos"),
    lineFeature: view(Uint16Array, "lineFeature"),
    lineIndex: view(Uint32Array, "lineIndex"),
    lr04,
  };
}

/**
 * Absolute rotation of every plate at time t (Ma), written into `out` as xyzw quaternions.
 * Samples are 1 Myr apart; between them we normalised-lerp (equivalent to slerp at these angles).
 * Beyond the model's oldest time the rotation is held at the oldest configuration.
 */
export function sampleRotations(d: EarthData, t: number, out: Float32Array): void {
  const { numTimes, numSeries, timeStep } = d.manifest;
  const f = Math.min(Math.max(t, 0), (numTimes - 1) * timeStep) / timeStep;
  const i0 = Math.floor(f);
  const i1 = Math.min(i0 + 1, numTimes - 1);
  const a = f - i0;
  const r = d.rotations;
  for (let s = 0; s < numSeries; s++) {
    const o0 = (s * numTimes + i0) * 4;
    const o1 = (s * numTimes + i1) * 4;
    const x = r[o0] * (1 - a) + r[o1] * a;
    const y = r[o0 + 1] * (1 - a) + r[o1 + 1] * a;
    const z = r[o0 + 2] * (1 - a) + r[o1 + 2] * a;
    const w = r[o0 + 3] * (1 - a) + r[o1 + 3] * a;
    const n = Math.hypot(x, y, z, w) || 1;
    out[s * 4] = x / n;
    out[s * 4 + 1] = y / n;
    out[s * 4 + 2] = z / n;
    out[s * 4 + 3] = w / n;
  }
}

/** Rotate unit vector v by quaternion q (xyzw). */
export function rotate(q: ArrayLike<number>, o: number, v: [number, number, number]): [number, number, number] {
  const qx = q[o], qy = q[o + 1], qz = q[o + 2], qw = q[o + 3];
  const [x, y, z] = v;
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  return [
    x + qw * tx + (qy * tz - qz * ty),
    y + qw * ty + (qz * tx - qx * tz),
    z + qw * tz + (qx * ty - qy * tx),
  ];
}

export function latLonToXyz(lat: number, lon: number): [number, number, number] {
  const la = (lat * Math.PI) / 180, lo = (lon * Math.PI) / 180;
  return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
}

export interface Terrain {
  ages: number[];
  pw: number;
  ph: number;
  dw: number;
  dh: number;
  paleo: Uint8Array<ArrayBuffer>; // ages.length layers of pw x ph
  present: Uint8Array<ArrayBuffer>; // dw x dh
}

/** Plate-fixed terrain from pipeline/build_terrain.py (gzip-compressed). */
export async function loadTerrain(): Promise<Terrain> {
  const base = import.meta.env.BASE_URL + "data/";
  const meta = await fetch(base + "terrain.json").then((r) => r.json());
  const res = await fetch(base + (import.meta.env.VITE_TERRAIN_BIN || "terrain.bin"));
  if (!res.ok || !res.body) throw new Error(`terrain: ${res.status}`);
  let bytes: Uint8Array<ArrayBuffer> = new Uint8Array(await res.arrayBuffer());
  // the file is gzip; some servers decode it for us, so check the gzip magic number
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const { width: pw, height: ph } = meta.paleo;
  const { width: dw, height: dh } = meta.present;
  const n = meta.ages.length * pw * ph;
  return {
    ages: meta.ages, pw, ph, dw, dh,
    paleo: bytes.subarray(0, n),
    present: bytes.subarray(n, n + dw * dh),
  };
}

export interface Tiles {
  size: number;
  boxes: { id: string; lat0: number; lon0: number; lat1: number; lon1: number }[];
  data: Uint8Array<ArrayBuffer>;
}

/** High-resolution present-day terrain tiles around featured places. */
export async function loadTiles(): Promise<Tiles> {
  const base = import.meta.env.BASE_URL + "data/";
  const meta = await fetch(base + "tiles.json").then((r) => r.json());
  const res = await fetch(base + (import.meta.env.VITE_TILES_BIN || "tiles.bin"));
  const buf: ArrayBuffer = await res.arrayBuffer();
  const data = new Uint8Array(buf);
  return { size: meta.size, boxes: meta.tiles, data };
}

export interface FossilGroup {
  id: string;
  label: string;
  pbdb: string;
  color: string;
  occurrences: number;
}

export interface Fossils {
  groups: FossilGroup[];
  count: number;
  pos: Float32Array; // [lat, lng] per site (present day)
  age: Float32Array; // [max_ma, min_ma] per site
  meta: Uint16Array; // [group, occurrences, plate series, formation string id + 1]
  genus: Uint32Array; // up to 3 genus string ids + 1 per site (0 = none)
  strings: string[];
  countries: string[];
  diversity: { max: number; min: number; genera: number }[];
}

/** Fossil sites from pipeline/build_fossils.py (Paleobiology Database). */
export async function loadFossils(): Promise<Fossils> {
  const base = import.meta.env.BASE_URL + "data/";
  const meta = await fetch(base + "fossils.json").then((r) => r.json());
  const res = await fetch(base + (import.meta.env.VITE_FOSSILS_BIN || "fossils.bin"));
  const buf: ArrayBuffer = await res.arrayBuffer();
  const b = meta.blocks as Record<string, [number, number]>;
  return {
    groups: meta.groups,
    count: meta.count,
    pos: new Float32Array(buf, b.pos[0], b.pos[1] / 4),
    age: new Float32Array(buf, b.age[0], b.age[1] / 4),
    meta: new Uint16Array(buf, b.meta[0], b.meta[1] / 2),
    genus: new Uint32Array(buf, b.genus[0], b.genus[1] / 4),
    strings: meta.strings,
    countries: meta.countries,
    diversity: meta.diversity,
  };
}
