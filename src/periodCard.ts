import { EVENTS, EarthEvent, KIND_COLORS } from "./events";
import { UNITS, Unit, formatTick, formatTime } from "./geotime";
import { infoFor } from "./periods";

export interface CardActions {
  play(u: Unit): void;
  zoom(u: Unit): void;
  goTo(t: number): void;
  event(e: EarthEvent): void;
  closed(): void;
  /** Fossil occurrences per life group within a unit (empty until fossils load). */
  fossils?(u: Unit): { label: string; color: string; count: number }[];
}

/** Units that contain `u`, from the eon down (names de-duplicated: Hadean is an eon and an era). */
export function parentsOf(u: Unit): Unit[] {
  const out: Unit[] = [];
  for (let level = 0; level < u.level; level++) {
    const p = UNITS.find((x) => x.level === level && x.start >= u.start && x.end <= u.end);
    if (p && p.name !== u.name && !out.some((o) => o.name === p.name)) out.push(p);
  }
  return out;
}

/** The next level of subdivisions inside `u`. */
export function childrenOf(u: Unit): Unit[] {
  for (let level = u.level + 1; level <= 3; level++) {
    const kids = UNITS.filter((x) => x.level === level && x.start <= u.start && x.end >= u.end && x.name !== u.name);
    if (kids.length) return kids;
  }
  return [];
}

function duration(u: Unit): string {
  const d = u.start - u.end;
  if (d >= 1000) return `${+(d / 1000).toFixed(2)} billion years`;
  if (d >= 1) return `${+d.toFixed(d >= 10 ? 0 : 1)} million years`;
  return `${Math.round(d * 1000).toLocaleString()} thousand years`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export class PeriodCard {
  private el: HTMLElement;
  current: Unit | null = null;

  constructor(private actions: CardActions) {
    this.el = document.createElement("aside");
    this.el.id = "card";
    this.el.className = "panel-card";
    this.el.hidden = true;
    this.el.setAttribute("aria-live", "polite");
    document.body.appendChild(this.el);
    this.el.addEventListener("click", (ev) => this.onClick(ev));
    window.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && !this.el.hidden) this.close();
    });
  }

  get isOpen() {
    return !this.el.hidden;
  }

  open(u: Unit) {
    this.current = u;
    const info = infoFor(u.name, parentsOf(u).at(-1)?.name);
    const parents = parentsOf(u);
    const kids = childrenOf(u);
    const events = EVENTS.filter((e) => e.t <= u.start && e.t >= u.end);
    const levelName = ["Eon", "Era", "Period", "Epoch"][u.level];
    const fos = (this.actions.fossils?.(u) ?? []).filter((f) => f.count > 0).sort((a, b) => b.count - a.count);
    const fosMax = Math.max(1, ...fos.map((f) => f.count));
    const fact = (label: string, v?: string) => (v ? `<div><dt>${label}</dt><dd>${esc(v)}</dd></div>` : "");

    this.el.style.setProperty("--unit", u.color);
    this.el.classList.remove("collapsed");
    this.el.innerHTML = `
      <div class="card-mini">
        <div class="mini-text"><b>${esc(u.name)}</b><span class="mini-sub">${formatTick(u.start)} – ${formatTick(u.end)}</span></div>
        <button data-act="expand" class="mini-btn">Show ▴</button>
        <button class="card-close" data-act="close" aria-label="Close">✕</button>
      </div>
      <div class="card-head">
        <nav class="card-crumbs">${parents
          .map((p) => `<button data-unit="${esc(p.name)}" data-level="${p.level}">${esc(p.name)}</button>`)
          .join("<span>›</span>")}</nav>
        <button class="card-min" data-act="collapse" aria-label="Minimise">Minimise ▾</button>
        <button class="card-close" data-act="close" aria-label="Close">✕</button>
      </div>
      <h2><span class="card-swatch"></span>${esc(u.name)} <small>${levelName}</small></h2>
      <div class="card-dates">${formatTick(u.start)} – ${formatTick(u.end)} · lasted ${duration(u)}</div>
      <div class="card-actions">
        <button data-act="play">▶ Play through it</button>
        <button data-act="zoom">Zoom timeline</button>
        <button data-act="start">Go to start</button>
      </div>
      <p class="card-summary">${esc(info.summary)}</p>
      <dl class="card-facts">${fact("Climate", info.climate)}${fact("Life", info.life)}${fact("Geography", info.geography)}</dl>
      ${kids.length ? `<h3>Subdivisions</h3><div class="card-chips">${kids
        .map((k) => `<button data-unit="${esc(k.name)}" data-level="${k.level}" style="--chip:${k.color}">${esc(k.name)}</button>`)
        .join("")}</div>` : ""}
      ${fos.length ? `<h3>Fossil finds</h3><ul class="card-fossils">${fos
        .map((f) => `<li><span>${esc(f.label)}</span><i style="--w:${Math.max(2, (f.count / fosMax) * 100)}%;--c:${f.color}"></i><b>${f.count.toLocaleString()}</b></li>`)
        .join("")}</ul>` : ""}
      ${events.length ? `<h3>Key events</h3><ul class="card-events">${events
        .map((e) => `<li><button data-event="${EVENTS.indexOf(e)}"><i style="background:${KIND_COLORS[e.kind]}"></i><b>${esc(e.title)}</b><span>${formatTime(e.t, false)}</span></button></li>`)
        .join("")}</ul>` : ""}`;
    this.el.hidden = false;
    this.el.scrollTop = 0;
  }

  collapse(on: boolean) {
    if (!this.el.hidden) this.el.classList.toggle("collapsed", on);
  }

  close() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.current = null;
    this.actions.closed();
  }

  private onClick(ev: MouseEvent) {
    const b = (ev.target as HTMLElement).closest("button");
    if (!b || !this.current) return;
    const u = this.current;
    if (b.dataset.unit) {
      const next = UNITS.find((x) => x.name === b.dataset.unit && String(x.level) === b.dataset.level);
      if (next) this.open(next);
      return;
    }
    if (b.dataset.event) {
      this.actions.event(EVENTS[Number(b.dataset.event)]);
      return;
    }
    switch (b.dataset.act) {
      case "close": this.close(); break;
      case "collapse": this.collapse(true); break;
      case "expand": this.collapse(false); break;
      case "play": this.actions.play(u); break;
      case "zoom": this.actions.zoom(u); break;
      case "start": this.actions.goTo(u.start); break;
    }
  }
}
