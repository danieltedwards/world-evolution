import * as THREE from "three";
import { Fossils, latLonToXyz, rotate } from "./data";

// Fossil sites as glowing points. Each rides its tectonic plate (same rotation texture
// as the continents) and is visible while the current time falls inside its age range.

const MAX_GROUPS = 16;
const R = 1.0048;

const VERT = /* glsl */ `
uniform sampler2D uRot;
uniform float uTime, uPad, uScale, uCamDist;
uniform float uMask[${MAX_GROUPS}];
uniform vec3 uColor[${MAX_GROUPS}];
in float aSeries;
in vec2 aAge;
in float aGroup;
in float aCount;
out vec3 vColor;
out float vAlpha;
vec3 qrot(vec4 q, vec3 v){ return v + 2.0*cross(q.xyz, cross(q.xyz, v) + q.w*v); }
void main(){
  int g = int(aGroup + 0.5);
  // fade in/out around the age range so short-lived sites don't flicker while playing
  // (smoothstep needs edge0 < edge1, hence the 1.0 - ...)
  float a = (1.0 - smoothstep(aAge.x, aAge.x + uPad, uTime)) * smoothstep(aAge.y - uPad, aAge.y, uTime) * uMask[g];
  if (a <= 0.001) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  vec3 p = qrot(texelFetch(uRot, ivec2(int(aSeries + 0.5), 0), 0), normalize(position));
  vec3 w = vec3(p.x, p.z, -p.y) * ${R};
  // drawn on top of everything (including 3D terrain), so hide sites beyond the horizon here
  if (dot(w, cameraPosition) <= dot(w, w)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  gl_Position = projectionMatrix * modelViewMatrix * vec4(w, 1.0);
  // a little bigger when zoomed in, but capped so close-ups are not covered in dots
  float zoom = clamp(2.6 / max(uCamDist - 0.6, 0.15), 0.8, 1.5);
  gl_PointSize = (4.5 + 1.8 * log2(1.0 + aCount)) * uScale * zoom;
  vColor = uColor[g];
  vAlpha = a;
}
`;

const FRAG = /* glsl */ `
precision highp float;
in vec3 vColor;
in float vAlpha;
out vec4 outColor;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float core = smoothstep(1.0, 0.55, d);
  float rim = smoothstep(0.55, 0.75, d) * smoothstep(1.0, 0.8, d);
  vec3 c = mix(vColor, vec3(0.05), rim * 0.8);
  outColor = vec4(c, max(core, rim) * vAlpha * 0.95);
}
`;

export class FossilLayer {
  readonly points: THREE.Points;
  private uniforms: Record<string, THREE.IUniform>;
  private xyz: Float32Array; // present-day unit vectors
  mask: boolean[];
  private t = 0;
  private pad = 1;

  constructor(readonly data: Fossils, rotUniform: THREE.IUniform, camDist: THREE.IUniform) {
    const n = data.count;
    this.xyz = new Float32Array(n * 3);
    const series = new Float32Array(n);
    const group = new Float32Array(n);
    const count = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.xyz.set(latLonToXyz(data.pos[i * 2], data.pos[i * 2 + 1]), i * 3);
      group[i] = data.meta[i * 4];
      count[i] = data.meta[i * 4 + 1];
      series[i] = data.meta[i * 4 + 2];
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.xyz, 3));
    geo.setAttribute("aSeries", new THREE.BufferAttribute(series, 1));
    geo.setAttribute("aAge", new THREE.BufferAttribute(data.age, 2));
    geo.setAttribute("aGroup", new THREE.BufferAttribute(group, 1));
    geo.setAttribute("aCount", new THREE.BufferAttribute(count, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.1);

    this.mask = data.groups.map(() => true);
    const colors = Array.from({ length: MAX_GROUPS }, (_, i) => new THREE.Color(data.groups[i]?.color ?? "#fff"));
    this.uniforms = {
      uRot: rotUniform,
      uCamDist: camDist,
      uTime: { value: 0 },
      uPad: { value: 1 },
      uScale: { value: Math.min(window.devicePixelRatio, 2) },
      uMask: { value: Array.from({ length: MAX_GROUPS }, () => 1) },
      uColor: { value: colors },
    };
    this.points = new THREE.Points(
      geo,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 100; // after the terrain tiles
  }

  setTime(t: number, viewSpan: number) {
    this.t = t;
    // a little slack around each age range, scaled to the zoom of the timeline
    this.pad = Math.max(0.002, viewSpan * 0.006);
    this.uniforms.uTime.value = t;
    this.uniforms.uPad.value = this.pad;
  }

  setMask(mask: boolean[]) {
    this.mask = mask;
    (this.uniforms.uMask.value as number[]).forEach((_, i, a) => (a[i] = mask[i] === false ? 0 : 1));
  }

  private alive(i: number) {
    const a = this.data.age;
    return this.mask[this.data.meta[i * 4]] && this.t <= a[i * 2] + this.pad && this.t >= a[i * 2 + 1] - this.pad;
  }

  /** Occurrence counts per group for sites alive at the current time. */
  countsNow(): number[] {
    const out = this.data.groups.map(() => 0);
    const a = this.data.age, m = this.data.meta;
    for (let i = 0; i < this.data.count; i++) {
      if (this.t <= a[i * 2] + this.pad && this.t >= a[i * 2 + 1] - this.pad) out[m[i * 4]] += m[i * 4 + 1];
    }
    return out;
  }

  /** Occurrence counts per group for sites overlapping [end, start] (a geologic unit). */
  countsBetween(start: number, end: number): number[] {
    const out = this.data.groups.map(() => 0);
    const a = this.data.age, m = this.data.meta;
    for (let i = 0; i < this.data.count; i++) {
      if (a[i * 2 + 1] < start && a[i * 2] > end) out[m[i * 4]] += m[i * 4 + 1];
    }
    return out;
  }

  /** Nearest visible site to a screen point (px), or -1. */
  pick(x: number, y: number, rot: Float32Array, camera: THREE.Camera, w: number, h: number, radius: number): number {
    let best = -1, bd = radius * radius;
    const v = new THREE.Vector3();
    const cam = camera.position;
    const m = this.data.meta;
    for (let i = 0; i < this.data.count; i++) {
      if (!this.alive(i)) continue;
      const p = rotate(rot, m[i * 4 + 2] * 4, [this.xyz[i * 3], this.xyz[i * 3 + 1], this.xyz[i * 3 + 2]]);
      v.set(p[0], p[2], -p[1]).multiplyScalar(R);
      if (v.dot(cam) <= v.lengthSq()) continue; // behind the horizon
      v.project(camera);
      const sx = ((v.x + 1) / 2) * w, sy = ((1 - v.y) / 2) * h;
      const d = (sx - x) ** 2 + (sy - y) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  /** Human-readable details of a site. */
  describe(i: number) {
    const d = this.data;
    const g = d.groups[d.meta[i * 4]];
    const genera = [0, 1, 2].map((k) => d.genus[i * 3 + k]).filter((s) => s > 0).map((s) => d.strings[s - 1]);
    const fm = d.meta[i * 4 + 3];
    return {
      group: g,
      count: d.meta[i * 4 + 1],
      genera,
      formation: fm > 0 ? d.strings[fm - 1] : "",
      country: d.countries[i] ?? "",
      max: d.age[i * 2],
      min: d.age[i * 2 + 1],
      lat: d.pos[i * 2],
      lng: d.pos[i * 2 + 1],
    };
  }
}
