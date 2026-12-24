// The launcher drawn on its side (upright on narrow screens), to scale, from the sized design.
// stations() is the single place where the stack is laid out; the 3D view uses the same numbers.
import { FLUID } from "./rocket.js";

const NS = "http://www.w3.org/2000/svg", INK = "#151515";
const LOOK = {                                                   // tank fill and the text colour that reads on it
  "O2(L)": ["#7fc4ea", INK, "LOX"], "H2(L)": ["#f4f7f8", INK, "LH2"], "CH4(L)": ["#a9d8a4", INK, "LCH4"], "RP-1": [INK, "#fff", "RP-1"],
};

// axial stations in metres from the stage-1 nozzle exit; c1 and c2 are the drawn chamber contours
export function stations(S, d, c1, c2) {
  const R = S.tanks.radius, gap = 0.15 * R, n = S.nBooster;
  const Lb = c1.L + c1.Rc * 0.8, Lis = c2.L + c2.Rc * 0.8 + 0.6;
  const [f1, o1] = FLUID[S.booster.pair], [f2, o2] = FLUID[S.upper.pair];
  let y = Lb + 1.6;                                              // thrust section
  const tanks = [], put = (stage, fluid, t, m) => { tanks.push({ stage, fluid, a: y, b: y + t.length, m, r: t.r }); y += t.length + gap; };
  const s1 = y;
  put(1, f1, d.boosterTanks.fuel, d.boosterTanks.m_f); put(1, o1, d.boosterTanks.ox, d.boosterTanks.m_ox);
  const is0 = y; y += Lis;
  const s2 = y;
  put(2, o2, d.tanks.ox, d.tanks.m_ox); put(2, f2, d.tanks.fuel, d.tanks.m_f);
  const fair = y, H = y + 3.2 * R;
  // stage-1 engines on one ring (with a centre engine from seven up), and whether they fit under the stage
  const rr = n === 1 ? 0 : Math.max(R - c1.Re * 1.02, c1.Re * 1.05);
  const pitch = m => 2 * rr * Math.sin(Math.PI / m) >= 2 * c1.Re;
  const fits = n === 1 ? c1.Re <= R * 1.05 : rr + c1.Re <= R * 1.08 && (n <= 6 ? pitch(n) : pitch(n - 1) && rr >= 2 * c1.Re);
  return { R, Lb, Lis, s1, is0, s2, fair, H, tanks, rr, fits, c1, c2 };
}

const el = (parent, tag, at, text) => {
  const e = document.createElementNS(NS, tag);
  for (const k in at) e.setAttribute(k, at[k]);
  if (text !== undefined) e.textContent = text;
  parent.appendChild(e); return e;
};

export class Drawing {
  // bars: [{ key, label, at(stations) -> metres, across?, get, set, range, step, text }]
  constructor(svg, bars, { layout, changed }) {
    Object.assign(this, { svg, bars, layout, changed });
    this.art = el(svg, "g", {});
    for (const b of bars) {
      b.g = el(svg, "g", { class: "bar", tabindex: 0, role: "slider", "aria-label": b.label });
      b.hit = el(b.g, "rect", { fill: "transparent" });
      b.box = el(b.g, "rect", { fill: "#fff", stroke: INK, "stroke-width": 2.5, rx: 5 });
      b.g.addEventListener("pointerdown", e => this.grab(b, e));
      b.g.addEventListener("keydown", e => {
        const dir = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
        if (!dir) return;
        e.preventDefault(); this.apply(b, b.get() + dir * b.step);
      });
    }
  }
  // size of the drawing in pixels for a given stack
  fit(st) {
    const w = this.svg.clientWidth || 1000, up = w < 700, long = up ? 520 : w - 4, half = up ? 60 : 74;
    return { w, up, k: Math.min(long / st.H, half / (st.R * 1.04)), long };
  }
  // where a bar sits, in pixels along the direction it moves
  place(b, st) { const f = this.fit(st); return b.across ? st.R * 1.04 * f.k : b.at(st) * f.k; }

