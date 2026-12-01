// A pop-up box tied to a point on the globe: it bursts out of the point when opened, stays
// connected to it by a thin glowing trail (which follows the point as the globe moves) and
// shrinks back into it when closed.

let svg: SVGSVGElement | null = null;
function overlay(): SVGSVGElement {
  if (!svg) {
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.id = "tethers";
    svg.innerHTML = `<defs><filter id="tether-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;
    document.body.appendChild(svg);
  }
  return svg;
}

const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Popover {
  readonly el: HTMLElement;
  private path: SVGPathElement;
  private dot: SVGCircleElement;
  private anchor: [number, number] | null = null;
  private color = "#ffd36b";
  private closing = false;
  onClosed: () => void = () => {};

  constructor(className: string, private placement: "side" | "cursor" = "side") {
    this.el = document.createElement("aside");
    this.el.className = `popover ${className}`;
    this.el.hidden = true;
    document.body.appendChild(this.el);
    const o = overlay();
    this.path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    this.path.setAttribute("class", "tether");
    this.path.setAttribute("filter", "url(#tether-glow)");
    this.dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    this.dot.setAttribute("class", "tether-dot");
    this.dot.setAttribute("r", "7");
    o.append(this.path, this.dot);
    this.hideTether();
  }

  get isOpen() {
    return !this.el.hidden && !this.closing;
  }

  setColor(c: string) {
    this.color = c;
    this.el.style.setProperty("--accent-c", c);
    this.path.style.stroke = c;
    this.dot.style.stroke = c;
  }

  /** Show the box, growing out of `at` (screen px). */
  /** True just after opening: the tap that opened it must not also press a button inside. */
  get justOpened() {
    return performance.now() - this.openedAt < 400;
  }
  private openedAt = 0;

  open(at: [number, number]) {
    this.openedAt = performance.now();
    this.closing = false;
    this.anchor = at;
    this.el.getAnimations().forEach((a) => a.cancel());
    this.el.hidden = false;
    this.place(at);
    const r = this.el.getBoundingClientRect();
    const dx = at[0] - (r.left + r.width / 2), dy = at[1] - (r.top + r.height / 2);
    if (!reduceMotion()) {
      this.el.animate(
        [
          { transform: `translate(${dx}px, ${dy}px) scale(0.03)`, opacity: 0, borderRadius: "50%" },
          { transform: `translate(${dx * 0.15}px, ${dy * 0.15}px) scale(1.03)`, opacity: 1, borderRadius: "16px", offset: 0.7 },
          { transform: "none", opacity: 1, borderRadius: "16px" },
        ],
        { duration: 460, easing: "cubic-bezier(.2,.8,.25,1)" },
      );
      this.path.animate([{ strokeDashoffset: 600 }, { strokeDashoffset: 0 }], { duration: 520, easing: "ease-out" });
    }
    this.update(at);
  }

  /** Re-place the box (e.g. after its content changed size). */
  relayout() {
    if (this.anchor && !this.el.hidden) {
      this.place(this.anchor);
      this.update(this.anchor);
    }
  }

  close() {
    if (this.el.hidden || this.closing) return;
    this.closing = true;
    const done = () => {
      this.el.hidden = true;
      this.closing = false;
      this.hideTether();
      this.onClosed();
    };
    const at = this.anchor;
    if (!at || reduceMotion()) return done();
    const r = this.el.getBoundingClientRect();
    const dx = at[0] - (r.left + r.width / 2), dy = at[1] - (r.top + r.height / 2);
    const a = this.el.animate(
      [{ transform: "none", opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(0.03)`, opacity: 0, borderRadius: "50%" }],
      { duration: 300, easing: "cubic-bezier(.5,0,.75,.2)" },
    );
    a.onfinish = done;
  }

  private place(at: [number, number]) {
    const W = window.innerWidth, H = window.innerHeight;
    const bar = document.getElementById("bar")?.getBoundingClientRect().top ?? H;
    const phone = W <= 720;
    const s = this.el.style;
    s.left = s.right = s.top = s.bottom = "";
    if (phone) {
      // a sheet on the other half of the screen from the point, so the point stays visible
      const top = (document.getElementById("info")?.getBoundingClientRect().bottom ?? 0) + 8;
      s.left = "8px";
      s.right = "8px";
      // whichever side of the point has more room, never covering the point
      const above = at[1] - 36 - top, below = bar - 10 - (at[1] + 36);
      if (above > below) {
        s.top = `${top}px`;
        s.maxHeight = `${Math.max(230, Math.min(H * 0.5, above))}px`;
      } else {
        s.bottom = `${H - bar + 10}px`;
        s.maxHeight = `${Math.max(230, Math.min(H * 0.5, below))}px`;
      }
      return;
    }
    const w = this.el.offsetWidth || 380;
    if (this.el.classList.contains("big")) {
      // a large view: centred above the controls
      const hb = Math.min(this.el.offsetHeight || 560, bar - 24);
      s.left = `${Math.max(12, (W - w) / 2)}px`;
      s.top = `${Math.max(12, (bar - hb) / 2)}px`;
      return;
    }
    const h = Math.min(this.placement === "cursor" ? 300 : 480, bar - 24); // planned height, so it never jumps
    const gap = this.placement === "cursor" ? 70 : 150;
    // the side with more room, a little above the point, never under the controls
    let x = at[0] < W / 2 ? at[0] + gap : at[0] - gap - w;
    x = Math.max(12, Math.min(W - w - 12, x));
    let y = at[1] - h * 0.4;
    y = Math.max(12, Math.min(bar - h - 12, y));
    s.left = `${x}px`;
    s.top = `${y}px`;
    s.maxHeight = `${bar - y - 12}px`;
  }

  /** Move the trail's end to the point's current screen position (null = hidden behind the globe). */
  update(at: [number, number] | null) {
    if (this.el.hidden) return this.hideTether();
    if (at) this.anchor = at;
    if (!at) {
      this.path.style.opacity = "0";
      this.dot.style.opacity = "0";
      return;
    }
    const r = this.el.getBoundingClientRect();
    // nearest point on the box edge
    const ex = Math.min(r.right, Math.max(r.left, at[0]));
    const ey = Math.min(r.bottom, Math.max(r.top, at[1]));
    const tx = ex === at[0] && ey === at[1] ? r.left : ex; // anchor inside the box: use its left edge
    const ty = ey;
    const mx = (at[0] + tx) / 2, my = Math.min(at[1], ty) - Math.abs(tx - at[0]) * 0.25 - 20;
    this.path.setAttribute("d", `M${at[0]},${at[1]} Q${mx},${my} ${tx},${ty}`);
    this.path.style.opacity = "1";
    this.dot.setAttribute("cx", String(at[0]));
    this.dot.setAttribute("cy", String(at[1]));
    this.dot.style.opacity = "1";
    this.path.style.stroke = this.color;
  }

  private hideTether() {
    this.path.style.opacity = "0";
    this.dot.style.opacity = "0";
  }
}
