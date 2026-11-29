import { EVENTS, EarthEvent, KIND_COLORS } from "./events";
import { EARTH_AGE, UNITS, Unit, formatTick, formatTime } from "./geotime";

// A zoomable, pannable geological timeline.
//  - Left = older, right = present.
//  - Mouse wheel / pinch zooms around the cursor; drag pans; click sets the time.
//  - The strip underneath is a logarithmic overview of all 4.54 billion years.

const MIN_SPAN = 1e-5; // Ma (10 years)
// Layout (CSS px). Bands and event targets get taller on narrow (touch) screens.
let AXIS_H = 18;
let EVENT_Y = 22;
let EVENT_H = 24;
let DIV_Y = EVENT_Y + EVENT_H + 2;
const DIV_H = 18; // animal-diversity sparkline row
let BAND_Y = DIV_Y + DIV_H + 4;
let BAND_H = 17;
const BAND_GAP = 2;
let MAIN_H = BAND_Y + 4 * (BAND_H + BAND_GAP) + 2;
let OV_H = 24;
let HIT = 8; // px tolerance for tapping events / the playhead

function setLayout(compact: boolean) {
  AXIS_H = compact ? 20 : 18;
  EVENT_Y = AXIS_H + 4;
  EVENT_H = compact ? 28 : 24;
  DIV_Y = EVENT_Y + EVENT_H + 2;
  BAND_Y = DIV_Y + DIV_H + 4;
  BAND_H = compact ? 24 : 17;
  MAIN_H = BAND_Y + 4 * (BAND_H + BAND_GAP) + 2;
  OV_H = compact ? 28 : 24;
  HIT = compact ? 16 : 8;
}
const LOG_MIN = 1; // log10(10 years)
const LOG_MAX = Math.log10(EARTH_AGE * 1e6);

export interface TimelineCallbacks {
  onTime(t: number): void;
  onEvent(e: EarthEvent): void;
  /** A geologic unit band was tapped. */
  onUnit(u: Unit): void;
}

export class Timeline {
  start = EARTH_AGE; // older edge of the view (Ma)
  end = 0; // younger edge (Ma)
  t = 0;
  selected: Unit | null = null;
  private main: HTMLCanvasElement;
  private ov: HTMLCanvasElement;
  private tip: HTMLDivElement;
  private dirty = true;
  private w = 800;
  private tween: { s0: number; e0: number; s1: number; e1: number; t0: number; dur: number } | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private drag: { mode: "pending" | "headPending" | "pan" | "scrub" | "pinch"; x0: number; s0: number; e0: number; d0?: number } | null = null;

  constructor(host: HTMLElement, private cb: TimelineCallbacks) {
    this.main = document.createElement("canvas");
    this.main.className = "tl-main";
    this.ov = document.createElement("canvas");
    this.ov.className = "tl-overview";
    this.tip = document.createElement("div");
    this.tip.className = "tl-tip";
    host.append(this.main, this.ov, this.tip);
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.bind();
  }

  // ------------------------------------------------------------------ geometry
  private x(t: number) {
    return ((this.start - t) / (this.start - this.end)) * this.w;
  }
  private tAt(x: number) {
    return this.start - (x / this.w) * (this.start - this.end);
  }
  private ovX(t: number) {
    const y = Math.log10(Math.max(t * 1e6, 10));
    return ((LOG_MAX - y) / (LOG_MAX - LOG_MIN)) * this.w;
  }
  private ovT(x: number) {
    const y = LOG_MAX - (x / this.w) * (LOG_MAX - LOG_MIN);
    const t = Math.pow(10, y) / 1e6;
    return x >= this.w - 1 ? 0 : t;
  }

  private resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = this.main.parentElement!.clientWidth;
    setLayout(this.w < 720 || window.matchMedia("(pointer: coarse)").matches);
    for (const [c, h] of [[this.main, MAIN_H], [this.ov, OV_H]] as const) {
      c.width = Math.round(this.w * dpr);
      c.height = Math.round(h * dpr);
      c.style.width = `${this.w}px`;
      c.style.height = `${h}px`;
      c.getContext("2d")!.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    this.dirty = true;
  }

