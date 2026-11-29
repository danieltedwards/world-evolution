import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

// A tilt-shift "miniature model" of one place through time. Buildings rise in the year they
// were built and sink when demolished (pitched roofs for small old houses); streets appear as
// each district is built up; forest gives way to farms and then the city; the shoreline grows
// with landfill; ships of each era move on the rivers. Real data and estimates are styled
// differently. Each diorama has its own year range, slider stretch, population and eras.

export interface DioramaEvent {
  year: number;
  title: string;
  text: string;
}

export interface DioramaDef {
  id: string;
  title: string;
  base: string; // folder with meta.json, buildings.bin, trees.bin, ground.png
  events: DioramaEvent[];
  population?: [number, number][]; // [year, people]
  eras?: [number, string][]; // [from year, name]
  lanes?: [number, number][][]; // ship lanes as [lat, lon] waypoints
  scale?: [number, number][]; // slider stretch: [fraction, year]
  view?: { target: [number, number, number]; camera: [number, number, number] };
  /** the island's axis for the follow camera: [x (m) at northing n0, n0, dx per metre north] */
  axis?: [number, number, number];
}

interface Meta {
  title: string;
  origin: { lat: number; lon: number };
  range: [number, number];
  unit: number;
  ground: { w: number; h: number; res: number; xmin: number; ymax: number };
  urban: [number, number][];
  park?: { built: [number, number] };
  landmarks: { name: string; x: number; y: number; h: number; from: number; to: number }[];
  sources: string[];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// ------------------------------------------------------------------ shaders
const BUILDING_HEAD = /* glsl */ `
uniform float uYear;
attribute vec4 aB;     // born, gone, height (m), base (m)
attribute vec2 aK;     // kind, seed
varying vec3 vColor;
varying float vH;
varying float vKind;
float hash(float n){ return fract(sin(n) * 43758.5453); }
vec3 hsl(float h, float s, float l){
  vec3 rgb = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return l + s * (rgb - 0.5) * (1.0 - abs(2.0 * l - 1.0));
}
vec3 eraColor(float born, float h, float kind, float seed){
  if (kind > 2.5) return vec3(0.55, 0.52, 0.50);                                  // bridges: stone and steel
  if (kind > 1.5) return vec3(0.95, 0.76, 0.31);                                  // lost landmarks: gold
  if (kind > 0.5) return hsl(0.03 + seed * 0.04, 0.38, 0.52 + seed * 0.12);       // early city: brick and timber
  if (born >= 1960.0 && h > 40.0) return hsl(0.57 + seed * 0.03, 0.16 + seed * 0.12, 0.52 + seed * 0.14); // glass and steel
  if (born >= 1880.0 && h > 25.0) return hsl(0.09, 0.22 + seed * 0.08, 0.68 + seed * 0.1);                // limestone towers
  if (born < 1900.0) return hsl(0.02 + seed * 0.04, 0.42, 0.42 + seed * 0.12);   // brownstone and brick
  return hsl(0.08, 0.1, 0.6 + seed * 0.14);                                       // concrete
}
float grow(){
  float rise = aK.x > 0.5 && aK.x < 1.5 ? 3.0 : (aB.z > 150.0 ? 4.0 : 2.0);       // years to rise
  float up = clamp((uYear - aB.x) / rise, 0.0, 1.0);
  float down = clamp((aB.y - uYear) / 1.0, 0.0, 1.0);
  return up * down;
}
`;

const POST_VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const POST_FRAG = /* glsl */ `
uniform sampler2D uTex;
uniform vec2 uDir;
uniform vec2 uRes;
uniform float uFocus;
uniform float uBand;
uniform float uFinal;
varying vec2 vUv;
void main(){
  float d = max(0.0, abs(vUv.y - uFocus) - uBand);
  float r = clamp(d * 7.0, 0.0, 1.0) * 4.5;
  vec4 c = texture2D(uTex, vUv) * 0.2270270;
  vec2 o = uDir / uRes * r;
  c += texture2D(uTex, vUv + o * 1.3846153) * 0.3162162;
  c += texture2D(uTex, vUv - o * 1.3846153) * 0.3162162;
  c += texture2D(uTex, vUv + o * 3.2307692) * 0.0702702;
  c += texture2D(uTex, vUv - o * 3.2307692) * 0.0702702;
  if (uFinal > 0.5) {
    float g = dot(c.rgb, vec3(0.299, 0.587, 0.114));
    c.rgb = mix(vec3(g), c.rgb, 1.22);
    c.rgb = (c.rgb - 0.5) * 1.05 + 0.5;
    vec2 q = vUv - 0.5;
    c.rgb *= 1.0 - dot(q, q) * 0.5;
  }
  gl_FragColor = vec4(c.rgb, 1.0);
}
`;

export class Diorama {
  private root: HTMLDivElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(28, 1, 10, 120000);
  private controls: OrbitControls | null = null;
  private sun: THREE.DirectionalLight | null = null;
  private uYear = { value: 1600 };
  private year = 1600;
  private playing = false;
  private speed = 12;
  private def: DioramaDef | null = null;
  private loadedId = "";
  private meta: Meta | null = null;
  private range: [number, number] = [1600, 2026];
  private rtA: THREE.WebGLRenderTarget | null = null;
  private rtB: THREE.WebGLRenderTarget | null = null;
  private post: { scene: THREE.Scene; cam: THREE.OrthographicCamera; mat: THREE.ShaderMaterial } | null = null;
  private labels: { el: HTMLDivElement; pos: THREE.Vector3; from: number; to: number }[] = [];
  private ships: { mesh: THREE.InstancedMesh; kind: number }[] = [];
  private lanes: THREE.Vector3[][] = [];
  private raf = 0;
  private last = 0;
  private clock = 0;
  private lastEvent = -1;
  private holdUntil = 0;
  private follow = true; // camera follows the growing city until the user moves it
  onClose: (year: number) => void = () => {};

