import { Unit, formatTick, formatTime } from "./geotime";
import { Popover } from "./popup";

// The pop-up for a tapped fossil site. It bursts out of the bubble and stays tethered to it.
// Everything is fetched live: every occurrence at this spot and age from the Paleobiology
// Database (species, rock unit, environment, papers) and Wikipedia summaries and pictures.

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
  period?: Unit;
  index: number;
  groupIndex: number;
}

export interface FossilActions {
  goToTime(s: FossilSite): void;
  flyTo(s: FossilSite): void;
  onlyGroup(s: FossilSite): void;
  openPeriod(u: Unit): void;
  openSite(i: number): void;
  nearby(s: FossilSite): { site: FossilSite; km: number }[];
  closed(): void;
}

interface Occ {
  accepted_name?: string;
  identified_name?: string;
  family?: string;
  order?: string;
  class?: string;
  early_interval?: string;
  late_interval?: string;
  member?: string;
  state?: string;
  county?: string;
  environment?: string;
  lithology1?: string;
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
const wikiCache = new Map<string, Promise<{ title: string; extract: string; img?: string; url: string } | null>>();
function wiki(name: string) {
  let p = wikiCache.get(name);
  if (!p) {
    p = fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((w) =>
        w && w.type === "standard" && w.extract
          ? { title: w.title, extract: w.extract, img: w.thumbnail?.source, url: w.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(name)}` }
          : null,
      )
      .catch(() => null);
    wikiCache.set(name, p);
  }
  return p;
}

export class FossilCard {
  private pop: Popover;
  private seq = 0;
  site: FossilSite | null = null;

  constructor(private actions: FossilActions) {
    this.pop = new Popover("fossil-pop");
    this.pop.onClosed = () => {
      this.site = null;
      this.actions.closed();
    };
    this.pop.el.addEventListener("click", (ev) => this.onClick(ev));
    window.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && this.pop.isOpen) this.close();
    });
  }

  get isOpen() {
    return this.pop.isOpen;
  }

  /** Keep the trail attached to the bubble (screen px; null when it is behind the globe). */
  update(at: [number, number] | null) {
    this.pop.update(at);
  }

  close() {
    this.pop.close();
  }

  collapse(on: boolean) {
    this.pop.el.classList.toggle("collapsed", on);
    this.pop.relayout();
  }

  open(s: FossilSite, at: [number, number]) {
    const id = ++this.seq;
    this.site = s;
    const per = s.period;
    this.pop.setColor(per?.color ?? s.group.color);
    const title = s.genera.length ? s.genera.map((g) => `<i>${esc(g)}</i>`).join(", ") : esc(s.group.label);
    const el = this.pop.el;
    el.classList.remove("collapsed");
    el.innerHTML = `
      <div class="pop-mini"><b>${title}</b><button data-act="expand">Show ▴</button><button data-act="close" aria-label="Close">✕</button></div>
      <header class="pop-head" style="--per:${per?.color ?? "#888"}">
        <div class="pop-chips">
          <span class="chip group" style="--c:${s.group.color}"><i></i>${esc(s.group.label)}</span>
          ${per ? `<button class="chip period" data-act="period" title="About the ${esc(per.name)}">${esc(per.name)}</button>` : ""}
        </div>
        <button class="pop-close" data-act="close" aria-label="Close">✕</button>
        <h2>${title}</h2>
        <div class="pop-dates">${formatTick(s.max)} – ${formatTick(s.min)} · ${s.count.toLocaleString()} fossil find${s.count === 1 ? "" : "s"}</div>
      </header>
      <div class="pop-hero"><div class="loading">Looking it up…</div></div>
      <div class="pop-actions">
        <button data-act="time">⏱ Go to its time</button>
        <button data-act="fly">◎ Fly here</button>
        <button data-act="only">Only ${esc(s.group.label.toLowerCase())}</button>
      </div>
      <nav class="pop-tabs" role="tablist">
        <button data-tab="overview" class="on">Overview</button>
        <button data-tab="species">Species <span class="n-species"></span></button>
        <button data-tab="papers">Papers <span class="n-papers"></span></button>
        <button data-tab="nearby">Nearby <span class="n-nearby"></span></button>
      </nav>
      <section class="pop-body">
        <div data-pane="overview">
          <dl class="pop-facts">
            ${s.formation ? `<div><dt>Rock unit</dt><dd>${esc(s.formation)} Formation</dd></div>` : ""}
            <div><dt>Found in</dt><dd>${esc(countryName(s.country))} · ${s.lat.toFixed(2)}°, ${s.lng.toFixed(2)}° today</dd></div>
            <div><dt>Lived</dt><dd>${formatTime(s.max, false)} to ${formatTime(s.min, false)}</dd></div>
          </dl>
          <p class="loading pbdb-status">Loading details from the Paleobiology Database…</p>
        </div>
        <div data-pane="species" hidden><p class="loading">Loading…</p></div>
        <div data-pane="papers" hidden><p class="loading">Loading…</p></div>
        <div data-pane="nearby" hidden></div>
      </section>
      <footer class="pop-foot">Data: <a href="https://paleobiodb.org" target="_blank" rel="noopener">Paleobiology Database</a> (CC BY 4.0) · Wikipedia</footer>`;
    this.pop.open(at);
    this.renderNearby(s);
    this.loadPbdb(s, id);
    if (s.genera.length) this.loadHero(s.genera.concat([s.group.label]), id);
  }

  private q<T extends HTMLElement>(sel: string) {
    return this.pop.el.querySelector(sel) as T | null;
  }

  private setTab(t: string) {
    this.pop.el.querySelectorAll<HTMLElement>(".pop-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
    this.pop.el.querySelectorAll<HTMLElement>("[data-pane]").forEach((p) => (p.hidden = p.dataset.pane !== t));
  }

  private renderNearby(s: FossilSite) {
    const list = this.actions.nearby(s);
    const pane = this.q("[data-pane=nearby]")!;
    this.q(".n-nearby")!.textContent = list.length ? String(list.length) : "";
    pane.innerHTML = list.length
      ? `<p class="hint">Other fossil sites from this time within 500 km. Tap one to open it.</p><ul class="pop-list">${list
          .map(
            ({ site, km }) => `<li><button data-site="${site.index}"><i style="--c:${site.period?.color ?? "#888"};--r:${site.group.color}"></i>
            <span><b>${site.genera.length ? site.genera.map((g) => `<em>${esc(g)}</em>`).join(", ") : esc(site.group.label)}</b>
            <small>${esc(site.group.label)} · ${Math.round(km)} km away${site.formation ? ` · ${esc(site.formation)} Fm.` : ""}</small></span></button></li>`,
          )
          .join("")}</ul>`
      : `<p class="hint">No other sites from this time within 500 km.</p>`;
  }

  private async loadHero(names: string[], id: number) {
    const box = this.q(".pop-hero")!;
    for (const n of names) {
      const w = await wiki(n);
      if (id !== this.seq) return;
      if (!w) continue;
      box.innerHTML = `${w.img ? `<img src="${esc(w.img)}" alt="${esc(w.title)}" />` : ""}
        <div><b>${esc(w.title)}</b><p>${esc(w.extract)}</p><a href="${esc(w.url)}" target="_blank" rel="noopener">Read more on Wikipedia ↗</a></div>`;
      this.pop.relayout();
      return;
    }
    if (id === this.seq) box.innerHTML = "";
  }

  private filters(s: FossilSite) {
    const d = 0.15;
    return new URLSearchParams({
      base_name: s.group.pbdb,
      lngmin: (s.lng - d).toFixed(3), lngmax: (s.lng + d).toFixed(3),
      latmin: (s.lat - d).toFixed(3), latmax: (s.lat + d).toFixed(3),
      max_ma: (s.max + 0.05).toFixed(3), min_ma: Math.max(0, s.min - 0.05).toFixed(3), timerule: "contain",
    });
  }

  private async loadPbdb(s: FossilSite, id: number) {
    const status = this.q(".pbdb-status");
    try {
      const q = this.filters(s);
      q.set("show", "class,strat,loc,env,lith");
      q.set("vocab", "pbdb");
      q.set("limit", "500");
      const rq = this.filters(s);
      rq.set("show", "formatted");
      rq.set("limit", "12");
      const [occRes, refRes] = await Promise.all([fetch(`${PBDB}occs/list.json?${q}`), fetch(`${PBDB}occs/refs.json?${rq}`)]);
      const occs: Occ[] = (await occRes.json()).records ?? [];
      const refs: { ref?: string; doi?: string }[] = (await refRes.json()).records ?? [];
      if (id !== this.seq) return;
      const top = (f: (o: Occ) => string | undefined) => {
        const c = new Map<string, number>();
        occs.forEach((o) => {
          const v = f(o)?.trim();
          if (v && !/^NO_/.test(v)) c.set(v, (c.get(v) ?? 0) + 1);
        });
        return [...c.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
      };
      if (!s.genera.length) {
        const best = top((o) => o.accepted_name).slice(0, 2);
        if (best.length) {
          this.q(".pop-head h2")!.innerHTML = best.map((n) => `<i>${esc(n)}</i>`).join(", ");
          this.loadHero(best.concat([s.group.label]), id);
        } else this.loadHero([s.group.label], id);
      }
      // overview facts
      const facts = this.q(".pop-facts")!;
      const add = (k: string, v?: string) => v && facts.insertAdjacentHTML("beforeend", `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`);
      add("Stage", top((o) => [o.early_interval, o.late_interval].filter(Boolean).join("–"))[0]);
      add("Member", top((o) => o.member)[0]);
      add("Locality", top((o) => [o.county, o.state].filter(Boolean).join(", "))[0]);
      add("Environment", top((o) => o.environment).slice(0, 2).join("; "));
      add("Rock", top((o) => o.lithology1).slice(0, 2).join(", "));
      const note = top((o) => o.geogcomments)[0];
      status!.outerHTML = note ? `<p class="pop-note">${esc(note.length > 320 ? note.slice(0, 320) + "…" : note)}</p>` : "";

      // species: grouped by family; tap a name to read about it right here
      const byFam = new Map<string, Map<string, number>>();
      for (const o of occs) {
        const fam = o.family && !/NO_FAMILY/.test(o.family) ? o.family : o.order && !/NO_ORDER/.test(o.order) ? o.order : "Other";
        const name = o.accepted_name || o.identified_name || "?";
        const m = byFam.get(fam) ?? new Map<string, number>();
        m.set(name, (m.get(name) ?? 0) + 1);
        byFam.set(fam, m);
      }
      const nSpecies = [...byFam.values()].reduce((a, m) => a + m.size, 0);
      this.q(".n-species")!.textContent = nSpecies ? String(nSpecies) : "";
      this.q("[data-pane=species]")!.innerHTML = occs.length
        ? `<p class="hint">Tap a name to read about it.</p>` +
          [...byFam.entries()]
            .sort((a, b) => (a[0] === "Other" ? 1 : b[0] === "Other" ? -1 : a[0].localeCompare(b[0])))
            .map(([fam, names]) => `<div class="fam"><b>${esc(fam)}</b><div class="taxa">${[...names.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([n, c]) => `<button class="taxon" data-taxon="${esc(n)}"><i>${esc(n)}</i>${c > 1 ? ` <span>×${c}</span>` : ""}</button>`)
              .join("")}</div></div>`)
            .join("") + `<div class="taxon-info" hidden></div>`
        : `<p class="hint">No detailed records came back for this exact spot.</p>`;

      // papers
      this.q(".n-papers")!.textContent = refs.length ? String(refs.length) : "";
      const coll = occs.find((o) => o.collection_no)?.collection_no;
      this.q("[data-pane=papers]")!.innerHTML =
        (refs.length
          ? `<ol class="pop-refs">${refs.map((r) => `<li>${esc(r.ref ?? "")}${r.doi ? ` <a href="https://doi.org/${esc(r.doi)}" target="_blank" rel="noopener">doi ↗</a>` : ""}</li>`).join("")}</ol>`
          : `<p class="hint">No papers listed.</p>`) +
        (coll ? `<p><a class="ext" href="https://paleobiodb.org/classic/displayCollResults?collection_no=${encodeURIComponent(coll)}" target="_blank" rel="noopener">Open this site in the Paleobiology Database ↗</a></p>` : "");
    } catch {
      if (id !== this.seq) return;
      if (status) status.textContent = "Couldn't reach the Paleobiology Database. Check your connection and tap the bubble again.";
    }
  }

  private async showTaxon(name: string, btn: HTMLElement) {
    const info = this.q(".taxon-info")!;
    this.pop.el.querySelectorAll(".taxon.on").forEach((b) => b.classList.remove("on"));
    btn.classList.add("on");
    // show it right under the family it belongs to
    btn.closest(".fam")?.after(info);
    info.hidden = false;
    info.innerHTML = `<p class="loading">Looking up <i>${esc(name)}</i>…</p>`;
    const genus = name.split(" ")[0];
    const w = (await wiki(name)) ?? (await wiki(genus));
    if (!btn.classList.contains("on")) return;
    info.innerHTML = w
      ? `${w.img ? `<img src="${esc(w.img)}" alt="" />` : ""}<div><b>${esc(w.title)}</b><p>${esc(w.extract.length > 420 ? w.extract.slice(0, 420) + "…" : w.extract)}</p><a href="${esc(w.url)}" target="_blank" rel="noopener">Wikipedia ↗</a> · <a href="https://paleobiodb.org/classic/basicTaxonInfo?taxon_name=${encodeURIComponent(name)}" target="_blank" rel="noopener">PBDB ↗</a></div>`
      : `<p class="hint">No Wikipedia article for <i>${esc(name)}</i>. <a href="https://paleobiodb.org/classic/basicTaxonInfo?taxon_name=${encodeURIComponent(name)}" target="_blank" rel="noopener">See it in the PBDB ↗</a></p>`;
  }

  private onClick(ev: MouseEvent) {
    if (this.pop.justOpened) return;
    const t = ev.target as HTMLElement;
    if (t.closest("a")) return;
    const b = t.closest<HTMLElement>("button");
    const s = this.site;
    if (!b || !s) return;
    if (b.dataset.tab) return this.setTab(b.dataset.tab);
    if (b.dataset.taxon) return void this.showTaxon(b.dataset.taxon, b);
    if (b.dataset.site) return this.actions.openSite(Number(b.dataset.site));
    switch (b.dataset.act) {
      case "close": this.close(); break;
      case "expand": this.collapse(false); break;
      case "time": this.actions.goToTime(s); break;
      case "fly": this.actions.flyTo(s); break;
      case "only": this.actions.onlyGroup(s); b.textContent = "Showing only this group"; break;
      case "period": if (s.period) this.actions.openPeriod(s.period); break;
    }
  }
}
