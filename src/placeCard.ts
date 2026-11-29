import { formatTime } from "./geotime";
import { Chapter, Place, landmarkState } from "./places";
import { Photo, PhotoStore } from "./photos";

export interface PlaceActions {
  chapter(p: Place, c: Chapter): void;
  playStory(p: Place): void;
  flyTo(p: Place): void;
  next(): void;
  recentre(p: Place): void;
  diorama(p: Place): void;
  closed(): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function yearLabel(y: number) {
  return y < 0 ? `${-y} BC` : `${y}`;
}

export class PlaceCard {
  private el: HTMLElement;
  place: Place | null = null;
  private active = -1;
  private photoKey = "";
  storyPlaying = false;

  constructor(private actions: PlaceActions, private photos: PhotoStore) {
    this.el = document.createElement("aside");
    this.el.className = "panel-card place-card";
    this.el.hidden = true;
    document.body.appendChild(this.el);
    this.el.addEventListener("click", (ev) => this.onClick(ev));
    window.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && !this.el.hidden) this.close();
    });
  }

  get isOpen() {
    return !this.el.hidden;
  }

  open(p: Place, t: number) {
    this.place = p;
    this.active = -1;
    this.photoKey = "";
    this.el.style.setProperty("--unit", "#ffd36b");
    this.el.classList.remove("collapsed");
    this.el.innerHTML = `
      <div class="card-mini">
        <div class="mini-row">
          <div class="mini-text"><b>${esc(p.name)}</b><span class="mini-sub"></span></div>
          <button data-act="expand" class="mini-btn">Show ▴</button>
          <button class="card-close" data-act="close" aria-label="Close">✕</button>
        </div>
        <div class="mini-caption" hidden>
          <div class="mini-body"><button class="mini-photo" data-act="photo-ch" hidden><img alt="" /></button><p class="mini-chapter"></p></div>
          <div class="mini-actions"><button data-act="next">Next ›</button><button data-act="story" class="mini-pause">❚❚ Pause</button><button data-act="recentre" class="mini-recentre" hidden>⌖ Re-centre</button></div>
          <div class="hold-bar"><i></i></div>
        </div>
      </div>
      <div class="card-head">
        <nav class="card-crumbs"><span>Places</span></nav>
        <button class="card-min" data-act="collapse" aria-label="Minimise">Minimise ▾</button>
        <button class="card-close" data-act="close" aria-label="Close">✕</button>
      </div>
      <h2><span class="card-swatch"></span>${esc(p.name)} <small>${esc(p.subtitle)}</small></h2>
      <figure class="place-photo" hidden>
        <button class="photo-open" data-act="photo" aria-label="Open photo full size"><img alt="" loading="lazy" /><span class="photo-zoom">⤢</span></button>
        <figcaption></figcaption>
      </figure>
      <div class="photo-strip">${p.photos
        .map((ph) => `<button data-photo="${ph.key}" title="${esc(ph.caption)}" hidden><img alt="${esc(ph.caption)}" /></button>`)
        .join("")}</div>
      <div class="card-actions">
        <button data-act="story">▶ Play the story</button>
        <button data-act="fly">Fly there</button>
      </div>
      ${p.diorama ? `<button class="diorama-btn" data-act="diorama"><b>Open the diorama</b><span>Watch ${esc(p.name)} grow as a miniature model, year by year</span></button>` : ""}
      <h3>Story</h3>
      <ol class="chapters">${p.chapters
        .map((c, i) => `<li><button data-ch="${i}"><span class="ch-date">${formatTime(c.t, false)}</span><b>${esc(c.title)}</b><span class="ch-text">${esc(c.text)}</span></button></li>`)
        .join("")}</ol>
      ${p.landmarks.length ? `<h3>Landmarks</h3><ul class="landmark-list"></ul>` : ""}`;
    this.el.hidden = false;
    this.el.scrollTop = 0;
    this.update(t, true);
    // load the place's photos (hosted, or live from Wikimedia on this device)
    for (const def of p.photos) {
      this.photos.load(def).then((ph) => {
        if (this.place !== p) return;
        const b = this.el.querySelector<HTMLElement>(`.photo-strip [data-photo="${def.key}"]`);
        if (b && ph) {
          b.querySelector("img")!.src = ph.src;
          b.hidden = false;
        }
        this.update(this.lastT, true);
      });
    }
  }

  private lastT = 0;

  setStoryPlaying(on: boolean) {
    this.storyPlaying = on;
    const b = this.el.querySelector<HTMLButtonElement>('[data-act="story"]');
    if (b) b.textContent = on ? "❚❚ Pause the story" : "▶ Play the story";
  }

  /** Highlight the chapter we're in, show its photo, and update landmark states. */
  update(t: number, force = false) {
    this.lastT = t;
    const p = this.place;
    if (!p || this.el.hidden) return;
    let idx = -1;
    p.chapters.forEach((c, i) => {
      if (c.t >= t - 1e-9) idx = i;
    });
    if (idx !== this.active || force) {
      this.active = idx;
      this.el.querySelectorAll(".chapters li").forEach((li, i) => li.classList.toggle("now", i === idx));
      const sub = this.el.querySelector(".mini-sub");
      if (sub) sub.textContent = idx >= 0 ? `${p.chapters[idx].title} · ${formatTime(p.chapters[idx].t, false)}` : formatTime(t, false);
      // photo: the active chapter's, else the place's first
      let key = "";
      for (let i = idx; i >= 0 && !key; i--) key = p.chapters[i].photo && this.photos.get(p.chapters[i].photo!) ? p.chapters[i].photo! : "";
      if (!key) key = p.photos.find((ph) => this.photos.get(ph.key))?.key ?? "";
      this.showPhoto(key, force);
    }
    const list = this.el.querySelector(".landmark-list");
    if (list) {
      list.innerHTML = p.landmarks
        .map((l) => {
          const st = landmarkState(l, t);
          const label =
            st === "none" ? `Not yet built (begun ${yearLabel(l.start)})`
            : st === "building" ? `Under construction (${yearLabel(l.start)}–${yearLabel(l.end)})`
            : st === "gone" ? `Destroyed ${yearLabel(l.gone!)}`
            : `Completed ${yearLabel(l.end)}`;
          return `<li data-state="${st}"><b>${esc(l.name)}</b><span>${label}</span></li>`;
        })
        .join("");
    }
  }

  private showPhoto(key: string, force = false) {
    if (key === this.photoKey && !force) return;
    this.photoKey = key;
    const fig = this.el.querySelector<HTMLElement>(".place-photo");
    if (!fig) return;
    const cr = this.photos.get(key);
    if (!cr) {
      fig.hidden = true;
      return;
    }
    const caption = cr.caption;
    const img = fig.querySelector("img")!;
    if (img.getAttribute("src") !== cr.src) img.src = cr.src;
    img.alt = caption;
    img.width = cr.width;
    img.height = cr.height;
    this.el.querySelectorAll<HTMLElement>(".photo-strip button").forEach((b) => b.classList.toggle("on", b.dataset.photo === key));
    fig.querySelector("figcaption")!.innerHTML =
      `${esc(caption)} <span class="credit">Photo: ${esc(cr.artist.slice(0, 80))}, <a href="${esc(cr.licenseUrl || cr.source)}" target="_blank" rel="noopener">${esc(cr.license)}</a>, via <a href="${esc(cr.source)}" target="_blank" rel="noopener">Wikimedia Commons</a></span>`;
    fig.hidden = false;
  }

  /** Full-screen photo viewer with credit and a link to the original; arrows step through the place's photos. */
  openLightbox(key: string) {
    const p = this.place;
    if (!p) return;
    const keys = p.photos.map((ph) => ph.key).filter((k) => this.photos.get(k));
    if (!keys.length) return;
    let i = Math.max(0, keys.indexOf(key));
    let box = document.getElementById("lightbox");
    if (!box) {
      box = document.createElement("div");
      box.id = "lightbox";
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-modal", "true");
      document.body.appendChild(box);
    }
    const lb = box;
    const render = () => {
      const k = keys[i];
      const cr = this.photos.get(k) as Photo;
      const cap = cr.caption;
      lb.innerHTML = `
        <button class="lb-close" data-lb="close" aria-label="Close">✕</button>
        ${keys.length > 1 ? `<button class="lb-prev" data-lb="prev" aria-label="Previous photo">‹</button><button class="lb-next" data-lb="next" aria-label="Next photo">›</button>` : ""}
        <figure><img src="${esc(cr.full)}" alt="${esc(cap)}" />
          <figcaption><b>${esc(cap)}</b>
            <span>Photo: ${esc(cr.artist.slice(0, 120))} · <a href="${esc(cr.licenseUrl || cr.source)}" target="_blank" rel="noopener">${esc(cr.license)}</a> ·
            <a href="${esc(cr.source)}" target="_blank" rel="noopener">View original on Wikimedia Commons ↗</a></span>
            <span class="lb-count">${i + 1} / ${keys.length}</span>
          </figcaption></figure>`;
    };
    render();
    lb.hidden = false;
    lb.onclick = (ev) => {
      const t = ev.target as HTMLElement;
      const act = t.closest<HTMLElement>("[data-lb]")?.dataset.lb;
      if (act === "prev") { i = (i - 1 + keys.length) % keys.length; render(); }
      else if (act === "next") { i = (i + 1) % keys.length; render(); }
      else if (act === "close" || t === lb) lb.hidden = true;
    };
    const onKey = (ev: KeyboardEvent) => {
      if (lb.hidden) return window.removeEventListener("keydown", onKey);
      if (ev.key === "Escape") lb.hidden = true;
      else if (ev.key === "ArrowLeft") { i = (i - 1 + keys.length) % keys.length; render(); }
      else if (ev.key === "ArrowRight") { i = (i + 1) % keys.length; render(); }
      else return;
      ev.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
  }

  /** Story caption inside the strip: chapter text, Next / Pause and a countdown (ms; 0 = travelling). */
  showCaption(c: Chapter, ms: number) {
    const cap = this.el.querySelector<HTMLElement>(".mini-caption");
    if (!cap) return;
    cap.hidden = false;
    cap.querySelector(".mini-chapter")!.innerHTML = `<b>${esc(c.title)}</b> · <span>${formatTime(c.t, false)}</span><br>${esc(c.text)}`;
    // the chapter's picture, so you can see what the story is about (tap for full screen)
    const pb = cap.querySelector<HTMLElement>(".mini-photo")!;
    const def = c.photo ? this.place?.photos.find((ph) => ph.key === c.photo) : undefined;
    pb.hidden = true;
    if (def) {
      this.photos.load(def).then((ph) => {
        if (!ph || this.place?.photos !== this.place?.photos) return;
        pb.dataset.key = ph.key;
        pb.querySelector("img")!.src = ph.src;
        pb.querySelector("img")!.alt = ph.caption;
        pb.hidden = false;
      });
    }
    const bar = cap.querySelector<HTMLElement>(".hold-bar i")!;
    bar.style.animation = "none";
    void bar.offsetWidth; // restart the animation
    bar.style.animation = ms ? `hold ${ms}ms linear forwards` : "none";
    bar.style.transform = ms ? "" : "scaleX(0)";
  }

  /** Show a Re-centre button while the camera is free (the user dragged the map). */
  setLocked(locked: boolean) {
    this.el.querySelectorAll<HTMLElement>(".mini-recentre, .card-recentre").forEach((b) => (b.hidden = locked));
  }

  hideCaption() {
    const cap = this.el.querySelector<HTMLElement>(".mini-caption");
    if (cap) cap.hidden = true;
  }

  pauseCaption(paused: boolean) {
    const bar = this.el.querySelector<HTMLElement>(".mini-caption .hold-bar i");
    if (bar) bar.style.animationPlayState = paused ? "paused" : "running";
    const b = this.el.querySelector<HTMLElement>(".mini-pause");
    if (b) b.textContent = paused ? "▶ Resume" : "❚❚ Pause";
  }

  /** Shrink to a one-line caption strip (while playing) or expand again. */
  collapse(on: boolean) {
    if (!this.el.hidden) this.el.classList.toggle("collapsed", on);
  }

  /** Scroll the active chapter into view (used while the story plays). */
  reveal(i: number) {
    this.el.querySelectorAll(".chapters li")[i]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  close() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.place = null;
    this.actions.closed();
  }

  private onClick(ev: MouseEvent) {
    const b = (ev.target as HTMLElement).closest("button");
    const p = this.place;
    if (!b || !p) return;
    if (b.dataset.photo) {
      this.showPhoto(b.dataset.photo);
      return;
    }
    if (b.dataset.ch) {
      this.actions.chapter(p, p.chapters[Number(b.dataset.ch)]);
      return;
    }
    switch (b.dataset.act) {
      case "close": this.close(); break;
      case "collapse": this.collapse(true); break;
      case "expand": this.collapse(false); break;
      case "next": this.actions.next(); break;
      case "recentre": this.actions.recentre(p); this.setLocked(true); break;
      case "photo": this.openLightbox(this.photoKey); break;
      case "photo-ch": if (b.dataset.key) this.openLightbox(b.dataset.key); break;
      case "story": this.actions.playStory(p); break;
      case "fly": this.actions.flyTo(p); break;
      case "diorama": this.actions.diorama(p); break;
    }
  }
}