  // ------------------------------------------------------------------ view control
  private clampView(s: number, e: number): [number, number] {
    let span = Math.min(Math.max(s - e, MIN_SPAN), EARTH_AGE);
    let c = (s + e) / 2;
    c = Math.min(Math.max(c, span / 2), EARTH_AGE - span / 2);
    return [c + span / 2, c - span / 2];
  }

  setView(s: number, e: number, animate = true) {
    [s, e] = this.clampView(s, e);
    if (animate) {
      this.tween = { s0: this.start, e0: this.end, s1: s, e1: e, t0: performance.now(), dur: 700 };
    } else {
      this.tween = null;
      this.start = s;
      this.end = e;
    }
    this.dirty = true;
  }

  setTime(t: number, follow = true) {
    this.t = Math.min(Math.max(t, 0), EARTH_AGE);
    if (follow && !this.tween) {
      const span = this.start - this.end;
      // keep the playhead inside the view while playing
      if (this.t > this.start - span * 0.02 || this.t < this.end + span * 0.02) {
        const s = this.t + span * 0.5;
        [this.start, this.end] = this.clampView(s, s - span);
      }
    }
    this.dirty = true;
  }

  private diversity: { max: number; min: number; genera: number }[] = [];
  private divPeak = 1;

  /** Range-through genus counts per stage (Paleobiology Database). */
  setDiversity(d: { max: number; min: number; genera: number }[]) {
    this.diversity = d;
    this.divPeak = Math.max(1, ...d.map((x) => x.genera));
    this.dirty = true;
  }

  private diversityAt(t: number) {
    return this.diversity.find((d) => t <= d.max && t >= d.min) ?? null;
  }

  select(u: Unit | null) {
    this.selected = u;
    this.dirty = true;
  }

  get span() {
    return this.start - this.end;
  }

