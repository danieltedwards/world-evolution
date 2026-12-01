import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Popover } from "./popup";

// "Landscape lens": when you're close to the ground, hovering over land (or a long-press on a
// phone) pops up a 3D block of the landscape under the pointer, cut out like a geology model:
// real elevation (AWS Terrain Tiles) with today's satellite imagery (Sentinel-2 cloudless) -
// or, for past times, natural colours with that era's sea level - and layered rock on the
// sides. It spins slowly; drag to turn it, tap Expand for a big view.

const ELEV = (z: number, x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const IMAGERY = (z: number, x: number, y: number) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/${z}/${y}/${x}.jpg`;

export interface LensRequest {
  lat: number;
  lon: number;
  sizeKm: number;
  natural: boolean; // past times: no satellite imagery (no modern cities)
  seaLevel: number; // metres, relative to today
  yearsAgo: string; // label
  near?: string; // nearby named place
}

const imgCache = new Map<string, Promise<HTMLImageElement>>();
function loadImg(url: string): Promise<HTMLImageElement> {
  let p = imgCache.get(url);
  if (!p) {
    p = new Promise((res, rej) => {
      const i = new Image();
      i.crossOrigin = "anonymous";
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    p.catch(() => imgCache.delete(url));
    imgCache.set(url, p);
  }
  return p;
}
const mercX = (lon: number) => (lon + 180) / 360;
const mercY = (lat: number) => {
  const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2;
};

/** Stitch the tiles at zoom z covering a lat/lon box into one canvas. */
async function mosaic(url: (z: number, x: number, y: number) => string, z: number, lat0: number, lat1: number, lon0: number, lon1: number) {
  const n = 2 ** z;
  const x0 = Math.floor(mercX(lon0) * n), x1 = Math.floor(mercX(lon1) * n);
  const y0 = Math.floor(mercY(lat1) * n), y1 = Math.floor(mercY(lat0) * n);
  const c = document.createElement("canvas");
  c.width = (x1 - x0 + 1) * 256;
  c.height = (y1 - y0 + 1) * 256;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  const jobs: Promise<void>[] = [];
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++)
      jobs.push(loadImg(url(z, ((x % n) + n) % n, y)).then((img) => g.drawImage(img, (x - x0) * 256, (y - y0) * 256)).catch(() => {}));
  await Promise.all(jobs);
  // pixel position of a lat/lon in this canvas
  const px = (lat: number, lon: number): [number, number] => [mercX(lon) * n * 256 - x0 * 256, mercY(lat) * n * 256 - y0 * 256];
  return { canvas: c, ctx: g, px };
}

function naturalColor(h: number, lat: number): THREE.Color {
  const a = Math.abs(lat);
  if (h < 0) return new THREE.Color().setRGB(0.12, 0.34, 0.5).lerp(new THREE.Color(0.24, 0.55, 0.64), Math.max(0, 1 + h / 80));
  const veg = a < 15 ? [0.17, 0.36, 0.15] : a < 30 ? [0.7, 0.6, 0.4] : a < 55 ? [0.3, 0.45, 0.22] : [0.5, 0.5, 0.44];
  const c = new THREE.Color().setRGB(veg[0], veg[1], veg[2]);
  c.lerp(new THREE.Color(0.48, 0.43, 0.38), Math.min(1, Math.max(0, (h - 1500) / 1500)) * 0.85);
  const snow = 4800 - Math.min(1, Math.max(0, (a - 25) / 45)) * 3900;
  c.lerp(new THREE.Color(0.95, 0.96, 0.98), Math.min(1, Math.max(0, (h - snow) / 600)));
  return c;
}

export class LandscapeLens {
  private pop: Popover;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1.4, 0.05, 2000);
  private controls: OrbitControls | null = null;
  private block: THREE.Group | null = null;
  private seq = 0;
  private req: LensRequest | null = null;
  private raf = 0;
  pinned = false; // stays open (clicked / expanded / long-pressed)
  big = false;
  onClosed: () => void = () => {};

  constructor() {
    this.pop = new Popover("landscape-pop", "cursor");
    this.pop.setColor("#7fe0c4");
    this.pop.onClosed = () => {
      cancelAnimationFrame(this.raf);
      this.pinned = false;
      this.setBig(false);
      this.onClosed();
    };
    this.pop.el.innerHTML = `
      <div class="lens-view"><div class="lens-loading">Raising the landscape…</div></div>
      <div class="lens-info">
        <div class="lens-text"><b class="lens-title"></b><span class="lens-sub"></span></div>
        <button data-act="big" class="lens-btn" title="Bigger view">⤢</button>
        <button data-act="close" class="lens-btn" aria-label="Close">✕</button>
      </div>`;
    this.pop.el.addEventListener("pointerdown", () => (this.pinned = true));
    this.pop.el.addEventListener("click", (ev) => {
      if (this.pop.justOpened) return;
      const act = (ev.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
      if (act === "close") this.close();
      if (act === "big") this.setBig(!this.big);
    });
    window.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && this.pop.isOpen) this.close();
    });
  }

  get isOpen() {
    return this.pop.isOpen;
  }

  get request() {
    return this.req;
  }

  /** Is the screen point over the lens box itself? */
  contains(x: number, y: number) {
    if (!this.pop.isOpen) return false;
    const r = this.pop.el.getBoundingClientRect();
    return x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8;
  }

  update(at: [number, number] | null) {
    if (at) this.anchor = at;
    this.pop.update(at);
  }

  close() {
    this.pop.close();
  }

  private setBig(on: boolean) {
    this.big = on;
    this.pop.el.classList.toggle("big", on);
    if (on) this.pinned = true;
    requestAnimationFrame(() => {
      this.resize();
      this.pop.relayout();
      // rebuild at the detail the new size needs
      if (this.req && this.anchor) void this.show(this.req, this.anchor);
    });
  }

  private initRenderer() {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMappingExposure = 1.3;
    this.pop.el.querySelector(".lens-view")!.appendChild(r.domElement);
    this.renderer = r;
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 1.2;
    this.controls.enablePan = false;
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(80);
    this.controls.addEventListener("start", () => {
      this.pinned = true;
      this.controls!.autoRotate = false;
    });
    this.scene.add(new THREE.HemisphereLight("#eef4ff", "#4a3c30", 1.6));
    const sun = new THREE.DirectionalLight("#fff3df", 2.2);
    sun.position.set(-3, 5, 2);
    this.scene.add(sun);
  }

  private resize() {
    if (!this.renderer) return;
    const v = this.pop.el.querySelector<HTMLElement>(".lens-view")!;
    const w = v.clientWidth, h = v.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Pop up the landscape at a lat/lon, growing out of the screen point `at`. */
  private anchor: [number, number] | null = null;

  async show(req: LensRequest, at: [number, number]) {
    const id = ++this.seq;
    this.anchor = at;
    this.req = req;
    if (!this.renderer) this.initRenderer();
    this.pop.el.querySelector(".lens-title")!.textContent = req.near ? `Near ${req.near}` : "Landscape";
    this.pop.el.querySelector(".lens-sub")!.textContent = `${Math.abs(req.lat).toFixed(2)}°${req.lat >= 0 ? "N" : "S"} ${Math.abs(req.lon).toFixed(2)}°${req.lon >= 0 ? "E" : "W"} · ${req.yearsAgo}`;
    this.pop.el.querySelector<HTMLElement>(".lens-loading")!.hidden = false;
    if (!this.pop.isOpen) this.pop.open(at);
    else this.pop.update(at);
    this.resize();
    try {
      const g = await this.build(req, this.big ? 180 : 110);
      if (id !== this.seq) return;
      if (this.block) {
        this.scene.remove(this.block);
        this.block.traverse((o) => {
          const m = o as THREE.Mesh;
          m.geometry?.dispose();
          (m.material as THREE.Material | undefined)?.dispose?.();
        });
      }
      this.block = g.group;
      this.scene.add(g.group);
      const k = req.sizeKm;
      this.controls!.target.set(0, g.midY, 0);
      this.camera.position.set(k * 0.9, g.midY + k * 0.75, k * 1.05);
      this.controls!.autoRotate = true;
      this.controls!.update();
      this.pop.el.querySelector(".lens-sub")!.textContent += ` · ${g.lo.toLocaleString()}–${g.hi.toLocaleString()} m${g.exag > 1.05 ? ` · relief ×${g.exag.toFixed(1)}` : ""}`;
      this.pop.el.querySelector<HTMLElement>(".lens-loading")!.hidden = true;
    } catch {
      if (id === this.seq) this.pop.el.querySelector(".lens-loading")!.textContent = "Couldn't load this landscape.";
    }
    cancelAnimationFrame(this.raf);
    const loop = () => {
      if (!this.pop.isOpen) return;
      this.controls!.update();
      this.renderer!.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private async build(req: LensRequest, N: number) {
    const { lat, lon, sizeKm } = req;
    const coslat = Math.cos((lat * Math.PI) / 180);
    const dLat = sizeKm / 2 / 110.574, dLon = sizeKm / 2 / (111.32 * coslat);
    const lat0 = lat - dLat, lat1 = lat + dLat, lon0 = lon - dLon, lon1 = lon + dLon;
    // elevation zoom: one tile pixel about the size of a grid cell
    const cellKm = sizeKm / N;
    const ze = Math.max(4, Math.min(14, Math.round(Math.log2((40075 * coslat) / (cellKm * 256)))));
    const zi = Math.max(4, Math.min(15, ze + (this.big ? 2 : 1)));
    const [em, im] = await Promise.all([
      mosaic(ELEV, ze, lat0, lat1, lon0, lon1),
      req.natural ? Promise.resolve(null) : mosaic(IMAGERY, zi, lat0, lat1, lon0, lon1),
    ]);
    const ed = em.ctx.getImageData(0, 0, em.canvas.width, em.canvas.height).data;
    const EW = em.canvas.width, EH = em.canvas.height;
    const elevAt = (la: number, lo: number) => {
      const [x, y] = em.px(la, lo);
      const xi = Math.min(EW - 2, Math.max(0, Math.floor(x))), yi = Math.min(EH - 2, Math.max(0, Math.floor(y)));
      const fx = x - xi, fy = y - yi;
      const v = (i: number, j: number) => {
        const o = (j * EW + i) * 4;
        return ed[o] * 256 + ed[o + 1] + ed[o + 2] / 256 - 32768;
      };
      return (v(xi, yi) * (1 - fx) + v(xi + 1, yi) * fx) * (1 - fy) + (v(xi, yi + 1) * (1 - fx) + v(xi + 1, yi + 1) * fx) * fy;
    };
    const sea = req.natural ? req.seaLevel : 0;
    const H = new Float32Array(N * N);
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const la = lat1 - (j / (N - 1)) * 2 * dLat, lo2 = lon0 + (i / (N - 1)) * 2 * dLon;
        const h = elevAt(la, lo2);
        H[j * N + i] = h;
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
    // exaggerate flat land so it still reads as 3D (up to 6x)
    const relief = Math.max(30, hi - Math.max(lo, sea - 50));
    const exag = Math.min(6, Math.max(1, (sizeKm * 1000 * 0.12) / relief));
    const base = Math.max(lo, sea - 60);
    const yOf = (h: number) => ((Math.max(h, sea) - base) / 1000) * exag + 0.02 * sizeKm;
    const depth = 0.16 * sizeKm; // the cut-away "rock" below

    // top surface
    const pos = new Float32Array(N * N * 3), uv = new Float32Array(N * N * 2), col = new Float32Array(N * N * 3);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const k = j * N + i;
        const x = (i / (N - 1) - 0.5) * sizeKm, z = (j / (N - 1) - 0.5) * sizeKm;
        pos.set([x, yOf(H[k]), z], k * 3);
        const la = lat1 - (j / (N - 1)) * 2 * dLat, lo2 = lon0 + (i / (N - 1)) * 2 * dLon;
        if (im) {
          const [px, py] = im.px(la, lo2);
          uv.set([px / im.canvas.width, 1 - py / im.canvas.height], k * 2);
        }
        const c = naturalColor(H[k] - sea, la);
        col.set([c.r, c.g, c.b], k * 3);
      }
    const idx: number[] = [];
    for (let j = 0; j < N - 1; j++)
      for (let i = 0; i < N - 1; i++) {
        const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    const top = new THREE.BufferGeometry();
    top.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    top.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    top.setAttribute("color", new THREE.BufferAttribute(col, 3));
    top.setIndex(idx);
    top.computeVertexNormals();
    let topMat: THREE.Material;
    if (im) {
      const tex = new THREE.CanvasTexture(im.canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      topMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 });
    } else {
      topMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    }
    const group = new THREE.Group();
    group.add(new THREE.Mesh(top, topMat));

    // sides: layered rock, like a cut-away model
    const sp: number[] = [], sc: number[] = [];
    const strata = [new THREE.Color("#8a6a4a"), new THREE.Color("#a5825c"), new THREE.Color("#6f5440"), new THREE.Color("#b49470"), new THREE.Color("#5f4838")];
    const layer = (y: number) => strata[Math.floor(((y + depth) / depth) * 7 + 50) % strata.length];
    const edge = (k0: number, k1: number) => {
      const a = new THREE.Vector3().fromArray(pos, k0 * 3), b = new THREE.Vector3().fromArray(pos, k1 * 3);
      const bands = 7;
      for (let s = 0; s < bands; s++) {
        // split each wall into bands from the surface down to the base
        const t0 = s / bands, t1 = (s + 1) / bands;
        const ya0 = a.y + (-depth - a.y) * t0, ya1 = a.y + (-depth - a.y) * t1;
        const yb0 = b.y + (-depth - b.y) * t0, yb1 = b.y + (-depth - b.y) * t1;
        const c = layer(-depth * t0).clone().multiplyScalar(0.85 + 0.15 * ((s * 37) % 3) / 2);
        sp.push(a.x, ya0, a.z, b.x, yb0, b.z, b.x, yb1, b.z, a.x, ya0, a.z, b.x, yb1, b.z, a.x, ya1, a.z);
        for (let q = 0; q < 6; q++) sc.push(c.r, c.g, c.b);
      }
    };
    for (let i = 0; i < N - 1; i++) {
      edge(i, i + 1); // north
      edge((N - 1) * N + i + 1, (N - 1) * N + i); // south
      edge((i + 1) * N, i * N); // west
      edge(i * N + N - 1, (i + 1) * N + N - 1); // east
    }
    const sides = new THREE.BufferGeometry();
    sides.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
    sides.setAttribute("color", new THREE.Float32BufferAttribute(sc, 3));
    sides.computeVertexNormals();
    group.add(new THREE.Mesh(sides, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide, flatShading: true })));
    const bottom = new THREE.Mesh(new THREE.PlaneGeometry(sizeKm, sizeKm).rotateX(Math.PI / 2).translate(0, -depth, 0), new THREE.MeshStandardMaterial({ color: "#3d2f25" }));
    group.add(bottom);
    // a soft shadow disc under the block
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(sizeKm * 0.85, 48).rotateX(-Math.PI / 2).translate(0, -depth - 0.01, 0),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 }),
    );
    group.add(shadow);
    let ymax = 0;
    for (let k = 0; k < N * N; k++) ymax = Math.max(ymax, pos[k * 3 + 1]);
    return { group, midY: (ymax - depth) / 2, lo: Math.round(lo), hi: Math.round(hi), exag };
  }
}
