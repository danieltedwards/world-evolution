import * as THREE from "three";

// Streaming detail for today's Earth: Web-Mercator tiles of satellite imagery
// (Sentinel-2 cloudless by EOX) and elevation (AWS Terrain Tiles, "terrarium" encoding),
// picked by a quadtree so the area in view is always at the detail the zoom needs.
// Elevation is decoded on the CPU into half-float textures, which displace the tile
// meshes (3D relief) and shade them.

const IMAGERY = (z: number, x: number, y: number) =>
  `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/${z}/${y}/${x}.jpg`;
const ELEVATION = (z: number, x: number, y: number) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

const MAX_Z_IMAGERY = 15;
const MAX_Z_ELEV = 13; // deeper tiles reuse their ancestor's elevation (sub-region)
const SEG = 32; // mesh grid per tile
const BASE_R = 1.0035; // just above the continents
const EARTH_M = 6.371e6;
const MAX_LOADS = 12;
const MAX_TILES = 260;
const SPLIT_PX = 360; // split a tile when it covers more than this many screen pixels

const VERT = /* glsl */ `
uniform sampler2D uElev;
uniform vec4 uElevRect; // sub-rectangle of the elevation texture this tile uses
uniform float uExag;
out vec2 vUv;
out vec3 vN;
out float vH;
void main(){
  vUv = uv;
  vec2 euv = uElevRect.xy + uv * uElevRect.zw;
  float h = texture(uElev, euv).r;
  vH = h;
  vec3 n = normalize(position);
  vN = n;
  vec3 p = n * (${BASE_R.toFixed(4)} + max(h, 0.0) * uExag / ${EARTH_M.toFixed(1)});
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMap;
uniform sampler2D uElev;
uniform vec4 uElevRect;
uniform vec2 uTexel; // elevation texel size in this tile's uv
uniform float uMetersPerUv;
uniform vec3 uSun;
uniform float uOpacity;
uniform float uImagery; // 1 = today's satellite colours, 0 = natural colours for the past
uniform float uSeaLevel; // metres relative to today
uniform float uIceN, uIceS; // latitude where ice sheets begin
in vec2 vUv;
in vec3 vN;
in float vH;
out vec4 outColor;
void main(){
  vec3 sat = texture(uMap, vUv).rgb;
  // natural landscape (no cities or farms) for the past: climate by latitude, rock and snow
  // with height, that era's sea level (exposed shelves) and ice
  vec3 n0 = normalize(vN);
  float lat = degrees(asin(clamp(n0.y, -1.0, 1.0)));
  float a = abs(lat);
  float hh = vH - uSeaLevel;
  vec3 veg = mix(vec3(0.17, 0.36, 0.15), vec3(0.74, 0.62, 0.41), smoothstep(12.0, 22.0, a));
  veg = mix(veg, vec3(0.30, 0.45, 0.22), smoothstep(30.0, 40.0, a));
  veg = mix(veg, vec3(0.27, 0.36, 0.26), smoothstep(50.0, 58.0, a));
  veg = mix(veg, vec3(0.55, 0.54, 0.47), smoothstep(63.0, 70.0, a));
  vec3 land = veg;
  land = mix(land, vec3(0.47, 0.42, 0.37), smoothstep(1500.0, 3000.0, hh) * 0.85);
  float snowLine = mix(4800.0, 900.0, smoothstep(25.0, 70.0, a));
  land = mix(land, vec3(0.94, 0.95, 0.97), smoothstep(snowLine, snowLine + 600.0, hh));
  float iceLim = lat >= 0.0 ? uIceN : uIceS;
  land = mix(land, vec3(0.94, 0.96, 1.0), smoothstep(iceLim - 0.8, iceLim + 0.8, a));
  float depth = -hh;
  vec3 water = mix(vec3(0.22, 0.58, 0.68), vec3(0.09, 0.33, 0.52), smoothstep(0.0, 200.0, depth));
  water = mix(water, vec3(0.03, 0.15, 0.32), smoothstep(200.0, 3000.0, depth));
  float shore = max(fwidth(hh), 1.0);
  vec3 natural = mix(water, land, smoothstep(-shore, shore, hh));
  vec3 c = mix(natural, sat, uImagery);
  // hillshade from the elevation gradient (light from the north-west)
  vec2 euv = uElevRect.xy + vUv * uElevRect.zw;
  vec2 d = uTexel * uElevRect.zw;
  float ex = texture(uElev, euv + vec2(d.x, 0.0)).r - texture(uElev, euv - vec2(d.x, 0.0)).r;
  float ey = texture(uElev, euv - vec2(0.0, d.y)).r - texture(uElev, euv + vec2(0.0, d.y)).r;
  vec2 step = max(d * uMetersPerUv * 2.0, vec2(1.0));
  vec3 nrm = normalize(vec3(-ex / step.x, -ey / step.y, 1.0 / 1.8));
  vec3 L = normalize(vec3(-1.0, 1.0, 1.2));
  float shade = clamp(dot(nrm, L) / L.z, 0.45, 1.5);
  if (hh > 0.0) c *= mix(1.0, shade, 0.85);
  float diff = max(dot(normalize(vN), uSun), 0.0);
  c *= 0.45 + 0.75 * diff;
  outColor = vec4(c, uOpacity);
}
`;