  draw(st) {
    this.st = st;
    const f = this.fit(st), { up, k, w } = f, g = this.art, Rs = st.R * 1.04;
    const h = up ? Math.ceil(st.H * k) + 24 : Math.ceil(2 * Math.max(Rs, st.rr + st.c1.Re) * k) + 92;
    this.svg.setAttribute("height", h); this.svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    g.replaceChildren();
    const cx = up ? 86 : 0, cy = up ? h - 8 : 56 + (h - 92) / 2 + 2;
    const P = (a, r) => up ? [cx + r * k, cy - a * k] : [2 + a * k, cy - r * k];
    const poly = (pts, at) => el(g, "path", { d: "M" + pts.map(([a, r]) => P(a, r).map(v => v.toFixed(1)).join(" ")).join("L") + "Z", ...at });
    const box = (a, b, r, at) => { const [x0, y0] = P(a, -r), [x1, y1] = P(b, r); return el(g, "rect", { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0), ...at }); };
    const line = { stroke: INK, "stroke-width": 2.5, "stroke-linejoin": "round" };
    // engines: the real contour of the sized chambers; the ring is seen from the side
    const engine = (c, base, off) => poly([...c.pts.map(([x, r]) => [base - x, off + r]), ...c.pts.map(([x, r]) => [base - x, off - r]).reverse()], { fill: INK });
    const n = this.count, ring = n <= 6 ? n : n - 1;
    const offs = n === 1 ? [0] : Array.from({ length: ring }, (_, i) => st.rr * Math.sin(2 * Math.PI * (i + 0.25) / ring));
    if (n > 6) offs.push(0);
    offs.sort((a, b) => Math.abs(b) - Math.abs(a)).forEach(o => { engine(st.c1, st.Lb, o).setAttribute("stroke", "#ff5a1f"); });
    // skin and fairing
    const nose = []; for (let i = 0; i <= 24; i++) { const s = Math.sin(Math.PI / 2 * i / 24); nose.push([st.fair + s * 3.2 * st.R, Rs * Math.sqrt(Math.max(0, 1 - Math.max(0, (s - 0.35) / 0.65) ** 2))]); }
    poly([[st.Lb, Rs], ...nose, ...nose.map(([a, r]) => [a, -r]).reverse(), [st.Lb, -Rs]], { fill: "#fff", ...line });
    engine(st.c2, st.is0 + st.Lis - 0.3, 0);
    box(st.fair + 0.15 * st.R, st.fair + 1.25 * st.R, st.R * 0.55, { fill: INK });
    const mid = up ? 0 : 0.35;
    for (const t of st.tanks) {
      const [fill, ink, name] = LOOK[t.fluid], r = st.R * 0.93, len = (t.b - t.a) * k;
      const e = box(t.a, t.b, r, { fill, ...line }); e.setAttribute("rx", Math.min(r * k * 0.8, len / 2));
      const [x, y] = P((t.a + t.b) / 2, 0), size = Math.min(32, r * k * 0.95), mass = `${(t.m / 1000).toFixed(1)} t`;
      if (up) el(g, "text", { x: cx + Rs * k + 26, y: y + 6, class: "side" }, `${name}, ${mass}`);
      else if (len > size * 1.7) el(g, "text", { x, y: y + size * mid, class: "tank", "font-size": size, fill: ink, "text-anchor": "middle" }, len > size * 4.2 ? `${name} ${mass}` : name);
    }
    // overall size
    const dim = `${st.H.toFixed(1)} m long, ${(2 * st.R).toFixed(1)} m wide`;
    if (up) { const x = 16; el(g, "path", { d: `M${x} ${cy}V${cy - st.H * k}M${x - 8} ${cy}h16M${x - 8} ${cy - st.H * k}h16`, fill: "none", ...line });
      el(g, "text", { x: cx + Rs * k + 26, y: P(st.H, 0)[1] + 16, class: "side dim" }, dim); }
    else { const x1 = 2 + st.H * k; el(g, "path", { d: `M2 14H${x1}M2 3v22M${x1} 3v22`, fill: "none", ...line });
      const c = x1 / 2, half = dim.length * 5.3; el(g, "rect", { x: c - half, y: 2, width: 2 * half, height: 24, fill: "#ff5a1f" });
      el(g, "text", { x: c, y: 20, class: "dim", "text-anchor": "middle" }, dim); }
    // the white bars
    this.map = { up, k, P };
    for (const b of this.bars) {
      const reach = Rs * k + 13;
      let r;
      if (b.across) { const a = b.at(st) * k, p = Rs * k; r = up ? { x: cx + p - 5, y: cy - a - 24, width: 10, height: 48 } : { x: 2 + a - 24, y: cy - p - 5, width: 48, height: 10 }; }
      else { const a = b.at(st) * k; r = up ? { x: cx - reach, y: cy - a - 5, width: 2 * reach, height: 10 } : { x: 2 + a - 5, y: cy - reach, width: 10, height: 2 * reach }; }
      for (const q in r) b.box.setAttribute(q, r[q]);
      b.hit.setAttribute("x", r.x - 10); b.hit.setAttribute("y", r.y - 10); b.hit.setAttribute("width", r.width + 20); b.hit.setAttribute("height", r.height + 20);
      const alongX = b.across ? up : !up;
      b.g.style.cursor = alongX ? "ew-resize" : "ns-resize";
      const [lo, hi] = b.range();
      b.g.setAttribute("aria-valuemin", lo); b.g.setAttribute("aria-valuemax", hi); b.g.setAttribute("aria-valuenow", +b.get().toFixed(3)); b.g.setAttribute("aria-valuetext", b.text());
    }
  }
  apply(b, v) {
    const [lo, hi] = b.range(), n = Math.round((v - lo) / b.step);
    b.set(Math.min(hi, Math.max(lo, +(lo + n * b.step).toFixed(6)))); this.changed();
  }
  // While dragging, the bar follows the pointer: the sizing is run once over the whole range of the
  // input, and the pointer position is looked up in that table (nearest branch to the current value).
  grab(b, e) {
    e.preventDefault(); b.g.focus({ preventScroll: true }); b.g.setPointerCapture(e.pointerId); b.g.classList.add("on");
    const [lo, hi] = b.range(), v0 = b.get(), table = [];
    for (let i = 0; i <= 80; i++) {
      const v = lo + (hi - lo) * i / 80; b.set(v);
      const st = this.layout(); if (st) table.push([v, this.place(b, st)]);
    }
    b.set(v0);
    const along = ev => { const q = this.svg.getBoundingClientRect(), x = ev.clientX - q.left, y = ev.clientY - q.top, up = this.map.up; return b.across ? (up ? x : -y) : (up ? -y : x); };
    const p0 = along(e), here = this.place(b, this.st);
    const move = ev => {
      const want = here + along(ev) - p0; let best = v0, err = 1e9;
      for (let i = 1; i < table.length; i++) {
        const [va, pa] = table[i - 1], [vb, pb] = table[i], t = pa === pb ? 0 : Math.min(1, Math.max(0, (want - pa) / (pb - pa)));
        const v = va + t * (vb - va), miss = Math.abs(pa + t * (pb - pa) - want) + 0.02 * Math.abs(v - v0) / (hi - lo);
        if (miss < err) { err = miss; best = v; }
      }
      this.apply(b, best);
    };
    const end = () => { b.g.removeEventListener("pointermove", move); b.g.classList.remove("on"); };
    b.g.addEventListener("pointermove", move);
    b.g.addEventListener("pointerup", end, { once: true }); b.g.addEventListener("pointercancel", end, { once: true });
  }
}
