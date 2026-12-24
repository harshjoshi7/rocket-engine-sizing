// Interactive 3D rocket engine and launcher sizing explorer.
// Numbers: web/js/rocket.js (port of rocketsizing/, equilibrium from Cantera tables).
// Drawn only (not part of any model): the chamber contour, the plume shape, the launch site
// (pad, launch mount, tower, terrain, sky) and the vertical launch animation (see README).
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { Tables, design, G0, pressureAt, FLUID } from "./rocket.js";
import { stations, Drawing } from "./drawing.js";
import { launchConfig, createLaunch, advanceLaunch } from "./launch.js";

const $ = id => document.getElementById(id);
const fmt = (v, d = 0) => Number.isFinite(v) ? v.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d }) : "--";
const tb = new Tables(await (await fetch("data/tables.json")).json());
const C = tb.cfg;
const pairOf = e => e.fuel === "H2(L)" ? "LOX/LH2" : e.fuel === "CH4(L)" ? "LOX/CH4" : "LOX/RP-1";

// assumptions used only to draw the thrust chamber (not part of the performance model)
const LSTAR = { "LOX/LH2": 0.9, "LOX/CH4": 1.0, "LOX/RP-1": 1.15 };   // m, Sutton & Biblarz / Huzel & Huang typical ranges
const CONTRACTION = 2.5, THETA_N = 30 * Math.PI / 180, THETA_E = 8 * Math.PI / 180;
const PROP_COL = { "O2(L)": "#8cc4ff", "H2(L)": "#dfe8f5", "CH4(L)": "#93d99b", "RP-1": "#e3a74f" };
const PROP_NAME = { "O2(L)": "LOX", "H2(L)": "LH2", "CH4(L)": "LCH4", "RP-1": "RP-1" };

const S = {
  upper: { ...C.upper_engine, pair: pairOf(C.upper_engine) },
  booster: { ...C.booster_engine, pair: pairOf(C.booster_engine) },
  cycle: { ...C.cycle }, staging: { ...C.staging, eps_struct: [...C.staging.eps_struct] }, tanks: { ...C.tanks },
  nBooster: 1, view: "vehicle", alt: 0, xray: true, dirty: true, d: null, err: null, launch: null, open: false,
};

// ------------------------------------------------------------------ renderer, camera, lights
const canvas = $("view");
let renderer = null;                                          // stays null without WebGL: the numbers still work
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.localClippingEnabled = true;
} catch { $("no3d").hidden = false; $("tags").hidden = true; }
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 2e6);
const controls = new OrbitControls(camera, canvas); controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.495;
const SUN_DIR = new THREE.Vector3(0.62, 0.52, 0.58).normalize();
const hemi = new THREE.HemisphereLight(0xd6e4ff, 0x5c5444, 1.15); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1dc, 2.4); scene.add(sun, sun.target);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
const glow = new THREE.PointLight(0xff9a4a, 0, 0, 2); scene.add(glow);          // exhaust light on the pad during a launch
const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
const HORIZON = srgb(0.74, 0.81, 0.88), SPACE_FOG = srgb(0.02, 0.03, 0.06), STUDIO = new THREE.Color("#151515");