  constructor() {
    this.root = document.createElement("div");
    this.root.id = "diorama";
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="dio-view"></div>
      <div class="dio-labels"></div>
      <header class="dio-head">
        <div><span class="dio-kicker">Diorama</span><h2 class="dio-title"></h2><div class="dio-stats"></div></div>
        <div class="dio-year"></div>
        <button class="dio-close" data-act="close" aria-label="Back to the globe">✕</button>
      </header>
      <div class="dio-caption" hidden></div>
      <footer class="dio-bar">
        <div class="dio-controls">
          <button class="dio-play" data-act="play" aria-label="Play">▶</button>
          <select class="dio-speed" aria-label="Speed">
            <option value="4">Slow</option><option value="12" selected>Normal</option><option value="35">Fast</option>
          </select>
          <span class="dio-rate"></span>
          <button class="dio-music" aria-pressed="false" title="Background music">♪ Music</button>
          <span class="dio-legend"><i class="real"></i>Real buildings <i class="est"></i>Estimated <i class="lost"></i>Lost landmarks</span>
        </div>
        <div class="dio-track">
          <div class="dio-marks"></div>
          <input class="dio-slider" type="range" min="0" max="1000" value="0" aria-label="Year" />
        </div>
        <p class="dio-src"></p>
      </footer>
      <div class="dio-loading" hidden><div class="spinner"></div><span>Building the model…</span></div>`;
    document.body.appendChild(this.root);
    this.root.addEventListener("click", (ev) => {
      const t = ev.target as HTMLElement;
      const act = t.closest<HTMLElement>("[data-act]")?.dataset.act;
      if (act === "close") this.close();
      else if (act === "play") this.setPlaying(!this.playing);
      const mark = t.closest<HTMLElement>("[data-year]");
      if (mark) {
        this.setYear(Number(mark.dataset.year));
        this.showEvent(Number(mark.dataset.i));
      }
    });
    const slider = this.q<HTMLInputElement>(".dio-slider");
    slider.addEventListener("input", () => {
      this.setYear(this.sliderToYear(Number(slider.value) / 1000));
      this.setPlaying(false);
    });
    this.q<HTMLSelectElement>(".dio-speed").addEventListener("change", (e) => {
      this.speed = Number((e.target as HTMLSelectElement).value);
      this.updateRate();
    });
    window.addEventListener("keydown", (ev) => {
      if (this.root.hidden) return;
      if (ev.key === "Escape") this.close();
      else if (ev.code === "Space") {
        ev.preventDefault();
        ev.stopPropagation();
        this.setPlaying(!this.playing);
      }
    }, true);
    new ResizeObserver(() => this.resize()).observe(this.root);
  }

  private q<T extends HTMLElement>(sel: string) {
    return this.root.querySelector(sel) as T;
  }

  get isOpen() {
    return !this.root.hidden;
  }

  // ------------------------------------------------------------------ slider mapping (stretchable)
  private scale(): [number, number][] {
    return this.def?.scale ?? [[0, this.range[0]], [1, this.range[1]]];
  }
  private sliderToYear(f: number) {
    const s = this.scale();
    for (let i = 1; i < s.length; i++) if (f <= s[i][0]) {
      const [f0, y0] = s[i - 1], [f1, y1] = s[i];
      return y0 + ((f - f0) / (f1 - f0)) * (y1 - y0);
    }
    return s[s.length - 1][1];
  }
  private yearToSlider(y: number) {
    const s = this.scale();
    for (let i = 1; i < s.length; i++) if (y <= s[i][1]) {
      const [f0, y0] = s[i - 1], [f1, y1] = s[i];
      return f0 + ((y - y0) / (y1 - y0)) * (f1 - f0);
    }
    return 1;
  }

  // ------------------------------------------------------------------ open / close
  async open(def: DioramaDef, startYear?: number) {
    this.def = def;
    this.root.hidden = false;
    this.q(".dio-title").textContent = def.title;
    if (!this.renderer) this.initRenderer();
    if (this.loadedId !== def.id) {
      this.q(".dio-loading").hidden = false;
      this.q(".dio-year").textContent = "";
      const [meta, bbuf, tbuf, img] = await Promise.all([
        fetch(def.base + "meta.json").then((r) => r.json() as Promise<Meta>),
        fetch(def.base + "buildings.bin").then((r) => r.arrayBuffer()),
        fetch(def.base + "trees.bin").then((r) => r.arrayBuffer()),
        new Promise<HTMLImageElement>((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = rej;
          i.src = def.base + "ground.png";
        }),
      ]);
      this.meta = meta;
      this.range = meta.range;
      this.build(meta, bbuf, tbuf, img);
      this.loadedId = def.id;
      this.q(".dio-loading").hidden = true;
    }
    this.q(".dio-src").textContent = this.meta!.sources.join(" · ");
    this.q(".dio-marks").innerHTML = def.events
      .map((e, i) => `<button data-year="${e.year}" data-i="${i}" style="left:${(this.yearToSlider(e.year) * 100).toFixed(2)}%" title="${e.year}: ${esc(e.title)}"></button>`)
      .join("");
    const y0 = startYear !== undefined ? Math.min(this.range[1], Math.max(this.range[0], startYear)) : this.range[0];
    this.lastEvent = -2;
    this.setYear(y0 <= this.range[0] + 1 || y0 >= this.range[1] - 1 ? this.range[0] : y0);
    this.updateRate();
    this.resize();
    this.follow = true;
    this.resetView();
    this.last = performance.now();
    cancelAnimationFrame(this.raf);
    const loop = (now: number) => {
      this.frame(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  close() {
    if (this.root.hidden) return;
    this.setPlaying(false);
    this.root.hidden = true;
    cancelAnimationFrame(this.raf);
    this.onClose(this.year);
  }

  private resetView() {
    const v = this.def?.view;
    if (!v || !this.controls) return;
    this.controls.target.set(...v.target);
    this.camera.position.set(...v.camera);
    // tall (phone) screens: pull back so the model fits
    if (this.camera.aspect < 1) {
      const off = this.camera.position.clone().sub(this.controls.target);
      this.camera.position.copy(this.controls.target).add(off.multiplyScalar(Math.min(2.0, 1 / this.camera.aspect)));
    }
    this.controls.update();
  }

  private initRenderer() {
    const r = new THREE.WebGLRenderer({ antialias: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.08;
    this.q(".dio-view").appendChild(r.domElement);
    this.renderer = r;
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(74);
    this.controls.minPolarAngle = THREE.MathUtils.degToRad(15);
    this.controls.minDistance = 250;
    this.controls.maxDistance = 40000;
    this.controls.screenSpacePanning = false;
    this.controls.addEventListener("start", () => (this.follow = false));

    this.scene.background = new THREE.Color("#cfd9e1");
    this.scene.fog = new THREE.Fog("#cfd9e1", 18000, 52000);
    this.scene.add(new THREE.HemisphereLight("#eef4ff", "#5b4a3a", 1.35));
    const sun = new THREE.DirectionalLight("#fff0d6", 2.5);
    sun.castShadow = true;
    const big = Math.min(window.innerWidth, window.innerHeight) > 700;
    sun.shadow.mapSize.set(big ? 4096 : 2048, big ? 4096 : 2048);
    const sc = sun.shadow.camera;
    sc.left = -3500; sc.right = 3500; sc.top = 3500; sc.bottom = -3500; sc.near = 100; sc.far = 12000;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 2;
    this.scene.add(sun, sun.target);
    this.sun = sun;

    const mk = () => new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType });
    this.rtA = mk();
    this.rtB = mk();
    const mat = new THREE.ShaderMaterial({
      vertexShader: POST_VERT,
      fragmentShader: POST_FRAG,
      uniforms: {
        uTex: { value: null }, uDir: { value: new THREE.Vector2(1, 0) }, uRes: { value: new THREE.Vector2(1, 1) },
        uFocus: { value: 0.45 }, uBand: { value: 0.16 }, uFinal: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    const ps = new THREE.Scene();
    ps.add(quad);
    this.post = { scene: ps, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), mat };
  }

  private resize() {
    if (!this.renderer || this.root.hidden) return;
    const el = this.q(".dio-view");
    const w = el.clientWidth, h = el.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const pr = this.renderer.getPixelRatio();
    this.rtA?.setSize(w * pr, h * pr);
    this.rtB?.setSize(w * pr, h * pr);
    this.post?.mat.uniforms.uRes.value.set(w * pr, h * pr);
  }

  // ------------------------------------------------------------------ scene
  private build(m: Meta, bbuf: ArrayBuffer, tbuf: ArrayBuffer, groundImg: HTMLImageElement) {
    const keep = this.scene.children.filter((o) => o instanceof THREE.Light || o === this.sun?.target);
    this.scene.clear();
    keep.forEach((o) => this.scene.add(o));
    for (const l of this.labels) l.el.remove();
    this.labels = [];
    const g = m.ground;
    const W = g.w * g.res, H = g.h * g.res;
    const cx = g.xmin + W / 2, cy = g.ymax - H / 2;
    // three.js: x = east, y = up, z = south
    const toWorld = (x: number, y: number, h = 0) => new THREE.Vector3(x - cx, h, -(y - cy));
    const toLocal = (lat: number, lon: number) => {
      const kx = Math.cos((m.origin.lat * Math.PI) / 180) * 111320, ky = 110574;
      return toWorld((lon - m.origin.lon) * kx, (lat - m.origin.lat) * ky);
    };

    // the model's wooden base
    const base = new THREE.Mesh(new THREE.BoxGeometry(W + 300, 160, H + 300), new THREE.MeshStandardMaterial({ color: "#6b4b33", roughness: 0.85 }));
    base.position.y = -84;
    base.receiveShadow = true;
    this.scene.add(base);

    // ground: water, landfill by year, forest floor -> farms -> city, streets, the park
    const tex = new THREE.Texture(groundImg);
    tex.colorSpace = THREE.NoColorSpace;
    tex.minFilter = tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.premultiplyAlpha = false;
    tex.needsUpdate = true;
    const urban = m.urban;
    const urbanGlsl = urban.map(([n, y], i) => (i === 0 ? `float y = ${y.toFixed(1)};` : `y = mix(y, ${y.toFixed(1)}, clamp((north - ${urban[i - 1][0].toFixed(1)}) / ${(n - urban[i - 1][0]).toFixed(1)}, 0.0, 1.0));`)).join("\n  ");
    const park = m.park?.built ?? [9999, 9999];
    const groundMat = new THREE.MeshStandardMaterial({ roughness: 0.95 });
    groundMat.onBeforeCompile = (sh) => {
      sh.uniforms.uYear = this.uYear;
      sh.uniforms.uGround = { value: tex };
      sh.uniforms.uTexel = { value: new THREE.Vector2(1 / g.w, 1 / g.h) };
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vGuv;\nvarying vec3 vWp;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGuv = uv;\nvWp = position;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", `#include <common>
uniform float uYear;
uniform sampler2D uGround;
uniform vec2 uTexel;
varying vec2 vGuv;
varying vec3 vWp;
float h21(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float urbanYear(float north){
  ${urbanGlsl}
  return y;
}
bool isWater(vec4 s){
  float fy = floor(s.r * 255.0 + 0.5) * 256.0 + floor(s.g * 255.0 + 0.5);
  return fy > 65000.0 || (fy > 0.5 && fy > uYear);
}`)
        .replace("#include <color_fragment>", `#include <color_fragment>
  vec4 s = texture2D(uGround, vGuv);
  float bits = floor(s.b * 255.0 + 0.5);
  float road = mod(bits, 4.0);
  bool parkCell = mod(floor(bits / 4.0), 2.0) > 0.5;
  bool parkLake = mod(floor(bits / 8.0), 2.0) > 0.5;
  float north = vWp.y + ${cy.toFixed(1)};
  float ub = urbanYear(north);
  float t = uYear;
  vec2 cell = floor(vec2(vWp.x * 0.87 + vWp.y * 0.48, -vWp.x * 0.48 + vWp.y * 0.87) / vec2(160.0, 240.0)); // fields aligned to the grid
  // forest floor and meadow; farm fields in the decades before a district is built up
  vec3 c = mix(vec3(0.40, 0.55, 0.29), vec3(0.48, 0.58, 0.33), h21(floor(vWp.xy / 35.0)) * 0.7);
  float farm = smoothstep(ub - 90.0, ub - 60.0, t) * (1.0 - smoothstep(ub - 5.0, ub + 10.0, t));
  vec3 field = mix(vec3(0.74, 0.68, 0.40), vec3(0.55, 0.62, 0.32), step(0.5, h21(cell)));
  field *= 0.92 + 0.08 * step(0.5, fract(vWp.x / 9.0));            // furrows
  c = mix(c, field, farm * step(0.35, h21(cell + 7.0)));
  // the built city
  float urb = smoothstep(ub - 5.0, ub + 20.0, t);
  vec3 city = mix(vec3(0.66, 0.62, 0.55), vec3(0.58, 0.58, 0.58), smoothstep(1880.0, 1950.0, t));
  c = mix(c, city, urb);
  // streets: Broadway (an old Lenape trail) from the start; others as the district develops
  float roadOn = road > 2.5 ? 1.0 : smoothstep(ub - 15.0, ub - 5.0, t);
  vec3 dirt = vec3(0.62, 0.52, 0.38), cobble = vec3(0.50, 0.48, 0.45), asphalt = vec3(0.26, 0.27, 0.29);
  vec3 rc = mix(mix(dirt, cobble, smoothstep(1820.0, 1860.0, t)), asphalt, smoothstep(1900.0, 1935.0, t));
  if (road > 0.5) c = mix(c, rc, roadOn);
  // Central Park: landscaped 1858-1873, lakes filled from the 1860s
  if (parkCell) {
    float pk = smoothstep(${park[0].toFixed(1)}, ${park[1].toFixed(1)}, t);
    vec3 green = mix(vec3(0.33, 0.52, 0.27), vec3(0.40, 0.58, 0.30), h21(floor(vWp.xy / 25.0)));
    c = mix(c, green, pk);
  }
  bool water = isWater(s) || (parkLake && t > ${(park[0] + 4).toFixed(1)});
  // gentle shoreline: shallow edge colour next to land
  float shore = 0.0;
  if (water) {
    shore += isWater(texture2D(uGround, vGuv + vec2(uTexel.x, 0.0))) ? 0.0 : 1.0;
    shore += isWater(texture2D(uGround, vGuv - vec2(uTexel.x, 0.0))) ? 0.0 : 1.0;
    shore += isWater(texture2D(uGround, vGuv + vec2(0.0, uTexel.y))) ? 0.0 : 1.0;
    shore += isWater(texture2D(uGround, vGuv - vec2(0.0, uTexel.y))) ? 0.0 : 1.0;
  }
  float ripple = (sin(vWp.x * 0.011 + vWp.y * 0.007) + sin(vWp.x * 0.006 - vWp.y * 0.013)) * 0.012;
  vec3 waterC = mix(vec3(0.22, 0.45, 0.58) + ripple, vec3(0.36, 0.58, 0.64), min(1.0, shore * 0.35));
  diffuseColor.rgb = water ? waterC : c;`);
    };
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(W, H, 1, 1), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // buildings: one indexed mesh, heights animate in the shader
    const dv = new DataView(bbuf);
    const pos: number[] = [], aB: number[] = [], aK: number[] = [], idx: number[] = [];
    let o = 0;
    const unit = m.unit;
    while (o < bbuf.byteLength) {
      const born = dv.getUint16(o, true), gone = dv.getUint16(o + 2, true);
      const h = dv.getUint16(o + 4, true) / 10, baseH = dv.getUint16(o + 6, true) / 10;
      const kind = dv.getUint8(o + 8), roof = dv.getUint8(o + 9), n = dv.getUint8(o + 10);
      o += 11;
      const ring: THREE.Vector3[] = [];
      for (let k = 0; k < n; k++) {
        ring.push(toWorld(dv.getInt16(o, true) * unit, dv.getInt16(o + 2, true) * unit));
        o += 4;
      }
      if (n < 3) continue;
      let area = 0;
      for (let i = 0; i < n; i++) {
        const a = ring[i], c = ring[(i + 1) % n];
        area += a.x * c.z - c.x * a.z;
      }
      if (area > 0) ring.reverse();
      const seed = Math.abs(Math.sin(ring[0].x * 12.9898 + ring[0].z * 78.233)) % 1;
      const v0 = pos.length / 3;
      const vert = (p: THREE.Vector3, yUnit: number) => {
        pos.push(p.x, yUnit, p.z);
        aB.push(born, gone, h, baseH);
        aK.push(kind, seed);
      };
      ring.forEach((p) => vert(p, 0));
      ring.forEach((p) => vert(p, 1));
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        idx.push(v0 + i, v0 + j, v0 + n + j, v0 + i, v0 + n + j, v0 + n + i);
      }
      if (roof === 1 && n === 4) {
        // gable roof along the longer side; ridge height ~45% of the short side
        const d01 = ring[0].distanceTo(ring[1]), d12 = ring[1].distanceTo(ring[2]);
        const [a, b, c, d] = d01 >= d12 ? [0, 1, 2, 3] : [1, 2, 3, 0];
        const ridge = Math.min(d01, d12) * 0.45;
        const r = ridge / Math.max(h, 1);
        const mid = (p: THREE.Vector3, q: THREE.Vector3) => p.clone().add(q).multiplyScalar(0.5);
        const r0 = pos.length / 3;
        vert(mid(ring[a], ring[d]), 1 + r);
        vert(mid(ring[b], ring[c]), 1 + r);
        const e = (k: number) => v0 + n + k;
        idx.push(e(a), e(b), r0 + 1, e(a), r0 + 1, r0);   // slope 1
        idx.push(e(c), e(d), r0, e(c), r0, r0 + 1);       // slope 2
        idx.push(e(b), e(c), r0 + 1);                      // gable ends
        idx.push(e(d), e(a), r0);
      } else {
        const tris = THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(p.x, p.z)), []);
        for (const [i0, i1, i2] of tris) idx.push(v0 + n + i0, v0 + n + i2, v0 + n + i1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("aB", new THREE.Float32BufferAttribute(aB, 4));
    geo.setAttribute("aK", new THREE.Float32BufferAttribute(aK, 2));
    geo.setIndex(idx.length > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.max(W, H));
    const inject = (sh: THREE.WebGLProgramParametersWithUniforms, withColor: boolean) => {
      sh.uniforms.uYear = this.uYear;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", `#include <common>\n${BUILDING_HEAD}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
  float gr = grow();
  transformed.y = aB.w + position.y * aB.z * gr;
  if (gr <= 0.001) transformed.y = -800.0;   // not standing: hide below the model
  vColor = eraColor(aB.x, aB.z, aK.x, aK.y); vH = position.y * aB.z; vKind = aK.x;`);
      if (withColor) {
        sh.fragmentShader = sh.fragmentShader
          .replace("#include <common>", "#include <common>\nvarying vec3 vColor;\nvarying float vH;\nvarying float vKind;")
          .replace("#include <color_fragment>", `#include <color_fragment>
  diffuseColor.rgb = vColor;
  if (vKind < 0.5 && vH > 6.0) diffuseColor.rgb *= 0.92 + 0.08 * step(0.5, fract(vH / 3.6));   // floors
  if (vKind > 0.5 && vKind < 1.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.89, 0.84), 0.18);`);
      }
    };
    const bMat = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.04, flatShading: true, side: THREE.DoubleSide });
    bMat.onBeforeCompile = (sh) => inject(sh, true);
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    depth.onBeforeCompile = (sh) => inject(sh, false);
    const mesh = new THREE.Mesh(geo, bMat);
    mesh.customDepthMaterial = depth;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.scene.add(mesh);

    // trees: conifers and round broadleaf trees; park trees planted from the 1860s
    const tv = new DataView(tbuf);
    const nTrees = tbuf.byteLength / 8;
    const kinds: { geo: THREE.BufferGeometry; color: string; items: number[] }[] = [
      { geo: new THREE.ConeGeometry(0.5, 1, 7).translate(0, 0.5, 0), color: "#4d7c3d", items: [] },
      { geo: new THREE.IcosahedronGeometry(0.5, 0).scale(1, 0.85, 1).translate(0, 0.62, 0), color: "#5f9147", items: [] },
    ];
    for (let i = 0; i < nTrees; i++) kinds[Math.min(1, tv.getUint8(i * 8 + 7))].items.push(i);
    const parkFrom = park[0];
    for (const k of kinds) {
      const cleared = new Float32Array(k.items.length);
      const mat = new THREE.MeshStandardMaterial({ color: k.color, roughness: 0.9, flatShading: true });
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uYear = this.uYear;
        sh.vertexShader = sh.vertexShader
          .replace("#include <common>", "#include <common>\nuniform float uYear;\nattribute float aCleared;")
          .replace("#include <begin_vertex>", `#include <begin_vertex>
  float keep = aCleared > 9000.0
    ? clamp((uYear - ${parkFrom.toFixed(1)}) / 20.0, 0.0, 1.0)      // park trees grow in after planting
    : clamp((aCleared - uYear) / 15.0, 0.0, 1.0);                     // forest cleared for farms and city
  transformed *= keep;
  if (keep <= 0.001) transformed.y -= 800.0;`);
      };
      const im = new THREE.InstancedMesh(k.geo, mat, k.items.length);
      const m4 = new THREE.Matrix4();
      k.items.forEach((i, j) => {
        const x = tv.getInt16(i * 8, true) * unit, y = tv.getInt16(i * 8 + 2, true) * unit;
        const c = tv.getUint16(i * 8 + 4, true), th = tv.getUint8(i * 8 + 6);
        const w = th * (0.55 + (i % 7) * 0.04);
        m4.compose(toWorld(x, y), new THREE.Quaternion(), new THREE.Vector3(w, th, w));
        im.setMatrixAt(j, m4);
        cleared[j] = c;
      });
      k.geo.setAttribute("aCleared", new THREE.InstancedBufferAttribute(cleared, 1));
      im.castShadow = true;
      im.frustumCulled = false;
      this.scene.add(im);
    }

    // ships of each era on the rivers
    this.lanes = (this.def?.lanes ?? []).map((lane) => lane.map(([la, lo]) => toLocal(la, lo)));
    this.ships = [];
    const hull = new THREE.BoxGeometry(14, 5, 46).translate(0, 2.5, 0);
    const shipKinds: { parts: THREE.BufferGeometry[]; color: string; kind: number }[] = [
      { kind: 0, color: "#7a5a3a", parts: [hull, new THREE.BoxGeometry(1.2, 26, 16).translate(0, 18, 4), new THREE.BoxGeometry(1.2, 20, 12).translate(0, 15, -12)] }, // sailing ship
      { kind: 1, color: "#3d3f45", parts: [hull, new THREE.BoxGeometry(12, 7, 22).translate(0, 8.5, 0), new THREE.CylinderGeometry(2.2, 2.2, 12, 8).translate(0, 17, -4)] }, // steamer
      { kind: 2, color: "#e8e3d8", parts: [hull.clone().scale(1.2, 1, 1.3), new THREE.BoxGeometry(14, 8, 34).translate(0, 9, 0)] }, // ferry
    ];
    for (const sk of shipKinds) {
      const merged = mergeGeos(sk.parts);
      const mat = new THREE.MeshStandardMaterial({ color: sk.color, roughness: 0.7, flatShading: true });
      const im = new THREE.InstancedMesh(merged, mat, 18);
      im.castShadow = true;
      im.frustumCulled = false;
      this.scene.add(im);
      this.ships.push({ mesh: im, kind: sk.kind });
    }

    // labels for lost landmarks and bridges
    const layer = this.q(".dio-labels");
    for (const lm of m.landmarks) {
      const el = document.createElement("div");
      el.className = "dio-label";
      el.textContent = lm.name;
      layer.appendChild(el);
      this.labels.push({ el, pos: toWorld(lm.x, lm.y, Math.min(lm.h, 320) + 14), from: lm.from, to: lm.to });
    }
  }

  // ------------------------------------------------------------------ time
  private setYear(y: number) {
    this.year = Math.min(this.range[1], Math.max(this.range[0], y));
    this.uYear.value = this.year;
    this.q(".dio-year").textContent = this.year >= this.range[1] - 0.5 ? "Today" : `${Math.floor(this.year)}`;
    this.q<HTMLInputElement>(".dio-slider").value = String(Math.round(this.yearToSlider(this.year) * 1000));
    this.updateStats();
    const evs = this.def?.events ?? [];
    let idx = -1;
    evs.forEach((e, i) => e.year <= this.year + 0.01 && (idx = i));
    if (idx !== this.lastEvent) {
      this.lastEvent = idx;
      if (idx >= 0) this.showEvent(idx);
      else this.q(".dio-caption").hidden = true;
    }
  }

  private updateStats() {
    const d = this.def;
    if (!d) return;
    let era = "";
    for (const [y, name] of d.eras ?? []) if (this.year >= y) era = name;
    let pop = "";
    const P = d.population ?? [];
    if (P.length && this.year >= P[0][0]) {
      let i = 0;
      while (i < P.length - 1 && P[i + 1][0] <= this.year) i++;
      const [y0, p0] = P[i];
      const [y1, p1] = P[Math.min(i + 1, P.length - 1)];
      const k = y1 > y0 ? Math.min(1, (this.year - y0) / (y1 - y0)) : 0;
      const p = Math.exp(Math.log(p0) + (Math.log(p1) - Math.log(p0)) * k); // smooth between censuses
      pop = `Population ${Math.round(p / (p > 10000 ? 100 : 10)) * (p > 10000 ? 100 : 10)}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    }
    this.q(".dio-stats").innerHTML = [era && `<b>${esc(era)}</b>`, pop].filter(Boolean).join(" · ");
  }

