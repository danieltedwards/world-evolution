// Place photos. A photo is either a copy we host (public/places/<key>.jpg, credited in
// credits.json) or resolved live in the viewer's browser from Wikimedia Commons: either a
// hand-picked file, or the lead image of a Wikipedia article. Live lookups fetch the
// author and licence too, and are cached for 30 days. Wikimedia's APIs allow this from
// browsers (CORS with origin=*), and images are requested at standard thumbnail sizes.

export interface PhotoDef {
  key: string;
  caption: string;
  file?: string; // a Wikimedia Commons file name
  wiki?: string; // or: the lead image of this English Wikipedia article
}

export interface Photo {
  key: string;
  caption: string;
  src: string; // ~960 px
  full: string; // larger, for the full-screen viewer
  artist: string;
  license: string;
  licenseUrl: string;
  source: string; // file page on Wikimedia Commons
  width: number;
  height: number;
}

export interface HostedCredit {
  file: string;
  artist: string;
  license: string;
  licenseUrl: string;
  source: string;
  width: number;
  height: number;
}

const CACHE_DAYS = 30;
const stripHtml = (s: string) => {
  const d = document.createElement("div");
  d.innerHTML = s || "";
  return (d.textContent || "").trim();
};

export class PhotoStore {
  private done = new Map<string, Photo | null>();
  private pending = new Map<string, Promise<Photo | null>>();

  constructor(private hosted: Record<string, HostedCredit>, private base: string) {}

  /** Already-resolved photo (or null if it failed / isn't loaded yet). */
  get(key: string): Photo | null {
    return this.done.get(key) ?? null;
  }

  load(def: PhotoDef): Promise<Photo | null> {
    if (this.done.has(def.key)) return Promise.resolve(this.done.get(def.key)!);
    let p = this.pending.get(def.key);
    if (!p) {
      p = this.resolve(def)
        .catch(() => null)
        .then((ph) => {
          this.done.set(def.key, ph);
          this.pending.delete(def.key);
          return ph;
        });
      this.pending.set(def.key, p);
    }
    return p;
  }

  private async resolve(def: PhotoDef): Promise<Photo | null> {
    const h = this.hosted[def.key];
    const wanted = def.file?.replace(/^File:/, "");
    if (h && (!wanted || h.file === wanted)) {
      const src = `${this.base}${def.key}.jpg`;
      return { key: def.key, caption: def.caption, src, full: src, ...h };
    }
    const cacheKey = `photo:v1:${def.key}:${wanted ?? def.wiki}`;
    try {
      const c = JSON.parse(localStorage.getItem(cacheKey) || "null");
      if (c && Date.now() - c.at < CACHE_DAYS * 864e5) return { ...c.photo, caption: def.caption };
    } catch {
      /* storage unavailable */
    }

    let file = wanted;
    if (!file && def.wiki) {
      const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(def.wiki)}`);
      if (!r.ok) return null;
      const s = await r.json();
      const src: string = (s.originalimage || s.thumbnail || {}).source || "";
      const m = /\/commons\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/?]+)/.exec(src);
      if (!m) return null;
      file = decodeURIComponent(m[1]);
    }
    if (!file) return null;

    const q = new URLSearchParams({
      action: "query", format: "json", origin: "*", prop: "imageinfo",
      iiprop: "url|extmetadata|size", iiurlwidth: "960", titles: `File:${file}`,
    });
    const r = await fetch(`https://commons.wikimedia.org/w/api.php?${q}`);
    if (!r.ok) return null;
    const page = Object.values((await r.json()).query?.pages ?? {})[0] as { imageinfo?: Record<string, unknown>[] } | undefined;
    const ii = page?.imageinfo?.[0] as
      | { thumburl: string; url: string; descriptionurl: string; width: number; height: number; thumbwidth: number; thumbheight: number; extmetadata: Record<string, { value: string }> }
      | undefined;
    if (!ii) return null;
    const md = ii.extmetadata || {};
    const license = stripHtml(md.LicenseShortName?.value ?? "");
    if (!/^(CC0|Public domain|PD|CC BY|CC-BY|GFDL|No restrictions)/i.test(license)) return null; // free licences only
    // the full-screen copy: a standard 1920 px thumbnail when the original is bigger
    const full = ii.width > 1920 ? ii.thumburl.replace(/\/960px-/, "/1920px-") : ii.url;
    const photo: Photo = {
      key: def.key,
      caption: def.caption,
      src: ii.thumburl,
      full,
      artist: stripHtml(md.Artist?.value ?? "") || "Unknown",
      license,
      licenseUrl: md.LicenseUrl?.value ?? "",
      source: ii.descriptionurl,
      width: ii.thumbwidth,
      height: ii.thumbheight,
    };
    try {
      localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), photo }));
    } catch {
      /* storage unavailable */
    }
    return photo;
  }
}
