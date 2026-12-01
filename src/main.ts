import "./style.css";
import { climateAt } from "./climate";
import { Fossils, loadEarth, loadFossils, loadTerrain, loadTiles, sampleRotations } from "./data";
import { PLACES, Place } from "./places";
import { PlaceCard } from "./placeCard";
import { HostedCredit, PhotoStore } from "./photos";
import { EVENTS, EarthEvent } from "./events";
import { EARTH_AGE, SUPERCONTINENTS, UNITS, Unit, formatTick, formatTime, unitsAt } from "./geotime";
import { PeriodCard } from "./periodCard";
import { FossilCard } from "./fossilCard";
import { Diorama } from "./diorama";
import { DIORAMAS } from "./dioramas";
import { PRESENT_YEAR } from "./places";
import { Music } from "./music";
import { LandscapeLens } from "./landscape";
import { Globe } from "./globe";
import { Timeline } from "./timeline";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const PRESETS: { label: string; start: number; end: number; t?: number }[] = [
  { label: "All of Earth", start: EARTH_AGE, end: 0 },
  { label: "1.8 billion years", start: 1850, end: 0, t: 1800 },
  { label: "Rodinia → today", start: 1150, end: 0, t: 1000 },
  { label: "Pangaea → today", start: 340, end: 0, t: 320 },
  { label: "Age of dinosaurs", start: 240, end: 60, t: 233 },
  { label: "Age of mammals", start: 70, end: 0, t: 66 },
  { label: "Ice ages", start: 3, end: 0, t: 3 },
  { label: "Last 150,000 yrs", start: 0.15, end: 0, t: 0.15 },
];