  // ------------------------------------------------------------------ input
  private bind() {
    const m = this.main;
    m.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      const rect = m.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) {
        const dt = (ev.deltaX / this.w) * this.span;
        this.setView(this.start - dt, this.end - dt, false);
        return;
      }
      const tc = this.tAt(x);
      const f = Math.exp(ev.deltaY * (ev.deltaMode === 1 ? 0.05 : 0.0018));
      this.setView(tc + (this.start - tc) * f, tc + (this.end - tc) * f, false);
    }, { passive: false });

    m.addEventListener("pointerdown", (ev) => {
      m.setPointerCapture(ev.pointerId);
      const x = this.localX(ev);
      this.pointers.set(ev.pointerId, { x, y: ev.clientY });
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.drag = { mode: "pinch", x0: (a.x + b.x) / 2, s0: this.start, e0: this.end, d0: Math.abs(a.x - b.x) };
        return;
      }
      // The axis strip scrubs straight away. Near the playhead, a drag scrubs but a
      // tap still selects whatever is under the finger.
      const onAxis = ev.offsetY < AXIS_H;
      const nearHead = Math.abs(x - this.x(this.t)) < Math.max(10, HIT);
      this.drag = { mode: onAxis ? "scrub" : nearHead ? "headPending" : "pending", x0: x, s0: this.start, e0: this.end };
      if (onAxis) this.cb.onTime(this.tAt(x));
    });

    m.addEventListener("pointermove", (ev) => {
      const x = this.localX(ev);
      if (this.pointers.has(ev.pointerId)) this.pointers.set(ev.pointerId, { x, y: ev.clientY });
      const d = this.drag;
      if (!d) {
        this.hover(x, ev.offsetY, ev.clientX, ev.clientY);
        return;
      }
      this.tip.style.display = "none";
      if (d.mode === "pinch" && this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const dist = Math.max(10, Math.abs(a.x - b.x));
        const f = d.d0! / dist;
        const tc = d.s0 - (d.x0 / this.w) * (d.s0 - d.e0);
        this.setView(tc + (d.s0 - tc) * f, tc + (d.e0 - tc) * f, false);
      } else if (d.mode === "scrub") {
        this.cb.onTime(Math.min(Math.max(this.tAt(x), this.end), this.start));
      } else {
        if (d.mode === "headPending" && Math.abs(x - d.x0) > 3) {
          d.mode = "scrub";
          this.cb.onTime(Math.min(Math.max(this.tAt(x), this.end), this.start));
          return;
        }
        if (d.mode === "pending" && Math.abs(x - d.x0) > 4) d.mode = "pan";
        if (d.mode === "pan") {
          const dt = ((x - d.x0) / this.w) * (d.s0 - d.e0);
          this.setView(d.s0 + dt, d.e0 + dt, false);
        }
      }
    });

    const up = (ev: PointerEvent) => {
      const d = this.drag;
      this.pointers.delete(ev.pointerId);
      if (this.pointers.size > 0) return;
      this.drag = null;
      if (d?.mode === "pending" || d?.mode === "headPending") {
        const x = this.localX(ev);
        const e = this.eventAt(x, ev.offsetY);
        const u = e ? null : this.unitAt(x, ev.offsetY);
        if (e) this.cb.onEvent(e);
        else if (u) {
          this.selected = u;
          this.dirty = true;
          this.cb.onUnit(u);
        } else this.cb.onTime(this.tAt(x));
      }
    };
    m.addEventListener("pointerup", up);
    m.addEventListener("pointercancel", up);
    m.addEventListener("pointerleave", () => (this.tip.style.display = "none"));

    m.addEventListener("dblclick", (ev) => {
      const u = this.unitAt(this.localX(ev), ev.offsetY);
      if (u) {
        const pad = (u.start - u.end) * 0.04;
        this.setView(u.start + pad, u.end - pad);
      }
    });

    // overview: click/drag to jump
    let ovDown = false;
    const ovJump = (ev: PointerEvent) => {
      const t = this.ovT(this.localX(ev, this.ov));
      const span = Math.min(this.span, Math.max(t * 1.2, MIN_SPAN * 10));
      this.setView(t + span / 2, t - span / 2, false);
      this.cb.onTime(t);
    };
    this.ov.addEventListener("pointerdown", (ev) => {
      ovDown = true;
      this.ov.setPointerCapture(ev.pointerId);
      ovJump(ev);
    });
    this.ov.addEventListener("pointermove", (ev) => ovDown && ovJump(ev));
    this.ov.addEventListener("pointerup", () => (ovDown = false));
  }

  private localX(ev: PointerEvent | MouseEvent, el: HTMLElement = this.main) {
    return ev.clientX - el.getBoundingClientRect().left;
  }

  private bandRow(y: number): number {
    if (y < BAND_Y) return -1;
    const r = Math.floor((y - BAND_Y) / (BAND_H + BAND_GAP));
    return r <= 3 ? r : -1;
  }

  private unitAt(x: number, y: number): Unit | null {
    const row = this.bandRow(y);
    if (row < 0) return null;
    const t = this.tAt(x);
    return UNITS.find((u) => u.level === row && t <= u.start && t >= u.end) ?? null;
  }

  private eventAt(x: number, y: number): EarthEvent | null {
    if (y < EVENT_Y - 2 || y > EVENT_Y + EVENT_H) return null;
    let best: EarthEvent | null = null, bd = HIT;
    for (const e of EVENTS) {
      const d = Math.abs(this.x(e.t) - x);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  private hover(x: number, y: number, cx: number, cy: number) {
    if (y >= DIV_Y && y < DIV_Y + DIV_H && this.diversity.length) {
      const d = this.diversityAt(this.tAt(x));
      if (d) {
        this.tip.innerHTML = `<b>${d.genera.toLocaleString()} animal genera</b><span>${formatTick(d.max)} – ${formatTick(d.min)}</span><p>Known from the fossil record in this stage. Dips mark mass extinctions.</p><em>Paleobiology Database</em>`;
        this.tip.style.display = "block";
        const r = this.tip.getBoundingClientRect();
        this.tip.style.left = `${Math.min(window.innerWidth - r.width - 8, Math.max(8, cx - r.width / 2))}px`;
        this.tip.style.top = `${cy - r.height - 14}px`;
        return;
      }
    }
    const e = this.eventAt(x, y);
    const u = e ? null : this.unitAt(x, y);
    let html = "";
    if (e) html = `<b>${e.title}</b><span>${formatTime(e.t, false)}</span><p>${e.text}</p><em>Click to jump here</em>`;
    else if (u) html = `<b>${u.name}</b><span>${formatTick(u.start)} – ${formatTick(u.end)}</span><em>Click for details</em>`;
    if (!html) {
      this.tip.style.display = "none";
      this.main.style.cursor = Math.abs(x - this.x(this.t)) < 10 ? "ew-resize" : "grab";
      return;
    }
    this.main.style.cursor = "pointer";
    this.tip.innerHTML = html;
    this.tip.style.display = "block";
    const r = this.tip.getBoundingClientRect();
    this.tip.style.left = `${Math.min(window.innerWidth - r.width - 8, Math.max(8, cx - r.width / 2))}px`;
    this.tip.style.top = `${cy - r.height - 14}px`;
  }

  // ------------------------------------------------------------------ drawing
  frame(now: number) {
    if (this.tween) {
      const k = Math.min(1, (now - this.tween.t0) / this.tween.dur);
      const ease = 1 - Math.pow(1 - k, 3);
      // interpolate in log-span so zooming feels uniform
      const tw = this.tween;
      const span0 = tw.s0 - tw.e0, span1 = tw.s1 - tw.e1;
      const span = Math.exp(Math.log(span0) + (Math.log(span1) - Math.log(span0)) * ease);
      const c0 = (tw.s0 + tw.e0) / 2, c1 = (tw.s1 + tw.e1) / 2;
      const c = c0 + (c1 - c0) * ease;
      this.start = c + span / 2;
      this.end = c - span / 2;
      if (k >= 1) this.tween = null;
      this.dirty = true;
    }
    if (!this.dirty) return;
    this.dirty = false;
    this.drawMain();
    this.drawOverview();
  }

  private drawMain() {
    const g = this.main.getContext("2d")!;
    const w = this.w;
    g.clearRect(0, 0, w, MAIN_H);

    // ticks
    const target = Math.max(4, w / 110);
    const raw = this.span / target;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
    g.font = `${HIT > 8 ? 12 : 11}px system-ui, sans-serif`;
    g.textBaseline = "middle";
    g.fillStyle = "rgba(200,215,235,0.75)";
    g.strokeStyle = "rgba(200,215,235,0.12)";
    g.lineWidth = 1;
    for (let tk = Math.ceil(this.end / step) * step; tk <= this.start; tk += step) {
      const x = Math.round(this.x(tk)) + 0.5;
      g.beginPath();
      g.moveTo(x, AXIS_H - 4);
      g.lineTo(x, MAIN_H);
      g.stroke();
      const label = formatTick(Math.abs(tk) < step * 1e-6 ? 0 : tk, step);
      const tw = g.measureText(label).width;
      if (x - tw / 2 > 0 && x + tw / 2 < w) g.fillText(label, x - tw / 2, AXIS_H / 2);
    }

    // geologic bands
    for (let level = 0; level <= 3; level++) {
      const y = BAND_Y + level * (BAND_H + BAND_GAP);
      g.fillStyle = "rgba(255,255,255,0.04)";
      g.fillRect(0, y, w, BAND_H);
      for (const u of UNITS) {
        if (u.level !== level || u.end > this.start || u.start < this.end) continue;
        const x0 = Math.max(0, this.x(u.start)), x1 = Math.min(w, this.x(u.end));
        if (x1 - x0 < 0.5) continue;
        g.fillStyle = u.color;
        g.globalAlpha = 0.85;
        g.fillRect(x0, y, x1 - x0, BAND_H);
        g.globalAlpha = 1;
        g.fillStyle = "rgba(0,0,0,0.35)";
        g.fillRect(x1 - 1, y, 1, BAND_H);
        const tw = g.measureText(u.name).width;
        if (x1 - x0 > tw + 8) {
          g.fillStyle = "#10141c";
          const cx = Math.min(Math.max((x0 + x1) / 2, x0 + tw / 2 + 4), x1 - tw / 2 - 4);
          g.fillText(u.name, cx - tw / 2, y + BAND_H / 2 + 0.5);
        }
      }
    }

    // animal diversity through time (filled sparkline, scaled to the all-time peak)
    if (this.diversity.length) {
      g.save();
      g.fillStyle = "rgba(255,255,255,0.04)";
      g.fillRect(0, DIV_Y, w, DIV_H);
      g.beginPath();
      g.moveTo(0, DIV_Y + DIV_H);
      let started = false;
      for (const d of this.diversity) {
        if (d.min > this.start || d.max < this.end) continue;
        const x0 = Math.max(0, this.x(d.max)), x1 = Math.min(w, this.x(d.min));
        const y = DIV_Y + DIV_H - (d.genera / this.divPeak) * (DIV_H - 2);
        if (!started) {
          g.lineTo(x0, DIV_Y + DIV_H);
          started = true;
        }
        g.lineTo(x0, y);
        g.lineTo(x1, y);
      }
      if (started) {
        const last = this.diversity.find((d) => d.min <= this.end) ?? this.diversity[this.diversity.length - 1];
        g.lineTo(Math.min(w, this.x(Math.max(last.min, this.end))), DIV_Y + DIV_H);
        g.closePath();
        g.fillStyle = "rgba(122, 214, 122, 0.45)";
        g.fill();
        g.strokeStyle = "rgba(160, 240, 160, 0.9)";
        g.lineWidth = 1;
        g.stroke();
      }
      g.fillStyle = "rgba(230,236,245,0.7)";
      g.font = "10px system-ui, sans-serif";
      g.fillText("Animal genera", 4, DIV_Y + 7);
      g.restore();
    }

    // events
    let lastLabelEnd = -Infinity;
    for (const e of EVENTS) {
      if (e.t > this.start || e.t < this.end) continue;
      const x = this.x(e.t);
      g.fillStyle = KIND_COLORS[e.kind];
      g.beginPath();
      g.arc(x, EVENT_Y + 6, HIT > 8 ? 5 : 4, 0, Math.PI * 2);
      g.fill();
      const tw = g.measureText(e.title).width;
      if (x - tw / 2 > lastLabelEnd + 6 && x + tw / 2 < w && x - tw / 2 > 0) {
        g.fillStyle = "rgba(230,236,245,0.85)";
        g.fillText(e.title, x - tw / 2, EVENT_Y + 18);
        lastLabelEnd = x + tw / 2;
      }
    }

    // selected unit
    const sel = this.selected;
    if (sel && sel.end <= this.start && sel.start >= this.end) {
      const y = BAND_Y + sel.level * (BAND_H + BAND_GAP);
      const x0 = Math.max(0, this.x(sel.start)), x1 = Math.min(w, this.x(sel.end));
      g.strokeStyle = "#ffffff";
      g.lineWidth = 2;
      g.strokeRect(x0 + 1, y + 1, Math.max(2, x1 - x0 - 2), BAND_H - 2);
    }

    // playhead
    const xp = this.x(this.t);
    if (xp >= -2 && xp <= w + 2) {
      g.fillStyle = "#ffffff";
      g.fillRect(Math.round(xp) - 1, AXIS_H - 2, 2, MAIN_H - AXIS_H + 2);
      g.beginPath();
      g.moveTo(xp - 6, 0);
      g.lineTo(xp + 6, 0);
      g.lineTo(xp, AXIS_H - 2);
      g.closePath();
      g.fill();
    }
  }

  private drawOverview() {
    const g = this.ov.getContext("2d")!;
    const w = this.w;
    g.clearRect(0, 0, w, OV_H);
    for (const u of UNITS) {
      if (u.level !== 1) continue;
      const x0 = this.ovX(u.start), x1 = this.ovX(Math.max(u.end, 1e-5));
      g.fillStyle = u.color;
      g.globalAlpha = 0.45;
      g.fillRect(x0, 4, x1 - x0, OV_H - 8);
    }
    g.globalAlpha = 1;
    g.font = "10px system-ui, sans-serif";
    g.textBaseline = "middle";
    g.fillStyle = "rgba(255,255,255,0.8)";
    for (const t of [1000, 100, 10, 1, 0.1, 0.01, 0.001, 0.0001]) {
      const x = this.ovX(t);
      g.fillRect(x, OV_H - 6, 1, 4);
      const label = formatTick(t);
      g.fillText(label, x + 3, OV_H / 2);
    }
    // view window
    const x0 = this.ovX(this.start), x1 = this.ovX(Math.max(this.end, 1e-5));
    g.strokeStyle = "rgba(255,255,255,0.9)";
    g.lineWidth = 1.5;
    g.strokeRect(x0, 1.5, Math.max(2, (this.end <= 0 ? w : x1) - x0), OV_H - 3);
    g.fillStyle = "rgba(255,255,255,0.08)";
    g.fillRect(x0, 1.5, Math.max(2, (this.end <= 0 ? w : x1) - x0), OV_H - 3);
    g.fillStyle = "#ffd36b";
    g.fillRect(this.ovX(this.t) - 1, 0, 2, OV_H);
  }
}
