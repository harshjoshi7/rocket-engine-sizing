// Interactive 3D rocket engine and launcher sizing explorer.
// Numbers: web/js/rocket.js (port of rocketsizing/, equilibrium from Cantera tables).
// Geometry of the chamber contour and the plume shape are illustrative (see README).
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Tables, design, G0, pressureAt, FLUID } from "./rocket.js";

const $ = id => document.getElementById(id);
const fmt = (v, d = 0) => Number.isFinite(v) ? v.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d }) : "--";
const tb = new Tables(await (await fetch("data/tables.json")).json());
const C = tb.cfg;
const pairOf = e => e.fuel === "H2(L)" ? "LOX/LH2" : e.fuel === "CH4(L)" ? "LOX/CH4" : "LOX/RP-1";

// assumptions used only to draw the thrust chamber (not part of the performance model)
const LSTAR = { "LOX/LH2": 0.9, "LOX/CH4": 1.0, "LOX/RP-1": 1.15 };   // m, Sutton & Biblarz / Huzel & Huang typical ranges
const CONTRACTION = 2.5, THETA_N = 30 * Math.PI / 180, THETA_E = 8 * Math.PI / 180;
const PROP_COL = { "O2(L)": "#8cc4ff", "H2(L)": "#e9f1ff", "CH4(L)": "#93d99b", "RP-1": "#e3a74f" };
const PROP_NAME = { "O2(L)": "LOX", "H2(L)": "LH2", "CH4(L)": "LCH4", "RP-1": "RP-1" };

const S = {
  upper: { ...C.upper_engine, pair: pairOf(C.upper_engine) },
  booster: { ...C.booster_engine, pair: pairOf(C.booster_engine) },
  cycle: { ...C.cycle }, staging: { ...C.staging, eps_struct: [...C.staging.eps_struct] }, tanks: { ...C.tanks },
  nBooster: 1, view: "vehicle", alt: 0, xray: true, dirty: true, d: null, err: null, launch: null,
};