// ------------------------------------------------------------------ sky: gradient dome that fades to space with altitude
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
  uniforms: { sunDir: { value: SUN_DIR }, space: { value: 0 } },
  vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix*modelViewMatrix*vec4(position,1.); gl_Position = p.xyww; }`,
  fragmentShader: `uniform vec3 sunDir; uniform float space; varying vec3 vDir;
    void main(){ vec3 d = normalize(vDir); float h = d.y; float s = max(dot(d, sunDir), 0.);
      vec3 zen = vec3(0.20,0.42,0.76), hor = vec3(0.74,0.81,0.88), gnd = vec3(0.50,0.53,0.55);
      vec3 c = h > 0. ? mix(hor, zen, pow(clamp(h,0.,1.), 0.5)) : mix(hor, gnd, clamp(-h*8.,0.,1.));
      c += vec3(1.,.93,.78)*(pow(s,900.)*3. + pow(s,10.)*0.22);
      vec3 sp = vec3(0.005,0.01,0.025) + vec3(1.,.96,.88)*pow(s,1400.)*4. + vec3(0.12,0.30,0.70)*exp(-abs(h+0.03)*30.)*0.7;
      gl_FragColor = vec4(mix(c, sp, space), 1.); }`,
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(1e5, 48, 24), skyMat); sky.frustumCulled = false; sky.renderOrder = -10;
scene.add(sky);
const stars = (() => {
  const n = 2500, p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(9e4); p.set([v.x, Math.abs(v.y) * 0.9 + v.y * 0.1, v.z], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  const m = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
  m.frustumCulled = false; return m;
})();
scene.add(stars);
scene.fog = new THREE.Fog(HORIZON.clone(), 500, 11000);

// ------------------------------------------------------------------ launch site (static part)
function canvasTex(size, base, blots, rep) {
  const c = document.createElement("canvas"); c.width = c.height = size; const g = c.getContext("2d");
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  for (const [n, cols, rMax, a] of blots) for (let i = 0; i < n; i++) {
    g.globalAlpha = a * Math.random(); g.fillStyle = cols[i % cols.length];
    g.beginPath(); g.ellipse(Math.random() * size, Math.random() * size, Math.random() * rMax + 1, Math.random() * rMax + 1, Math.random() * 3, 0, 7); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8; return t;
}
const GROUND_Y = -3;
const site = new THREE.Group(); scene.add(site);
// ground: fine detail from a tiled grey texture, large-scale hue from vertex colours, gentle swell beyond the pad
const ground = (() => {
  const g = new THREE.PlaneGeometry(30000, 30000, 200, 200); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position, col = new Float32Array(p.count * 3);
  const nz = (x, z) => Math.sin(x * 0.0021 + 1.3) * Math.cos(z * 0.0017) + 0.6 * Math.sin(x * 0.0057 - z * 0.0043 + 2) + 0.35 * Math.sin(x * 0.013 + z * 0.011);
  const A = srgb(0.43, 0.47, 0.30), B = srgb(0.56, 0.53, 0.37), Cc = srgb(0.34, 0.42, 0.25), tmp = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z), n = nz(x, z);
    p.setY(i, r < 400 ? 0 : Math.min(1, (r - 400) / 3000) * 40 * (nz(z * 0.7, x * 0.7) + 0.4));
    tmp.copy(A).lerp(n > 0 ? B : Cc, Math.min(1, Math.abs(n) * 0.7)); col.set([tmp.r, tmp.g, tmp.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1,
    map: canvasTex(512, "#d0d0d0", [[2600, ["#b4b4b4", "#e2e2e2", "#a8a8a8"], 9, 0.45]], 260) }));
  m.position.y = GROUND_Y; m.receiveShadow = true; return m;
})();
site.add(ground);
const concreteTex = canvasTex(256, "#a9a8a2", [[900, ["#9b9a94", "#b7b6b0", "#8f8e88"], 6, 0.35]], 6);
const concrete = new THREE.MeshStandardMaterial({ color: 0xffffff, map: concreteTex, roughness: 0.95 });
const apron = new THREE.Mesh(new THREE.BoxGeometry(130, 0.3, 130), concrete);
apron.position.y = GROUND_Y + 0.15; apron.receiveShadow = true; site.add(apron);
// distant hills: one ring of low ridges, hazed by the fog
{
  const seg = 360, pos = [], idx = [], noise = a => 0.55 * Math.sin(3 * a + 1) + 0.3 * Math.sin(7 * a + 2.3) + 0.2 * Math.sin(17 * a + 0.4) + 0.12 * Math.sin(41 * a);
  for (let i = 0; i <= seg; i++) {
    const a = 2 * Math.PI * i / seg, r0 = 9000, r1 = 9600, hgt = 260 + 380 * (noise(a) + 1) / 2;
    pos.push(r0 * Math.cos(a), GROUND_Y, r0 * Math.sin(a), r1 * Math.cos(a), GROUND_Y + hgt, r1 * Math.sin(a));
    if (i < seg) { const k = 2 * i; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  site.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x55604c, side: THREE.DoubleSide })));
}
let siteDyn = new THREE.Group(); site.add(siteDyn);
let root = new THREE.Group(); scene.add(root);
const steel = new THREE.MeshStandardMaterial({ color: 0x59616c, roughness: 0.6, metalness: 0.5 });
const charred = new THREE.MeshStandardMaterial({ color: 0x2c2a28, roughness: 1 });
[concrete, steel, charred].forEach(m => { m.userData.keep = true; });

// pad deck with a flame trench, launch mount and service tower, sized to the current vehicle
function buildSite(R, Lb, H, ringR) {
  const g = new THREE.Group(), box = (w, h, d, x, y, z, m = concrete) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; g.add(b); return b; };
  const D = Math.max(20, R + 16), wT = Math.max(2 * ringR * 1.35, 6), deckH = -GROUND_Y - 0.3, yc = GROUND_Y + 0.3 + deckH / 2;
  box(2 * D, deckH, D - wT / 2, 0, yc, -(D + wT / 2) / 2);                       // side slabs either side of the trench
  box(2 * D, deckH, D - wT / 2, 0, yc, (D + wT / 2) / 2);
  box(D - wT / 2, deckH, wT, -(D + wT / 2) / 2, yc, 0);                          // back slab; the trench opens to +x
  box(D + wT / 2, 0.1, wT, (D - wT / 2) / 2, GROUND_Y + 0.36, 0, charred);       // scorched trench floor
  const defl = box(wT * 1.1, 0.6, wT, 0.6 * wT, GROUND_Y + 1.4, 0, charred); defl.rotation.z = -0.62;   // flame deflector
  // launch mount: a table with a hole for the engines, its top at the thrust-section base
  const s = R + 2.2, sh = new THREE.Shape(); sh.moveTo(-s, -s); sh.lineTo(s, -s); sh.lineTo(s, s); sh.lineTo(-s, s); sh.lineTo(-s, -s);
  const hole = new THREE.Path(); hole.absarc(0, 0, Math.max(R * 1.04, ringR * 1.1), 0, 2 * Math.PI, true); sh.holes.push(hole);
  const top = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 1.1, bevelEnabled: false, curveSegments: 48 }), steel);
  top.rotation.x = -Math.PI / 2; top.position.y = Lb - 1.1; top.castShadow = top.receiveShadow = true; g.add(top);
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) box(1.1, Math.max(0.1, Lb - 1.1), 1.1, x * (s - 0.8), (Lb - 1.1) / 2, z * (s - 0.8), steel);
  // service tower: lattice of beams, merged into one mesh
  const Ht = H * 1.06, w = 4.4, tx = -(R + 4.6), tz = -(R + 3.6), parts = [], beam = (x, y, z, sx, sy, sz, rz = 0, rx = 0) => {
    const b = new THREE.BoxGeometry(sx, sy, sz); if (rz) b.rotateZ(rz); if (rx) b.rotateX(rx); b.translate(x, y, z); parts.push(b); };
  for (const [x, z] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) beam(tx + x * w / 2, Ht / 2, tz + z * w / 2, 0.36, Ht, 0.36);
  const dl = Math.hypot(w, 3.2), da = Math.atan2(3.2, w);
  for (let y = 0; y < Ht - 0.5; y += 3.2) {
    for (const z of [-1, 1]) { beam(tx, y + 3.2, tz + z * w / 2, w, 0.2, 0.2); beam(tx, y + 1.6, tz + z * w / 2, dl, 0.14, 0.14, (y / 3.2) % 2 ? da : -da); }
    for (const x of [-1, 1]) { beam(tx + x * w / 2, y + 3.2, tz, 0.2, 0.2, w); beam(tx + x * w / 2, y + 1.6, tz, 0.14, 0.14, dl, 0, (y / 3.2) % 2 ? da : -da); }
  }
  const tower = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ color: 0x7d4a3c, roughness: 0.75, metalness: 0.3 }));
  tower.castShadow = tower.receiveShadow = true; g.add(tower);
  // access arm to the upper stage, ending a little short of the skin
  const armY = H * 0.78, ax = tx + w / 2, az = tz + w / 2, L = Math.hypot(ax, az) - R - 0.4, ang = Math.atan2(-az, -ax);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(L, 1.6, 1.4), steel); arm.position.set(ax + Math.cos(ang) * L / 2, armY, az + Math.sin(ang) * L / 2);
  arm.rotation.y = -ang; arm.castShadow = true; g.add(arm);
  return g;
}

// ------------------------------------------------------------------ HTML tags with leader lines (replace canvas sprites)
const tagsEl = $("tags"), svg = tagsEl.querySelector("svg"), SVGNS = "http://www.w3.org/2000/svg";
let tags = [];
function clearTags() { tags.forEach(t => { t.el.remove(); t.line.remove(); t.dot.remove(); }); tags = []; }
function addTag(obj, local, title, sub, color, radius = 0) {
  const el = document.createElement("div"); el.className = "tag";
  el.innerHTML = `<b>${color ? `<i style="background:${color}"></i>` : ""}${title}</b>${sub ? `<span>${sub}</span>` : ""}`;
  tagsEl.appendChild(el);
  const line = document.createElementNS(SVGNS, "line"), dot = document.createElementNS(SVGNS, "circle"); dot.setAttribute("r", "2.5");
  svg.append(line, dot);
  tags.push({ el, line, dot, obj, local: local.clone(), radius, h: 0 });
}
const _v = new THREE.Vector3(), _r = new THREE.Vector3();
function layoutTags() {
  const show = !S.launch && tags.length > 0;
  tagsEl.style.display = show ? "" : "none"; if (!show) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  _r.setFromMatrixColumn(camera.matrixWorld, 0);
  for (const t of tags) {
    _v.copy(t.local); t.obj.localToWorld(_v); _v.addScaledVector(_r, t.radius); _v.project(camera);
    t.vis = _v.z < 1 && _v.x > -1.1 && _v.x < 1.1 && _v.y > -1.1 && _v.y < 1.1;
    t.sx = (_v.x * 0.5 + 0.5) * w; t.sy = (-_v.y * 0.5 + 0.5) * h;
  }
  const vis = tags.filter(t => t.vis).sort((a, b) => a.sy - b.sy);
  let col = Math.max(...vis.map(t => t.sx)) + 36, bottom = -1e9;
  for (const t of tags) if (!t.vis) { t.el.style.display = "none"; t.line.style.display = t.dot.style.display = "none"; }
  for (const t of vis) {
    t.el.style.display = ""; t.line.style.display = t.dot.style.display = "";
    if (!t.h) { t.h = t.el.offsetHeight; t.w = t.el.offsetWidth; }
    const x = Math.min(col, w - t.w - 10), y = Math.max(t.sy, bottom + t.h / 2 + 5); bottom = y + t.h / 2;
    t.el.style.left = x + "px"; t.el.style.top = y + "px";
    t.line.setAttribute("x1", t.sx); t.line.setAttribute("y1", t.sy); t.line.setAttribute("x2", x - 2); t.line.setAttribute("y2", y);
    t.dot.setAttribute("cx", t.sx); t.dot.setAttribute("cy", t.sy);
  }
}
function disposeTree(o) { o.traverse(n => { n.geometry?.dispose(); const m = n.material; if (m) [m].flat().forEach(x => { if (!x.userData.keep) { x.map?.dispose(); x.dispose(); } }); }); }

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
const domeMat = new THREE.MeshStandardMaterial({ color: 0x55595f, metalness: 0.7, roughness: 0.5 });
[metal, bellMetal, domeMat].forEach(m => { m.userData.keep = true; });

function engineSolid(eng, spec) {
  const g = new THREE.Group(), c = contour(eng, spec);
  const wall = c.pts.map(([x, r]) => [x, r * 1.04 + 0.004]);
  const iT = c.pts.findIndex(([x]) => x >= c.xt + 0.3 * c.Rt);
  g.add(new THREE.Mesh(lathe(wall.slice(0, iT + 1), 40), metal));
  g.add(new THREE.Mesh(lathe(wall.slice(iT), 48), bellMetal));
  // powerhead (turbopump / injector dome), schematic
  const dome = new THREE.Mesh(new THREE.CylinderGeometry(c.Rc * 0.9, c.Rc * 1.05, c.Rc * 0.8, 24), domeMat);
  dome.position.y = c.Rc * 0.4; g.add(dome);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  g.userData = c; return g;
}

// ------------------------------------------------------------------ plume (illustrative)
const plumeMat = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
  // premultiplied alpha, so the plume also reads against a bright sky (additive washes out there)
  blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  uniforms: { time: { value: 0 }, cExit: { value: new THREE.Color() }, diamonds: { value: 0 }, len: { value: 1 }, gain: { value: 1 } },
  // logdepthbuf chunks: the renderer uses a logarithmic depth buffer, and without them the ground hides the plume
  vertexShader: `#include <common>
    #include <logdepthbuf_pars_vertex>
    varying float vS; varying vec3 vN; varying vec3 vV;
    void main(){ vS = -position.y; vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv;
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: `#include <logdepthbuf_pars_fragment>
    uniform float time; uniform vec3 cExit; uniform float diamonds; uniform float len; uniform float gain; varying float vS; varying vec3 vN; varying vec3 vV;
    void main(){
      #include <logdepthbuf_fragment>
      float s = clamp(vS/len,0.,1.); float rim = pow(abs(dot(vN,vV)), 1.4);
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
function expansionState(pa, pe) {
  const r = pa > 1 ? pe / pa : Infinity;
  return { r, bad: r < 0.4, text: pa <= 1 ? "vacuum" : r < 0.4 ? "flow separation likely (pe < 0.4 pa, Summerfield)" : r < 0.95 ? "over-expanded" : r > 1.05 ? "under-expanded" : "near ideal expansion" };
}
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
  g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false, fog: false })));
  // wall: back half only, so the gas section stays visible
  const wall = c.pts.map(([x, r]) => [x, r * 1.03 + 0.01 * c.Rt]);
  const iT = c.pts.findIndex(([x]) => x >= c.xt + 0.3 * c.Rt);
  g.add(new THREE.Mesh(lathe(wall.slice(0, iT + 1), 40, Math.PI / 2, Math.PI), metal));
  g.add(new THREE.Mesh(lathe(wall.slice(iT), 48, Math.PI / 2, Math.PI), bellMetal));
  // plume at the chosen altitude
  const pa = pressureAt(S.alt);
  const pm = plume(c, eng.pe, pa, eng.perf.Te); pm.material.blending = THREE.AdditiveBlending; g.add(pm);   // dark backdrop: additive glow shows the shock cells
  // tags at the wall stations
  const tag = (title, sub, x, r) => addTag(g, new THREE.Vector3(r * 1.03, -x, 0), title, sub, null);
  tag(`Chamber ${fmt(eng.Tc)} K`, `${fmt(spec.pc / 1e5, 0)} bar, Dc ${fmt(2 * c.Rc, 2)} m`, c.Lcyl * 0.5, c.Rc);
  tag(`Throat ${fmt(tb.throatT(spec.pair, spec.of, spec.pc))} K`, `Dt ${fmt(2 * c.Rt, 3)} m`, c.xt, c.Rt);
  tag(`Exit ${fmt(eng.perf.Te)} K`, `${fmt(eng.pe / 1e3, 2)} kPa, De ${fmt(2 * c.Re, 2)} m, Ae/At ${fmt(spec.eps, 0)}`, c.xe, c.Re);
  g.userData = { c, size: c.L };
  return g;
}

// ------------------------------------------------------------------ vehicle view
const clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
function tankMesh(t, colr) {
  const r = t.r, L = t.L_cyl, g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: colr, roughness: 0.35, metalness: 0.35 });
  if (L > 0) g.add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, L, 48, 1, true), m));
  for (const s of [1, -1]) {
    const hs = new THREE.Mesh(new THREE.SphereGeometry(r, 48, 16, 0, 2 * Math.PI, s > 0 ? 0 : Math.PI / 2, Math.PI / 2), m);
    hs.position.y = s * L / 2; g.add(hs);
  }
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return g;
}
function buildVehicle() {
  const d = S.d, R = S.tanks.radius, g = new THREE.Group(), cut = S.xray ? [clipPlane] : null;
  const skin = (color, rough = 0.45) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.08, side: THREE.DoubleSide, clippingPlanes: cut, clipShadows: true });
  const white = skin(0xf0efea), dark = skin(0x1f2328, 0.6);
  const [f1, o1] = FLUID[S.booster.pair], [f2, o2] = FLUID[S.upper.pair];
  const Rs = R * 1.04, shell = (r, h, y, m, parent = g) => { const s = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 72, 1, true), m); s.position.y = y; s.castShadow = s.receiveShadow = true; parent.add(s); return s; };
  let y = 0;
  // booster engines
  const eb = engineSolid(d.lo, S.booster), cb = eb.userData, Lb = cb.L + cb.Rc * 0.8, n = S.nBooster;
  const ring = n === 1 ? [[0, 0]] : n <= 6 ? Array.from({ length: n }, (_, k) => [Math.cos(2 * Math.PI * k / n), Math.sin(2 * Math.PI * k / n)]) :
    [[0, 0], ...Array.from({ length: n - 1 }, (_, k) => [Math.cos(2 * Math.PI * k / (n - 1)), Math.sin(2 * Math.PI * k / (n - 1))])];
  const { rr, fits } = S.st;
  const plumes = [];
  ring.forEach(([cx, cz]) => {
    const e = n === 1 ? eb : engineSolid(d.lo, S.booster);
    e.position.set(cx * rr, Lb, cz * rr); g.add(e);
    const p = plume(e.userData, d.lo.pe, 101325, d.lo.perf.Te, 24); p.visible = false; e.add(p); plumes.push(p);
  });
  y = Lb;
  shell(Rs, 1.6, y + 0.8, dark); y += 1.6;                                     // thrust section
  const stack = (t, colr, title, m, parent) => {
    const tm = tankMesh(t, colr); tm.position.y = y + t.length / 2; parent.add(tm);
    addTag(parent, new THREE.Vector3(0, y + t.length / 2, 0), title, `${fmt(m / 1000, 1)} t, tank ${fmt(t.length, 1)} m, wall ${fmt(t.mass, 0)} kg`, colr, Rs);
    y += t.length + 0.15 * R;
  };
  const s1y0 = y;
  stack(d.boosterTanks.fuel, PROP_COL[f1], `Stage 1 ${PROP_NAME[f1]}`, d.boosterTanks.m_f, g);
  stack(d.boosterTanks.ox, PROP_COL[o1], `Stage 1 ${PROP_NAME[o1]}`, d.boosterTanks.m_ox, g);
  shell(Rs, y - s1y0, (s1y0 + y) / 2, white);
  shell(Rs * 1.004, 0.5, (s1y0 + y) / 2, dark);                              // inter-tank band
  // interstage with the upper-stage engine inside
  const eu = engineSolid(d.up, S.upper), cu = eu.userData, Lis = cu.L + cu.Rc * 0.8 + 0.6;
  shell(Rs, Lis, y + Lis / 2, dark);
  const upper = new THREE.Group(); g.add(upper);
  eu.position.y = y + Lis - 0.3; upper.add(eu);
  const pu = plume(cu, d.up.pe, 0, d.up.perf.Te, 32); pu.visible = false; eu.add(pu);
  const sepY = y + Lis * 0.4; y += Lis;
  const s2y0 = y;
  stack(d.tanks.ox, PROP_COL[o2], `Stage 2 ${PROP_NAME[o2]}`, d.tanks.m_ox, upper);
  stack(d.tanks.fuel, PROP_COL[f2], `Stage 2 ${PROP_NAME[f2]}`, d.tanks.m_f, upper);
  shell(Rs, y - s2y0, (s2y0 + y) / 2, white, upper);
  // payload fairing (ogive), drawn to the stage diameter
  const fh = 3.2 * R, prof = [];
  for (let k = 0; k <= 32; k++) { const s = k / 32; prof.push(new THREE.Vector2(Rs * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, s - 0.35) / 0.65, 2))) + 1e-3, s * fh)); }
  const fair = new THREE.Mesh(new THREE.LatheGeometry(prof, 72), white); fair.position.y = y; fair.castShadow = true; upper.add(fair);
  const pl = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.55, R * 0.7, R * 1.1, 32), new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.8, roughness: 0.3 }));
  pl.position.y = y + R * 0.7; upper.add(pl);
  addTag(upper, new THREE.Vector3(0, y + R * 0.7, 0), `Payload ${fmt(S.staging.payload / 1000, 1)} t`, null, null, Rs);
  y += fh;
  g.userData = { H: y, Lb, R, ringR: rr + cb.Re, plumes, upper, upperPlume: pu, sepY, fits, size: y };
  return g;
}

// ------------------------------------------------------------------ rebuild
function layout(d) { return stations(S, d, contour(d.lo, S.booster), contour(d.up, S.upper)); }
function rebuild() {
  try { S.d = design(tb, S); S.st = layout(S.d); S.err = null; } catch (e) { S.d = S.st = null; S.err = e.message; }
  S.stale3d = true;
  updatePanel();
  if (S.open) rebuild3d();
}
function rebuild3d() {
  S.stale3d = false;
  scene.remove(root); disposeTree(root); clearTags(); root = new THREE.Group(); scene.add(root); root.position.set(0, 0, 0);
  const veh = S.view === "vehicle";
  if (!S.err) {
    const obj = veh ? buildVehicle() : buildEngineView(S.view);
    root.add(obj); root.userData = obj.userData;
    if (veh) {
      const u = obj.userData;
      site.remove(siteDyn); disposeTree(siteDyn); siteDyn = buildSite(u.R, u.Lb, u.H, u.ringR); site.add(siteDyn);
      const sc = sun.shadow.camera, e = Math.max(u.H * 0.7, 30);
      sun.target.position.set(0, u.H * 0.45, 0); sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, u.H * 3 + 60);
      sc.left = sc.bottom = -e; sc.right = sc.top = e; sc.near = 1; sc.far = u.H * 6 + 200; sc.updateProjectionMatrix();
    }
    if (S.framedFor !== S.view) frame();
  }
  site.visible = sky.visible = veh; sun.castShadow = veh;
  scene.fog = veh ? sceneFog : null; scene.background = veh ? null : STUDIO;
}
const sceneFog = scene.fog;
function frame() {
  const sz = root.userData.size || 10;
  if (S.view === "vehicle") { controls.target.set(0, sz * 0.47, 0); camera.position.set(sz * 0.95, sz * 0.22, sz * 1.8); }
  else { const far = Math.max(2.4, 1.9 / Math.max(0.3, camera.aspect)); controls.target.set(sz * 0.3, -sz * 0.75, 0); camera.position.set(sz * 0.3 + sz * 0.19 * far, -sz * 0.45, sz * far); }
  controls.update(); S.framedFor = S.view;
}
function setSpace(f) {
  skyMat.uniforms.space.value = f; stars.material.opacity = Math.min(1, f * 1.4);
  sceneFog.color.copy(HORIZON).lerp(SPACE_FOG, f); hemi.intensity = 1.15 * (1 - 0.75 * f);
}

// ------------------------------------------------------------------ vertical launch (illustration)
// 1-D vertical rise with thrust from the sized engines at the local ambient pressure, constant
// mass flow, gravity 9.80665 m/s^2, no drag, no pitch-over. Shows burn times and staging, not a trajectory.
// The flight runs on a frozen copy of the launched design (launch.js); panel edits made during a
// flight are held and applied by the next launch after Reset.
const mmss = t => `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const eventText = e => e.type === "liftoff" ? "Lift-off" : e.type === "staging" ? `Staging at ${fmt(e.h / 1000, 1)} km` : e.v >= 0 ? `Stage 2 burnout, ${fmt(e.v, 0)} m/s` : `Stage 2 burnout, sinking at ${fmt(-e.v, 0)} m/s: too heavy for its thrust early in a straight-up burn (real launchers pitch over)`;
function startLaunch() {
  if (S.launch) return;
  if (S.err || !S.d) return;
  if (!S.open) openThree("vehicle"); else if (S.view !== "vehicle") setViewTo("vehicle");
  S.dirty = false; rebuild();
  if (S.err || !S.d) return;
  let cfg;
  try { cfg = launchConfig(S.d, S.nBooster); } catch (e) { S.err = e.message; updatePanel(); return; }
  S.launch = createLaunch(cfg);
  root.userData.plumes.forEach(p => p.visible = true);
  S.launch.camOff = camera.position.clone().sub(controls.target);
  flying(true);
  setCut(false);                                 // the launch is shown with the skin on
}
function stepLaunch(dt) {
  const L = S.launch; if (!L) return;
  advanceLaunch(L, dt);                          // uses only L.cfg, the configuration frozen at launch
  const u = root.userData;
  u.plumes.forEach(p => p.visible = L.phase === 1);
  u.upperPlume.visible = L.phase === 2;
  if (L.phase === 1) root.position.y = L.h;
  else {
    if (!L.drop) { L.drop = { h: L.h, v: L.v }; }
    L.drop.v -= 9.80665 * dt; L.drop.h = Math.max(0, L.drop.h + L.drop.v * dt);         // spent stage falls (no drag)
    root.position.y = L.drop.h;
    u.upper.position.y = L.h - L.drop.h;
  }
  glow.position.set(0, Math.max(1, L.phase === 1 ? L.h : 0), 0); glow.intensity = L.phase === 1 ? 2500 * Math.max(0, 1 - L.h / 400) : 0;
  controls.target.y = L.h + u.H * 0.4; camera.position.copy(controls.target).add(L.camOff);   // vehicle high in frame, plume clear of the flight display
  setSpace(Math.min(1, L.h / 70000)); sceneFog.near = 500 + L.h; sceneFog.far = 11000 + 4 * L.h;
  const c = L.cfg;
  $("tele").innerHTML = [["T+", mmss(L.t), ""], ["Altitude", fmt(L.h / 1000, 1), "km"], ["Speed", fmt(L.v, 0), "m/s"],
    ["Acceleration", fmt((L.a + 9.80665) / 9.80665, 2), "g"], ["Thrust", fmt(L.F / 1e3, 0), "kN"], ["Mass", fmt(L.m / 1000, 1), "t"]]
    .map(([k, v, un]) => `<div><small>${k}</small><b>${v}<em>${un}</em></b></div>`).join("");
  $("bar1").style.transform = `scaleX(${Math.max(0, L.mp1 / c.mProp1)})`;
  $("bar2").style.transform = `scaleX(${Math.max(0, L.mp2 / c.mProp2)})`;
  $("events").innerHTML = L.events.map((e, i) => `<div class="${i === L.events.length - 1 ? "now" : ""}">T+${mmss(e.t)}  ${eventText(e)}</div>`).join("") +
    (L.phase < 3 ? `<div class="now">T+${mmss(L.t)}  ${L.phase === 1 ? "Stage 1" : "Stage 2"} burning</div>` : "");
  drawPlot(L);
}
// altitude against time; one series, so the title names it
function drawPlot(L) {
  const cv = $("plot"), g = cv.getContext("2d"), W = cv.width, H = cv.height, k = W / 220, pl = 34 * k, pb = 18 * k, pt = 16 * k, pr = 6 * k;
  const tMax = Math.max(L.tEnd * 1.08, L.t), hMax = Math.max(10000, ...L.trace.map(p => p[1]), L.h) * 1.1;
  g.clearRect(0, 0, W, H); g.textAlign = "left";
  g.font = `${10.5 * k}px Saira, Segoe UI, sans-serif`; g.fillStyle = "#151515"; g.textBaseline = "top";
  g.fillText("Altitude, km", 0, 0);
  g.strokeStyle = "#151515"; g.lineWidth = k;
  g.beginPath(); g.moveTo(pl, pt); g.lineTo(pl, H - pb); g.lineTo(W - pr, H - pb); g.stroke();
  g.textAlign = "right"; g.textBaseline = "middle";
  g.fillText(fmt(hMax / 1000, 0), pl - 4 * k, pt); g.fillText("0", pl - 4 * k, H - pb);
  g.textAlign = "center"; g.textBaseline = "top"; g.fillText(`${fmt(tMax, 0)} s`, W - pr - 14 * k, H - pb + 3 * k);
  const X = t => pl + (W - pl - pr) * t / tMax, Y = hh => H - pb - (H - pb - pt) * hh / hMax;
  if (L.tSep !== undefined) { g.setLineDash([3 * k, 3 * k]); g.beginPath(); g.moveTo(X(L.tSep), pt); g.lineTo(X(L.tSep), H - pb); g.stroke(); g.setLineDash([]); }
  g.strokeStyle = "#fff"; g.lineWidth = 2 * k; g.lineJoin = "round"; g.beginPath();
  L.trace.forEach(([t, hh], i) => i ? g.lineTo(X(t), Y(hh)) : g.moveTo(X(t), Y(hh))); g.lineTo(X(L.t), Y(L.h)); g.stroke();
  g.fillStyle = "#fff"; g.beginPath(); g.arc(X(L.t), Y(L.h), 3.5 * k, 0, 7); g.fill();
}
function resetLaunch() {
  S.launch = null; S.dirty = true; S.framedFor = null; setSpace(0); glow.intensity = 0; sceneFog.near = 500; sceneFog.far = 11000;
  flying(false);
}
function setCut(on) { root.traverse(o => { if (o.material?.clipShadows) { o.material.clippingPlanes = on ? [clipPlane] : null; o.material.needsUpdate = true; } }); }

// ------------------------------------------------------------------ inputs
const RANGE = p => { const o = tb.T.perf[p].of; return [o[0], o[o.length - 1]]; };
const SL = [
  ["upper", "of", "Oxygen to fuel, by mass", null, null, 0.05, v => fmt(v, 2) + " to 1"],
  ["upper", "pc", "Chamber pressure", 2e6, 25e6, 1e5, v => fmt(v / 1e5, 0) + " bar"],
  ["upper", "eps", "Nozzle area ratio", 3, 250, 1, v => fmt(v, 0)],
  ["upper", "F_vac", "Thrust in vacuum", 2e4, 1.5e6, 5e3, v => fmt(v / 1e3, 0) + " kN"],
  ["booster", "of", "Oxygen to fuel, by mass", null, null, 0.05, v => fmt(v, 2) + " to 1"],
  ["booster", "pc", "Chamber pressure", 2e6, 25e6, 1e5, v => fmt(v / 1e5, 0) + " bar"],
  ["booster", "eps", "Nozzle area ratio", 3, 60, 0.5, v => fmt(v, 1)],
  ["booster", "F_vac", "Thrust per engine in vacuum", 2e5, 5e6, 1e4, v => fmt(v / 1e6, 2) + " MN"],
  ["S", "nBooster", "Engines", 1, 9, 1, v => fmt(v, 0)],
  ["cycle", "rp1_gg_of", "Gas generator mixture", 0.32, 0.51, 0.001, v => fmt(v, 3) + " to 1"],
  ["eps0", null, "Structure share of the stage", 0.04, 0.16, 0.005, v => fmt(v * 100, 1) + " %"],
  ["cycle", "gg_of", "Gas generator mixture", 0.5, 1.6, 0.01, v => fmt(v, 2) + " to 1"],
  ["cycle", "pb_of", "Preburner mixture", 0.5, 1.6, 0.01, v => fmt(v, 2) + " to 1"],
  ["eps1", null, "Structure share of the stage", 0.05, 0.2, 0.005, v => fmt(v * 100, 1) + " %"],
  ["staging", "payload", "Payload", 500, 25000, 100, v => fmt(v / 1000, 1) + " t"],
  ["staging", "dv_total", "Delta-v with losses", 7500, 11500, 50, v => fmt(v, 0) + " m/s"],
  ["tanks", "radius", "Radius", 0.8, 3, 0.05, v => fmt(v, 2) + " m"],
];
const obj = g => g === "S" ? S : S[g];
const get = (g, k) => g === "eps0" ? S.staging.eps_struct[0] : g === "eps1" ? S.staging.eps_struct[1] : obj(g)[k];
const set = (g, k, v) => { if (g === "eps0") S.staging.eps_struct[0] = v; else if (g === "eps1") S.staging.eps_struct[1] = v; else obj(g)[k] = v; };
const BOX = { upper: "upperSl", booster: "boosterSl", S: "boosterSl", cycle: "cycleSl", staging: "missionSl", eps0: "cycle1Sl", eps1: "cycleSl", tanks: "missionSl" };
const inputs = [], textOf = {};
for (const [g, k, name, lo, hi, step, f] of SL) {
  const row = document.createElement("div"); row.className = "sl";
  const id = `s_${g}_${k}`;
  row.innerHTML = `<label for="${id}">${name}<span></span></label><input type="range" id="${id}" step="${step}">`;
  $(k === "rp1_gg_of" ? "cycle1Sl" : BOX[g]).appendChild(row);
  const inp = row.querySelector("input"), out = row.querySelector("span");
  const show = () => { out.textContent = f(+inp.value); inp.setAttribute("aria-valuetext", f(+inp.value)); };
  textOf[g + "." + k] = () => f(get(g, k));
  const sync = () => {
    const [a, b] = lo === null ? RANGE(S[g].pair) : [lo, hi];
    inp.min = a; inp.max = b; inp.value = get(g, k); show();
    if (+inp.value !== get(g, k)) set(g, k, +inp.value);
  };
  inp.addEventListener("input", () => { set(g, k, +inp.value); show(); S.dirty = true; });
  inputs.push(sync); sync();
}
const PAIR = { "LOX/LH2": "Hydrogen and oxygen", "LOX/CH4": "Methane and oxygen", "LOX/RP-1": "Kerosene and oxygen" };
for (const w of ["upper", "booster"]) {
  const sel = $(w + "Pair");
  (w === "upper" ? ["LOX/LH2", "LOX/CH4"] : ["LOX/RP-1", "LOX/CH4", "LOX/LH2"]).forEach(p => sel.add(new Option(PAIR[p], p)));
  sel.value = S[w].pair;
  sel.addEventListener("change", () => {
    S[w].pair = sel.value; const [a, b] = RANGE(sel.value);
    const typical = { "LOX/LH2": 5.5, "LOX/CH4": 3.4, "LOX/RP-1": 2.4 }[sel.value];
    S[w].of = Math.min(b, Math.max(a, typical)); inputs.forEach(s => s()); S.dirty = true;
  });
}
$("cycleSel").value = S.staging.upper_cycle;
$("cycle1Sel").value = S.staging.booster_cycle;
$("cycle1Sel").addEventListener("change", e => { S.staging.booster_cycle = e.target.value; S.dirty = true; });
$("cycleSel").addEventListener("change", e => { S.staging.upper_cycle = e.target.value; S.dirty = true; });
$("resetAll").addEventListener("click", () => {
  Object.assign(S.upper, C.upper_engine, { pair: pairOf(C.upper_engine) }); Object.assign(S.booster, C.booster_engine, { pair: pairOf(C.booster_engine) });
  Object.assign(S.cycle, C.cycle); Object.assign(S.staging, C.staging, { eps_struct: [...C.staging.eps_struct] }); Object.assign(S.tanks, C.tanks); S.nBooster = 1;
  $("upperPair").value = S.upper.pair; $("boosterPair").value = S.booster.pair; $("cycleSel").value = S.staging.upper_cycle; $("cycle1Sel").value = S.staging.booster_cycle;
  inputs.forEach(s => s()); S.dirty = true;
});

// ------------------------------------------------------------------ the drawing and its white bars
const bar = (g, k, label, lo, hi, step, at, across) => ({ label, at, across, step, get: () => get(g, k), set: v => set(g, k, v),
  range: () => lo === null ? RANGE(S[g].pair) : [lo, hi], text: textOf[g + "." + k] });
const drawing = new Drawing($("ship"), [
  bar("booster", "of", "Stage 1 oxygen to fuel ratio", null, null, 0.05, st => (st.tanks[0].b + st.tanks[1].a) / 2),
  bar("upper", "of", "Stage 2 oxygen to fuel ratio", null, null, 0.05, st => (st.tanks[2].b + st.tanks[3].a) / 2),
  bar("staging", "payload", "Payload", 500, 25000, 100, st => st.fair),
  bar("tanks", "radius", "Stage radius", 0.8, 3, 0.05, st => (st.tanks[3].a + st.tanks[3].b) / 2, true),
], {
  layout: () => { try { return layout(design(tb, S)); } catch { return null; } },
  changed: () => { inputs.forEach(s => s()); S.dirty = true; },
});

// ------------------------------------------------------------------ the 3D layer
let opener = null;
function openThree(view) {
  opener = document.activeElement;
  S.open = true; $("three").hidden = false; document.body.style.overflow = "hidden"; document.querySelector("main").inert = true;
  setViewTo(view); resize(); $("back").focus();
}
function closeThree() {
  if (S.launch) resetLaunch();
  S.open = false; $("three").hidden = true; document.body.style.overflow = ""; document.querySelector("main").inert = false;
  opener?.focus?.({ preventScroll: true });
}
function setViewTo(v) {
  if (S.launch) resetLaunch();
  S.view = v; S.dirty = true; S.framedFor = null;
  document.querySelectorAll("#three [data-view]").forEach(b => { b.classList.toggle("on", b.dataset.view === v); b.setAttribute("aria-pressed", b.dataset.view === v); });
  const veh = v === "vehicle";
  $("altRow").hidden = veh; $("xrayRow").hidden = $("fd").hidden = !veh; $("three").classList.toggle("dark", !veh);
}
function flying(on) {
  for (const id of ["events", "plot", "resetLaunch"]) $(id).hidden = !on;
  document.querySelector(".fuel").hidden = !on; $("fly").hidden = on; $("xrayRow").hidden = on; $("three").classList.toggle("flying", on);
  if (!on) showPre();
}
// what the launch bar says before lift-off
function showPre() {
  if (S.err || !S.d) { $("tele").innerHTML = ""; return; }
  const st = S.d.staging, b = S.d.lo;
  $("tele").innerHTML = [["On the pad", fmt(st.m0 / 1000, 1), "t"], ["Thrust to weight", fmt(thrustToWeight(), 2), ""],
    ["Stage 1 burns", fmt(st.stages[0].m_prop / (S.nBooster * b.mdotTotal)), "s"], ["Stage 2 burns", fmt(st.stages[1].m_prop / S.d.up.mdotTotal), "s"]]
    .map(([k, v, un]) => `<div><small>${k}</small><b>${v}<em>${un}</em></b></div>`).join("");
}
document.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => openThree(b.dataset.open)));
document.querySelectorAll("#three [data-view]").forEach(b => b.addEventListener("click", () => setViewTo(b.dataset.view)));
$("back").addEventListener("click", closeThree);
$("alt").addEventListener("input", e => { S.alt = +e.target.value * 1000; $("altV").textContent = fmt(+e.target.value, 1) + " km"; S.dirty = true; });
$("xray").addEventListener("change", e => { S.xray = e.target.checked; if (!S.launch) setCut(S.xray); });
$("launch").addEventListener("click", startLaunch);
$("fly").addEventListener("click", startLaunch);
$("resetLaunch").addEventListener("click", resetLaunch);
addEventListener("keydown", e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.tagName === "SELECT") return;
  const k = e.key.toLowerCase(), v = { 1: "vehicle", 2: "upper", 3: "booster" }[k];
  if (v) { if (!S.err) S.open ? setViewTo(v) : openThree(v); }
  else if (k === "l" && !S.launch) startLaunch();
  else if (!S.open) return;
  else if (k === "escape") closeThree();
  else if (k === "x" && S.view === "vehicle") { $("xray").checked = !$("xray").checked; $("xray").dispatchEvent(new Event("change")); }
  else if (k === "r" && S.launch) resetLaunch();
});