async function main() {
  const data = await loadEarth((f) => ($("load-pct").textContent = `${Math.round(f * 100)}%`));
  const m = data.manifest;
  const globe = new Globe($("globe"), data);
  // debugging/testing handle, only with ?debug in the URL
  if (location.search.includes("debug")) Object.assign(window, { __g: globe });
  const rotations = new Float32Array(m.numSeries * 4);
  // terrain streams in after the globe is up, then fades in
  loadTerrain()
    .then((tr) => globe.setTerrain(tr))
    .catch((err) => console.warn("Terrain unavailable:", err));

  let t = 250;
  let playing = false;
  let lastTimeKey = NaN;
  let lastViewKey = "";

  const timeline = new Timeline($("timeline"), {
    onTime: (nt) => setTime(nt),
    onEvent: (e) => {
      setTime(e.t);
      showToast(e);
    },
    onUnit: (u) => {
      placeCard.close();
      fossilCard.close();
      card.open(u);
    },
  });

  // ------------------------------------------------------------------ period cards
  let stopAt = 0; // playback stops here (Ma); 0 = present
  let holdUntil = 0; // while playing: paused at a key event until this time (ms)
  const HOLD_MS = 7000;
  const card = new PeriodCard({
    play: (u) => {
      const pad = (u.start - u.end) * 0.03;
      timeline.setView(u.start + pad, u.end - pad);
      setTime(u.start);
      setPlaying(true, u.end);
    },
    zoom: (u) => {
      const pad = (u.start - u.end) * 0.04;
      timeline.setView(u.start + pad, u.end - pad);
      if (t > u.start || t < u.end) setTime(u.start);
    },
    goTo: (nt) => setTime(nt, true),
    event: (e) => {
      setTime(e.t, true);
      showToast(e);
    },
    closed: () => timeline.select(null),
    fossils: (u) => {
      const f = globe.fossils;
      if (!f) return [];
      const counts = f.countsBetween(u.start, u.end);
      return f.data.groups.map((g, i) => ({ label: g.label, color: g.color, count: counts[i] }));
    },
  });

  const fossilCard = new FossilCard({
    goToTime: (st) => {
      const mid = (st.max + st.min) / 2;
      timeline.setView(Math.min(EARTH_AGE, Math.max(st.max * 1.6, mid + 30)), Math.max(0, st.min - Math.max(20, mid * 0.6)));
      setTime(mid, true);
    },
    flyTo: (st) => {
      if (!globe.fossils) return;
      globe.flyTo(globe.fossils.worldPos(st.index, rotations), 0.012);
    },
    onlyGroup: (st) => {
      fossilMask = fossilMask.map((_, i) => i === st.groupIndex);
      globe.fossils?.setMask(fossilMask);
      legend.querySelectorAll<HTMLElement>("[data-g]").forEach((b, i) => b.setAttribute("aria-pressed", String(fossilMask[i])));
    },
    openPeriod: (u) => openUnit(u),
    openSite: (i) => openFossil(i),
    nearby: (st) => (globe.fossils ? globe.fossils.nearby(st.index, 500).map((n) => ({ site: globe.fossils!.describe(n.i), km: n.km })) : []),
    closed: () => globe.fossils?.select(-1),
  });
  const openFossil = (i: number) => {
    if (!globe.fossils) return;
    const at = globe.fossilScreen(i) ?? [window.innerWidth / 2, window.innerHeight / 2];
    const r = $("globe").getBoundingClientRect();
    globe.fossils.select(i);
    fossilCard.open(globe.fossils.describe(i), [at[0] + r.left, at[1] + r.top]);
  };

  // ------------------------------------------------------------------ music
  const music = new Music();
  const musicBtns = () => document.querySelectorAll<HTMLElement>("#music-btn, .dio-music");
  const showMusic = () =>
    musicBtns().forEach((b) => {
      b.setAttribute("aria-pressed", String(music.on));
      b.textContent = music.on ? "♪ Music on" : "♪ Music";
    });
  const pref = (() => {
    try {
      return localStorage.getItem("music") === "on";
    } catch {
      return false;
    }
  })();
  const toggleMusic = () => {
    music.toggle();
    try {
      localStorage.setItem("music", music.on ? "on" : "off");
    } catch {
      /* storage unavailable */
    }
    showMusic();
  };
  document.addEventListener("click", (ev) => {
    if ((ev.target as HTMLElement).closest("#music-btn, .dio-music")) toggleMusic();
  });
  // browsers only allow sound after a tap: resume a saved "on" at the first one
  if (pref) {
    const resume = (ev: Event) => {
      if (!(ev.target as HTMLElement).closest?.("#music-btn, .dio-music") && !music.on) {
        music.toggle();
        showMusic();
      }
      window.removeEventListener("pointerdown", resume, true);
    };
    window.addEventListener("pointerdown", resume, true);
  }
  const diorama = new Diorama();
  if (location.search.includes("debug")) Object.assign(window, { __d: diorama });
  diorama.onClose = (year) => {
    music.setTime(Math.max(0, (PRESENT_YEAR - year) / 1e6));
    // back on the globe at the year you left the model
    const ma = Math.max(0, (PRESENT_YEAR - year) / 1e6);
    timeline.setView(Math.max(ma * 3, 4e-4), 0);
    setTime(ma);
  };

  // ------------------------------------------------------------------ places
  const imgBase = import.meta.env.BASE_URL + "places/";
  const credits: Record<string, HostedCredit> = await fetch(imgBase + "credits.json")
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  // Story player: travel smoothly through time from chapter to chapter (camera locked on
  // the place), then hold on each chapter long enough to read it.
  const CHAPTER_HOLD = 10000; // ms
  type Story = {
    p: Place; i: number; once: boolean; phase: "travel" | "hold";
    from: number; to: number; t0: number; dur: number; holdEnd: number; pausedAt: number;
  };
  let story: Story | null = null;
  const storyProgress = new Map<string, number>(); // place id -> chapter to resume from
  const logLerp = (a: number, b: number, k: number) => {
    const e = 1e-4; // so recent dates (years ago) and deep time interpolate evenly
    return Math.exp(Math.log(a + e) + (Math.log(b + e) - Math.log(a + e)) * k) - e;
  };
  const travelTo = (s: Story, now: number) => {
    const c = s.p.chapters[s.i];
    s.phase = "travel";
    s.from = t;
    s.to = c.t;
    s.t0 = now;
    const decades = Math.abs(Math.log10((s.from + 1e-4) / (s.to + 1e-4)));
    // gentle: a few seconds per factor of ten in time, so continents glide rather than lurch
    s.dur = Math.abs(s.from - s.to) < 1e-6 ? 600 : Math.min(11000, 3500 + 1800 * decades);
    timeline.setView(Math.min(EARTH_AGE, Math.max(s.from, s.to, 4e-4) * 1.6), 0);
    placeCard.reveal(s.i);
    storyProgress.set(s.p.id, s.i);
    if (globe.focusedId !== s.p.id) {
      globe.focusPlace(s.p, true);
      placeCard.setLocked(true);
    }
    if (!s.once) placeCard.showCaption(c, 0);
  };
  const stopStory = () => {
    story = null;
    placeCard.hideCaption();
    placeCard.setStoryPlaying(false);
    refreshPlayButton();
  };
  const startStory = (p: Place, i = 0, once = false) => {
    setPlaying(false);
    // already looking at this place: keep the view (and the user's zoom) exactly as it is
    if (globe.focusedId !== p.id) globe.focusPlace(p, true);
    story = { p, i, once, phase: "travel", from: t, to: t, t0: 0, dur: 0, holdEnd: 0, pausedAt: 0 };
    travelTo(story, performance.now());
    placeCard.setStoryPlaying(!once);
    if (!once) placeCard.collapse(true);
    refreshPlayButton();
  };
  const pauseStory = (pause: boolean) => {
    if (!story) return;
    const now = performance.now();
    if (pause && !story.pausedAt) story.pausedAt = now;
    else if (!pause && story.pausedAt) {
      const d = now - story.pausedAt;
      story.t0 += d;
      story.holdEnd += d;
      story.pausedAt = 0;
    }
    placeCard.setStoryPlaying(!story.pausedAt && !story.once);
    placeCard.pauseCaption(!!story.pausedAt);
    refreshPlayButton();
  };
  const stepStory = (now: number) => {
    const s = story;
    if (!s || s.pausedAt) return;
    if (!placeCard.isOpen || placeCard.place !== s.p) return stopStory();
    if (s.phase === "travel") {
      const k = Math.min(1, (now - s.t0) / s.dur);
      const ease = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      setTime(logLerp(s.from, s.to, ease));
      if (k >= 1) {
        setTime(s.to);
        s.phase = "hold";
        s.holdEnd = now + CHAPTER_HOLD;
        timeline.setView(Math.min(EARTH_AGE, Math.max(s.to * 3, 4e-4)), 0);
        if (!s.once) placeCard.showCaption(s.p.chapters[s.i], CHAPTER_HOLD);
      }
    } else if (now >= s.holdEnd) {
      if (!s.once && s.i + 1 >= s.p.chapters.length) storyProgress.delete(s.p.id);
      if (s.once || s.i + 1 >= s.p.chapters.length) return stopStory();
      s.i++;
      travelTo(s, now);
    }
  };
  const placeCard = new PlaceCard({
    chapter: (p, c) => startStory(p, p.chapters.indexOf(c), true),
    playStory: (p) => {
      if (story && !story.once) {
        pauseStory(!story.pausedAt);
        return;
      }
      // resume where the story left off; start over once it has finished
      const i = storyProgress.get(p.id) ?? 0;
      startStory(p, i < p.chapters.length - 1 ? i : 0);
    },
    diorama: (p) => {
      const def = p.diorama ? DIORAMAS[p.diorama] : undefined;
      if (!def) return;
      setPlaying(false);
      if (story) pauseStory(true);
      // open at the globe's current year if it falls inside the diorama's range
      diorama.open(def, PRESENT_YEAR - t * 1e6);
      music.setMood("diorama");
      showMusic();
    },
    recentre: (p) => {
      globe.focusPlace(p, true);
      placeCard.setLocked(true);
    },
    flyTo: (p) => globe.focusPlace(p),
    next: () => {
      if (story) {
        if (story.phase === "travel") story.t0 = -1e9; // finish the trip now
        else story.holdEnd = 0;
      }
    },
    closed: () => {
      stopStory();
      globe.focusPlace(null);
    },
  }, new PhotoStore(credits, imgBase));

  const selectPlace = (p: Place) => {
    card.close();
    fossilCard.close();
    placesMenu.hidden = true;
    globe.opts.follow = false;
    $<HTMLInputElement>("opt-follow").checked = false;
    globe.focusPlace(p);
    placeCard.open(p, t);
  };
  globe.setPlaces(PLACES, selectPlace);

  // Keep the globe's centre (and a locked place) in the open area between the panels.
  const phone = () => window.matchMedia("(max-width: 720px)").matches;
  const recenter = () => {
    const panels = [...document.querySelectorAll<HTMLElement>(".panel-card")].filter((e) => !e.hidden);
    document.body.classList.toggle("has-strip", panels.some((e) => e.classList.contains("collapsed")));
    const W = window.innerWidth;
    let top = 0, bottom = $("bar").getBoundingClientRect().top, right = W;
    if (phone()) {
      top = $("info").getBoundingClientRect().bottom;
      const tr = toast.getBoundingClientRect();
      if (toast.classList.contains("show") && document.body.classList.contains("playing") && tr.top < window.innerHeight / 2) top = Math.max(top, tr.bottom);
    }
    for (const p of panels) {
      const r = p.getBoundingClientRect();
      if (!p.classList.contains("collapsed") && r.left > W * 0.4) right = Math.min(right, r.left);
      else bottom = Math.min(bottom, r.top);
    }
    globe.setCenter([right / 2, (top + Math.max(top + 40, bottom)) / 2]);
  };
  const mo = new MutationObserver(() => requestAnimationFrame(recenter));
  document.querySelectorAll(".panel-card").forEach((e) => mo.observe(e, { attributes: true, attributeFilter: ["hidden", "class"] }));
  window.addEventListener("resize", () => requestAnimationFrame(recenter));
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--info-h", `${$("info").getBoundingClientRect().bottom}px`);
    requestAnimationFrame(recenter);
  }).observe($("info"));
  // ------------------------------------------------------------------ life: fossil sites
  const legend = $("life-legend");
  let fossilMask: boolean[] = [];
  const buildLegend = (f: Fossils) => {
    fossilMask = f.groups.map(() => true);
    legend.innerHTML = `<p class="legend-note">Bubble colour = geological period · ring = life group</p>` + f.groups
      .map((g, i) => `<button class="life-chip" data-g="${i}" aria-pressed="true" style="--c:${g.color}" title="${g.label} (PBDB: ${g.pbdb.replace(/\^/g, " excluding ")})"><i></i>${g.label} <span></span></button>`)
      .join("");
  };
  legend.addEventListener("click", (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>("[data-g]");
    if (!b || !globe.fossils) return;
    const i = Number(b.dataset.g);
    fossilMask[i] = !fossilMask[i];
    b.setAttribute("aria-pressed", String(fossilMask[i]));
    globe.fossils.setMask(fossilMask);
  });
  let lastCounts = 0;
  const updateLegendCounts = (now: number) => {
    const f = globe.fossils;
    if (!f || now - lastCounts < 250) return;
    lastCounts = now;
    const c = f.countsNow();
    legend.querySelectorAll<HTMLElement>("[data-g] span").forEach((el, i) => (el.textContent = c[i] ? c[i].toLocaleString() : ""));
  };
  const fossilsBox = $<HTMLInputElement>("opt-fossils");
  fossilsBox.onchange = () => {
    if (globe.fossils) globe.fossils.points.visible = fossilsBox.checked;
    legend.hidden = !fossilsBox.checked;
  };
  loadFossils()
    .then((f) => {
      globe.setFossils(f);
      timeline.setDiversity(f.diversity);
      buildLegend(f);
      fossilsBox.onchange?.(new Event("change"));
      lastTimeKey = NaN;
    })
    .catch((err) => console.warn("Fossils unavailable:", err));

  globe.onTap = (x, y, type) => {
    const i = globe.pickFossil(x, y, type === "touch" ? 26 : 14);
    if (i < 0 || !globe.fossils) return;
    // full details for this site: live from the Paleobiology Database and Wikipedia
    card.close();
    placeCard.collapse(true);
    openFossil(i);
  };

  loadTiles()
    .then((tl) => globe.setTiles(tl))
    .catch((err) => console.warn("Place tiles unavailable:", err));

  const placesBtn = $<HTMLButtonElement>("places-btn");
  const placesMenu = $<HTMLDivElement>("places-menu");
  placesMenu.innerHTML = PLACES.map(
    (p, i) => `<button role="menuitem" data-i="${i}"><span>${p.name}</span><small>${p.subtitle}</small></button>`,
  ).join("");
  placesMenu.addEventListener("click", (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>("[data-i]");
    if (b) selectPlace(PLACES[Number(b.dataset.i)]);
  });
  placesBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const open = placesMenu.hidden;
    placesMenu.hidden = !open;
    placesBtn.setAttribute("aria-expanded", String(open));
    if (open) {
      const r = placesBtn.getBoundingClientRect();
      placesMenu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - placesMenu.offsetWidth - 8))}px`;
      placesMenu.style.top = `${r.top - placesMenu.offsetHeight - 8}px`;
    }
  });
  document.addEventListener("click", (ev) => {
    if (!placesMenu.hidden && !placesMenu.contains(ev.target as Node)) placesMenu.hidden = true;
  });
  const openUnit = (u: Unit) => {
    placeCard.close();
    fossilCard.close();
    timeline.select(u);
    card.open(u);
  };
  // the era chips in the info panel open their cards too
  $("units").addEventListener("click", (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>("[data-unit]");
    const u = b && UNITS.find((x) => x.name === b.dataset.unit && String(x.level) === b.dataset.level);
    if (u) openUnit(u);
  });

  function setTime(nt: number, follow = false) {
    t = Math.min(Math.max(nt, 0), EARTH_AGE);
    timeline.setTime(t, follow);
  }

  // ------------------------------------------------------------------ controls
  const playBtn = $<HTMLButtonElement>("play");
  const speedSel = $<HTMLSelectElement>("speed");
  const refreshPlayButton = () => {
    const on = playing || (story !== null && !story.pausedAt && !story.once);
    playBtn.textContent = on ? "❚❚" : "▶";
    playBtn.title = on ? "Pause (Space)" : "Play (Space)";
    document.body.classList.toggle("playing", on);
    requestAnimationFrame(recenter);
  };
  const setPlaying = (p: boolean, until = 0) => {
    playing = p;
    stopAt = until;
    holdUntil = 0;
    if (p) {
      if (story) stopStory();
      // panels shrink to a caption strip so the globe stays visible; "Show" brings them back
      placeCard.collapse(true);
      card.collapse(true);
      fossilCard.collapse(true);
      if (t <= Math.max(until, timeline.end + timeline.span * 0.001)) setTime(timeline.start);
    }
    refreshPlayButton();
  };
  playBtn.onclick = () => {
    if (story && !story.once) pauseStory(!story.pausedAt);
    else if (!playing && placeCard.isOpen && placeCard.place && storyProgress.has(placeCard.place.id)) {
      const p = placeCard.place;
      startStory(p, storyProgress.get(p.id)!);
    } else setPlaying(!playing);
  };

  for (const p of PRESETS) {
    const b = document.createElement("button");
    b.className = "preset";
    b.textContent = p.label;
    b.onclick = () => {
      timeline.setView(p.start, p.end);
      setTime(p.t ?? p.start);
    };
    $("presets").appendChild(b);
  }

  const opt = (id: string, key: keyof Globe["opts"]) => {
    const el = $<HTMLInputElement>(id);
    globe.opts[key] = el.checked;
    el.onchange = () => (globe.opts[key] = el.checked);
  };
  opt("opt-follow", "follow");
  opt("opt-satellite", "satellite");
  globe.onUserRotate = () => {
    // dragging frees the camera so you can look around; a story keeps playing
    // (and re-centres at its next chapter, or via the Re-centre button)
    if (globe.focused) {
      globe.focusPlace(null);
      placeCard.setLocked(false);
    }
    globe.opts.follow = false;
    $<HTMLInputElement>("opt-follow").checked = false;
  };
  opt("opt-cities", "showCities");
  opt("opt-present", "showPresent");
  opt("opt-grid", "showGrid");
  opt("opt-rotate", "autoRotate");

  // panels above the bottom bar position themselves from its live height
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--bar-h", `${$("bar").offsetHeight}px`);
    requestAnimationFrame(recenter);
  }).observe($("bar"));

  if (window.matchMedia("(max-width: 720px)").matches) $<HTMLDetailsElement>("layers").open = false;

  const about = $<HTMLDialogElement>("about");
  $("about-btn").onclick = () => about.showModal();
  $("credits").innerHTML = `
    <li><b>Plate model</b>: ${m.citation}. Distributed by <a href="https://www.earthbyte.org" target="_blank" rel="noopener">EarthByte</a> / <a href="https://www.gplates.org" target="_blank" rel="noopener">GPlates</a>.</li>
    <li><b>Terrain &amp; ancient coastlines</b>: Scotese, C. R. &amp; Wright, N. (2018). PALEOMAP Paleodigital Elevation Models (PaleoDEMS) for the Phanerozoic. <a href="https://doi.org/10.5281/zenodo.5460860" target="_blank" rel="noopener">doi:10.5281/zenodo.5460860</a> (CC BY 4.0).</li>
    <li><b>Place close-ups</b>: NOAA ETOPO1 1 arc-minute global relief (Amante &amp; Eakins 2009, <a href="https://doi.org/10.7289/V5C8276M" target="_blank" rel="noopener">doi:10.7289/V5C8276M</a>). Photos from Wikimedia Commons, credited on each photo.</li>
    <li><b>Fossils &amp; diversity</b>: The Paleobiology Database (<a href="https://paleobiodb.org" target="_blank" rel="noopener">paleobiodb.org</a>, CC BY 4.0) — fossil occurrences grouped into sites, and range-through animal genus counts per stage.</li>
    <li><b>Today's satellite view</b>: <a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2020), CC BY-NC-SA 4.0. Elevation: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">AWS Terrain Tiles</a> (Mapzen; SRTM, GMTED, ETOPO1 and others).</li>
    <li><b>New York diorama</b>: buildings, years built and demolished, and the shoreline from <a href="https://opendata.cityofnewyork.us" target="_blank" rel="noopener">NYC Open Data</a> (BUILDING, BUILDING_HISTORIC, Borough Boundaries). The early city, forest and landfill are estimates for illustration.</li>
    <li><b>Ice volume</b>: Lisiecki, L. E. &amp; Raymo, M. E. (2005). A Pliocene–Pleistocene stack of 57 globally distributed benthic δ¹⁸O records. Paleoceanography 20, PA1003.</li>
    <li><b>Geologic time scale</b>: International Commission on Stratigraphy, International Chronostratigraphic Chart v2023/09.</li>`;

  window.addEventListener("keydown", (ev) => {
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) return;
    if (ev.code === "Space") {
      ev.preventDefault();
      playBtn.click();
    } else if (ev.code === "ArrowLeft" || ev.code === "ArrowRight") {
      const step = timeline.span / 200;
      setTime(t + (ev.code === "ArrowLeft" ? step : -step), true);
    }
  });

  // ------------------------------------------------------------------ toast
  const toast = $("toast");
  let toastTimer = 0;
  function showHtmlToast(html: string, ms = 6000, interactive = false) {
    toast.innerHTML = html;
    toast.classList.add("show");
    toast.classList.toggle("interactive", interactive);
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("show", "interactive"), ms);
  }
  const hideToast = () => {
    clearTimeout(toastTimer);
    toast.classList.remove("show", "interactive");
  };
  /** Paused at a key event while playing: show it with a countdown and a way to learn more. */
  function showEventHold(e: EarthEvent) {
    const unit = unitsAt(e.t).filter((u) => u.level === 2).at(-1);
    showHtmlToast(
      `<span>${formatTime(e.t, false)}</span><b>${e.title}</b><p>${e.text}</p>` +
        `<div class="toast-actions"><button data-act="continue">Continue ▶</button>` +
        `<a href="https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(e.title)}" target="_blank" rel="noopener">Read more ↗</a>` +
        (unit ? `<button data-act="unit" data-unit="${unit.name}" data-level="${unit.level}">About the ${unit.name}</button>` : "") +
        `</div><div class="hold-bar"><i style="animation: hold ${HOLD_MS}ms linear forwards"></i></div>`,
      HOLD_MS,
      true,
    );
  }
  new MutationObserver(() => requestAnimationFrame(recenter)).observe(toast, { attributes: true, attributeFilter: ["class"] });
  toast.addEventListener("click", (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>("button");
    if (!b) return;
    switch (b.dataset.act) {
      case "continue":
        holdUntil = 0;
        hideToast();
        break;
      case "unit": {
        const u = UNITS.find((x) => x.name === b.dataset.unit && String(x.level) === b.dataset.level);
        if (u) {
          setPlaying(false);
          hideToast();
          openUnit(u);
        }
        break;
      }
      case "story-next":
        if (story) story.holdEnd = 0;
        hideToast();
        break;
      case "story-pause":
        pauseStory(true);
        hideToast();
        break;
      case "show-panel":
        placeCard.collapse(false);
        break;
    }
  });
  function showToast(e: EarthEvent) {
    showHtmlToast(`<span>${formatTime(e.t, false)}</span><b>${e.title}</b><p>${e.text}</p>`);
  }

  // ------------------------------------------------------------------ info panel
  function updateInfo() {
    $("time-big").textContent = formatTime(t);
    $("units").innerHTML = unitsAt(t)
      .map((u) => `<button data-unit="${u.name}" data-level="${u.level}" style="background:${u.color}" title="About the ${u.name}">${u.name}</button>`)
      .join("");
    const sc = SUPERCONTINENTS.filter((s) => t <= s.start && t >= s.end);
    $("super").textContent = sc.map((s) => `Supercontinent: ${s.name}`).join(" · ");
    let conf: string;
    if (t > 4031) conf = `<b class="hypo">Hypothetical</b> — no rocks survive from this time. Earth was likely molten, then covered by a global ocean.`;
    else if (t > m.maxTime) conf = `<b class="hypo">Hypothetical</b> — older than the plate model. Crust known to be this old is shown at its 1.8 Ga position; its real arrangement is unknown.`;
    else if (t > 250) conf = `<b>Plate model</b> (Cao et al. 2024). Before Pangaea, positions rest on paleomagnetism — longitudes are uncertain.`;
    else conf = `<b>Plate model</b> (Cao et al. 2024).`;
    if (t <= 5.32) conf += ` Ice follows the LR04 ice-volume record.`;
    $("confidence").innerHTML = conf;
  }

  function updateRate() {
    const dur = Number(speedSel.value);
    $("rate").textContent = `1 second ≈ ${formatTick(timeline.span / dur).replace("Now", "0 yr")}`;
  }

  // ------------------------------------------------------------------ hash state (shareable links)
  const applyHash = () => {
    const params = new URLSearchParams(location.hash.slice(1));
    if (params.has("t")) t = Number(params.get("t")) || 0;
    const v = params.get("v")?.split(",").map(Number);
    if (v && v.length === 2 && v.every(Number.isFinite)) timeline.setView(v[0], v[1], false);
    else timeline.setView(340, 0, false);
    setTime(t);
  };
  applyHash();
  window.addEventListener("hashchange", () => {
    if (location.hash !== lastHash) applyHash();
  });
  let lastHash = location.hash;
  let hashTimer = 0;
  const saveHash = () => {
    clearTimeout(hashTimer);
    hashTimer = window.setTimeout(() => {
      const f = (x: number) => +x.toPrecision(7);
      lastHash = `#t=${f(t)}&v=${f(timeline.start)},${f(timeline.end)}`;
      history.replaceState(null, "", lastHash);
    }, 400);
  };

  // ------------------------------------------------------------------ 3D landscape pop-ups
  const lens = new LandscapeLens();
  let lensPoint: { dir: { x: number; y: number; z: number }; at: [number, number] } | null = null;
  let hoverTimer = 0;
  let hoverAt: [number, number] | null = null;
  const LENS_MAX_KM = 400;
  const lensBox = $<HTMLInputElement>("opt-lens");
  const nearestName = (lat: number, lon: number) => {
    let best = "", bd = 150;
    const all = [...PLACES.map((p) => ({ name: p.name, lat: p.lat, lon: p.lon })), ...m.cities];
    for (const c of all) {
      const d = 6371 * Math.acos(Math.min(1, Math.sin((lat * Math.PI) / 180) * Math.sin((c.lat * Math.PI) / 180) + Math.cos((lat * Math.PI) / 180) * Math.cos((c.lat * Math.PI) / 180) * Math.cos(((lon - c.lon) * Math.PI) / 180)));
      if (d < bd) { bd = d; best = c.name; }
    }
    return best || undefined;
  };
  const tryLens = (x: number, y: number, pinned: boolean) => {
    if (!lensBox.checked || diorama.isOpen || t > 0.6) return false;
    const altKm = globe.altitude() * 6371;
    if (altKm > LENS_MAX_KM) return false;
    const dir = globe.dirAt(x, y);
    if (!dir) return false;
    const h = globe.heightAt(dir);
    const sea = climateAt(t, data.lr04, m.maxTime).seaLevel;
    if (h === null || h <= sea + 1) return false; // land only
    const lat = (Math.asin(dir.y) * 180) / Math.PI, lon = (Math.atan2(-dir.z, dir.x) * 180) / Math.PI;
    const r = $("globe").getBoundingClientRect();
    const at: [number, number] = [x + r.left, y + r.top];
    lensPoint = { dir: { x: dir.x, y: dir.y, z: dir.z }, at };
    lens.show({
      lat, lon,
      sizeKm: Math.min(60, Math.max(4, altKm * 0.35)),
      natural: t > 0.0003, seaLevel: sea,
      yearsAgo: t > 0.0003 ? formatTime(t, false).toLowerCase() : "today",
      near: nearestName(lat, lon),
    }, at);
    if (pinned) lens.pinned = true;
    return true;
  };
  globe.onHover = (x, y) => {
    const r = $("globe").getBoundingClientRect();
    // moving away from an unpinned lens closes it
    if (lens.isOpen && !lens.pinned && lensPoint && Math.hypot(x + r.left - lensPoint.at[0], y + r.top - lensPoint.at[1]) > 60 && !lens.contains(x + r.left, y + r.top)) lens.close();
    if (hoverAt && Math.hypot(x - hoverAt[0], y - hoverAt[1]) < 4) return;
    hoverAt = [x, y];
    clearTimeout(hoverTimer);
    if (lens.pinned) return;
    hoverTimer = window.setTimeout(() => tryLens(x, y, false), 550); // rest the pointer to raise the land
  };
  globe.onHoverEnd = () => {
    clearTimeout(hoverTimer);
    hoverAt = null;
  };
  globe.onLongPress = (x, y) => {
    if (!tryLens(x, y, true)) showHtmlToast(`<b>3D landscape</b><p>Zoom in below ${LENS_MAX_KM} km and press and hold on land${t > 0.6 ? " (for the last 600,000 years)" : ""}.</p>`, 3500);
  };
  lens.onClosed = () => (lensPoint = null);

  const compass = $<HTMLButtonElement>("compass");
  const compassNeedle = compass.querySelector(".needle")!;
  const compassTilt = compass.querySelector<HTMLElement>(".tilt-ind")!;
  compass.onclick = () => globe.resetOrientation();

  // ------------------------------------------------------------------ loop
  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (playing && now >= holdUntil) {
      const prev = t;
      const rate = timeline.span / Number(speedSel.value);
      setTime(t - rate * dt, true);
      const passed = EVENTS.filter((e) => e.t < prev && e.t >= t);
      if (passed.length && $<HTMLInputElement>("opt-pause-events").checked) {
        // stop at the first event we crossed and hold there for a few seconds
        const e = passed[0];
        setTime(e.t, true);
        holdUntil = now + HOLD_MS;
        showEventHold(e);
      } else if (passed.length) showToast(passed[passed.length - 1]);
      if (t <= stopAt) {
        setTime(stopAt);
        setPlaying(false);
      }
    }
    stepStory(now);
    timeline.frame(now);
    globe.fossils?.setTime(t, timeline.span);
    updateLegendCounts(now);
    const viewKey = `${timeline.start},${timeline.end}`;
    if (viewKey !== lastViewKey) {
      lastViewKey = viewKey;
      saveHash();
    }
    const key = t;
    if (key !== lastTimeKey) {
      lastTimeKey = key;
      sampleRotations(data, t, rotations);
      globe.setState(t, rotations, climateAt(t, data.lr04, m.maxTime));
      updateInfo();
      placeCard.update(t);
      if (!diorama.isOpen) music.setTime(t);
      saveHash();
    }
    updateRate();
    globe.render(now / 1000);
    if (lens.isOpen && lensPoint) {
      const r = $("globe").getBoundingClientRect();
      const d = lensPoint.dir;
      const at = globe.screenOf(globe.surfaceVec(d.x, d.y, d.z));
      lens.update(at ? [at[0] + r.left, at[1] + r.top] : null);
      if (at) lensPoint.at = [at[0] + r.left, at[1] + r.top];
      if (globe.altitude() * 6371 > LENS_MAX_KM * 1.5 && !lens.pinned) lens.close();
    }
    if (fossilCard.isOpen && fossilCard.site) {
      const at = globe.fossilScreen(fossilCard.site.index);
      const r = $("globe").getBoundingClientRect();
      fossilCard.update(at ? [at[0] + r.left, at[1] + r.top] : null);
    }
    compassNeedle.setAttribute("transform", `rotate(${(-globe.heading * 180) / Math.PI} 20 20)`);
    compass.classList.toggle("tilted", globe.tilt > 0.03 || Math.abs(Math.sin(globe.heading)) > 0.03 || Math.cos(globe.heading) < 0);
    compassTilt.textContent = globe.tilt > 0.03 ? `${Math.round((globe.tilt * 180) / Math.PI)}°` : "";
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  $("loading").classList.add("done");
}

// Installable app + offline support (production builds only; some hosts don't allow service workers).
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

main().catch((err) => {
  console.error(err);
  $("loading").innerHTML = `<div>Failed to load: ${String(err)}</div>`;
});
