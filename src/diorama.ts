import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

// A tilt-shift "miniature model" of one place through time. Buildings rise in the year
// they were built and sink when demolished; the shoreline grows with landfill; forest gives
// way to the city. Real data and estimates are styled differently. Each diorama has its own
// year range (and can stretch busy eras on its slider).

export interface DioramaEvent {
  year: number;
  title: string;
  text: string;
}

export interface DioramaDef {
  id: string;
  title: string;
  data: string; // URL of the JSON built by the pipeline
  events: DioramaEvent[];
  /** slider stretch: [fraction of the slider, year] pairs; default linear over the range */
  scale?: [number, number][];
  /** north edge of each early-city era, for colouring the ground (local metres north, year) */
  urban?: [number, number][];
}

interface DioramaData {
  title: string;
  range: [number, number];
  sources: string[];
  buildings: [number, number, number, number, number[][]][]; // built, gone, height, kind, ring
  landmarks: { name: string; x: number; y: number; h: number; from: number; to: number }[];
  trees: [number, number, number, number][]; // x, y, cleared, height
  ground: { w: number; h: number; res: number; xmin: number; ymax: number; fill: number[] };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// ------------------------------------------------------------------ shaders
const BUILDING_VERT = /* glsl */ `
uniform float uYear;
attribute float aBorn;
attribute float aGone;
attribute float aHeight;
attribute float aTop;
attribute float aKind;
attribute vec3 aColor;
varying vec3 vColor;
varying float vH;
varying float vKind;
float grow(){
  float rise = aKind > 0.5 && aKind < 1.5 ? 3.0 : 2.0;    // years to rise
  float up = clamp((uYear - aBorn) / rise, 0.0, 1.0);
  float down = clamp((aGone - uYear) / 1.0, 0.0, 1.0);    // sinks in its last year
  return up * down;
}
`;

const POST_VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
// variable gaussian blur: sharp band in the middle, blurrier toward the top and bottom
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
    // toy look: a little more saturation and contrast, soft vignette
    float g = dot(c.rgb, vec3(0.299, 0.587, 0.114));
    c.rgb = mix(vec3(g), c.rgb, 1.25);
    c.rgb = (c.rgb - 0.5) * 1.06 + 0.5;
    vec2 q = vUv - 0.5;
    c.rgb *= 1.0 - dot(q, q) * 0.55;
  }
  gl_FragColor = vec4(c.rgb, 1.0);
}
`;

function eraColor(built: number, h: number, kind: number, seed: number): THREE.Color {
  if (kind === 1) return new THREE.Color().setHSL(0.04 + seed * 0.03, 0.32, 0.62 + seed * 0.08); // estimated: soft brick
  if (kind === 2) return new THREE.Color("#f2c14e"); // lost landmark: gold
  if (built >= 1960 && h > 40) return new THREE.Color().setHSL(0.58, 0.18 + seed * 0.1, 0.55 + seed * 0.12); // glass & steel
  if (built >= 1880 && h > 25) return new THREE.Color().setHSL(0.1, 0.25, 0.72 + seed * 0.08); // limestone towers
  if (built < 1900) return new THREE.Color().setHSL(0.03 + seed * 0.03, 0.45, 0.45 + seed * 0.1); // brick
  return new THREE.Color().setHSL(0.08, 0.12, 0.62 + seed * 0.12); // concrete
}

export class Diorama {
  private root: HTMLDivElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(28, 1, 5, 40000);
  private controls: OrbitControls | null = null;
  private uYear = { value: 1600 };
  private year = 1600;
  private playing = false;
  private speed = 12; // years per second
  private def: DioramaDef | null = null;
  private data: DioramaData | null = null;
  private range: [number, number] = [1600, 2026];
  private rtA: THREE.WebGLRenderTarget | null = null;
  private rtB: THREE.WebGLRenderTarget | null = null;
  private post: { scene: THREE.Scene; cam: THREE.OrthographicCamera; mat: THREE.ShaderMaterial } | null = null;
  private labels: { el: HTMLDivElement; pos: THREE.Vector3; from: number; to: number }[] = [];
  private raf = 0;
  private last = 0;
  private lastEvent = -1;
  private holdUntil = 0;
  onClose: (year: number) => void = () => {};

  constructor() {
    this.root = document.createElement("div");
    this.root.id = "diorama";
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="dio-view"></div>
      <div class="dio-labels"></div>
      <header class="dio-head">
        <div><span class="dio-kicker">Diorama</span><h2 class="dio-title"></h2></div>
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
      </footer>`;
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
    this.q(".dio-year").textContent = "Loading…";
    if (!this.renderer) this.initRenderer();
    if (!this.data || (this.data as unknown as { id?: string }).id !== def.id) {
      const data: DioramaData = await fetch(def.data).then((r) => r.json());
      this.data = data;
      this.range = data.range;
      this.build(data);
    }
    this.q(".dio-src").textContent = this.data!.sources.join(" · ");
    this.q(".dio-marks").innerHTML = def.events
      .map((e, i) => `<button data-year="${e.year}" data-i="${i}" style="left:${(this.yearToSlider(e.year) * 100).toFixed(2)}%" title="${e.year}: ${esc(e.title)}"></button>`)
      .join("");
    const y0 = startYear !== undefined ? Math.min(this.range[1], Math.max(this.range[0], startYear)) : this.range[0];
    this.setYear(y0 <= this.range[0] + 1 || y0 >= this.range[1] - 1 ? this.range[0] : y0);
    this.updateRate();
    this.resize();
    // tall (phone) screens: pull the starting view back so the whole model fits
    if (this.camera.aspect < 1 && this.controls) {
      const off = this.camera.position.clone().sub(this.controls.target);
      if (off.length() < 5000) {
        this.camera.position.copy(this.controls.target).add(off.multiplyScalar(Math.min(2.2, 1 / this.camera.aspect)));
        this.controls.update();
      }
    }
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

  private initRenderer() {
    const r = new THREE.WebGLRenderer({ antialias: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    this.q(".dio-view").appendChild(r.domElement);
    this.renderer = r;
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(72);
    this.controls.minPolarAngle = THREE.MathUtils.degToRad(18);
    this.controls.minDistance = 300;
    this.controls.maxDistance = 9000;
    this.controls.screenSpacePanning = false;

    this.scene.background = new THREE.Color("#c9d6df");
    this.scene.fog = new THREE.Fog("#c9d6df", 7000, 16000);
    this.scene.add(new THREE.HemisphereLight("#e8f1ff", "#5b4a3a", 1.4));
    const sun = new THREE.DirectionalLight("#fff2dc", 2.4);
    sun.position.set(-1600, 2600, 1200);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -2200; sc.right = 2200; sc.top = 2200; sc.bottom = -2200; sc.near = 100; sc.far = 7000;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 1.5;
    this.scene.add(sun);

    // post-processing (tilt-shift blur + toy colours)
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
  private build(d: DioramaData) {
    const keep = this.scene.children.filter((o) => o instanceof THREE.Light);
    this.scene.clear();
    keep.forEach((o) => this.scene.add(o));
    for (const l of this.labels) l.el.remove();
    this.labels = [];
    const g = d.ground;
    const W = g.w * g.res, H = g.h * g.res;
    const cx = g.xmin + W / 2, cy = g.ymax - H / 2;
    // three.js: x = east, y = up, z = south
    const toWorld = (x: number, y: number, h = 0) => new THREE.Vector3(x - cx, h, -(y - cy));

    // the model's wooden base
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(W + 160, 90, H + 160),
      new THREE.MeshStandardMaterial({ color: "#6b4b33", roughness: 0.8 }),
    );
    base.position.y = -48;
    base.receiveShadow = true;
    this.scene.add(base);

    // ground: land, water, and landfill that appears in its year
    const fill = new Uint8Array(g.w * g.h * 4);
    g.fill.forEach((v, i) => {
      fill[i * 4] = v >> 8;
      fill[i * 4 + 1] = v & 255;
    });
    const fillTex = new THREE.DataTexture(fill, g.w, g.h, THREE.RGBAFormat);
    fillTex.flipY = false;
    fillTex.needsUpdate = true;
    const urban = this.def?.urban ?? [[-1e9, 1650], [1e9, 1850]];
    const groundMat = new THREE.MeshStandardMaterial({ roughness: 0.95 });
    groundMat.onBeforeCompile = (sh) => {
      sh.uniforms.uYear = this.uYear;
      sh.uniforms.uFill = { value: fillTex };
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vGuv;\nvarying vec3 vWp;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGuv = uv;\nvWp = position;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", `#include <common>
uniform float uYear;
uniform sampler2D uFill;
varying vec2 vGuv;
varying vec3 vWp;
float urbanYear(float north){
  ${urban.map(([n, y], i) => (i === 0 ? `float y = ${y.toFixed(1)};` : `y = mix(y, ${y.toFixed(1)}, clamp((north - ${urban[i - 1][0].toFixed(1)}) / ${(n - urban[i - 1][0]).toFixed(1)}, 0.0, 1.0));`)).join("\n  ")}
  return y;
}`)
        .replace("#include <color_fragment>", `#include <color_fragment>
  vec4 f = texture2D(uFill, vec2(vGuv.x, 1.0 - vGuv.y));
  float fy = f.r * 255.0 * 256.0 + f.g * 255.0;
  bool water = fy > 65000.0 || (fy > 0.5 && fy > uYear);
  float north = vWp.y + ${cy.toFixed(1)};
  float urb = smoothstep(urbanYear(north) - 10.0, urbanYear(north) + 25.0, uYear);
  float t = uYear;
  float ripple = (sin(vWp.x * 0.011 + vWp.y * 0.007) + sin(vWp.x * 0.006 - vWp.y * 0.013)) * 0.012;
  vec3 meadow = mix(vec3(0.42, 0.56, 0.30), vec3(0.50, 0.58, 0.34), fract(sin(dot(floor(vWp.xy / 40.0), vec2(12.9898, 78.233))) * 43758.5453) * 0.6);
  vec3 street = mix(vec3(0.62, 0.58, 0.52), vec3(0.52, 0.53, 0.55), smoothstep(1880.0, 1950.0, t));
  vec3 landC = mix(meadow, street, urb);
  vec3 waterC = vec3(0.24, 0.47, 0.62) + ripple;
  diffuseColor.rgb = water ? waterC : landC;`);
    };
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(W, H, 1, 1), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, 0, 0);
    ground.receiveShadow = true;
    this.scene.add(ground);

    // buildings: one merged mesh; heights animate in the shader
    const pos: number[] = [], nrm: number[] = [], born: number[] = [], gone: number[] = [];
    const hgt: number[] = [], top: number[] = [], kind: number[] = [], col: number[] = [];
    const push = (p: THREE.Vector3, n: THREE.Vector3, b: (typeof d.buildings)[number], isTop: number, c: THREE.Color) => {
      pos.push(p.x, 0, p.z);
      nrm.push(n.x, n.y, n.z);
      born.push(b[0]); gone.push(b[1]); hgt.push(b[2]); top.push(isTop); kind.push(b[3]);
      col.push(c.r, c.g, c.b);
    };
    for (const b of d.buildings) {
      const ring = b[4].map(([x, y]) => toWorld(x, y));
      if (ring.length < 3) continue;
      // keep a consistent winding (counter-clockwise seen from above)
      let area = 0;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], c = ring[(i + 1) % ring.length];
        area += a.x * c.z - c.x * a.z;
      }
      if (area > 0) ring.reverse();
      const seed = Math.abs(Math.sin(ring[0].x * 12.9898 + ring[0].z * 78.233)) % 1;
      const c = eraColor(b[0], b[2], b[3], seed);
      // walls
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], e = ring[(i + 1) % ring.length];
        const n = new THREE.Vector3(e.z - a.z, 0, -(e.x - a.x)).normalize();
        push(a, n, b, 0, c); push(e, n, b, 0, c); push(e, n, b, 1, c);
        push(a, n, b, 0, c); push(e, n, b, 1, c); push(a, n, b, 1, c);
      }
      // roof
      const tris = THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(p.x, p.z)), []);
      const up = new THREE.Vector3(0, 1, 0);
      const roofC = c.clone().multiplyScalar(0.92);
      for (const [i0, i1, i2] of tris) {
        push(ring[i0], up, b, 1, roofC); push(ring[i2], up, b, 1, roofC); push(ring[i1], up, b, 1, roofC);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute("aBorn", new THREE.Float32BufferAttribute(born, 1));
    geo.setAttribute("aGone", new THREE.Float32BufferAttribute(gone, 1));
    geo.setAttribute("aHeight", new THREE.Float32BufferAttribute(hgt, 1));
    geo.setAttribute("aTop", new THREE.Float32BufferAttribute(top, 1));
    geo.setAttribute("aKind", new THREE.Float32BufferAttribute(kind, 1));
    geo.setAttribute("aColor", new THREE.Float32BufferAttribute(col, 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.max(W, H));
    const inject = (sh: THREE.WebGLProgramParametersWithUniforms, withColor: boolean) => {
      sh.uniforms.uYear = this.uYear;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", `#include <common>\n${BUILDING_VERT}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
  float gr = grow();
  float hh = aHeight * gr;
  transformed.y = aTop * hh;
  if (gr <= 0.001) transformed.y = -500.0;   // not standing: hide below the model
  vColor = aColor; vH = transformed.y; vKind = aKind;`);
      if (withColor) {
        sh.fragmentShader = sh.fragmentShader
          .replace("#include <common>", "#include <common>\nvarying vec3 vColor;\nvarying float vH;\nvarying float vKind;")
          .replace("#include <color_fragment>", `#include <color_fragment>
  diffuseColor.rgb = vColor;
  // windows: faint bands on taller real buildings
  if (vKind < 0.5 && vH > 6.0) diffuseColor.rgb *= 0.93 + 0.07 * step(0.5, fract(vH / 3.6));
  // estimated buildings look a little ghostly
  if (vKind > 0.5 && vKind < 1.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.88, 0.84), 0.25);`);
      }
    };
    const bMat = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.05, side: THREE.DoubleSide });
    bMat.onBeforeCompile = (sh) => inject(sh, true);
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = (sh) => inject(sh, false);
    const mesh = new THREE.Mesh(geo, bMat);
    mesh.customDepthMaterial = depth;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.scene.add(mesh);

    // forest: trees cleared as the city and its farms spread
    const treeGeo = new THREE.ConeGeometry(9, 1, 7).translate(0, 0.5, 0);
    const tMat = new THREE.MeshStandardMaterial({ color: "#5d8f45", roughness: 0.9 });
    const cleared = new Float32Array(d.trees.length);
    tMat.onBeforeCompile = (sh) => {
      sh.uniforms.uYear = this.uYear;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float uYear;\nattribute float aCleared;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
  float keep = clamp((aCleared - uYear) / 15.0, 0.0, 1.0);
  transformed *= keep;
  if (keep <= 0.001) transformed.y -= 500.0;`);
    };
    const trees = new THREE.InstancedMesh(treeGeo, tMat, d.trees.length);
    const m4 = new THREE.Matrix4();
    d.trees.forEach(([x, y, c, h], i) => {
      const p = toWorld(x, y);
      m4.compose(p, new THREE.Quaternion(), new THREE.Vector3(1 + h / 25, h, 1 + h / 25));
      trees.setMatrixAt(i, m4);
      cleared[i] = c;
    });
    treeGeo.setAttribute("aCleared", new THREE.InstancedBufferAttribute(cleared, 1));
    trees.castShadow = true;
    trees.frustumCulled = false;
    this.scene.add(trees);

    // labels for lost landmarks
    const layer = this.q(".dio-labels");
    for (const lm of d.landmarks) {
      const el = document.createElement("div");
      el.className = "dio-label";
      el.textContent = lm.name;
      layer.appendChild(el);
      this.labels.push({ el, pos: toWorld(lm.x, lm.y, Math.min(lm.h, 300) + 12), from: lm.from, to: lm.to });
    }

    // start view: from the harbour, looking north up the island
    this.camera.position.set(-1500, 1900, 2900);
    this.controls!.target.set(0, 0, 200);
    this.controls!.update();
  }

  // ------------------------------------------------------------------ time
  private setYear(y: number) {
    this.year = Math.min(this.range[1], Math.max(this.range[0], y));
    this.uYear.value = this.year;
    this.q(".dio-year").textContent = this.year >= this.range[1] - 0.5 ? "Today" : `${Math.floor(this.year)}`;
    this.q<HTMLInputElement>(".dio-slider").value = String(Math.round(this.yearToSlider(this.year) * 1000));
    // caption: the latest event at or before now
    const evs = this.def?.events ?? [];
    let idx = -1;
    evs.forEach((e, i) => e.year <= this.year + 0.01 && (idx = i));
    if (idx !== this.lastEvent) {
      this.lastEvent = idx;
      if (idx >= 0) this.showEvent(idx);
      else this.q(".dio-caption").hidden = true;
    }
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
    if (this.playing && now >= this.holdUntil) {
      const before = this.lastEvent;
      this.setYear(this.year + dt * this.speed);
      if (this.lastEvent !== before && this.lastEvent >= 0) this.holdUntil = now + 2500; // a beat at each event
      if (this.year >= this.range[1]) this.setPlaying(false);
    }
    this.controls?.update();
    this.render();
    this.placeLabels();
  }

  private render() {
    const r = this.renderer, p = this.post;
    if (!r || !p || !this.rtA || !this.rtB) return;
    r.setRenderTarget(this.rtA);
    r.render(this.scene, this.camera);
    // horizontal then vertical blur pass; the second goes to the screen with the toy grade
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
    for (const l of this.labels) {
      const on = this.year >= l.from && this.year < l.to;
      const v = l.pos.clone().project(this.camera);
      const vis = on && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      l.el.hidden = !vis;
      if (vis) l.el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px)`;
    }
  }
}
