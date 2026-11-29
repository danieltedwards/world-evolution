import { formatTick, unitsAt } from "./geotime";

// Details for a tapped fossil site, fetched live from the Paleobiology Database (every
// occurrence at this spot and age: species, rock formation, environment, references)
// plus a Wikipedia summary and picture of the best-known genus found there.

export interface FossilSite {
  group: { label: string; color: string; pbdb: string };
  genera: string[];
  formation: string;
  country: string;
  count: number;
  max: number;
  min: number;
  lat: number;
  lng: number;
}

interface Occ {
  accepted_name?: string;
  accepted_rank?: string;
  identified_name?: string;
  family?: string;
  genus?: string;
  early_interval?: string;
  late_interval?: string;
  formation?: string;
  member?: string;
  geological_group?: string;
  state?: string;
  county?: string;
  cc?: string;
  environment?: string;
  lithology1?: string;
  lithdescript?: string;
  geogcomments?: string;
  collection_no?: string;
}

const PBDB = "https://paleobiodb.org/data1.2/";
const esc = (s: string) => (s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const COUNTRIES = new Intl.DisplayNames(["en"], { type: "region" });
const countryName = (cc: string) => {
  try {
    return cc ? COUNTRIES.of(cc) ?? cc : "";
  } catch {
    return cc;
  }
};

export class FossilCard {
  private el: HTMLElement;
  private seq = 0;

  constructor(private onClose: () => void = () => {}) {
    this.el = document.createElement("aside");
    this.el.className = "panel-card fossil-card";
    this.el.hidden = true;
    document.body.appendChild(this.el);
    this.el.addEventListener("click", (ev) => {
      const act = (ev.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
      if (act === "close") this.close();
      else if (act === "collapse") this.el.classList.add("collapsed");
      else if (act === "expand") this.el.classList.remove("collapsed");
    });
    window.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && !this.el.hidden) this.close();
    });
  }

  get isOpen() {
    return !this.el.hidden;
  }

  close() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.onClose();
  }

  collapse(on: boolean) {
    if (!this.el.hidden) this.el.classList.toggle("collapsed", on);
  }

  open(s: FossilSite) {
    const id = ++this.seq;
    const title = s.genera.length ? s.genera.map((g) => `<i>${esc(g)}</i>`).join(", ") : "Fossil site";
    const mid = (s.max + s.min) / 2;
    const period = unitsAt(mid).filter((u) => u.level >= 2).map((u) => u.name).join(" · ");
    this.el.style.setProperty("--unit", s.group.color);
    this.el.classList.remove("collapsed");
    this.el.innerHTML = `
      <div class="card-mini"><div class="mini-row">
        <div class="mini-text"><b>${esc(s.group.label)}</b><span class="mini-sub">${s.genera.map(esc).join(", ")}</span></div>
        <button data-act="expand" class="mini-btn">Show ▴</button>
        <button class="card-close" data-act="close" aria-label="Close">✕</button>
      </div></div>
      <div class="card-head">
        <nav class="card-crumbs"><span>Fossil site · ${esc(s.group.label)}</span></nav>
        <button class="card-min" data-act="collapse" aria-label="Minimise">Minimise ▾</button>
        <button class="card-close" data-act="close" aria-label="Close">✕</button>
      </div>
      <h2><span class="card-swatch"></span>${title}</h2>
      <div class="card-dates">${formatTick(s.max)} – ${formatTick(s.min)}${period ? ` · ${esc(period)}` : ""}</div>
      <div class="fossil-wiki"><p class="loading">Looking up <i>${esc(s.genera[0] ?? s.group.label)}</i> on Wikipedia…</p></div>
      <dl class="card-facts fossil-facts">
        <div><dt>Fossil finds</dt><dd>${s.count.toLocaleString()} at this site</dd></div>
        ${s.formation ? `<div><dt>Rock unit</dt><dd>${esc(s.formation)} Formation</dd></div>` : ""}
        <div><dt>Where</dt><dd>${esc(countryName(s.country))} · ${s.lat.toFixed(2)}°, ${s.lng.toFixed(2)}° (today)</dd></div>
      </dl>
      <h3>Found here</h3>
      <div class="fossil-found"><p class="loading">Loading the full list from the Paleobiology Database…</p></div>
      <h3>Scientific papers</h3>
      <div class="fossil-refs"><p class="loading">Loading…</p></div>
      <p class="fossil-src">Data: <a href="https://paleobiodb.org" target="_blank" rel="noopener">The Paleobiology Database</a> (CC BY 4.0). Summary: Wikipedia.</p>`;
    this.el.hidden = false;
    this.el.scrollTop = 0;
    this.loadPbdb(s, id);
    if (s.genera.length) this.loadWiki(s, id); // otherwise: once we know what was found
  }

  private filters(s: FossilSite) {
    const d = 0.15; // sites merge finds within 0.25 degrees
    return new URLSearchParams({
      base_name: s.group.pbdb,
      lngmin: (s.lng - d).toFixed(3), lngmax: (s.lng + d).toFixed(3),
      latmin: (s.lat - d).toFixed(3), latmax: (s.lat + d).toFixed(3),
      max_ma: (s.max + 0.05).toFixed(3), min_ma: Math.max(0, s.min - 0.05).toFixed(3), timerule: "contain",
    });
  }

  private async loadPbdb(s: FossilSite, id: number) {
    const found = this.el.querySelector(".fossil-found")!;
    const refsEl = this.el.querySelector(".fossil-refs")!;
    try {
      const q = this.filters(s);
      q.set("show", "class,strat,loc,env,lith");
      q.set("vocab", "pbdb");
      q.set("limit", "500");
      const rq = this.filters(s);
      rq.set("show", "formatted");
      rq.set("limit", "8");
      const [occRes, refRes] = await Promise.all([fetch(`${PBDB}occs/list.json?${q}`), fetch(`${PBDB}occs/refs.json?${rq}`)]);
      const occs: Occ[] = (await occRes.json()).records ?? [];
      const refs: { ref?: string; doi?: string }[] = (await refRes.json()).records ?? [];
      if (id !== this.seq) return;

      // no named genus: title the site by what was found (e.g. "Sauropoda") and look that up
      if (!s.genera.length) {
        const names = new Map<string, number>();
        occs.forEach((o) => o.accepted_name && names.set(o.accepted_name, (names.get(o.accepted_name) ?? 0) + 1));
        const best = [...names.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 2);
        if (best.length) this.el.querySelector("h2")!.innerHTML = `<span class="card-swatch"></span>${best.map((n) => `<i>${esc(n)}</i>`).join(", ")}`;
        this.loadWiki({ ...s, genera: best }, id);
      }

      // facts that only the full records have
      const top = (f: (o: Occ) => string | undefined) => {
        const c = new Map<string, number>();
        occs.forEach((o) => {
          const v = f(o)?.trim();
          if (v) c.set(v, (c.get(v) ?? 0) + 1);
        });
        return [...c.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
      };
      const facts = this.el.querySelector(".fossil-facts")!;
      const add = (k: string, v?: string) => v && facts.insertAdjacentHTML("beforeend", `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`);
      const intervals = top((o) => [o.early_interval, o.late_interval].filter(Boolean).join("–"))[0];
      add("Stage", intervals);
      const member = top((o) => o.member)[0];
      if (member) add("Member", member);
      const place = top((o) => [o.county, o.state].filter(Boolean).join(", "))[0];
      add("Locality", place);
      add("Environment", top((o) => o.environment).slice(0, 2).join("; "));
      add("Rock", top((o) => o.lithology1).slice(0, 2).join(", "));
      const note = top((o) => o.geogcomments)[0];
      if (note) facts.insertAdjacentHTML("afterend", `<p class="fossil-note">${esc(note.length > 320 ? note.slice(0, 320) + "…" : note)}</p>`);

      // species list grouped by family
      const byFam = new Map<string, Map<string, number>>();
      for (const o of occs) {
        const fam = o.family && !/NO_FAMILY/.test(o.family) ? o.family : "Other";
        const name = o.accepted_name || o.identified_name || "?";
        const m = byFam.get(fam) ?? new Map<string, number>();
        m.set(name, (m.get(name) ?? 0) + 1);
        byFam.set(fam, m);
      }
      found.innerHTML = occs.length
        ? [...byFam.entries()]
            .sort((a, b) => (a[0] === "Other" ? 1 : b[0] === "Other" ? -1 : a[0].localeCompare(b[0])))
            .map(([fam, names]) => `<div class="fam"><b>${esc(fam)}</b><ul>${[...names.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([n, c]) => `<li><a href="https://en.wikipedia.org/wiki/${encodeURIComponent(n.split(" ")[0])}" target="_blank" rel="noopener"><i>${esc(n)}</i></a>${c > 1 ? ` <span>×${c}</span>` : ""}</li>`)
              .join("")}</ul></div>`)
            .join("") +
          (occs.length >= 500 ? `<p class="loading">Showing the first 500 records.</p>` : "")
        : `<p class="loading">No detailed records came back for this exact spot.</p>`;

      refsEl.innerHTML = refs.length
        ? `<ol>${refs
            .map((r) => `<li>${esc(r.ref ?? "")}${r.doi ? ` <a href="https://doi.org/${esc(r.doi)}" target="_blank" rel="noopener">doi ↗</a>` : ""}</li>`)
            .join("")}</ol>`
        : `<p class="loading">No references listed.</p>`;
      const coll = occs.find((o) => o.collection_no)?.collection_no;
      if (coll) {
        refsEl.insertAdjacentHTML(
          "beforeend",
          `<p><a href="https://paleobiodb.org/classic/displayCollResults?collection_no=${encodeURIComponent(coll)}" target="_blank" rel="noopener">Open this site in the Paleobiology Database ↗</a></p>`,
        );
      }
    } catch {
      if (id !== this.seq) return;
      found.innerHTML = `<p class="loading">Couldn't reach the Paleobiology Database. Check your connection and tap the bubble again.</p>`;
      refsEl.innerHTML = "";
    }
  }

  private async loadWiki(s: FossilSite, id: number) {
    const box = this.el.querySelector(".fossil-wiki")!;
    // try each genus in turn, then the group itself
    const names = [...s.genera, s.group.label];
    for (const n of names) {
      try {
        const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(n)}`);
        if (!r.ok) continue;
        const w = await r.json();
        if (w.type !== "standard" || !w.extract) continue;
        if (id !== this.seq) return;
        const img = w.thumbnail?.source;
        box.innerHTML = `
          ${img ? `<img src="${esc(img)}" alt="${esc(w.title)}" />` : ""}
          <div><b>${esc(w.title)}</b><p>${esc(w.extract)}</p>
          <a href="${esc(w.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(n)}`)}" target="_blank" rel="noopener">Read more on Wikipedia ↗</a></div>`;
        return;
      } catch {
        /* try the next name */
      }
    }
    if (id === this.seq) box.innerHTML = "";
  }
}