interface Tile {
  key: string;
  z: number;
  x: number;
  y: number;
  center: THREE.Vector3; // world (three) coordinates
  radius: number; // bounding radius
  map: THREE.Texture | null;
  elev: THREE.DataTexture | null;
  heights?: Float32Array; // decoded metres (for the camera's ground lookup)
  hsize?: number;
  mapState: 0 | 1 | 2 | 3; // none, loading, ready, failed
  elevState: 0 | 1 | 2 | 3;
  mesh: THREE.Mesh | null;
  used: number;
}

const tile2lon = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const tile2lat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
// geocentric (x: 0°E, y: 90°E, z: north) -> three.js (x, z, -y)
const toThree = (lat: number, lon: number) => {
  const la = (lat * Math.PI) / 180, lo = (lon * Math.PI) / 180;
  return new THREE.Vector3(Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo));
};

export class DetailTiles {
  readonly group = new THREE.Group();
  private tiles = new Map<string, Tile>();
  private loading = 0;
  private queue: { t: Tile; kind: "map" | "elev"; run: () => void }[] = [];
  private frame = 0;
  private flat: THREE.DataTexture; // zero elevation, for tiles without elevation yet
  private materials = new Set<THREE.ShaderMaterial>();
  opacity = 0;
  imagery = 1;
  seaLevel = 0;
  iceN = 90;
  iceS = 90;
  exaggeration = 1.6;

  constructor(private sun: THREE.Vector3) {
    this.flat = new THREE.DataTexture(new Uint16Array([0]), 1, 1, THREE.RedFormat, THREE.HalfFloatType);
    this.flat.needsUpdate = true;
    // (no group render order: three.js would sort the whole group after the fossils otherwise)
  }

  private get(z: number, x: number, y: number): Tile {
    const key = `${z}/${x}/${y}`;
    let t = this.tiles.get(key);
    if (!t) {
      const lat0 = tile2lat(y, z), lat1 = tile2lat(y + 1, z);
      const lon0 = tile2lon(x, z), lon1 = tile2lon(x + 1, z);
      const center = toThree((lat0 + lat1) / 2, (lon0 + lon1) / 2);
      const corner = toThree(lat0, lon0);
      t = {
        key, z, x, y, center, radius: center.distanceTo(corner) + 0.002,
        map: null, elev: null, mapState: 0, elevState: 0, mesh: null, used: 0,
      };
      this.tiles.set(key, t);
    }
    t.used = this.frame;
    return t;
  }

  // Loads run newest-needed first; requests for tiles that are no longer in view are dropped.
  private enqueue(t: Tile, kind: "map" | "elev", job: (done: () => void) => void) {
    const run = () => {
      this.loading++;
      job(() => {
        this.loading--;
        this.pump();
      });
    };
    this.queue.push({ t, kind, run });
    this.pump();
  }