  private showEvent(i: number) {
    const e = this.def?.events[i];
    const cap = this.q(".dio-caption");
    if (!e) return;
    cap.innerHTML = `<span>${e.year}</span><b>${esc(e.title)}</b><p>${esc(e.text)}</p>`;
    cap.hidden = false;
    this.root.querySelectorAll(".dio-marks button").forEach((b, j) => b.classList.toggle("on", j === i));
  }

  private setPlaying(p: boolean) {
    this.playing = p;
    if (p && this.year >= this.range[1] - 0.5) this.setYear(this.range[0]);
    this.q(".dio-play").textContent = p ? "❚❚" : "▶";
  }

  private updateRate() {
    this.q(".dio-rate").textContent = `1 second ≈ ${this.speed} years`;
  }

  private frame(now: number) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.clock += dt;
    if (this.playing && now >= this.holdUntil) {
      const before = this.lastEvent;
      this.setYear(this.year + dt * this.speed);
      if (this.lastEvent !== before && this.lastEvent >= 0) this.holdUntil = now + 2500;
      if (this.year >= this.range[1]) this.setPlaying(false);
    }
    if (this.follow && this.playing) this.followCity(dt);
    this.controls?.update();
    // keep the sun's shadow box centred on what you're looking at
    if (this.sun && this.controls) {
      const t = this.controls.target;
      this.sun.target.position.copy(t);
      this.sun.position.set(t.x - 2600, 4200, t.z + 2000);
    }
    this.moveShips();
    this.render();
    this.placeLabels();
  }

  /** Where the built-up city ends this year (metres north), from the data's urban table. */
  private frontier(year: number) {
    const u = this.meta?.urban ?? [];
    if (!u.length) return 0;
    if (year <= u[0][1]) return u[0][0];
    for (let i = 1; i < u.length; i++) if (year <= u[i][1]) {
      const [n0, y0] = u[i - 1], [n1, y1] = u[i];
      return n0 + ((year - y0) / (y1 - y0)) * (n1 - n0);
    }
    return u[u.length - 1][0];
  }

  /** Cinematic camera: frame the city from its southern tip to its growing edge. */
  private followCity(dt: number) {
    const c = this.controls, m = this.meta;
    if (!c || !m) return;
    const g = m.ground;
    const cy = g.ymax - (g.h * g.res) / 2;
    const tip = this.frontier(m.range[0]);
    const edge = Math.max(tip + 1200, this.frontier(this.year) + 600);
    const span = edge - tip;
    const midN = tip + span * 0.5;
    // follow the island's own axis (it runs south-west to north-east)
    const axisX = this.def?.axis ? this.def.axis[0] + (midN - this.def.axis[1]) * this.def.axis[2] : 0;
    const target = new THREE.Vector3(axisX - (g.xmin + (g.w * g.res) / 2), 0, -(midN - cy));
    const dist = Math.max(2600, span * 1.35) * (this.camera.aspect < 1 ? 1.6 : 1);
    const dir = new THREE.Vector3(-0.28, 0.55, 0.79).normalize();
    const k = 1 - Math.exp(-dt * 0.9);
    c.target.lerp(target, k);
    this.camera.position.lerp(target.clone().add(dir.multiplyScalar(dist)), k);
  }

  private moveShips() {
    if (!this.lanes.length) return;
    const y = this.year;
    const era = y < 1840 ? 0 : y < 1955 ? 1 : 2;
    const count = y < 1625 ? 0 : Math.round(Math.min(16, 2 + (y - 1625) / 18));
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    for (const s of this.ships) {
      const mesh = s.mesh;
      if (s.kind !== era) {
        mesh.count = 0;
        continue;
      }
      mesh.count = count;
      for (let i = 0; i < count; i++) {
        const lane = this.lanes[i % this.lanes.length];
        // ping-pong along the lane at its own speed and phase
        const L = lane.length - 1;
        const tt = (this.clock * (0.012 + (i % 5) * 0.004) + i * 0.37) % 2;
        const f = (tt < 1 ? tt : 2 - tt) * L;
        const k = Math.min(L - 1, Math.floor(f));
        const a = lane[Math.max(0, k)], b = lane[Math.max(1, k + 1)];
        if (!a || !b) continue;
        const p = a.clone().lerp(b, Math.min(1, Math.max(0, f - k)));
        p.x += ((i * 37) % 7 - 3) * 25;
        const dir = b.clone().sub(a).multiplyScalar(tt < 1 ? 1 : -1);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(dir.x, dir.z));
        m4.compose(p.setY(0.5), q, new THREE.Vector3(1, 1, 1));
        mesh.setMatrixAt(i, m4);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private render() {
    const r = this.renderer, p = this.post;
    if (!r || !p || !this.rtA || !this.rtB) return;
    r.setRenderTarget(this.rtA);
    r.render(this.scene, this.camera);
    p.mat.uniforms.uTex.value = this.rtA.texture;
    p.mat.uniforms.uDir.value.set(1, 0);
    p.mat.uniforms.uFinal.value = 0;
    r.setRenderTarget(this.rtB);
    r.render(p.scene, p.cam);
    p.mat.uniforms.uTex.value = this.rtB.texture;
    p.mat.uniforms.uDir.value.set(0, 1);
    p.mat.uniforms.uFinal.value = 1;
    r.setRenderTarget(null);
    r.render(p.scene, p.cam);
  }

  private placeLabels() {
    const el = this.q(".dio-view");
    const w = el.clientWidth, h = el.clientHeight;
    const dist = this.camera.position.distanceTo(this.controls!.target);
    for (const l of this.labels) {
      const on = this.year >= l.from && this.year < l.to;
      const v = l.pos.clone().project(this.camera);
      const near = l.pos.distanceTo(this.camera.position) < Math.max(9000, dist * 1.6);
      const vis = on && near && v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
      l.el.hidden = !vis;
      if (vis) l.el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px)`;
    }
  }
}

/** Merge simple non-indexed/indexed geometries (positions + normals only). */
function mergeGeos(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [];
  for (const g0 of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    const p = g.getAttribute("position"), n = g.getAttribute("normal");
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nrm.push(n.getX(i), n.getY(i), n.getZ(i));
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  return out;
}