// ------------------------------------------------------------------ scene
const canvas = $("view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 2e6);
const controls = new OrbitControls(camera, canvas); controls.enableDamping = true;
const hemi = new THREE.HemisphereLight(0xdde8ff, 0x3a3630, 1.4); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(40, 80, 30); scene.add(sun);
const SKY = new THREE.Color("#6f9fd8"), SPACE = new THREE.Color("#04060c"), DARKBG = new THREE.Color("#0d1117");
const ground = new THREE.Mesh(new THREE.CircleGeometry(4000, 64), new THREE.MeshStandardMaterial({ color: 0x4d5a3e, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; scene.add(ground);
const pad = new THREE.Mesh(new THREE.CylinderGeometry(14, 16, 1.2, 48), new THREE.MeshStandardMaterial({ color: 0x8a8d91, roughness: 0.9 }));
pad.position.y = -0.6; scene.add(pad);
let root = new THREE.Group(); scene.add(root);

function label(text, color = "#e6edf3", px = 40) {
  const c = document.createElement("canvas"), g = c.getContext("2d"), font = `600 ${px}px system-ui, Segoe UI, sans-serif`;
  const lines = text.split("\n"); g.font = font;
  c.width = Math.ceil(Math.max(...lines.map(l => g.measureText(l).width))) + 20; c.height = lines.length * (px + 8) + 12;
  g.font = font; g.fillStyle = "rgba(13,17,23,0.78)"; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = color; g.textBaseline = "top"; lines.forEach((l, i) => g.fillText(l, 10, 8 + i * (px + 8)));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.renderOrder = 20; s.userData.aspect = c.width / c.height; return s;
}
const sized = (s, h) => (s.scale.set(h * s.userData.aspect, h, 1), s);
function disposeTree(o) { o.traverse(n => { n.geometry?.dispose(); const m = n.material; if (m) [m].flat().forEach(x => { x.map?.dispose(); x.dispose(); }); }); }

// heat colour map for gas temperature (sequential, dark to light)
const HEAT = ["#2a0b3a", "#6d1a4f", "#b8312f", "#e8701f", "#f8c040", "#fff6cf"].map(c => new THREE.Color(c));
const TMIN = 300, TMAX = 3800;
function heat(T) {
  const t = Math.max(0, Math.min(1, (T - TMIN) / (TMAX - TMIN))) * (HEAT.length - 1), i = Math.min(HEAT.length - 2, Math.floor(t));
  return HEAT[i].clone().lerp(HEAT[i + 1], t - i);
}

// ------------------------------------------------------------------ thrust-chamber contour
// x measured from the injector face along the flow, r radius; returns points and key stations
function contour(eng, spec) {
  const Rt = eng.sizing.Dt / 2, eps = spec.eps, Re = Rt * Math.sqrt(eps), Rc = Rt * Math.sqrt(CONTRACTION);
  const a30 = Math.PI / 6, r1 = Rt + 1.5 * Rt * (1 - Math.cos(a30)), Lcone = (Rc - r1) / Math.tan(a30);
  const Vconv = Math.PI / 3 * Lcone * (Rc * Rc + Rc * r1 + r1 * r1);
  const Lcyl = Math.max(0.3 * Rc, (LSTAR[spec.pair] * eng.sizing.At - Vconv) / (Math.PI * Rc * Rc));
  const xt = Lcyl + Lcone + 1.5 * Rt * Math.sin(a30);
  const pts = [[0, Rc], [Lcyl, Rc]];
  for (let k = 0; k <= 12; k++) { const a = a30 * (1 - k / 12); pts.push([xt - 1.5 * Rt * Math.sin(a), Rt + 1.5 * Rt * (1 - Math.cos(a))]); }
  for (let k = 1; k <= 8; k++) { const a = THETA_N * k / 8; pts.push([xt + 0.382 * Rt * Math.sin(a), Rt + 0.382 * Rt * (1 - Math.cos(a))]); }
  const [xn, rn] = pts[pts.length - 1];
  const Ln = 0.8 * ((Math.sqrt(eps) - 1) * Rt + 0.382 * Rt * (1 / Math.cos(15 * Math.PI / 180) - 1)) / Math.tan(15 * Math.PI / 180);
  const xe = xt + Ln, m1 = Math.tan(THETA_N), m2 = Math.tan(THETA_E);
  let xq = (Re - rn + m1 * xn - m2 * xe) / (m1 - m2); xq = Math.min(Math.max(xq, xn + 1e-6), xe - 1e-6);
  const rq = rn + m1 * (xq - xn);
  for (let k = 1; k <= 40; k++) {
    const t = k / 40, u = 1 - t;
    pts.push([u * u * xn + 2 * u * t * xq + t * t * xe, u * u * rn + 2 * u * t * rq + t * t * Re]);
  }
  return { pts, Rt, Re, Rc, xt, xe, Lcyl, L: xe };
}
// lathe: three.js LatheGeometry revolves (x=r, y) about y; engines point down (-y)
const lathe = (pts, seg = 64, phiStart = 0, phiLen = 2 * Math.PI) => new THREE.LatheGeometry(pts.map(([x, r]) => new THREE.Vector2(r, -x)), seg, phiStart, phiLen);
const metal = new THREE.MeshStandardMaterial({ color: 0xb5651d, metalness: 0.85, roughness: 0.35, side: THREE.DoubleSide });
const bellMetal = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.9, roughness: 0.3, side: THREE.DoubleSide });

function engineSolid(eng, spec) {
  const g = new THREE.Group(), c = contour(eng, spec);
  const wall = c.pts.map(([x, r]) => [x, r * 1.04 + 0.004]);
  const iT = c.pts.findIndex(([x]) => x >= c.xt + 0.3 * c.Rt);
  g.add(new THREE.Mesh(lathe(wall.slice(0, iT + 1), 40), metal));
  g.add(new THREE.Mesh(lathe(wall.slice(iT), 48), bellMetal));
  // powerhead (turbopump / injector dome), schematic
  const dome = new THREE.Mesh(new THREE.CylinderGeometry(c.Rc * 0.9, c.Rc * 1.05, c.Rc * 0.8, 24), new THREE.MeshStandardMaterial({ color: 0x55595f, metalness: 0.7, roughness: 0.5 }));
  dome.position.y = c.Rc * 0.4; g.add(dome);
  g.userData = c; return g;
}

// ------------------------------------------------------------------ plume (illustrative)
const plumeMat = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  uniforms: { time: { value: 0 }, cExit: { value: new THREE.Color() }, diamonds: { value: 0 }, len: { value: 1 }, gain: { value: 1 } },
  vertexShader: `varying float vS; varying vec3 vN; varying vec3 vV;
    void main(){ vS = -position.y; vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
  fragmentShader: `uniform float time; uniform vec3 cExit; uniform float diamonds; uniform float len; uniform float gain; varying float vS; varying vec3 vN; varying vec3 vV;
    void main(){ float s = clamp(vS/len,0.,1.); float rim = pow(abs(dot(vN,vV)), 1.4);
      float flick = 0.85 + 0.15*sin(40.*s - time*30.);
      float dia = diamonds>0. ? 0.55 + 0.45*pow(abs(cos(3.14159*s*diamonds)), 6.) : 1.;
      float a = (1.-s)*(1.-s)*rim*flick*dia*gain;
      vec3 col = mix(cExit, vec3(1.0,0.55,0.25), s*0.6) + vec3(0.25,0.3,0.6)*(1.-s)*0.4;
      gl_FragColor = vec4(col*a, a); }`,
});
// radius profile: pe/pa > 1 bulges, < 1 necks in; diamonds when pa > 0 (cell spacing ~ 1.3 De sqrt(pe/pa) at the exit, Prandtl)
function plume(c, pe, pa, Te, seg = 48) {
  const De = 2 * c.Re, ratio = pa > 1 ? pe / pa : 30, len = (pa > 1 ? 6 : 14) * De * Math.min(2.2, Math.max(0.6, Math.sqrt(ratio) ** 0.5));
  const pts = [];
  for (let k = 0; k <= 60; k++) {
    const s = k / 60, x = s * len;
    const target = pa > 1 ? c.Re * Math.sqrt(Math.max(0.15, ratio)) ** 0.5 : c.Re * (1 + 2.5 * s);
    const r = pa > 1 ? c.Re + (target - c.Re) * (1 - Math.exp(-6 * s)) + c.Re * 0.25 * s : target;
    pts.push([x, Math.max(0.05 * c.Re, r * (1 - 0.92 * s * s))]);
  }
  const m = new THREE.Mesh(lathe(pts, seg), plumeMat());
  m.position.y = -c.xe;
  const spacing = 1.3 * De * Math.sqrt(Math.max(ratio, 0.3));
  m.material.uniforms.cExit.value = heat(Math.max(Te + 700, 2600)).multiplyScalar(1.1);   // illustrative glow colour
  m.material.uniforms.diamonds.value = pa > 1 ? len / spacing : 0;
  m.material.uniforms.len.value = len;
  m.material.uniforms.gain.value = pa > 1 ? 1.8 : 1.1;
  m.userData.isPlume = true; m.frustumCulled = false;
  return m;
}

// ------------------------------------------------------------------ engine cutaway view
function buildEngineView(which) {
  const d = S.d, eng = which === "upper" ? d.up : d.lo, spec = S[which], c = contour(eng, spec), g = new THREE.Group();
  // gas core coloured by equilibrium temperature at the local area ratio (half shown)
  const tAt = (x, r) => {
    const eps = (r / c.Rt) ** 2;
    return x <= c.xt ? (x <= c.Lcyl ? eng.Tc : tb.temperatureAt(spec.pair, spec.of, spec.pc, eps, "sub")) : tb.temperatureAt(spec.pair, spec.of, spec.pc, eps, "sup");
  };
  const gp = c.pts, n = gp.length, seg = 48, pos = [], col = [], idx = [];
  for (let i = 0; i < n; i++) {
    const [x, r] = gp[i], cc = heat(i === 0 ? eng.Tc : tAt(x, r));
    for (let k = 0; k <= seg; k++) { const ph = Math.PI * k / seg; pos.push(r * Math.cos(ph), -x, -r * Math.sin(ph)); col.push(cc.r, cc.g, cc.b); }
  }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < seg; k++) { const a = i * (seg + 1) + k, b = a + seg + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  // flat section through the axis (the cut face)
  const base = pos.length / 3;
  for (let i = 0; i < n; i++) { const [x, r] = gp[i], cc = heat(i === 0 ? eng.Tc : tAt(x, r)); pos.push(-r, -x, 0, r, -x, 0); col.push(cc.r, cc.g, cc.b, cc.r, cc.g, cc.b); }
  for (let i = 0; i < n - 1; i++) { const a = base + 2 * i; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); geo.setIndex(idx);
  g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false })));
  // wall: back half only, so the gas section stays visible
  const wall = c.pts.map(([x, r]) => [x, r * 1.03 + 0.01 * c.Rt]);
  const iT = c.pts.findIndex(([x]) => x >= c.xt + 0.3 * c.Rt);
  g.add(new THREE.Mesh(lathe(wall.slice(0, iT + 1), 40, Math.PI / 2, Math.PI), metal));
  g.add(new THREE.Mesh(lathe(wall.slice(iT), 48, Math.PI / 2, Math.PI), bellMetal));
  // plume at the chosen altitude
  const pa = pressureAt(S.alt);
  g.add(plume(c, eng.pe, pa, eng.perf.Te));
  // labels
  const h = 0.055 * c.L, put = (txt, x, r, colr) => { const L = sized(label(txt, colr, 34), h); L.position.set(r + 0.04 * c.L + h * L.userData.aspect / 2, -x, 0); g.add(L); };
  put(`Chamber  ${fmt(eng.Tc)} K\n${fmt(spec.pc / 1e5, 0)} bar, Dc ${fmt(2 * c.Rc, 2)} m`, c.Lcyl * 0.5, c.Rc, "#ffe7a3");
  put(`Throat  ${fmt(tb.throatT(spec.pair, spec.of, spec.pc))} K\nDt ${fmt(2 * c.Rt, 3)} m`, c.xt, c.Rt * 1.6, "#ffc27a");
  put(`Exit  ${fmt(eng.perf.Te)} K, ${fmt(eng.pe / 1e3, 2)} kPa\nDe ${fmt(2 * c.Re, 2)} m, Ae/At ${fmt(spec.eps, 0)}`, c.xe, c.Re, "#f2a96b");
  const pe_pa = pa > 1 ? eng.pe / pa : Infinity;
  const state = pa <= 1 ? "vacuum" : pe_pa < 0.4 ? "flow separation likely (pe < 0.4 pa, Summerfield)" : pe_pa < 0.95 ? "over-expanded" : pe_pa > 1.05 ? "under-expanded" : "near ideal expansion";
  const L = sized(label(`${S.alt > 0 ? fmt(S.alt / 1000, 1) + " km" : "sea level"}: pa ${fmt(pa / 1e3, 2)} kPa, ${state}`, pe_pa < 0.4 ? "#ff9b8a" : "#c9d1d9", 34), h);
  L.position.set(0, 0.25 * c.L + c.Rc, 0); g.add(L);
  g.userData = { c, size: c.L };
  return g;
}

// ------------------------------------------------------------------ vehicle view
function tankMesh(t, colr, xray) {
  const r = t.sphere ? t.r : t.r, L = t.L_cyl, g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: colr, roughness: 0.5, metalness: 0.1, transparent: xray, opacity: xray ? 0.85 : 1 });
  if (L > 0) { const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r, r, L, 48, 1, true), m); g.add(cyl); }
  for (const s of [1, -1]) {
    const hs = new THREE.Mesh(new THREE.SphereGeometry(r, 48, 16, 0, 2 * Math.PI, s > 0 ? 0 : Math.PI / 2, Math.PI / 2), m);
    hs.position.y = s * L / 2; g.add(hs);
  }
  return g;
}
function buildVehicle() {
  const d = S.d, R = S.tanks.radius, g = new THREE.Group(), xray = S.xray;
  const skinM = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.55, metalness: 0.1, transparent: xray, opacity: xray ? 0.16 : 1, side: THREE.DoubleSide, depthWrite: !xray });
  const [f1, o1] = FLUID[S.booster.pair], [f2, o2] = FLUID[S.upper.pair];
  const labels = [], Rs = R * 1.04;
  let y = 0;
  // booster engines
  const eb = engineSolid(d.lo, S.booster), cb = eb.userData, Lb = cb.L + cb.Rc * 0.8, n = S.nBooster;
  const ring = n === 1 ? [[0, 0]] : n <= 6 ? Array.from({ length: n }, (_, k) => [Math.cos(2 * Math.PI * k / n), Math.sin(2 * Math.PI * k / n)]) :
    [[0, 0], ...Array.from({ length: n - 1 }, (_, k) => [Math.cos(2 * Math.PI * k / (n - 1)), Math.sin(2 * Math.PI * k / (n - 1))])];
  const rr = n === 1 ? 0 : Math.max(R - cb.Re * 1.02, cb.Re * 1.05);
  const fits = n === 1 ? cb.Re <= R * 1.05 : (n <= 6 ? (rr + cb.Re <= R * 1.08 && 2 * rr * Math.sin(Math.PI / n) >= 2 * cb.Re) : (rr + cb.Re <= R * 1.08 && 2 * rr * Math.sin(Math.PI / (n - 1)) >= 2 * cb.Re && rr >= 2 * cb.Re));
  const plumes = [];
  ring.forEach(([cx, cz]) => {
    const e = n === 1 ? eb : engineSolid(d.lo, S.booster);
    e.position.set(cx * rr, Lb, cz * rr); g.add(e);
    const p = plume(e.userData, d.lo.pe, 101325, d.lo.perf.Te, 24); p.visible = false; e.add(p); plumes.push(p);
  });
  y = Lb;
  const thrust = new THREE.Mesh(new THREE.CylinderGeometry(Rs, Rs, 1.2, 48, 1, true), new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.7, side: THREE.DoubleSide }));
  thrust.position.y = y + 0.6; g.add(thrust); y += 1.2;
  const stack = (t, colr, name) => { const m = tankMesh(t, colr, xray); m.position.y = y + t.length / 2; g.add(m); labels.push([`${name}\n${fmt(t.length, 1)} m, ${fmt(t.mass, 0)} kg wall`, y + t.length / 2, colr]); y += t.length + 0.15 * R; };
  const s1y0 = y;
  stack(d.boosterTanks.fuel, PROP_COL[f1], `Stage 1 ${PROP_NAME[f1]}  ${fmt(d.boosterTanks.m_f / 1000, 1)} t`);
  stack(d.boosterTanks.ox, PROP_COL[o1], `Stage 1 ${PROP_NAME[o1]}  ${fmt(d.boosterTanks.m_ox / 1000, 1)} t`);
  const s1 = new THREE.Mesh(new THREE.CylinderGeometry(Rs, Rs, y - s1y0 + 1.2, 64, 1, true), skinM); s1.position.y = (s1y0 - 1.2 + y) / 2; g.add(s1);
  // interstage with the upper-stage engine inside
  const eu = engineSolid(d.up, S.upper), cu = eu.userData, Lis = cu.L + cu.Rc * 0.8 + 0.6;
  const inter = new THREE.Mesh(new THREE.CylinderGeometry(Rs, Rs, Lis, 64, 1, true), new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: 0.6, transparent: xray, opacity: xray ? 0.35 : 1, side: THREE.DoubleSide, depthWrite: !xray }));
  inter.position.y = y + Lis / 2; g.add(inter);
  const upper = new THREE.Group(); g.add(upper);
  eu.position.y = y + Lis - 0.3; upper.add(eu);
  const pu = plume(cu, d.up.pe, 0, d.up.perf.Te, 32); pu.visible = false; eu.add(pu);
  const sepY = y + Lis * 0.4; y += Lis;
  const s2y0 = y, upStart = upper.children.length;
  const ystack = (t, colr, name) => { const m = tankMesh(t, colr, xray); m.position.y = y + t.length / 2; upper.add(m); labels.push([`${name}\n${fmt(t.length, 1)} m, ${fmt(t.mass, 0)} kg wall`, y + t.length / 2, colr]); y += t.length + 0.15 * R; };
  ystack(d.tanks.ox, PROP_COL[o2], `Stage 2 ${PROP_NAME[o2]}  ${fmt(d.tanks.m_ox / 1000, 1)} t`);
  ystack(d.tanks.fuel, PROP_COL[f2], `Stage 2 ${PROP_NAME[f2]}  ${fmt(d.tanks.m_f / 1000, 1)} t`);
  const s2 = new THREE.Mesh(new THREE.CylinderGeometry(Rs, Rs, y - s2y0, 64, 1, true), skinM); s2.position.y = (s2y0 + y) / 2; upper.add(s2);
  // payload fairing (ogive), drawn to the stage diameter
  const fh = 3.2 * R, prof = [];
  for (let k = 0; k <= 24; k++) { const s = k / 24; prof.push(new THREE.Vector2(Rs * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, s - 0.35) / 0.65, 2))) + 1e-3, s * fh)); }
  const fair = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, transparent: xray, opacity: xray ? 0.25 : 1, depthWrite: !xray }));
  fair.position.y = y; upper.add(fair);
  const pl = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.55, R * 0.7, R * 1.1, 24), new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.8, roughness: 0.3 }));
  pl.position.y = y + R * 0.7; upper.add(pl);
  labels.push([`Payload ${fmt(S.staging.payload / 1000, 1)} t`, y + R * 0.7, "#e8c766"]);
  y += fh;
  const H = y;
  for (const [t, yy, colr] of labels) { const L = sized(label(t, colr, 30), 0.034 * H); L.position.set(R + 0.6 + 0.017 * H * L.userData.aspect, yy, 0); g.add(L); }
  const tot = sized(label(`Height ${fmt(H, 1)} m, diameter ${fmt(2 * R, 1)} m\nLift-off mass ${fmt(d.staging.m0 / 1000, 1)} t`, "#e6edf3", 32), 0.04 * H);
  tot.position.set(-(R + 0.6 + 0.02 * H * tot.userData.aspect), H * 0.55, 0); g.add(tot);
  g.userData = { H, plumes, upper, upperPlume: pu, sepY, fits, size: H };
  return g;
}

// ------------------------------------------------------------------ rebuild
function rebuild() {
  try { S.d = design(tb, S); S.err = null; } catch (e) { S.err = e.message; }
  scene.remove(root); disposeTree(root); root = new THREE.Group(); scene.add(root);
  if (!S.err) {
    const obj = S.view === "vehicle" ? buildVehicle() : buildEngineView(S.view);
    root.add(obj); root.userData = obj.userData;
    if (S.framedFor !== S.view) frame();
  }
  ground.visible = pad.visible = S.view === "vehicle";
  updatePanel();
}
function frame() {
  const sz = root.userData.size || 10;
  if (S.view === "vehicle") { controls.target.set(0, sz * 0.5, 0); camera.position.set(sz * 0.75, sz * 0.62, sz * 1.35); }
  else { controls.target.set(sz * 0.3, -sz * 0.75, 0); camera.position.set(sz * 0.75, -sz * 0.45, sz * 2.4); }
  controls.update(); S.framedFor = S.view;
}

// ------------------------------------------------------------------ vertical launch (illustration)
// 1-D vertical rise with thrust from the sized engines at the local ambient pressure, constant
// mass flow, gravity 9.81 m/s^2, no drag, no pitch-over. Shows burn times and staging, not a trajectory.
function startLaunch() {
  if (S.view !== "vehicle") { S.view = "vehicle"; setView(); }
  S.dirty = false; rebuild();
  if (S.err) return;
  const d = S.d, st = d.staging.stages;
  S.launch = { t: 0, h: 0, v: 0, m: d.staging.m0, phase: 1, mp1: st[0].m_prop, mp2: st[1].m_prop, sepAt: null };
  root.userData.plumes.forEach(p => p.visible = true);
  S.launch.camOff = camera.position.clone().sub(controls.target);
}
function stepLaunch(dt) {
  const L = S.launch, d = S.d; if (!L) return;
  const sub = 20, h = dt / sub;
  for (let i = 0; i < sub; i++) {
    const pa = pressureAt(Math.max(0, L.h));
    let F = 0, md = 0;
    if (L.phase === 1) { md = S.nBooster * d.lo.sizing.mdot; F = S.nBooster * d.lo.sizing.mdot * G0 * Math.max(0, d.lo.ispAt(pa)); if (L.mp1 <= 0) { L.phase = 2; L.m -= d.staging.stages[0].m_struct; L.sepAt = L.h; L.tSep = L.t; } }
    else if (L.phase === 2) { md = d.up.sizing.mdot; F = d.up.sizing.mdot * G0 * Math.max(0, d.up.ispAt(pa)); if (L.mp2 <= 0) { L.phase = 3; } }
    if (L.phase === 1) L.mp1 -= md * h; else if (L.phase === 2) L.mp2 -= md * h;
    if (L.phase < 3) L.m -= md * h;
    const a = (L.phase < 3 ? F : 0) / L.m - 9.80665;
    if (L.h <= 0 && a < 0 && L.v <= 0) { L.v = 0; } else { L.v += a * h; L.h = Math.max(0, L.h + L.v * h); }
    L.t += h; L.a = a; L.F = F;
  }
  const u = root.userData;
  u.plumes.forEach(p => p.visible = L.phase === 1);
  u.upperPlume.visible = L.phase === 2;
  if (L.phase === 1) root.position.y = L.h;
  else {
    if (!L.drop) { L.drop = { h: L.h, v: L.v }; }
    L.drop.v -= 9.80665 * dt; L.drop.h += L.drop.v * dt;         // spent stage falls (no drag)
    root.position.y = L.drop.h;
    u.upper.position.y = L.h - L.drop.h;
  }
  const focus = L.h;
  controls.target.y = focus + u.H * 0.5; camera.position.copy(controls.target).add(L.camOff);
  const thin = Math.min(1, L.h / 60000);
  scene.background = SKY.clone().lerp(SPACE, thin);
  $("launchOut").innerHTML = `t = ${fmt(L.t, 0)} s &middot; altitude ${fmt(L.h / 1000, 1)} km &middot; speed ${fmt(L.v, 0)} m/s &middot; acceleration ${fmt((L.a + 9.80665) / 9.80665, 2)} g<br>` +
    (L.phase === 1 ? `Stage 1 burning: ${fmt(L.mp1 / 1000, 1)} t propellant left` : L.phase === 2 ? `Staged at ${fmt(L.tSep, 0)} s, ${fmt(L.sepAt / 1000, 1)} km. Stage 2: ${fmt(L.mp2 / 1000, 1)} t left` : "Stage 2 burnout (coasting)");
}

// ------------------------------------------------------------------ panel
const RANGE = p => { const o = tb.T.perf[p].of; return [o[0], o[o.length - 1]]; };
const SL = [
  ["upper", "of", "O/F (mass)", null, null, 0.05, v => fmt(v, 2)],
  ["upper", "pc", "Chamber pressure", 2e6, 25e6, 1e5, v => fmt(v / 1e5, 0) + " bar"],
  ["upper", "eps", "Area ratio Ae/At", 3, 250, 1, v => fmt(v, 0)],
  ["upper", "F_vac", "Vacuum thrust", 2e4, 1.5e6, 5e3, v => fmt(v / 1e3, 0) + " kN"],
  ["booster", "of", "O/F (mass)", null, null, 0.05, v => fmt(v, 2)],
  ["booster", "pc", "Chamber pressure", 2e6, 25e6, 1e5, v => fmt(v / 1e5, 0) + " bar"],
  ["booster", "eps", "Area ratio Ae/At", 3, 60, 0.5, v => fmt(v, 1)],
  ["booster", "F_vac", "Vacuum thrust per engine", 2e5, 5e6, 1e4, v => fmt(v / 1e6, 2) + " MN"],
  ["S", "nBooster", "Stage-1 engines", 1, 9, 1, v => fmt(v, 0)],
  ["cycle", "gg_of", "Gas-generator O/F", 0.5, 1.6, 0.01, v => fmt(v, 2)],
  ["cycle", "pb_of", "Preburner O/F (staged combustion)", 0.5, 1.6, 0.01, v => fmt(v, 2)],
  ["staging", "payload", "Payload", 500, 25000, 100, v => fmt(v / 1000, 1) + " t"],
  ["staging", "dv_total", "Total delta-v (incl. losses)", 7500, 11500, 50, v => fmt(v, 0) + " m/s"],
  ["eps0", null, "Stage 1 structural coefficient", 0.04, 0.16, 0.005, v => fmt(v, 3)],
  ["eps1", null, "Stage 2 structural coefficient", 0.05, 0.2, 0.005, v => fmt(v, 3)],
  ["tanks", "radius", "Stage radius", 0.8, 3, 0.05, v => fmt(v, 2) + " m"],
];
const obj = g => g === "S" ? S : S[g];
const get = (g, k) => g === "eps0" ? S.staging.eps_struct[0] : g === "eps1" ? S.staging.eps_struct[1] : obj(g)[k];
const set = (g, k, v) => { if (g === "eps0") S.staging.eps_struct[0] = v; else if (g === "eps1") S.staging.eps_struct[1] = v; else obj(g)[k] = v; };
const BOX = { upper: "upperSl", booster: "boosterSl", S: "boosterSl", cycle: "cycleSl", staging: "missionSl", eps0: "missionSl", eps1: "missionSl", tanks: "missionSl" };
const inputs = [];
for (const [g, k, name, lo, hi, step, f] of SL) {
  const row = document.createElement("div"); row.className = "sl";
  const id = `s_${g}_${k}`;
  row.innerHTML = `<label for="${id}">${name}<span></span></label><input type="range" id="${id}" step="${step}">`;
  $(BOX[g]).appendChild(row);
  const inp = row.querySelector("input"), out = row.querySelector("span");
  const sync = () => {
    const [a, b] = lo === null ? RANGE(S[g].pair) : [lo, hi];
    inp.min = a; inp.max = b; inp.value = get(g, k); out.innerHTML = f(+inp.value);
    if (+inp.value !== get(g, k)) set(g, k, +inp.value);
  };
  inp.addEventListener("input", () => { set(g, k, +inp.value); out.innerHTML = f(+inp.value); S.dirty = true; });
  inputs.push(sync); sync();
}
for (const w of ["upper", "booster"]) {
  const sel = $(w + "Pair");
  (w === "upper" ? ["LOX/LH2", "LOX/CH4"] : ["LOX/RP-1", "LOX/CH4", "LOX/LH2"]).forEach(p => sel.add(new Option(p, p)));
  sel.value = S[w].pair;
  sel.addEventListener("change", () => {
    S[w].pair = sel.value; const [a, b] = RANGE(sel.value);
    const typical = { "LOX/LH2": 5.5, "LOX/CH4": 3.4, "LOX/RP-1": 2.4 }[sel.value];
    S[w].of = Math.min(b, Math.max(a, typical)); inputs.forEach(s => s()); S.dirty = true;
  });
}
$("cycleSel").value = S.staging.upper_cycle;
$("cycleSel").addEventListener("change", e => { S.staging.upper_cycle = e.target.value; S.dirty = true; });
const setView = () => { document.querySelectorAll("[data-view]").forEach(b => b.classList.toggle("on", b.dataset.view === S.view)); $("altRow").hidden = S.view === "vehicle"; S.launch = null; S.dirty = true; S.framedFor = null; scene.background = S.view === "vehicle" ? SKY.clone() : DARKBG.clone(); $("launchOut").textContent = ""; };
document.querySelectorAll("[data-view]").forEach(b => b.addEventListener("click", () => { S.view = b.dataset.view; setView(); }));
$("alt").addEventListener("input", e => { S.alt = +e.target.value * 1000; $("altV").textContent = fmt(+e.target.value, 0) + " km"; S.dirty = true; });
$("xray").addEventListener("change", e => { S.xray = e.target.checked; S.dirty = true; });
$("launch").addEventListener("click", startLaunch);
$("resetLaunch").addEventListener("click", () => { S.launch = null; S.dirty = true; scene.background = SKY.clone(); $("launchOut").textContent = ""; S.framedFor = null; });
$("resetAll").addEventListener("click", () => {
  Object.assign(S.upper, C.upper_engine, { pair: pairOf(C.upper_engine) }); Object.assign(S.booster, C.booster_engine, { pair: pairOf(C.booster_engine) });
  Object.assign(S.cycle, C.cycle); Object.assign(S.staging, C.staging, { eps_struct: [...C.staging.eps_struct] }); Object.assign(S.tanks, C.tanks); S.nBooster = 1;
  $("upperPair").value = S.upper.pair; $("boosterPair").value = S.booster.pair; $("cycleSel").value = S.staging.upper_cycle;
  inputs.forEach(s => s()); S.dirty = true;
});
$("collapse").addEventListener("click", () => { document.body.classList.toggle("collapsed"); resize(); });
$("hide").addEventListener("click", () => { document.body.classList.add("collapsed"); resize(); });
if (innerWidth < 900) document.body.classList.add("collapsed");

function updatePanel() {
  if (S.err) { $("out").innerHTML = ""; $("warn").className = "badge warn"; $("warn").textContent = "No solution: " + S.err; return; }
  const d = S.d, u = d.up, b = d.lo, gg = d.cycle.gg, sc = d.cycle.sc, st = d.staging, pa = pressureAt(S.alt);
  const eng = S.view === "booster" ? b : u, F = x => x.sizing.mdot * G0;
  const rows = [
    ["", "<b>Upper</b>", "<b>Stage 1</b>"],
    ["Chamber temperature", fmt(u.Tc) + " K", fmt(b.Tc) + " K"],
    ["c* (delivered)", fmt(u.cstar) + " m/s", fmt(b.cstar) + " m/s"],
    ["Isp vacuum", fmt(u.Isp_vac, 1) + " s", fmt(b.Isp_vac, 1) + " s"],
    ["Isp sea level", fmt(u.Isp_SL, 1) + " s", fmt(b.Isp_SL, 1) + " s"],
    ["Mass flow", fmt(u.sizing.mdot, 1) + " kg/s", fmt(b.sizing.mdot, 1) + " kg/s"],
    ["Throat / exit dia.", fmt(u.sizing.Dt, 3) + " / " + fmt(u.sizing.De, 2) + " m", fmt(b.sizing.Dt, 3) + " / " + fmt(b.sizing.De, 2) + " m"],
    ["Exit pressure", fmt(u.pe / 1e3, 2) + " kPa", fmt(b.pe / 1e3, 1) + " kPa"],
    ["Thrust at sea level", fmt(F(u) * u.Isp_SL / 1e3, 0) + " kN", fmt(F(b) * b.Isp_SL / 1e3, 0) + " kN"],
  ];
  $("out").innerHTML = rows.map(r => r.map(c => `<div>${c}</div>`).join("")).join("");
  $("cyc").innerHTML = [
    ["Gas-generator flow", fmt(gg.gg_fraction * 100, 2) + " % of total"], ["Gas temperature", fmt(d.cycle.ggGas.T) + " K"],
    ["Pump power", fmt(gg.P_pumps / 1e6, 2) + " MW"], ["Effective Isp (GG)", fmt(gg.Isp_eff, 1) + " s"],
    ["Staged comb.: turbine PR", sc ? fmt(sc.PR, 3) : "no balance"], ["Preburner pressure", sc ? fmt(sc.p_preburner / 1e5, 0) + " bar" : "--"],
  ].map(([a, c]) => `<div>${a}</div><div>${c}</div>`).join("");
  const s1 = st.stages[0], s2 = st.stages[1], tw = S.nBooster * F(b) * b.Isp_SL / (st.m0 * G0);
  $("mis").innerHTML = [
    ["Lift-off mass", fmt(st.m0 / 1000, 1) + " t"], ["Payload fraction", fmt(S.staging.payload / st.m0 * 100, 2) + " %"],
    ["Delta-v split", fmt(st.dv[0]) + " / " + fmt(st.dv[1]) + " m/s"], ["Isp used (stage 1 / 2)", fmt(st.Isp[0], 1) + " / " + fmt(st.Isp[1], 1) + " s"],
    ["Propellant", fmt(s1.m_prop / 1000, 1) + " / " + fmt(s2.m_prop / 1000, 1) + " t"], ["Structure", fmt(s1.m_struct / 1000, 2) + " / " + fmt(s2.m_struct / 1000, 2) + " t"],
    ["Stage burn time", fmt(s1.m_prop / (S.nBooster * b.sizing.mdot)) + " / " + fmt(s2.m_prop / u.sizing.mdot) + " s"],
    ["Lift-off thrust / weight", fmt(tw, 2)],
    ["Upper tank walls vs structure", fmt((d.tanks.ox.mass + d.tanks.fuel.mass) / s2.m_struct * 100, 0) + " %"],
  ].map(([a, c]) => `<div>${a}</div><div>${c}</div>`).join("");
  const warns = [];
  if (tw < 1.15) warns.push(`Lift-off thrust-to-weight ${fmt(tw, 2)} is below about 1.2: add stage-1 engines or thrust.`);
  if (root.userData.fits === false) warns.push("The stage-1 engine bells do not fit under the stage diameter.");
  if (b.pe < 0.4 * 101325) warns.push("Stage-1 nozzle separates at sea level (pe < 0.4 pa, Summerfield): lower its area ratio.");
  if (!sc) warns.push("Staged combustion: no turbine power balance for pressure ratio 1-20 with these inputs.");
  $("warn").className = "badge " + (warns.length ? "warn" : "ok");
  $("warn").innerHTML = warns.length ? "&#9888; " + warns.join("<br>&#9888; ") : "&#10003; Lift-off T/W, engine fit and stage-1 sea-level expansion are all reasonable.";
  if (S.view !== "vehicle") {
    const isp = eng.ispAt(pa);
    $("altOut").innerHTML = `At ${S.alt > 0 ? fmt(S.alt / 1000, 1) + " km" : "sea level"}: Isp ${fmt(isp, 1)} s, thrust ${fmt(eng.sizing.mdot * G0 * isp / 1e3, 0)} kN, pe/pa ${pa > 1 ? fmt(eng.pe / pa, 2) : "&infin;"}`;
  }
}

// ------------------------------------------------------------------ loop
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h;
  const off = document.body.classList.contains("collapsed") || w < 900 ? 0 : 180;
  if (off) camera.setViewOffset(w, h, -off, 0, w, h); else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (S.dirty && !S.launch) { S.dirty = false; rebuild(); }
  // Edits made during a launch are applied on Reset; say so instead of silently holding them.
  const pending = !!(S.launch && S.dirty);
  if (pending !== S.pendingShown) {
    S.pendingShown = pending;
    document.querySelectorAll(".pending").forEach(e => e.hidden = !pending);
    $("out").classList.toggle("stale", pending);
  }
  if (S.launch) stepLaunch(dt * 4);
  root.traverse(o => { if (o.userData.isPlume) o.material.uniforms.time.value = now / 1000; });
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
scene.background = SKY.clone();
setView(); resize(); requestAnimationFrame(loop);
window.__app = { S, tb };
