import * as THREE from "three";
import type { Climate } from "./climate";
import { EarthData, Terrain, Tiles, latLonToXyz, rotate } from "./data";
import { Landmark, Place, landmarkState } from "./places";
import { FossilLayer } from "./fossilLayer";
import { DetailTiles } from "./detailTiles";
import type { Fossils } from "./data";

// Data vectors are geocentric (x: 0°E, y: 90°E, z: north pole).
// three.js is Y-up, so we map (x, y, z) -> (x, z, -y).
const toThree = (v: [number, number, number]) => new THREE.Vector3(v[0], v[2], -v[1]);

const R_CRUST = 1.0015;
const R_LAND = 1.003;
const R_LINES = 1.0036;
const FEAT_TEX_W = 1024;

const NOISE = /* glsl */ `
float hash(vec3 p){ p = fract(p*0.3183099+0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float vnoise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(hash(i+vec3(0,0,0)),hash(i+vec3(1,0,0)),f.x),
                 mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),
                 mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm(vec3 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*vnoise(p); p*=2.03; a*=0.5; } return s; }
`;

const PLATE_VERTEX = /* glsl */ `
uniform sampler2D uRot;
uniform sampler2D uFeat;
uniform float uTime;
uniform float uRadius;
uniform float uGhost;
uniform float uModelMax;
in float feature;
out vec3 vPresent;
out vec3 vPaleo;
flat out float vKind;
vec3 qrot(vec4 q, vec3 v){ return v + 2.0*cross(q.xyz, cross(q.xyz, v) + q.w*v); }
void main(){
  int fi = int(feature + 0.5);
  vec4 f = texelFetch(uFeat, ivec2(fi % ${FEAT_TEX_W}, fi / ${FEAT_TEX_W}), 0);
  float begin = f.y > 4999.0 ? uModelMax + 0.5 : f.y; // unknown age: assume it spans the model
  bool alive = uGhost > 0.5 ? (f.z <= 0.0 && f.w > 0.5) : (begin >= uTime && f.z <= uTime);
  vec3 p = normalize(position);
  vec3 q = uGhost > 0.5 ? p : qrot(texelFetch(uRot, ivec2(int(f.x + 0.5), 0), 0), p);
  vPresent = p; vPaleo = q; vKind = f.w;
  vec3 w = vec3(q.x, q.z, -q.y) * uRadius;
  gl_Position = alive ? projectionMatrix * modelViewMatrix * vec4(w, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const LAND_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uSun;
uniform float uIceN, uIceS, uVeg, uHypo, uArchean, uLava;
uniform highp sampler2DArray uPaleo;
uniform sampler2D uPresentTex;
uniform float uLayerA, uLayerB, uLayerMix, uTerrain, uPresentW, uSeaLevel;
// high-resolution present-day tiles around featured places: (lat0, lon0, lat1, lon1)
uniform highp sampler2DArray uTiles;
uniform vec4 uTileBox[8];
uniform int uTileCount;
in vec3 vPresent;
in vec3 vPaleo;
flat in float vKind;
out vec4 outColor;
${NOISE}
const float PI = 3.14159265;
// terrain is stored as v = 128 + sign(e) * 127 * sqrt(|e| / 6000 m)
float decodeE(float v){ float d = v * 255.0 - 128.0; return sign(d) * (d * d) / (127.0 * 127.0) * 6000.0; }
float decodeT(float v){ float d = v * 255.0 - 128.0; return sign(d) * (d * d) / (127.0 * 127.0) * 9000.0; }
// weight (0..1) of the place tile covering uv, its index, and its local uv
float tileAt(vec2 uv, out int idx, out vec2 tuv){
  float lat = (0.5 - uv.y) * 180.0, lon = (uv.x - 0.5) * 360.0;
  for (int i = 0; i < 8; i++) {
    if (i >= uTileCount) break;
    vec4 b = uTileBox[i];
    vec2 q = vec2((lon - b.y) / (b.w - b.y), (b.z - lat) / (b.z - b.x));
    if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
      idx = i; tuv = q;
      return smoothstep(0.0, 0.12, min(min(q.x, 1.0 - q.x), min(q.y, 1.0 - q.y)));
    }
  }
  return 0.0;
}
float elevAt(vec2 uv){
  float e = mix(decodeE(texture(uPaleo, vec3(uv, uLayerA)).r), decodeE(texture(uPaleo, vec3(uv, uLayerB)).r), uLayerMix);
  if (uPresentW > 0.0) {
    e = mix(e, decodeE(texture(uPresentTex, uv).r), uPresentW);
    int ti; vec2 tuv;
    float tw = tileAt(uv, ti, tuv) * uPresentW;
    if (tw > 0.0) e = mix(e, decodeT(texture(uTiles, vec3(tuv, float(ti))).r), tw);
  }
  return e;
}
vec3 waterColor(float depth, float nz){
  vec3 c = mix(vec3(0.22, 0.58, 0.68), vec3(0.09, 0.33, 0.52), smoothstep(0.0, 300.0, depth));
  c = mix(c, vec3(0.03, 0.15, 0.32), smoothstep(300.0, 3000.0, depth));
  c *= 0.95 + 0.1 * nz;
  return mix(c, mix(vec3(0.20, 0.42, 0.33), vec3(0.06, 0.22, 0.18), smoothstep(0.0, 1500.0, depth)), uArchean);
}
void main(){
  vec3 n = normalize(vec3(vPaleo.x, vPaleo.z, -vPaleo.y));
  float lat = degrees(asin(clamp(normalize(vPaleo).z, -1.0, 1.0)));
  float a = abs(lat);
  float nz = fbm(vPresent * 18.0);
  float nz2 = fbm(vPresent * 70.0);
  float iceLim = lat >= 0.0 ? uIceN : uIceS;
  float edge = (nz - 0.5) * 5.0;
  float ice = smoothstep(iceLim - 1.0, iceLim + 1.0, a + edge);
  vec3 c;
  if (vKind < 0.5) {
    // continental shelf: shallow sea over continental crust
    c = mix(vec3(0.16, 0.45, 0.60), vec3(0.22, 0.55, 0.66), nz);
    c = mix(c, vec3(0.20, 0.42, 0.33), uArchean);
    c = mix(c, vec3(0.86, 0.92, 0.97), ice);
  } else {
    vec3 tropical = vec3(0.16, 0.36, 0.14);
    vec3 arid = vec3(0.76, 0.63, 0.40);
    vec3 temperate = vec3(0.30, 0.46, 0.22);
    vec3 boreal = vec3(0.27, 0.36, 0.26);
    vec3 tundra = vec3(0.55, 0.54, 0.46);
    float aj = a + (nz - 0.5) * 10.0;
    vec3 veg = mix(tropical, arid, smoothstep(12.0, 22.0, aj));
    veg = mix(veg, temperate, smoothstep(30.0, 40.0, aj));
    veg = mix(veg, boreal, smoothstep(50.0, 58.0, aj));
    veg = mix(veg, tundra, smoothstep(63.0, 70.0, aj));
    vec3 barren = mix(vec3(0.42, 0.34, 0.28), vec3(0.64, 0.52, 0.41), nz);
    barren = mix(barren, vec3(0.30, 0.27, 0.27), uArchean * 0.7);
    c = mix(barren, veg * (0.8 + 0.4 * nz2), uVeg);
    c *= 0.9 + 0.2 * nz2;
    c = mix(c, vec3(0.95, 0.97, 1.0), ice);
  }
  // Real terrain (PaleoDEMs, 0-540 Ma; present-day DEM near today)
  if (uTerrain > 0.001) {
    vec3 p = normalize(vPresent);
    vec2 uv = vec2(atan(p.y, p.x) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(p.z, -1.0, 1.0)) / PI);
    float e = elevAt(uv);
    float h = e - uSeaLevel + (nz2 - 0.5) * 20.0;
    // relief shading from the elevation gradient (lit from the north-west)
    float du = mix(1.0 / 720.0, 1.0 / 2048.0, uPresentW);
    int ti0; vec2 tuv0;
    float tw0 = tileAt(uv, ti0, tuv0) * uPresentW;
    if (tw0 > 0.0) du = mix(du, (uTileBox[ti0].w - uTileBox[ti0].y) / 360.0 / 256.0, tw0);
    float coslat = max(0.08, sqrt(1.0 - p.z * p.z));
    float ex = elevAt(uv + vec2(du, 0.0)) - elevAt(uv - vec2(du, 0.0));
    float ey = elevAt(uv - vec2(0.0, 2.0 * du)) - elevAt(uv + vec2(0.0, 2.0 * du));
    float metersPerDu = du * 2.0 * PI * 6.371e6;
    vec3 N = normalize(vec3(-ex / (2.0 * metersPerDu * coslat), -ey / (4.0 * metersPerDu), 1.0 / 14.0));
    vec3 L = normalize(vec3(-1.0, 1.0, 1.1));
    float shade = clamp(dot(N, L) / L.z, 0.35, 1.6);

    // land: climate colour from paleolatitude, then rock and snow with height
    vec3 tropical = vec3(0.16, 0.36, 0.14);
    vec3 arid = vec3(0.76, 0.63, 0.40);
    vec3 temperate = vec3(0.30, 0.46, 0.22);
    vec3 boreal = vec3(0.27, 0.36, 0.26);
    vec3 tundra = vec3(0.55, 0.54, 0.46);
    float aj = a + (nz - 0.5) * 10.0;
    vec3 veg = mix(tropical, arid, smoothstep(12.0, 22.0, aj));
    veg = mix(veg, temperate, smoothstep(30.0, 40.0, aj));
    veg = mix(veg, boreal, smoothstep(50.0, 58.0, aj));
    veg = mix(veg, tundra, smoothstep(63.0, 70.0, aj));
    vec3 barren = mix(vec3(0.46, 0.37, 0.30), vec3(0.64, 0.52, 0.41), nz);
    vec3 land = mix(barren, veg * (0.85 + 0.3 * nz2), uVeg);
    land = mix(land, vec3(0.47, 0.41, 0.36), smoothstep(1000.0, 2800.0, h) * 0.85);
    float snowLine = mix(4800.0, 900.0, smoothstep(25.0, 70.0, a));
    land = mix(land, vec3(0.94, 0.95, 0.97), smoothstep(snowLine, snowLine + 700.0, h));
    land = mix(land, vec3(0.95, 0.97, 1.0), ice);
    land *= shade;

    vec3 water = waterColor(-h, nz);
    water = mix(water, vec3(0.84, 0.90, 0.96), ice);
    float w = max(fwidth(h), 1.0);
    vec3 terr = mix(water, land, smoothstep(-w, w, h));
    c = mix(c, terr, uTerrain);
  }
  // Beyond the plate model: show crust as a desaturated, hatched "best guess"
  float g = dot(c, vec3(0.3, 0.59, 0.11));
  c = mix(c, vec3(g) * vec3(0.95, 0.85, 1.15), uHypo * 0.75);
  float stripe = step(0.5, fract((vPresent.x + vPresent.y + vPresent.z) * 90.0));
  c *= 1.0 - uHypo * 0.18 * stripe;
  c = mix(c, vec3(0.9, 0.3, 0.05) * (0.6 + nz), uLava);
  float diff = max(dot(n, uSun), 0.0);
  c *= 0.28 + 0.9 * diff;
  outColor = vec4(c, 1.0);
}
`;

