// Service worker: makes World Evolution installable and usable offline after the first visit.
//  - pages: network first, so a new deploy shows up as soon as you're online
//  - hashed build assets (assets/*): cache first, they never change under the same name
//  - data and icons: served from cache instantly, refreshed in the background
const CACHE = "world-evolution-v5";

// On install, cache the whole app: the page, the hashed JS/CSS it references, and the data.
const CORE = ["./", "./manifest.webmanifest", "./data/earth.json", "./data/lr04.json", "./data/earth.bin", "./data/terrain.json", "./data/terrain.bin", "./data/tiles.json", "./data/tiles.bin", "./data/fossils.json", "./data/fossils.bin", "./places/credits.json",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/favicon-64.png"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const page = await fetch("./", { cache: "no-cache" });
    const html = await page.clone().text();
    await c.put("./", page);
    const assets = [...html.matchAll(/(?:src|href)="(\.?\/?assets\/[^"]+)"/g)].map((m) => m[1]);
    await c.addAll([...new Set([...CORE.slice(1), ...assets])]);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true, ignoreVary: true }).then((r) => r || caches.match("./"))),
    );
    return;
  }

  if (url.pathname.includes("/assets/")) {
    event.respondWith(
      caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })),
    );
    return;
  }

  // stale-while-revalidate for data, icons, manifest
  event.respondWith(
    caches.open(CACHE).then((c) =>
      c.match(req, { ignoreVary: true }).then((hit) => {
        const net = fetch(req).then((res) => {
          if (res.ok) c.put(req, res.clone());
          return res;
        });
        if (hit) {
          event.waitUntil(net.catch(() => {}));
          return hit;
        }
        return net;
      }),
    ),
  );
});
