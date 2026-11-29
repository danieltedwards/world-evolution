import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Climate } from "./climate";
import { EarthData, Terrain, latLonToXyz, rotate } from "./data";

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
in vec3 vPresent;
in vec3 vPaleo;
flat in float vKind;
out vec4 outColor;
${NOISE}
const float PI = 3.14159265;
// terrain is stored as v = 128 + sign(e) * 127 * sqrt(|e| / 6000 m)
float decodeE(float v){ float d = v * 255.0 - 128.0; return sign(d) * (d * d) / (127.0 * 127.0) * 6000.0; }
float elevAt(vec2 uv){
  float e = mix(decodeE(texture(uPaleo, vec3(uv, uLayerA)).r), decodeE(texture(uPaleo, vec3(uv, uLayerB)).r), uLayerMix);
  if (uPresentW > 0.0) e = mix(e, decodeE(texture(uPresentTex, uv).r), uPresentW);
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
uniform float uTerrain, uPresentW;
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
  readonly controls: OrbitControls;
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
  private featCentroid: Float32Array; // per land feature: present-day centroid xyz * area
  private followTarget = new THREE.Vector3();
  private lastFrame = 0;
  /** Called when the user grabs the globe (so the UI can switch off follow mode). */
  onUserRotate: () => void = () => {};
  opts: GlobeOptions = { follow: true, showCities: true, showPresent: false, showGrid: true, autoRotate: false };

  constructor(private container: HTMLElement, private data: EarthData) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x03050b);
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.01, 200);
    const start = toThree(latLonToXyz(15, 10)).multiplyScalar(3.6);
    this.camera.position.copy(start);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.06;
    this.controls.maxDistance = 9;
    this.controls.autoRotateSpeed = 0.4;
    // dragging the globe (not wheel-zooming) hands the camera back to the user
    this.renderer.domElement.addEventListener("pointerdown", () => this.onUserRotate());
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
        },
        transparent: true,
        depthWrite: false,
      });
    const lines = new THREE.LineSegments(lineGeo, makeLineMat(0, R_LINES));
    this.ghost = new THREE.LineSegments(lineGeo, makeLineMat(1, R_LINES + 0.001));
    lines.frustumCulled = this.ghost.frustumCulled = false;
    this.scene.add(lines, this.ghost);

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
    this.scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x8899bb, size: 1.2, sizeAttenuation: false })));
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

  private resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Point the camera at a present-day lat/lon. */
  lookAt(lat: number, lon: number) {
    const d = this.camera.position.length();
    this.camera.position.copy(toThree(latLonToXyz(lat, lon)).multiplyScalar(d));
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
    const dt = Math.min(0.1, clock - this.lastFrame);
    this.lastFrame = clock;
    if (this.opts.follow && this.followTarget.lengthSq() > 0) {
      // ease the camera toward the centre of the continents
      const d = this.camera.position.length();
      const cur = this.camera.position.clone().normalize();
      const k = 1 - Math.exp(-dt * 1.2);
      cur.lerp(this.followTarget, k).normalize();
      this.camera.position.copy(cur.multiplyScalar(d));
    }
    this.controls.autoRotate = this.opts.autoRotate && !this.opts.follow;
    if (this.terrain && this.terrainFade < 1 && this.lastClimate) {
      this.terrainFade = Math.min(1, this.terrainFade + dt / 1.2);
      this.updateTerrain(this.lastT, this.lastClimate);
    }
    // Scale drag and zoom by the camera's height above the surface, so the ground
    // stays under your finger when zoomed in (OrbitControls rotates by a fixed
    // angle per pixel, which sweeps across continents when you're close).
    const dist = this.camera.position.length();
    const h = dist - 1;
    this.controls.rotateSpeed = Math.min(1, 0.12 * h * (1 + 0.5 * h * h));
    // each zoom step changes the height above the ground by a similar fraction
    this.controls.zoomSpeed = Math.min(2, Math.max(0.15, (2.5 * h) / dist));
    this.controls.update();

    // Sun comes from over the viewer's upper-left shoulder so the visible side is always lit.
    this.sunDir.set(-0.55, 0.55, 0.9).normalize().applyQuaternion(this.camera.quaternion);
    this.oceanUniforms.uClock.value = clock;

    this.ghost.visible = this.opts.showPresent;
    this.grid.visible = this.opts.showGrid;
    this.cityPoints.visible = this.opts.showCities;
    this.renderer.render(this.scene, this.camera);
    this.updateLabels();
  }

  private updateLabels() {
    const show = this.opts.showCities;
    this.labelLayer.style.display = show ? "" : "none";
    if (!show) return;
    const pos = this.cityPoints.geometry.getAttribute("position") as THREE.BufferAttribute;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const camDir = this.camera.position.clone().normalize();
    const v = new THREE.Vector3();
    for (let i = 0; i < this.cityLabels.length; i++) {
      v.fromBufferAttribute(pos, i);
      const facing = v.clone().normalize().dot(camDir);
      const el = this.cityLabels[i];
      if (facing < 0.15 || !this.cityVisible[i]) {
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
