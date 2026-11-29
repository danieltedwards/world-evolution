import "./style.css";
import { climateAt } from "./climate";
import { loadEarth, loadTerrain, sampleRotations } from "./data";
import { EVENTS, EarthEvent } from "./events";
import { EARTH_AGE, SUPERCONTINENTS, UNITS, Unit, formatTick, formatTime, unitsAt } from "./geotime";
import { PeriodCard } from "./periodCard";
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
    onUnit: (u) => card.open(u),
  });

  // ------------------------------------------------------------------ period cards
  let stopAt = 0; // playback stops here (Ma); 0 = present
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
  });
  const openUnit = (u: Unit) => {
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
  const setPlaying = (p: boolean, until = 0) => {
    playing = p;
    stopAt = until;
    playBtn.textContent = p ? "❚❚" : "▶";
    if (p && t <= Math.max(until, timeline.end + timeline.span * 0.001)) setTime(timeline.start);
  };
  playBtn.onclick = () => setPlaying(!playing);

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
  globe.onUserRotate = () => {
    globe.opts.follow = false;
    $<HTMLInputElement>("opt-follow").checked = false;
  };
  opt("opt-cities", "showCities");
  opt("opt-present", "showPresent");
  opt("opt-grid", "showGrid");
  opt("opt-rotate", "autoRotate");

  // panels above the bottom bar position themselves from its live height
  new ResizeObserver(() =>
    document.documentElement.style.setProperty("--bar-h", `${$("bar").offsetHeight}px`),
  ).observe($("bar"));

  if (window.matchMedia("(max-width: 720px)").matches) $<HTMLDetailsElement>("layers").open = false;

  const about = $<HTMLDialogElement>("about");
  $("about-btn").onclick = () => about.showModal();
  $("credits").innerHTML = `
    <li><b>Plate model</b>: ${m.citation}. Distributed by <a href="https://www.earthbyte.org" target="_blank" rel="noopener">EarthByte</a> / <a href="https://www.gplates.org" target="_blank" rel="noopener">GPlates</a>.</li>
    <li><b>Terrain &amp; ancient coastlines</b>: Scotese, C. R. &amp; Wright, N. (2018). PALEOMAP Paleodigital Elevation Models (PaleoDEMS) for the Phanerozoic. <a href="https://doi.org/10.5281/zenodo.5460860" target="_blank" rel="noopener">doi:10.5281/zenodo.5460860</a> (CC BY 4.0).</li>
    <li><b>Ice volume</b>: Lisiecki, L. E. &amp; Raymo, M. E. (2005). A Pliocene–Pleistocene stack of 57 globally distributed benthic δ¹⁸O records. Paleoceanography 20, PA1003.</li>
    <li><b>Geologic time scale</b>: International Commission on Stratigraphy, International Chronostratigraphic Chart v2023/09.</li>`;

  window.addEventListener("keydown", (ev) => {
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) return;
    if (ev.code === "Space") {
      ev.preventDefault();
      setPlaying(!playing);
    } else if (ev.code === "ArrowLeft" || ev.code === "ArrowRight") {
      const step = timeline.span / 200;
      setTime(t + (ev.code === "ArrowLeft" ? step : -step), true);
    }
  });

  // ------------------------------------------------------------------ toast
  const toast = $("toast");
  let toastTimer = 0;
  function showToast(e: EarthEvent) {
    toast.innerHTML = `<span>${formatTime(e.t, false)}</span><b>${e.title}</b><p>${e.text}</p>`;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("show"), 6000);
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

  // ------------------------------------------------------------------ loop
  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (playing) {
      const prev = t;
      const rate = timeline.span / Number(speedSel.value);
      setTime(t - rate * dt, true);
      const passed = EVENTS.filter((e) => e.t <= prev && e.t > t);
      if (passed.length) showToast(passed[passed.length - 1]);
      if (t <= stopAt) {
        setTime(stopAt);
        setPlaying(false);
      }
    }
    timeline.frame(now);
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
      saveHash();
    }
    updateRate();
    globe.render(now / 1000);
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