// ------------------------------------------------------------------ figures
const thrustToWeight = () => { const b = S.d.lo; return S.nBooster * b.sizing.mdot * b.Isp_SL / S.d.staging.m0; };
const t1 = kg => fmt(kg / 1000, 1) + " t";
const round = v => Number.isInteger(+v.toFixed(1)) ? fmt(v) : fmt(v, 1);
function updatePanel() {
  const facts = (id, rows) => { $(id).innerHTML = rows.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join(""); };
  $("launch").disabled = $("fly").disabled = !!S.err;
  document.querySelectorAll("[data-open]").forEach(b => { b.disabled = !!S.err; });
  $("s_cycle_rp1_gg_of").closest(".sl").hidden = S.booster.pair !== "LOX/RP-1" || S.staging.booster_cycle !== "gg";
  $("s_cycle_pb_of").closest(".sl").hidden = S.staging.upper_cycle !== "sc"; $("s_cycle_gg_of").closest(".sl").hidden = S.staging.upper_cycle === "sc";
  if (S.err) {                                   // no solution: clear every figure that came from the last design
    $("title").textContent = "These numbers make no launcher";
    $("say").className = "bad"; $("say").textContent = S.err[0].toUpperCase() + S.err.slice(1) + ".";
    $("ship").style.opacity = 0.25;
    for (const id of ["f1", "f2", "f3", "out", "altOut", "tele"]) $(id).innerHTML = "";
    for (const id of ["k1", "k2", "k3"]) $(id).textContent = "--";
    return;
  }
  const d = S.d, u = d.up, b = d.lo, gg = d.cycle.gg, sc = d.cycle.sc, st = d.staging, g1 = d.boosterGG, [s1, s2] = st.stages, tw = thrustToWeight();
  const F = x => x.sizing.mdot * G0, frac = S.staging.payload / st.m0 * 100;
  $("ship").style.opacity = ""; drawing.count = S.nBooster; drawing.draw(S.st);
  $("title").textContent = `${round(S.staging.payload / 1000)} tonne${S.staging.payload === 1000 ? "" : "s"} to orbit, ${fmt(st.m0 / 1000)} on the pad`;
  $("k1").textContent = t1(st.m0); $("k2").textContent = fmt(frac, 2) + " %"; $("k3").textContent = fmt(tw, 2);
  const warns = [];
  if (tw < 1.15) warns.push(`Thrust to weight at lift-off is ${fmt(tw, 2)}, and it should be about 1.2 or more. Add stage 1 engines or thrust.`);
  if (!S.st.fits) warns.push("The stage 1 nozzles do not fit under the stage. Use fewer engines, a smaller area ratio or a wider stage.");
  if (b.pe < 0.4 * 101325) warns.push("The stage 1 nozzle flow separates at sea level (exit pressure below 0.4 of ambient, Summerfield). Lower its area ratio.");
  if (!sc && S.staging.upper_cycle === "sc") warns.push("Staged combustion finds no turbine power balance for pressure ratios from 1 to 20 with these inputs.");
  $("say").className = warns.length ? "bad" : "";
  $("say").textContent = warns.length ? warns.join(" ") : "Drag a white bar on the rocket, or any line below it. The bars between the tanks set the mixture, the one at the nose sets the payload and the one on the skin sets the width.";
  facts("f1", [["Propellant", t1(s1.m_prop)], ["Structure", t1(s1.m_struct)], ["Specific impulse at sea level", fmt(b.Isp_SL, 1) + " s"], ["Burn", fmt(s1.m_prop / (S.nBooster * b.mdotTotal)) + " s"]]);
  facts("f2", [["Propellant", t1(s2.m_prop)], ["Structure", t1(s2.m_struct)], ["Specific impulse in vacuum", fmt(u.Isp_vac, 1) + " s"], ["Burn", fmt(s2.m_prop / u.mdotTotal) + " s"]]);
  facts("f3", [["Delta-v, stage 1", fmt(st.dv[0]) + " m/s"], ["Delta-v, stage 2", fmt(st.dv[1]) + " m/s"]]);
  const two = (name, a, c) => [name, a, c], none = "none";
  $("out").innerHTML = "<tr><th></th><th>Stage 1</th><th>Stage 2</th></tr>" + [
    two("Chamber temperature", fmt(b.Tc) + " K", fmt(u.Tc) + " K"),
    two("Characteristic velocity c*, delivered", fmt(b.cstar) + " m/s", fmt(u.cstar) + " m/s"),
    two("Specific impulse in vacuum", fmt(b.Isp_vac, 1) + " s", fmt(u.Isp_vac, 1) + " s"),
    two("Specific impulse at sea level", fmt(b.Isp_SL, 1) + " s", fmt(u.Isp_SL, 1) + " s"),
    two("Specific impulse used for staging", fmt(st.Isp[0], 1) + " s", fmt(st.Isp[1], 1) + " s"),
    two("Thrust at sea level, per engine", fmt(F(b) * b.Isp_SL / 1e3, 0) + " kN", fmt(F(u) * u.Isp_SL / 1e3, 0) + " kN"),
    two("Mass flow, per engine", fmt(b.sizing.mdot, 1) + " kg/s", fmt(u.sizing.mdot, 1) + " kg/s"),
    two("Throat diameter", fmt(b.sizing.Dt, 3) + " m", fmt(u.sizing.Dt, 3) + " m"),
    two("Exit diameter", fmt(b.sizing.De, 2) + " m", fmt(u.sizing.De, 2) + " m"),
    two("Exit pressure", fmt(b.pe / 1e3, 1) + " kPa", fmt(u.pe / 1e3, 2) + " kPa"),
    two("Gas generator flow", g1 ? fmt(g1.gg_fraction * 100, 2) + " %" : none, fmt(gg.gg_fraction * 100, 2) + " %"),
    two("Gas generator temperature", g1 ? fmt(g1.T_gas) + " K" : none, fmt(d.cycle.ggGas.T) + " K"),
    two("Pump power, per engine", g1 ? fmt(g1.P_pumps / 1e6, 1) + " MW" : "not calculated", fmt(gg.P_pumps / 1e6, 2) + " MW"),
    two("Specific impulse with the gas generator, vacuum", g1 ? fmt(g1.Isp_eff, 1) + " s" : none, fmt(gg.Isp_eff, 1) + " s"),
    two("Staged combustion: turbine pressure ratio", "not calculated", sc ? fmt(sc.PR, 3) : "no balance"),
    two("Staged combustion: preburner pressure", "not calculated", sc ? fmt(sc.p_preburner / 1e5, 0) + " bar" : "no balance"),
    two("Tank walls as a share of the structure", fmt((d.boosterTanks.ox.mass + d.boosterTanks.fuel.mass) / s1.m_struct * 100, 0) + " %", fmt((d.tanks.ox.mass + d.tanks.fuel.mass) / s2.m_struct * 100, 0) + " %"),
  ].map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("");
  if (!S.launch) showPre();
  if (S.view !== "vehicle") {
    const eng = S.view === "booster" ? b : u, pa = pressureAt(S.alt), isp = eng.ispAt(pa);
    $("altOut").innerHTML = `Specific impulse <b>${fmt(isp, 1)} s</b>, thrust <b>${fmt(eng.sizing.mdot * G0 * isp / 1e3, 0)} kN</b>.<br>Outside pressure ${fmt(pa / 1e3, 2)} kPa, exit pressure ${fmt(eng.pe / 1e3, 2)} kPa: ${expansionState(pa, eng.pe).text}.`;
  }
}

// ------------------------------------------------------------------ loop
let shipW = 0, viewW = 0, viewH = 0;
function resize() {
  if (S.st && $("ship").clientWidth !== shipW) { shipW = $("ship").clientWidth; drawing.draw(S.st); }
  if (!S.open) return;
  const w = viewW = canvas.clientWidth, h = viewH = canvas.clientHeight;
  renderer?.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
let last = performance.now();
const _cd = new THREE.Vector3();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (S.dirty && !S.launch) { S.dirty = false; rebuild(); }
  if (S.open) {
    if (canvas.clientWidth !== viewW || canvas.clientHeight !== viewH) resize();
    if (S.stale3d) rebuild3d();
    if (S.launch) stepLaunch(dt * 4);
    root.traverse(o => { if (o.userData.isPlume) o.material.uniforms.time.value = now / 1000; });
    controls.update();
    // cutaway: remove the half of the skin facing the camera
    _cd.subVectors(camera.position, controls.target).setY(0).normalize();
    clipPlane.normal.set(-_cd.x, 0, -_cd.z);
    sky.position.copy(camera.position); stars.position.copy(camera.position);
    renderer?.render(scene, camera);
    layoutTags();
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
window.__app = { S, tb };