const LINE_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uGhost;
uniform float uOpacity;
uniform float uHypo;
uniform float uTerrain, uPresentW, uCamDist;
in vec3 vPresent;
in vec3 vPaleo;
flat in float vKind;
out vec4 outColor;
void main(){
  if (uGhost > 0.5) { outColor = vec4(1.0, 0.82, 0.3, 0.75 * uOpacity); return; }
  vec4 c = vKind > 0.5 ? vec4(1.0, 1.0, 1.0, 0.45) : vec4(0.6, 0.85, 1.0, 0.16);
  c.a *= uOpacity * (1.0 - 0.5 * uHypo);
  // today's coastlines don't apply once real ancient shorelines are shown
  c.a *= 1.0 - uTerrain * (1.0 - uPresentW) * 0.9;
  if (vKind < 0.5) c.a *= 1.0 - uTerrain;
  // up close the terrain's own shoreline is sharper than these outlines
  c.a *= mix(1.0, smoothstep(1.06, 1.3, uCamDist), uTerrain);
  outColor = c;
}
`;

const OCEAN_VERTEX = /* glsl */ `
out vec3 vN;
out vec3 vW;
void main(){
  vN = normalize(position);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const OCEAN_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uSun;
uniform float uIceN, uIceS, uArchean, uLava, uClock;
in vec3 vN;
in vec3 vW;
out vec4 outColor;
${NOISE}
void main(){
  vec3 n = normalize(vN);
  float lat = degrees(asin(clamp(n.y, -1.0, 1.0)));
  float a = abs(lat);
  float nz = fbm(n * 6.0 + vec3(0.0, 0.0, uClock * 0.01));
  vec3 deep = mix(vec3(0.02, 0.10, 0.25), vec3(0.04, 0.20, 0.40), nz);
  vec3 green = mix(vec3(0.05, 0.20, 0.17), vec3(0.10, 0.30, 0.22), nz);
  vec3 c = mix(deep, green, uArchean);
  float iceLim = (lat >= 0.0 ? uIceN : uIceS) + 2.0;
  float ice = smoothstep(iceLim - 1.5, iceLim + 1.5, a + (fbm(n * 25.0) - 0.5) * 6.0);
  c = mix(c, vec3(0.82, 0.89, 0.95), ice);
  // Molten Hadean surface: dark crust broken by glowing cracks
  float cracks = pow(1.0 - abs(fbm(n * 9.0 + uClock * 0.02) * 2.0 - 1.0), 6.0);
  vec3 lava = mix(vec3(0.12, 0.03, 0.02), vec3(1.0, 0.45, 0.08), cracks);
  c = mix(c, lava, uLava);
  float diff = max(dot(n, uSun), 0.0);
  vec3 v = normalize(cameraPosition - vW);
  vec3 h = normalize(uSun + v);
  float spec = pow(max(dot(n, h), 0.0), 60.0) * (1.0 - ice) * (1.0 - uLava);
  vec3 lit = c * (0.25 + 0.9 * diff) + vec3(0.8, 0.85, 0.9) * spec * 0.5;
  lit = mix(lit, c + lava * cracks * 0.6, uLava * 0.7); // lava glows on the night side too
  outColor = vec4(lit, 1.0);
}
`;

const ATMO_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform vec3 uSun;
in vec3 vN;
in vec3 vW;
out vec4 outColor;
void main(){
  vec3 v = normalize(cameraPosition - vW);
  float rim = 1.0 - abs(dot(normalize(vN), v));
  float glow = pow(rim, 3.0);
  float lit = 0.35 + 0.65 * max(dot(normalize(vN), uSun), 0.0);
  outColor = vec4(uColor * glow * lit * 1.6, glow * lit);
}
`;

function placeholderArray() {
  const t = new THREE.DataArrayTexture(new Uint8Array([128]), 1, 1, 1);
  t.format = THREE.RedFormat;
  t.needsUpdate = true;
  return t;
}
function placeholder2D() {
  const t = new THREE.DataTexture(new Uint8Array([128]), 1, 1, THREE.RedFormat);
  t.needsUpdate = true;
  return t;
}

export interface GlobeOptions {
  satellite: boolean;
  follow: boolean;
  showCities: boolean;
  showPresent: boolean;
  showGrid: boolean;
  autoRotate: boolean;
}

export class Globe {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private rotTex: THREE.DataTexture;
  private rotData: Float32Array<ArrayBuffer>;
  private plateUniforms: Record<string, THREE.IUniform>;
  private oceanUniforms: Record<string, THREE.IUniform>;
  private atmoUniforms: Record<string, THREE.IUniform>;
  private ghost: THREE.LineSegments;
  private grid: THREE.Group;
  private cityPoints: THREE.Points;
  private cityLabels: HTMLDivElement[] = [];
  private cityVisible: boolean[] = [];
  private labelLayer: HTMLDivElement;
  private sunDir = new THREE.Vector3();
  private camDist = { value: 3.6 };
  private coastLines!: THREE.LineSegments;
  detail!: DetailTiles;
  private placeLayer!: HTMLDivElement;
  private pins: { el: HTMLButtonElement; series: number; xyz: [number, number, number]; crustAge: number }[] = [];
  private landmarks: { el: HTMLDivElement; series: number; xyz: [number, number, number]; lm: Landmark }[] = [];
  private focus: { id: string; series: number; xyz: [number, number, number]; fly: boolean; dist: number; userZoomed?: boolean } | null = null;
  private curT = 0;
  private featCentroid: Float32Array; // per land feature: present-day centroid xyz * area
  private followTarget = new THREE.Vector3();
  private lastFrame = 0;
  /** Called when the user grabs the globe (so the UI can switch off follow mode). */
  onUserRotate: () => void = () => {};
  /** The mouse resting over the globe (canvas px), or null when it leaves. */
  onHover: (x: number, y: number) => void = () => {};
  onHoverEnd: () => void = () => {};
  /** A long press without moving (touch), canvas px. */
  onLongPress: (x: number, y: number) => void = () => {};
  /** A tap (not a drag) on the globe, in canvas pixels. */
  onTap: (x: number, y: number, pointerType: string) => void = () => {};
  fossils: FossilLayer | null = null;
  private spin: THREE.Vector3 | null = null; // momentum after release
  /** Orbit point (looking at the globe centre). The real camera is derived from it with tilt and heading. */
  eye = new THREE.Vector3();
  heading = 0; // radians, clockwise from north
  tilt = 0; // radians from straight down
  private orient: { h: number; t: number } | null = null; // animated reset

  /** Height of the orbit point above the ground (globe units). */
  altitude() {
    return this.eye.length() - this.groundUnder();
  }

  setAltitude(a: number) {
    const g = this.groundUnder();
    this.eye.setLength(Math.min(9, Math.max(g + 0.00016, g + a)));
  }

  zoomBy(f: number) {
    if (this.focus) this.focus.userZoomed = true;
    this.setAltitude(this.altitude() * f);
  }

  /** Steepest tilt allowed at this height: 80 degrees below ~150 km, none from orbit. */
  private maxTilt() {
    const km = this.altitude() * 6371;
    const k = 1 - (Math.log10(Math.max(km, 1)) - Math.log10(150)) / (Math.log10(8000) - Math.log10(150));
    return THREE.MathUtils.degToRad(80) * Math.min(1, Math.max(0, k));
  }

  setTilt(t: number) {
    this.tilt = Math.min(this.maxTilt(), Math.max(0, t));
  }

  /** Back to north-up, looking straight down. */
  resetOrientation() {
    this.orient = { h: 0, t: 0 };
  }

  /** Place the real camera from the orbit point, heading and tilt. */
  private applyRig() {
    const up = this.eye.clone().normalize();
    const groundR = this.groundAt(up);
    const r = Math.max(0.00016, this.eye.length() - groundR);
    const A = up.clone().multiplyScalar(groundR);
    let north = new THREE.Vector3(0, 1, 0).addScaledVector(up, -up.y);
    if (north.lengthSq() < 1e-8) north = new THREE.Vector3(0, 0, -1);
    north.normalize();
    const east = new THREE.Vector3().crossVectors(north, up);
    const fwd = north.multiplyScalar(Math.cos(this.heading)).addScaledVector(east, Math.sin(this.heading));
    const t = Math.min(this.tilt, this.maxTilt());
    const pos = A.clone().addScaledVector(up, r * Math.cos(t)).addScaledVector(fwd, -r * Math.sin(t));
    // never inside a hill when tilted low
    const gp = this.groundAt(pos.clone().normalize()) + 0.00012;
    if (pos.length() < gp) pos.setLength(gp);
    this.camera.position.copy(pos);
    this.camera.up.copy(fwd).multiplyScalar(Math.cos(t)).addScaledVector(up, Math.sin(t)).normalize();
    this.camera.lookAt(A);
    this.camera.updateMatrixWorld();
  }
  opts: GlobeOptions = { satellite: true, follow: true, showCities: true, showPresent: false, showGrid: true, autoRotate: false };

  constructor(private container: HTMLElement, private data: EarthData) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x03050b);
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.01, 200);
    const start = toThree(latLonToXyz(15, 10)).multiplyScalar(3.6);
    this.eye.copy(start);
    this.camera.position.copy(start);
    this.camera.lookAt(0, 0, 0);

    // Camera rig (Google Earth style): one finger / left mouse grabs and drags the globe; the
    // wheel or a pinch zooms; two fingers twist to turn and slide up/down to tilt; with a mouse,
    // right-drag (or Ctrl/Shift + drag) turns and tilts.
    {
      const el = this.renderer.domElement;
      el.addEventListener("contextmenu", (ev) => ev.preventDefault());
      el.addEventListener("wheel", (ev) => {
        ev.preventDefault();
        const k = ev.deltaMode === 1 ? 0.05 : 0.0016;
        this.zoomBy(Math.exp(ev.deltaY * k));
      }, { passive: false });
    }
    {
      const el = this.renderer.domElement;
      const active = new Set<number>();
      let down: { x: number; y: number; t: number; moved: boolean; long?: boolean } | null = null;
      let pressTimer = 0;
      let grab: THREE.Vector3 | null = null;
      let lastMove = 0;
      let lastXY = [0, 0];
      const pts = new Map<number, { x: number; y: number }>();
      let two: { d0: number; a0: number; my0: number; alt0: number; h0: number; t0: number } | null = null;
      let turn: { x: number; y: number; h0: number; t0: number } | null = null;
      const twoState = () => {
        const [a, b] = [...pts.values()];
        return { d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(b.y - a.y, b.x - a.x), my: (a.y + b.y) / 2 };
      };
      // recent camera directions, to measure a flick over a real time window (not one event)
      const samples: { t: number; dir: THREE.Vector3 }[] = [];
      el.addEventListener("pointerdown", (ev) => {
        lastXY = [ev.clientX, ev.clientY];
        active.add(ev.pointerId);
        pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        el.setPointerCapture(ev.pointerId);
        this.spin = null;
        this.flight = null;
        if (active.size === 2) {
          // two fingers: pinch = zoom, twist = turn, slide up/down = tilt
          grab = null;
          down = null;
          const st = twoState();
          two = { d0: st.d, a0: st.a, my0: st.my, alt0: this.altitude(), h0: this.heading, t0: this.tilt };
          if (this.focus) this.focus.userZoomed = true;
          return;
        }
        if (active.size > 2) return;
        if (ev.button === 2 || ev.ctrlKey || ev.shiftKey || ev.altKey) {
          // mouse: turn and tilt
          turn = { x: ev.clientX, y: ev.clientY, h0: this.heading, t0: this.tilt };
          down = null;
          grab = null;
          return;
        }
        down = { x: ev.clientX, y: ev.clientY, t: performance.now(), moved: false };
        clearTimeout(pressTimer);
        if (ev.pointerType !== "mouse") {
          const d0 = down;
          pressTimer = window.setTimeout(() => {
            if (down === d0 && !d0.moved && active.size === 1) {
              d0.long = true;
              const r = el.getBoundingClientRect();
              this.onLongPress(d0.x - r.left, d0.y - r.top);
            }
          }, 520);
        }
        grab = this.surfacePoint(ev.clientX, ev.clientY);
        samples.length = 0;
        lastMove = performance.now();
      });
      el.addEventListener("pointermove", (ev) => {
        if (pts.has(ev.pointerId)) pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        if (active.size === 0 && ev.pointerType === "mouse") {
          const r = el.getBoundingClientRect();
          this.onHover(ev.clientX - r.left, ev.clientY - r.top);
          return;
        }
        if (two && active.size === 2) {
          const st = twoState();
          this.setAltitude(two.alt0 * (two.d0 / Math.max(10, st.d)));
          this.heading = two.h0 - (st.a - two.a0);
          this.setTilt(two.t0 - (st.my - two.my0) * 0.006);
          this.onUserRotate();
          return;
        }
        if (turn) {
          this.heading = turn.h0 + (ev.clientX - turn.x) * 0.006;
          this.setTilt(turn.t0 - (ev.clientY - turn.y) * 0.006);
          this.onUserRotate();
          return;
        }
        if (!down || active.size !== 1) return;
        if (!down.moved && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 5) {
          down.moved = true;
          this.onUserRotate();
        }
        if (!down.moved) return;
        const now = performance.now();
        const hit = this.surfacePoint(ev.clientX, ev.clientY);
        let q: THREE.Quaternion;
        if (grab && hit) {
          q = new THREE.Quaternion().setFromUnitVectors(hit, grab);
        } else {
          // finger off the globe: rotate by screen motion, scaled by height above the surface
          const k = (2 / el.clientHeight) * Math.max(0.0005, this.eye.length() - this.groundUnder()) * 1.1;
          const dx = ev.clientX - lastXY[0], dy = ev.clientY - lastXY[1];
          const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
          const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
          q = new THREE.Quaternion().setFromAxisAngle(up, -dx * k).multiply(new THREE.Quaternion().setFromAxisAngle(right, -dy * k));
        }
        this.orbitBy(q);
        lastXY = [ev.clientX, ev.clientY];
        lastMove = now;
        samples.push({ t: now, dir: this.eye.clone().normalize() });
        while (samples.length > 2 && now - samples[0].t > 120) samples.shift();
      });
      const up = (ev: PointerEvent) => {
        active.delete(ev.pointerId);
        pts.delete(ev.pointerId);
        clearTimeout(pressTimer);
        if (down?.long) {
          down = null;
          grab = null;
          return;
        }
        if (active.size < 2) two = null;
        if (turn) {
          turn = null;
          return;
        }
        if (down && !down.moved && performance.now() - down.t < 500) {
          const r = el.getBoundingClientRect();
          this.onTap(ev.clientX - r.left, ev.clientY - r.top, ev.pointerType);
        }
        // momentum: average angular speed over the last ~120 ms, capped relative to the zoom
        const now = performance.now();
        if (down?.moved && samples.length >= 2 && now - lastMove < 80) {
          const a = samples[0], b = samples[samples.length - 1];
          const span = (b.t - a.t) / 1000;
          if (span >= 0.03) {
            const axis = new THREE.Vector3().crossVectors(a.dir, b.dir);
            const ang = Math.atan2(axis.length(), a.dir.dot(b.dir));
            if (axis.lengthSq() > 1e-12) {
              const h = Math.max(0.0002, this.eye.length() - this.groundUnder());
              const w = Math.min(ang / span, 2.5 * h);
              this.spin = axis.normalize().multiplyScalar(w);
            }
          }
        }
        samples.length = 0;
        down = null;
        grab = null;
      };
      el.addEventListener("pointerup", up);
      el.addEventListener("pointerleave", (ev) => {
        if (ev.pointerType === "mouse" && active.size === 0) this.onHoverEnd();
      });
      el.addEventListener("pointercancel", up);
    }
    this.featCentroid = this.computeCentroids();

    const m = data.manifest;
    this.rotData = new Float32Array(m.numSeries * 4);
    this.rotTex = new THREE.DataTexture(this.rotData, m.numSeries, 1, THREE.RGBAFormat, THREE.FloatType);
    this.rotTex.needsUpdate = true;

    const fh = Math.ceil(m.numFeatures / FEAT_TEX_W);
    const featData = new Float32Array(FEAT_TEX_W * fh * 4);
    featData.set(data.features);
    const featTex = new THREE.DataTexture(featData as Float32Array<ArrayBuffer>, FEAT_TEX_W, fh, THREE.RGBAFormat, THREE.FloatType);
    featTex.needsUpdate = true;

    this.plateUniforms = {
      uRot: { value: this.rotTex },
      uFeat: { value: featTex },
      uTime: { value: 0 },
      uModelMax: { value: m.maxTime },
      uSun: { value: this.sunDir },
      uIceN: { value: 90 },
      uIceS: { value: 90 },
      uVeg: { value: 1 },
      uHypo: { value: 0 },
      uArchean: { value: 0 },
      uLava: { value: 0 },
      uPaleo: { value: placeholderArray() },
      uPresentTex: { value: placeholder2D() },
      uLayerA: { value: 0 },
      uLayerB: { value: 0 },
      uLayerMix: { value: 0 },
      uTerrain: { value: 0 },
      uPresentW: { value: 0 },
      uSeaLevel: { value: 0 },
      uTiles: { value: placeholderArray() },
      uTileBox: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
      uTileCount: { value: 0 },
    };

    this.addStars();
    this.oceanUniforms = {
      uSun: { value: this.sunDir },
      uIceN: this.plateUniforms.uIceN,
      uIceS: this.plateUniforms.uIceS,
      uArchean: this.plateUniforms.uArchean,
      uLava: this.plateUniforms.uLava,
      uClock: { value: 0 },
    };
    const ocean = new THREE.Mesh(
      new THREE.SphereGeometry(1, 160, 96),
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: OCEAN_VERTEX,
        fragmentShader: OCEAN_FRAGMENT,
        uniforms: this.oceanUniforms,
      }),
    );
    this.scene.add(ocean);

    // Meshes: continental crust (shelves) and land share one geometry; kind is per feature.
    const meshGeo = new THREE.BufferGeometry();
    meshGeo.setAttribute("position", new THREE.BufferAttribute(data.meshPos, 3, true));
    meshGeo.setAttribute("feature", new THREE.BufferAttribute(data.meshFeature, 1, false));
    meshGeo.setIndex(new THREE.BufferAttribute(data.meshIndex, 1));
    meshGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.1);

    const makeLandMat = (radius: number, kind: number) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: PLATE_VERTEX.replace(
          "bool alive =",
          `if (abs(f.w - ${kind}.0) > 0.5) { gl_Position = vec4(2.0,2.0,2.0,1.0); return; }\n  bool alive =`,
        ),
        fragmentShader: LAND_FRAGMENT,
        uniforms: { ...this.plateUniforms, uRadius: { value: radius }, uGhost: { value: 0 } },
        side: THREE.DoubleSide,
      });
    const crust = new THREE.Mesh(meshGeo, makeLandMat(R_CRUST, 0));
    const land = new THREE.Mesh(meshGeo, makeLandMat(R_LAND, 1));
    crust.frustumCulled = land.frustumCulled = false;
    this.scene.add(crust, land);

    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute("position", new THREE.BufferAttribute(data.linePos, 3, true));
    lineGeo.setAttribute("feature", new THREE.BufferAttribute(data.lineFeature, 1, false));
    lineGeo.setIndex(new THREE.BufferAttribute(data.lineIndex, 1));
    const makeLineMat = (ghost: number, radius: number) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: PLATE_VERTEX,
        fragmentShader: LINE_FRAGMENT,
        uniforms: {
          ...this.plateUniforms,
          uRadius: { value: radius },
          uGhost: { value: ghost },
          uOpacity: { value: 1 },
          uCamDist: this.camDist,
        },
        transparent: true,
        depthWrite: false,
      });
    const lines = new THREE.LineSegments(lineGeo, makeLineMat(0, R_LINES));
    this.ghost = new THREE.LineSegments(lineGeo, makeLineMat(1, R_LINES + 0.001));
    lines.frustumCulled = this.ghost.frustumCulled = false;
    this.scene.add(lines, this.ghost);
    this.coastLines = lines;

    // real satellite imagery + elevation, streamed for today's Earth
    this.detail = new DetailTiles(this.sunDir);
    this.scene.add(this.detail.group);

    this.grid = this.makeGrid();
    this.scene.add(this.grid);

    this.atmoUniforms = { uColor: { value: new THREE.Color(0.35, 0.6, 1.0) }, uSun: { value: this.sunDir } };
    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(1.06, 96, 64),
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: OCEAN_VERTEX,
        fragmentShader: ATMO_FRAGMENT,
        uniforms: this.atmoUniforms,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.BackSide,
      }),
    );
    this.scene.add(atmo);

    // Cities
    const cg = new THREE.BufferGeometry();
    cg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(m.cities.length * 3), 3));
    this.cityPoints = new THREE.Points(
      cg,
      new THREE.PointsMaterial({ color: 0xffd36b, size: 5, sizeAttenuation: false, depthTest: true }),
    );
    this.cityPoints.frustumCulled = false;
    this.scene.add(this.cityPoints);
    this.labelLayer = document.createElement("div");
    this.labelLayer.className = "labels";
    container.appendChild(this.labelLayer);
    for (const c of m.cities) {
      const el = document.createElement("div");
      el.className = "city-label";
      el.textContent = c.name;
      this.labelLayer.appendChild(el);
      this.cityLabels.push(el);
      this.cityVisible.push(true);
    }

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  /** Area-weighted present-day centroid of each land feature, from its triangles. */
  private computeCentroids(): Float32Array {
    const d = this.data;
    const out = new Float32Array(d.manifest.numFeatures * 3);
    const P = d.meshPos, I = d.meshIndex, F = d.meshFeature;
    const v = (i: number) => [P[i * 3] / 32767, P[i * 3 + 1] / 32767, P[i * 3 + 2] / 32767];
    for (let k = 0; k < I.length; k += 3) {
      const fi = F[I[k]];
      if (d.features[fi * 4 + 3] < 0.5) continue; // land only
      const a = v(I[k]), b = v(I[k + 1]), c = v(I[k + 2]);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
      const area = 0.5 * Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
      for (let j = 0; j < 3; j++) out[fi * 3 + j] += ((a[j] + b[j] + c[j]) / 3) * area;
    }
    return out;
  }

  private updateFollowTarget(t: number, rot: Float32Array) {
    const d = this.data, F = d.features, C = this.featCentroid;
    let x = 0, y = 0, z = 0;
    for (let fi = 0; fi < d.manifest.numFeatures; fi++) {
      const begin = F[fi * 4 + 1] > 4999 ? d.manifest.maxTime + 0.5 : F[fi * 4 + 1];
      if (F[fi * 4 + 3] < 0.5 || begin < t || F[fi * 4 + 2] > t) continue;
      const r = rotate(rot, F[fi * 4] * 4, [C[fi * 3], C[fi * 3 + 1], C[fi * 3 + 2]]);
      x += r[0]; y += r[1]; z += r[2];
    }
    const v = toThree([x, y, z]);
    if (v.lengthSq() < 1e-12) return;
    v.normalize();
    // keep the view from tipping over a pole
    const maxY = Math.sin((45 * Math.PI) / 180);
    if (Math.abs(v.y) > maxY) {
      const h = Math.sqrt(1 - maxY * maxY) / Math.hypot(v.x, v.z);
      v.set(v.x * h, Math.sign(v.y) * maxY, v.z * h);
    }
    this.followTarget.copy(v);
  }

  private addStars() {
    const n = 4000;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(60 + Math.random() * 40);
      pos.set([v.x, v.y, v.z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0x8899bb, size: 1.2, sizeAttenuation: false, depthWrite: false }));
    this.stars.renderOrder = -10;
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);
  }
  private stars!: THREE.Points;

  /** Radius (globe units) of the visible ground under the orbit point. */
  private groundUnder(): number {
    return this.groundAt(this.eye.clone().normalize());
  }

  /** Radius of the visible ground in a direction (world space). */
  groundAt(dir: THREE.Vector3): number {
    const detail = this.detail?.opacity > 0.5 ? this.detail.groundRadius(dir) : 0;
    return Math.max(R_LAND, detail);
  }

  private makeGrid(): THREE.Group {
    const group = new THREE.Group();
    const r = 1.004;
    const pts: number[] = [];
    const eq: number[] = [];
    const push = (arr: number[], a: [number, number, number], b: [number, number, number]) => {
      const A = toThree(a).multiplyScalar(r), B = toThree(b).multiplyScalar(r);
      arr.push(A.x, A.y, A.z, B.x, B.y, B.z);
    };
    for (let lat = -60; lat <= 60; lat += 30) {
      for (let lon = -180; lon < 180; lon += 3) {
        push(lat === 0 ? eq : pts, latLonToXyz(lat, lon), latLonToXyz(lat, lon + 3));
      }
    }
    for (let lon = -180; lon < 180; lon += 30) {
      for (let lat = -90; lat < 90; lat += 3) push(pts, latLonToXyz(lat, lon), latLonToXyz(lat + 3, lon));
    }
    const mk = (arr: number[], opacity: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
      return new THREE.LineSegments(
        g,
        new THREE.LineBasicMaterial({ color: 0x9fc4ff, transparent: true, opacity, depthWrite: false }),
      );
    };
    group.add(mk(pts, 0.1), mk(eq, 0.35));
    return group;
  }

  private center: [number, number] | null = null;

  private centerTarget: [number, number] | null = null;

  /** Draw the globe's centre at this screen point (the open area between panels); glides there. */
  setCenter(c: [number, number] | null) {
    this.centerTarget = c;
    if (!this.center) {
      this.center = c;
      this.resize();
    }
  }

  private glideCenter(dt: number) {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const target = this.centerTarget ?? [w / 2, h / 2];
    const cur = this.center ?? [w / 2, h / 2];
    if (Math.abs(cur[0] - target[0]) < 0.5 && Math.abs(cur[1] - target[1]) < 0.5) {
      if (this.center && (this.center[0] !== target[0] || this.center[1] !== target[1])) {
        this.center = [target[0], target[1]];
        this.resize();
      }
      return;
    }
    const k = 1 - Math.exp(-dt * 6);
    this.center = [cur[0] + (target[0] - cur[0]) * k, cur[1] + (target[1] - cur[1]) * k];
    this.resize();
  }

  private resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    if (this.center) this.camera.setViewOffset(w, h, w / 2 - this.center[0], h / 2 - this.center[1], w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  /** Point the camera at a present-day lat/lon. */
  lookAt(lat: number, lon: number) {
    const d = this.eye.length();
    this.eye.copy(toThree(latLonToXyz(lat, lon)).multiplyScalar(d));
  }

  private terrain: Terrain | null = null;
  private lastT = 0;
  private lastClimate: Climate | null = null;
  private terrainFade = 0;

  setTerrain(tr: Terrain) {
    const pal = new THREE.DataArrayTexture(tr.paleo, tr.pw, tr.ph, tr.ages.length);
    pal.format = THREE.RedFormat;
    pal.minFilter = pal.magFilter = THREE.LinearFilter;
    pal.wrapS = THREE.RepeatWrapping;
    pal.needsUpdate = true;
    const pre = new THREE.DataTexture(tr.present, tr.dw, tr.dh, THREE.RedFormat);
    pre.minFilter = pre.magFilter = THREE.LinearFilter;
    pre.wrapS = THREE.RepeatWrapping;
    pre.needsUpdate = true;
    this.plateUniforms.uPaleo.value = pal;
    this.plateUniforms.uPresentTex.value = pre;
    this.terrain = tr;
  }

  setFossils(f: Fossils) {
    this.fossils = new FossilLayer(f, this.plateUniforms.uRot, this.camDist);
    this.scene.add(this.fossils.points);
  }

  /** Surface direction under a canvas point (px), or null if it misses the globe. */
  dirAt(x: number, y: number): THREE.Vector3 | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    return this.surfacePoint(x + r.left, y + r.top);
  }

  /** Screen position (canvas px) of a world point, or null behind the globe. */
  screenOf(v: THREE.Vector3): [number, number] | null {
    return this.screen(v);
  }

  /** A point on the visible ground in a direction. */
  surfaceVec(x: number, y: number, z: number): THREE.Vector3 {
    const d = new THREE.Vector3(x, y, z).normalize();
    return d.multiplyScalar(this.groundAt(d));
  }

  /** Ground height (metres) from streamed terrain, or null if none loaded there. */
  heightAt(dir: THREE.Vector3): number | null {
    return this.detail.heightAt(dir);
  }

  /** World-space unit vector of the globe surface under a screen point, or null. */
  private surfacePoint(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.camera.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), this.groundUnder()), new THREE.Vector3());
    return hit ? hit.normalize() : null;
  }

  /** Swing the camera around the globe's centre (keeps north up). */
  private orbitBy(q: THREE.Quaternion) {
    const d = this.eye.length();
    const p = this.eye.clone().applyQuaternion(q).normalize();
    // stay a little away from the poles, where "north up" breaks down
    const maxY = Math.cos(THREE.MathUtils.degToRad(3));
    if (Math.abs(p.y) > maxY) {
      const h = Math.sqrt(1 - maxY * maxY) / Math.max(1e-6, Math.hypot(p.x, p.z));
      p.set(p.x * h, Math.sign(p.y) * maxY, p.z * h);
    }
    this.eye.copy(p.multiplyScalar(d));
    this.applyRig();
  }

  /** Screen position (px) of a fossil site now, or null if it is behind the globe / hidden. */
  fossilScreen(i: number): [number, number] | null {
    if (!this.fossils || !this.fossils.points.visible) return null;
    return this.screen(this.fossils.worldPos(i, this.rotData));
  }

  /** Glide the view to a direction (world space) at a height above the ground (globe units). */
  flyTo(dir: THREE.Vector3, alt: number) {
    this.focus = null;
    this.spin = null;
    this.opts.follow = false;
    this.flight = { dir: dir.clone().normalize(), alt };
  }
  private flight: { dir: THREE.Vector3; alt: number } | null = null;

  /** Index of the fossil site nearest a canvas point, or -1. */
  pickFossil(x: number, y: number, radius: number): number {
    if (!this.fossils || !this.fossils.points.visible) return -1;
    return this.fossils.pick(x, y, this.rotData, this.camera, this.container.clientWidth, this.container.clientHeight, radius);
  }

  setTiles(tl: Tiles) {
    const tex = new THREE.DataArrayTexture(tl.data, tl.size, tl.size, tl.boxes.length);
    tex.format = THREE.RedFormat;
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    const u = this.plateUniforms;
    u.uTiles.value = tex;
    tl.boxes.slice(0, 8).forEach((b, i) => (u.uTileBox.value as THREE.Vector4[])[i].set(b.lat0, b.lon0, b.lat1, b.lon1));
    u.uTileCount.value = Math.min(8, tl.boxes.length);
  }

  /** Pins for featured places, and landmark labels that appear when they were built. */
  setPlaces(places: Place[], onSelect: (p: Place) => void) {
    this.placeLayer = document.createElement("div");
    this.placeLayer.className = "place-layer";
    this.container.appendChild(this.placeLayer);
    for (const p of places) {
      const a = this.data.manifest.places?.find((x) => x.id === p.id);
      if (!a) continue;
      const el = document.createElement("button");
      el.className = "place-pin";
      el.innerHTML = `<span class="pin-dot"></span><span class="pin-label">${p.name}</span>`;
      el.title = `${p.name}: see its story`;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onSelect(p);
      });
      this.placeLayer.appendChild(el);
      this.pins.push({ el, series: a.series, xyz: latLonToXyz(p.lat, p.lon), crustAge: a.crustAge });
      for (const lm of p.landmarks) {
        const le = document.createElement("div");
        le.className = "landmark";
        this.placeLayer.appendChild(le);
        this.landmarks.push({ el: le, series: a.series, xyz: latLonToXyz(lm.lat, lm.lon), lm });
      }
    }
  }

  /** Fly to a place and keep it centred as its plate moves; null releases the camera.
   *  keepDistance: turn toward it without changing the zoom. */
  focusPlace(p: Place | null, keepDistance = false) {
    if (!p) {
      this.focus = null;
      return;
    }
    const a = this.data.manifest.places?.find((x) => x.id === p.id);
    if (!a) return;
    const dist = keepDistance ? this.eye.length() : 1.0 + p.tileDeg * 0.022;
    this.focus = { id: p.id, series: a.series, xyz: latLonToXyz(p.lat, p.lon), fly: true, dist };
  }

  get focused() {
    return this.focus !== null;
  }

  get focusedId() {
    return this.focus?.id ?? null;
  }

  private updateTerrain(t: number, cl: Climate) {
    const u = this.plateUniforms;
    const tr = this.terrain;
    if (!tr) return;
    const ages = tr.ages;
    let i = 0;
    while (i < ages.length - 2 && ages[i + 1] < t) i++;
    const a = Math.min(1, Math.max(0, (t - ages[i]) / (ages[i + 1] - ages[i])));
    u.uLayerA.value = i;
    u.uLayerB.value = i + 1;
    u.uLayerMix.value = a;
    const last = ages[ages.length - 1];
    // fade the terrain in after loading, and out beyond the oldest snapshot
    u.uTerrain.value = this.terrainFade * Math.min(1, Math.max(0, 1 - (t - last) / 60));
    u.uPresentW.value = Math.min(1, Math.max(0, 1 - (t - 1) / 2));
    u.uSeaLevel.value = cl.seaLevel;
  }

  setState(t: number, rotations: Float32Array, cl: Climate) {
    this.lastT = t;
    this.lastClimate = cl;
    this.updateTerrain(t, cl);
    this.rotData.set(rotations);
    this.rotTex.needsUpdate = true;
    const u = this.plateUniforms;
    u.uTime.value = t;
    u.uIceN.value = cl.iceNorth;
    u.uIceS.value = cl.iceSouth;
    u.uVeg.value = cl.vegetation;
    u.uHypo.value = cl.hypothetical;
    u.uArchean.value = cl.archean;
    u.uLava.value = cl.lava;

    const sky = new THREE.Color(0.35, 0.6, 1.0)
      .lerp(new THREE.Color(1.0, 0.62, 0.3), cl.archean * 0.8)
      .lerp(new THREE.Color(1.0, 0.3, 0.1), cl.lava);
    this.atmoUniforms.uColor.value.copy(sky);

    // Cities ride on their plates.
    const pos = this.cityPoints.geometry.getAttribute("position") as THREE.BufferAttribute;
    this.data.manifest.cities.forEach((c, i) => {
      this.cityVisible[i] = t <= Math.min(c.crustAge, this.data.manifest.maxTime);
      // a city whose ground doesn't exist yet is parked inside the globe (hidden by depth)
      const v = this.cityVisible[i]
        ? toThree(rotate(rotations, c.series * 4, latLonToXyz(c.lat, c.lon))).multiplyScalar(R_LINES + 0.002)
        : new THREE.Vector3();
      pos.setXYZ(i, v.x, v.y, v.z);
    });
    pos.needsUpdate = true;
    this.updateFollowTarget(t, rotations);
    this.curT = t;
    for (const m of this.landmarks) {
      const st = landmarkState(m.lm, t);
      m.el.dataset.state = st;
      m.el.textContent = st === "building" ? `${m.lm.name} (under construction)` : st === "gone" ? `${m.lm.name} (ruins)` : m.lm.name;
    }
  }

  /** Present-day position of the globe point under a screen coordinate, if any. */
  pick(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1), new THREE.Vector3());
    return hit;
  }

  render(clock: number) {
    // real elapsed time (capped at 0.5 s) so camera moves keep pace even on slow devices
    const dt = Math.min(0.5, Math.max(0, clock - this.lastFrame));
    this.lastFrame = clock;
    if (this.focus) {
      // keep the place centred as its plate moves; on first selection also fly down
      const f = this.focus;
      const target = toThree(rotate(this.rotData, f.series * 4, f.xyz)).normalize();
      let d = this.eye.length();
      const cur = this.eye.clone().normalize();
      if (f.fly) {
        // fly in, then lock on
        cur.lerp(target, 1 - Math.exp(-dt * 2.2)).normalize();
        if (!f.userZoomed) d += (f.dist - d) * (1 - Math.exp(-dt * 1.8));
        if ((f.userZoomed || Math.abs(d - f.dist) < 0.003) && cur.dot(target) > 0.9999) f.fly = false;
      } else {
        // locked: the camera rides exactly with the place as its plate moves
        cur.copy(target);
      }
      this.eye.copy(cur.multiplyScalar(d));
    } else if (this.flight) {
      const f = this.flight;
      const cur = this.eye.clone().normalize();
      const k = 1 - Math.exp(-dt * 2.4);
      cur.lerp(f.dir, k).normalize();
      const alt = this.altitude();
      const na = Math.exp(Math.log(Math.max(alt, 1e-5)) + (Math.log(f.alt) - Math.log(Math.max(alt, 1e-5))) * k);
      this.eye.copy(cur.multiplyScalar(this.groundAt(cur) + na));
      if (cur.dot(f.dir) > 0.99999 && Math.abs(na - f.alt) / f.alt < 0.01) this.flight = null;
    } else if (this.spin) {
      // momentum after a flick, fading out over about a third of a second
      const w = this.spin.length();
      if (w < 0.01) this.spin = null;
      else {
        // spin rotates the camera direction about the axis (camera moves the same way it was dragged)
        this.orbitBy(new THREE.Quaternion().setFromAxisAngle(this.spin.clone().normalize(), w * dt));
        this.spin.multiplyScalar(Math.exp(-dt / 0.3));
      }
    } else if (this.opts.follow && this.followTarget.lengthSq() > 0) {
      // ease the camera toward the centre of the continents
      const d = this.eye.length();
      const cur = this.eye.clone().normalize();
      const k = 1 - Math.exp(-dt * 1.2);
      cur.lerp(this.followTarget, k).normalize();
      this.eye.copy(cur.multiplyScalar(d));
    }
    if (this.opts.autoRotate && !this.opts.follow && !this.focus) this.eye.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.05);
    if (this.orient) {
      const k = 1 - Math.exp(-dt * 5);
      let dh = this.orient.h - this.heading;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      this.heading += dh * k;
      this.tilt += (this.orient.t - this.tilt) * k;
      if (Math.abs(dh) < 0.002 && Math.abs(this.tilt - this.orient.t) < 0.002) this.orient = null;
    }
    this.glideCenter(dt);
    if (this.terrain && this.terrainFade < 1 && this.lastClimate) {
      this.terrainFade = Math.min(1, this.terrainFade + dt / 1.2);
      this.updateTerrain(this.lastT, this.lastClimate);
    }
    // Zoom down to ~1 km above the actual ground (mountains included), never into it.
    const groundR = this.groundUnder();
    const minR = groundR + 0.00016;
    if (this.eye.length() < minR) this.eye.setLength(minR);
    if (this.eye.length() > 9) this.eye.setLength(9);
    // the higher you go, the less tilt is allowed (eases back to straight down)
    if (this.tilt > this.maxTilt()) this.tilt += (this.maxTilt() - this.tilt) * (1 - Math.exp(-dt * 4));
    this.applyRig();
    // Near/far planes follow the altitude: up close the near plane must be tiny or the ground
    // gets clipped (you'd see inside the globe); the far plane only needs to reach the horizon.
    const d2 = this.camera.position.length();
    const alt = Math.max(1e-5, d2 - this.groundAt(this.camera.position.clone().normalize()));
    const horizon = Math.sqrt(Math.max(0, d2 * d2 - 1)) + 1.2;
    this.camera.near = Math.min(0.01, Math.max(3e-6, alt * 0.25));
    this.camera.far = Math.min(200, horizon + 0.5);
    this.camera.updateProjectionMatrix();
    // stars ride with the camera, inside the far plane
    this.stars.position.copy(this.camera.position);
    this.stars.scale.setScalar((this.camera.far * 0.9) / 100);

    // Sun comes from over the viewer's upper-left shoulder so the visible side is always lit.
    this.sunDir.set(-0.55, 0.55, 0.9).normalize().applyQuaternion(this.camera.quaternion);
    this.oceanUniforms.uClock.value = clock;

    this.ghost.visible = this.opts.showPresent;
    this.grid.visible = this.opts.showGrid;
    this.cityPoints.visible = this.opts.showCities;
    this.camDist.value = this.eye.length();
    // Detailed terrain (real elevation, today's positions) for the last ~500,000 years, while
    // plates have moved only a few km; today's satellite colours only for the last ~200 years
    // (earlier: natural colours with that era's sea level and ice - no modern cities)
    const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
    const sat = this.opts.satellite ? clamp01((0.6 - this.curT) / 0.3) : 0;
    this.detail.opacity = sat;
    this.detail.imagery = clamp01((0.0003 - this.curT) / 0.0002);
    if (this.lastClimate) {
      this.detail.seaLevel = this.lastClimate.seaLevel;
      this.detail.iceN = this.lastClimate.iceNorth;
      this.detail.iceS = this.lastClimate.iceSouth;
    }
    this.camera.updateMatrixWorld();
    this.detail.update(this.camera, this.container.clientHeight);
    // today's coastline outlines are only a rough guide; hide them under real imagery
    (this.coastLines.material as THREE.ShaderMaterial).uniforms.uOpacity.value = 1 - sat;
    this.renderer.render(this.scene, this.camera);
    this.updateLabels();
    this.updatePlaceLabels();
  }

  private screen(v: THREE.Vector3): [number, number] | null {
    // visible if the point is on the camera's side of the horizon
    if (v.dot(this.camera.position) <= v.lengthSq() * 1.0005) return null;
    const p = v.clone().project(this.camera);
    if (p.z > 1) return null;
    return [((p.x + 1) / 2) * this.container.clientWidth, ((1 - p.y) / 2) * this.container.clientHeight];
  }

  private updatePlaceLabels() {
    if (!this.placeLayer) return;
    const R = R_LINES + 0.003;
    for (const pin of this.pins) {
      const s = this.curT <= pin.crustAge ? this.screen(toThree(rotate(this.rotData, pin.series * 4, pin.xyz)).multiplyScalar(R)) : null;
      pin.el.hidden = !s;
      if (s) pin.el.style.transform = `translate(${s[0]}px, ${s[1]}px)`;
    }
    const close = this.camDist.value < 1.25;
    const placed: [number, number, number, number][] = this.pins
      .filter((p) => !p.el.hidden)
      .map((p) => {
        const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(p.el.style.transform);
        return m ? [+m[1] - 10, +m[2] - 10, +m[1] + 110, +m[2] + 10] : [0, 0, 0, 0];
      });
    const items: { m: Globe["landmarks"][number]; s: [number, number] }[] = [];
    for (const m of this.landmarks) {
      const st = m.el.dataset.state;
      const s = close && st !== "none" ? this.screen(toThree(rotate(this.rotData, m.series * 4, m.xyz)).multiplyScalar(R)) : null;
      m.el.hidden = !s;
      if (s) items.push({ m, s });
    }
    // stack labels that would overlap (landmarks in one city are often a few km apart)
    items.sort((a, b) => a.s[1] - b.s[1]);
    for (const { m, s } of items) {
      const w = (m.el.textContent?.length ?? 10) * 6.6 + 16;
      let y = s[1];
      for (let k = 0; k < 8; k++) {
        const hit = placed.some(([x0, y0, x1, y1]) => s[0] < x1 && s[0] + w > x0 && y - 8 < y1 && y + 8 > y0);
        if (!hit) break;
        y += 17;
      }
      placed.push([s[0], y - 8, s[0] + w, y + 8]);
      m.el.style.transform = `translate(${s[0]}px, ${y}px)`;
    }
  }

  private updateLabels() {
    const show = this.opts.showCities;
    this.labelLayer.style.display = show ? "" : "none";
    if (!show) return;
    const pos = this.cityPoints.geometry.getAttribute("position") as THREE.BufferAttribute;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const camDir = this.eye.clone().normalize();
    const v = new THREE.Vector3();
    for (let i = 0; i < this.cityLabels.length; i++) {
      v.fromBufferAttribute(pos, i);
      const facing = v.clone().normalize().dot(camDir);
      const el = this.cityLabels[i];
      if (facing < 0.15 || !this.cityVisible[i] || v.dot(this.camera.position) <= v.lengthSq() * 1.0005) {
        el.style.display = "none";
        continue;
      }
      v.project(this.camera);
      el.style.display = "";
      el.style.opacity = String(Math.min(1, (facing - 0.15) * 4));
      el.style.transform = `translate(${((v.x + 1) / 2) * w + 6}px, ${((1 - v.y) / 2) * h - 8}px)`;
    }
  }
}