  private pump() {
    while (this.loading < MAX_LOADS && this.queue.length) {
      // newest need first; within that, coarser tiles first (they cover more of the view)
      this.queue.sort((a, b) => a.t.used - b.t.used || b.t.z - a.t.z);
      const j = this.queue.pop()!;
      if (this.frame - j.t.used > 20) {
        // no longer needed: forget the request so it can be made again later
        if (j.kind === "map") j.t.mapState = 0;
        else j.t.elevState = 0;
        continue;
      }
      j.run();
    }
  }

  private loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((res, rej) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = url;
    });
  }

  private request(t: Tile) {
    if (t.mapState === 0) {
      t.mapState = 1;
      this.enqueue(t, "map", (done) =>
        this.loadImage(IMAGERY(t.z, t.x, t.y))
          .then((img) => {
            const tex = new THREE.Texture(img);
            tex.colorSpace = THREE.NoColorSpace; // pass colours straight through (like the rest of the globe)
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.anisotropy = 4;
            tex.needsUpdate = true;
            t.map = tex;
            t.mapState = 2;
          })
          .catch(() => (t.mapState = 3))
          .finally(done),
      );
    }
    if (t.z <= MAX_Z_ELEV && t.elevState === 0) {
      t.elevState = 1;
      this.enqueue(t, "elev", (done) =>
        this.loadImage(ELEVATION(t.z, t.x, t.y))
          .then((img) => {
            // terrarium: metres = R*256 + G + B/256 - 32768 (decoded here so filtering stays exact)
            const c = document.createElement("canvas");
            c.width = img.width;
            c.height = img.height;
            const g = c.getContext("2d", { willReadFrequently: true })!;
            g.drawImage(img, 0, 0);
            const px = g.getImageData(0, 0, c.width, c.height).data;
            const out = new Uint16Array(c.width * c.height);
            const hs = new Float32Array(c.width * c.height);
            for (let i = 0; i < out.length; i++) {
              const m = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
              out[i] = THREE.DataUtils.toHalfFloat(m);
              hs[i] = m;
            }
            t.heights = hs;
            t.hsize = c.width;
            const tex = new THREE.DataTexture(out, c.width, c.height, THREE.RedFormat, THREE.HalfFloatType);
            tex.flipY = true;
            tex.minFilter = tex.magFilter = THREE.LinearFilter;
            tex.needsUpdate = true;
            t.elev = tex;
            t.elevState = 2;
          })
          .catch(() => (t.elevState = 3))
          .finally(done),
      );
    }
  }

  /** The nearest tile (this one or an ancestor) with elevation, and the sub-rectangle to use. */
  private elevFor(t: Tile): { tex: THREE.DataTexture; rect: THREE.Vector4; size: number } {
    let a = t;
    let ox = 0, oy = 0, s = 1;
    while (a.z > 0 && !(a.elevState === 2 && a.elev)) {
      const px = a.x & 1, py = a.y & 1;
      ox = (ox + px) / 2;
      oy = (oy + py) / 2;
      s /= 2;
      a = this.get(a.z - 1, a.x >> 1, a.y >> 1);
      if (a.z <= MAX_Z_ELEV) this.request(a);
    }
    if (a.elevState === 2 && a.elev) {
      // texture rows are flipped (flipY), so measure the offset from the bottom
      return { tex: a.elev, rect: new THREE.Vector4(ox, 1 - oy - s, s, s), size: a.elev.image.width };
    }
    return { tex: this.flat, rect: new THREE.Vector4(0, 0, 1, 1), size: 1 };
  }

  private buildMesh(t: Tile) {
    const pos = new Float32Array((SEG + 1) * (SEG + 1) * 3);
    const uv = new Float32Array((SEG + 1) * (SEG + 1) * 2);
    const n = 2 ** t.z;
    let k = 0;
    for (let j = 0; j <= SEG; j++) {
      const fy = t.y + j / SEG;
      const lat = tile2lat(fy, t.z);
      for (let i = 0; i <= SEG; i++) {
        const lon = tile2lon(t.x + i / SEG, t.z);
        const v = toThree(lat, lon);
        pos.set([v.x, v.y, v.z], k * 3);
        uv.set([i / SEG, 1 - j / SEG], k * 2);
        k++;
      }
    }
    const idx: number[] = [];
    for (let j = 0; j < SEG; j++)
      for (let i = 0; i < SEG; i++) {
        const a = j * (SEG + 1) + i, b = a + 1, c = a + SEG + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.boundingSphere = new THREE.Sphere(t.center.clone(), t.radius + 0.01);
    const latMid = tile2lat(t.y + 0.5, t.z);
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      uniforms: {
        uMap: { value: t.map },
        uElev: { value: this.flat },
        uElevRect: { value: new THREE.Vector4(0, 0, 1, 1) },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uMetersPerUv: { value: ((2 * Math.PI * EARTH_M) / n) * Math.cos((latMid * Math.PI) / 180) },
        uExag: { value: this.exaggeration },
        uSun: { value: this.sun },
        uOpacity: { value: 1 },
        uImagery: { value: 1 },
        uSeaLevel: { value: 0 },
        uIceN: { value: 90 },
        uIceS: { value: 90 },
      },
    });
    // finer tiles draw in front of the coarser tile underneath them
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -t.z * 0.5;
    mat.polygonOffsetUnits = -t.z * 4;
    this.materials.add(mat);
    t.mesh = new THREE.Mesh(geo, mat);
    t.mesh.renderOrder = 1;
    t.mesh.frustumCulled = true;
  }

  private ready(t: Tile) {
    return t.mapState === 2;
  }

  /** Ground elevation (metres) under a world-space direction from loaded tiles, or null. */
  heightAt(dir: THREE.Vector3): number | null {
    const lat = (Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180) / Math.PI;
    const lon = (Math.atan2(-dir.z, dir.x) * 180) / Math.PI;
    const latR = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
    for (let z = MAX_Z_ELEV; z >= 1; z--) {
      const n = 2 ** z;
      const fx = ((lon + 180) / 360) * n;
      const fy = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
      const t = this.tiles.get(`${z}/${Math.floor(fx)}/${Math.floor(fy)}`);
      if (!t?.heights || !t.hsize) continue;
      const sz = t.hsize;
      return t.heights[Math.min(sz - 1, Math.floor((fy % 1) * sz)) * sz + Math.min(sz - 1, Math.floor((fx % 1) * sz))];
    }
    return null;
  }

  /** Radius of the drawn ground (globe units) under a world-space direction, if detail is showing. */
  groundRadius(dir: THREE.Vector3): number {
    if (!this.group.visible) return 0;
    const lat = (Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180) / Math.PI;
    const lon = (Math.atan2(-dir.z, dir.x) * 180) / Math.PI;
    const latR = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
    for (let z = MAX_Z_ELEV; z >= 1; z--) {
      const n = 2 ** z;
      const fx = ((lon + 180) / 360) * n;
      const fy = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
      const t = this.tiles.get(`${z}/${Math.floor(fx)}/${Math.floor(fy)}`);
      if (!t?.heights || !t.hsize) continue;
      const sz = t.hsize;
      // the highest point nearby, so the camera never dips into a slope
      const cx = Math.floor((fx % 1) * sz), cy = Math.floor((fy % 1) * sz);
      let h = -1e9;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const xx = Math.min(sz - 1, Math.max(0, cx + dx)), yy = Math.min(sz - 1, Math.max(0, cy + dy));
          h = Math.max(h, t.heights[yy * sz + xx]);
        }
      return BASE_R + (Math.max(h, 0) * this.exaggeration) / EARTH_M;
    }
    return BASE_R + (9000 * this.exaggeration) / EARTH_M; // unknown: assume a high mountain
  }

  /** Choose and show tiles for this camera; call once per frame. */
  update(camera: THREE.PerspectiveCamera, viewportH: number) {
    this.frame++;
    this.group.visible = this.opacity > 0.01;
    if (!this.group.visible) return;

    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const cam = camera.position;
    const pxPerRad = viewportH / (2 * Math.tan(((camera.fov / 2) * Math.PI) / 180));
    const show: Tile[] = [];

    const visible = (t: Tile) => {
      if (!frustum.intersectsSphere(new THREE.Sphere(t.center, t.radius))) return false;
      // on the camera's side of the globe (with slack for big tiles)
      return t.center.dot(cam) > 1 - t.radius * 2.2 * cam.length();
    };
    const prefetch = (t: Tile, depth: number) => {
      if (depth <= 0 || t.z >= MAX_Z_IMAGERY) return;
      const dist = Math.max(1e-4, cam.distanceTo(t.center) - t.radius * 0.5);
      if (((t.radius * 2) / dist) * pxPerRad <= SPLIT_PX) return;
      for (let q = 0; q < 4; q++) {
        const c = this.get(t.z + 1, t.x * 2 + (q & 1), t.y * 2 + (q >> 1));
        if (!visible(c)) continue;
        this.request(c);
        prefetch(c, depth - 1);
      }
    };
    const walk = (t: Tile) => {
      if (!visible(t)) return;
      this.request(t);
      const dist = Math.max(1e-4, cam.distanceTo(t.center) - t.radius * 0.5);
      const screen = ((t.radius * 2) / dist) * pxPerRad;
      const wantSplit = t.z < MAX_Z_IMAGERY && screen > SPLIT_PX;
      if (wantSplit) {
        const kids = [0, 1, 2, 3].map((q) => this.get(t.z + 1, t.x * 2 + (q & 1), t.y * 2 + (q >> 1))).filter(visible);
        let complete = true;
        for (const c of kids) {
          if (this.ready(c)) walk(c);
          else {
            this.request(c);
            prefetch(c, 2); // ask for the finer levels too, so detail arrives in one go
            if (c.mapState !== 3) complete = false;
          }
        }
        // until every child is in, this tile stays underneath (children draw on top)
        if (!complete && this.ready(t)) show.push(t);
        if (kids.length === 0 && this.ready(t)) show.push(t);
        return;
      }
      if (this.ready(t)) show.push(t);
    };
    for (let x = 0; x < 2; x++) for (let y = 0; y < 2; y++) walk(this.get(1, x, y));

    // update the scene graph
    const keep = new Set(show.map((t) => t.key));
    for (const child of [...this.group.children]) if (!keep.has(child.name)) this.group.remove(child);
    for (const t of show) {
      if (!t.mesh) this.buildMesh(t);
      const m = t.mesh!;
      m.name = t.key;
      const mat = m.material as THREE.ShaderMaterial;
      mat.uniforms.uMap.value = t.map;
      const e = this.elevFor(t);
      mat.uniforms.uElev.value = e.tex;
      (mat.uniforms.uElevRect.value as THREE.Vector4).copy(e.rect);
      (mat.uniforms.uTexel.value as THREE.Vector2).set(1 / (e.size * e.rect.z), 1 / (e.size * e.rect.w));
      mat.uniforms.uOpacity.value = this.opacity;
      mat.uniforms.uImagery.value = this.imagery;
      mat.uniforms.uSeaLevel.value = this.seaLevel;
      mat.uniforms.uIceN.value = this.iceN;
      mat.uniforms.uIceS.value = this.iceS;
      mat.uniforms.uExag.value = this.exaggeration;
      mat.depthWrite = this.opacity > 0.98;
      m.renderOrder = 1 + t.z; // coarse first, fine last
      if (!m.parent) this.group.add(m);
    }

    // forget tiles that haven't been needed for a while
    if (this.tiles.size > MAX_TILES) {
      const old = [...this.tiles.values()].filter((t) => t.z > 2 && this.frame - t.used > 120).sort((a, b) => a.used - b.used);
      for (const t of old.slice(0, this.tiles.size - MAX_TILES)) {
        if (t.mapState === 1 || t.elevState === 1) continue;
        t.map?.dispose();
        t.elev?.dispose();
        if (t.mesh) {
          t.mesh.geometry.dispose();
          this.materials.delete(t.mesh.material as THREE.ShaderMaterial);
          (t.mesh.material as THREE.Material).dispose();
          this.group.remove(t.mesh);
        }
        this.tiles.delete(t.key);
      }
    }
  }
}
