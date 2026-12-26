// The 3D scene: one launcher, built from the sized design, that the page moves, opens and takes apart.
// Drawn only (not part of any model): the chamber contour, the plume shape, the launch site
// (pad, launch mount, tower, terrain, sky) and the vertical launch animation (see README).
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { pressureAt, FLUID } from "./rocket.js";
import { advanceLaunch } from "./launch.js";

// assumptions used only to draw the thrust chamber (not part of the performance model)
const LSTAR = { "LOX/LH2": 0.9, "LOX/CH4": 1.0, "LOX/RP-1": 1.15 };   // m, Sutton & Biblarz / Huzel & Huang typical ranges
const CONTRACTION = 2.5, THETA_N = 30 * Math.PI / 180, THETA_E = 8 * Math.PI / 180;
export const PROP_COL = { "O2(L)": "#6db7ff", "H2(L)": "#dfe8f5", "CH4(L)": "#8fdc9a", "RP-1": "#f0a33a" };

const canvas = document.getElementById("view");
export let renderer = null;                                   // stays null without WebGL: the numbers still work
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.localClippingEnabled = true;
} catch { /* the page says so */ }
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 2e6);
const SUN_DIR = new THREE.Vector3(0.62, 0.52, 0.58).normalize();
const hemi = new THREE.HemisphereLight(0xd6e4ff, 0x5c5444, 1.15); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1dc, 2.4); scene.add(sun, sun.target);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
const glow = new THREE.PointLight(0xff9a4a, 0, 0, 2); scene.add(glow);          // exhaust light on the pad during a launch
const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
const HORIZON = srgb(0.74, 0.81, 0.88), SPACE_FOG = srgb(0.02, 0.03, 0.06), BLACK = new THREE.Color(0);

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
const sceneFog = new THREE.Fog(HORIZON.clone(), 500, 11000);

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
// the country below, for the camera that looks down from high up: land, sea and clouds, made up, out to 1,500 km
const country = new THREE.Mesh(new THREE.CircleGeometry(1.5e6, 64).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, fog: false, toneMapped: false, uniforms: { alpha: { value: 0 }, h: { value: 1 } },
  vertexShader: `#include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.);
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: `#include <logdepthbuf_pars_fragment>
    uniform float alpha, h; varying vec2 vP;
    float hash(vec2 p){ p = fract(p*vec2(.1031,.1130)); p += dot(p, p.yx+33.33); return fract((p.x+p.y)*p.x); }
    float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
    float fbm(vec2 p){ float s = 0., a = .5; for(int i=0;i<7;i++){ s += a*n2(p); p = mat2(1.6,1.2,-1.2,1.6)*p; a *= .5; } return s; }
    void main(){
      #include <logdepthbuf_fragment>
      vec2 p = vP/1000.; float land = fbm(p/90.+vec2(7.3,1.1)), tone = fbm(p/7.+3.), r = length(vP)/h;
      vec3 c = mix(vec3(.27,.33,.18), vec3(.50,.47,.32), smoothstep(.35,.65,tone));
      float sea = smoothstep(.47,.455, land + .16*exp(-dot(p,p)/500.)); c = mix(c, vec3(.05,.15,.27)+.05*tone, sea);
      float cl = smoothstep(.52,.78, fbm(p/16.+vec2(fbm(p/30.)*2.4, 9.))); c = mix(c, vec3(.93,.95,.97), cl*.9);
      c = mix(c, vec3(.30,.48,.78), .12 + .6*smoothstep(1.,7.,r));
      gl_FragColor = vec4(c, alpha); }`,
}));
country.position.y = 700; country.renderOrder = -5; country.frustumCulled = false; site.add(country);
let siteDyn = new THREE.Group(); site.add(siteDyn);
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

// ------------------------------------------------------------------ studio: soft boxes in a dark room, seen only as reflections
if (renderer) {
  const room = new THREE.Scene(), box = (w, h, x, y, z, k, c = 0xffffff) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m);
  };
  room.background = new THREE.Color(0x050506);
  box(4, 16, -10, 2, 1.5, 11); box(2, 16, 10, 0, 0, 16, 0xffd9b0); box(9, 7, 3, 4, 14, 1.6); box(14, 3, 0, 10, 3, 5); box(16, 5, 0, -9, 4, 0.8, 0x9fc4ff); box(3, 16, -7, 0, -8, 10, 0xbcd6ff);
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(room, 0.03).texture;
}

// ------------------------------------------------------------------ the launcher
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const front = new THREE.Plane(), sweep = new THREE.Plane(), sweepE = [new THREE.Plane(), new THREE.Plane()];
const cutMat = (o, planes = [front, sweep]) => new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, clippingPlanes: planes, clipIntersection: true, clipShadows: true, ...o });

// an engine with its walls, the hot gas inside and its plume; it opens when its own sweep plane passes
function buildEngine(eng, spec, tb, which, seg) {
  const g = new THREE.Group(), c = contour(eng, spec), planes = [front, sweepE[which]];
  const copper = cutMat({ color: 0xc2703a, metalness: 0.95, roughness: 0.28 }, planes), bell = cutMat({ color: 0xb9bec6, metalness: 1, roughness: 0.24 }, planes);
  const wall = c.pts.map(([x, r]) => [x, r * 1.04 + 0.004]), iT = c.pts.findIndex(([x]) => x >= c.xt + 0.3 * c.Rt);
  g.add(new THREE.Mesh(lathe(wall.slice(0, iT + 1), seg), copper), new THREE.Mesh(lathe(wall.slice(iT), seg), bell));
  for (const f of [0.35, 0.68, 1]) {                                                 // stiffening bands on the bell
    const [x, r] = wall[Math.round(iT + (wall.length - 1 - iT) * f)], t = new THREE.Mesh(new THREE.TorusGeometry(r, 0.012 + 0.012 * c.Re, 8, seg), bell);
    t.rotation.x = Math.PI / 2; t.position.y = -x; g.add(t);
  }
  const dark = new THREE.MeshStandardMaterial({ color: 0x3c4148, metalness: 0.9, roughness: 0.35 });
  const dome = new THREE.Mesh(new THREE.CylinderGeometry(c.Rc * 0.9, c.Rc * 1.08, c.Rc * 0.8, 32), dark); dome.position.y = c.Rc * 0.4; g.add(dome);
  for (const s of [1, -1]) {                                                         // turbopumps, schematic
    const p = new THREE.Mesh(new THREE.CapsuleGeometry(c.Rc * 0.28, c.Rc * 0.9, 6, 20), dark); p.position.set(s * c.Rc * 1.42, -c.Lcyl * 0.4, 0); g.add(p);
    const pipe = new THREE.Mesh(new THREE.TorusGeometry(c.Rc * 0.5, c.Rc * 0.1, 10, 24, Math.PI), dark); pipe.position.set(s * c.Rc * 0.95, c.Rc * 0.32, 0); g.add(pipe);
  }
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  // gas coloured by equilibrium temperature at the local area ratio: a flat section through the axis
  const tAt = (x, r) => x <= c.Lcyl ? eng.Tc : tb.temperatureAt(spec.pair, spec.of, spec.pc, (r / c.Rt) ** 2, x <= c.xt ? "sub" : "sup");
  const pos = [], col = [], idx = [];
  c.pts.forEach(([x, r], i) => { const q = heat(i ? tAt(x, r) : eng.Tc); pos.push(-r, -x, 0, r, -x, 0); col.push(q.r, q.g, q.b, q.r, q.g, q.b); if (i) { const a = 2 * i - 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } });
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); geo.setIndex(idx);
  const gas = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false, fog: false }));
  gas.visible = false; g.add(gas);
  g.userData = { c, gas, eng };
  return g;
}

function tankMesh(t, color) {
  const r = t.r, L = t.L_cyl, g = new THREE.Group(), m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, metalness: 0.15, clearcoat: 0.6, clearcoatRoughness: 0.25 });
  if (L > 0) g.add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, L, 64, 1, true), m));
  for (const s of [1, -1]) { const h = new THREE.Mesh(new THREE.SphereGeometry(r, 64, 24, 0, 2 * Math.PI, s > 0 ? 0 : Math.PI / 2, Math.PI / 2), m); h.position.y = s * L / 2; g.add(h); }
  const ring = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.9, roughness: 0.4 });
  for (let y = -L / 2; y <= L / 2 + 1e-6 && L > 0; y += L / Math.max(1, Math.round(L / 1.6))) { const b = new THREE.Mesh(new THREE.TorusGeometry(r, 0.018, 6, 64), ring); b.rotation.x = Math.PI / 2; b.position.y = y; g.add(b); }
  return g;
}

export const drawnContour = contour;
export let U = null;                                          // the launcher on show: groups and sizes
const rig = new THREE.Group(); scene.add(rig);
let siteFor = "";
export function build(S, tb) {
  if (!renderer) return;
  const st = S.st, d = S.d, R = st.R, Rs = R * 1.04, root = new THREE.Group();
  const white = cutMat({ color: 0xf4f3ef, roughness: 0.36, metalness: 0.04 }), dark = cutMat({ color: 0x1b1d21, roughness: 0.5, metalness: 0.35 }), line = cutMat({ color: 0xc9c8c4, roughness: 0.5 });
  const part = () => { const g = new THREE.Group(); root.add(g); return g; };
  const eng1 = part(), body1 = part(), inter = part(), eng2 = part(), body2 = part(), nose = part();
  const shell = (p, a, b, m, k = 1) => { const s = new THREE.Mesh(new THREE.CylinderGeometry(Rs * k, Rs * k, b - a, 96, 1, true), m); s.position.y = (a + b) / 2; s.castShadow = s.receiveShadow = true; p.add(s); return s; };
  const seams = (p, a, b) => { const n = Math.max(1, Math.round((b - a) / 2.4)); for (let i = 1; i < n; i++) { const y = a + (b - a) * i / n; shell(p, y - 0.02, y + 0.02, line, 1.0015); } };
  const race = (p, a, b) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.16, b - a, 0.28), white); m.position.set(Rs, (a + b) / 2, 0); m.castShadow = true; p.add(m); };   // cable duct
  // stage 1
  const n = S.nBooster, plumes = [];
  const at = k => n === 1 ? [0, 0] : n <= 6 ? [Math.cos(2 * Math.PI * k / n), Math.sin(2 * Math.PI * k / n)] : k === 0 ? [0, 0] : [Math.cos(2 * Math.PI * k / (n - 1)), Math.sin(2 * Math.PI * k / (n - 1))];
  let first = null;
  for (let k = 0; k < n; k++) {
    const e = buildEngine(d.lo, S.booster, tb, 0, n > 1 ? 40 : 72), [x, z] = at(k); e.position.set(x * st.rr, st.Lb, z * st.rr); eng1.add(e); first ??= e;
    const p = plume(e.userData.c, d.lo.pe, 101325, d.lo.perf.Te, 24); p.visible = false; e.add(p); plumes.push(p);
  }
  shell(body1, st.Lb, st.Lb + 1.6, dark);
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.12, 64), new THREE.MeshStandardMaterial({ color: 0x4b5058, metalness: 0.8, roughness: 0.4 })); plate.position.y = st.Lb + 0.9; body1.add(plate);
  shell(body1, st.Lb + 1.6, st.is0, white); seams(body1, st.s1, st.is0); race(body1, st.Lb + 1.6, st.is0);
  const m1 = (st.s1 + st.is0) / 2; shell(body1, m1 - 0.25, m1 + 0.25, dark, 1.004);
  // black and white roll pattern, as painted on large launchers so that cameras can follow the roll
  const roll = (p, a, b, rows) => { const hr = (b - a) / rows; for (let r = 0; r < rows; r++) for (let k = 0; k < 2; k++) {
    const q = new THREE.Mesh(new THREE.CylinderGeometry(Rs * 1.004, Rs * 1.004, hr, 24, 1, true, (k * 2 + r % 2) * Math.PI / 2, Math.PI / 2), dark); q.position.y = a + (r + 0.5) * hr; p.add(q);
  } };
  roll(body1, st.Lb + 1.6, st.Lb + 1.6 + 1.8 * R, 2);
  // interstage with stringers
  shell(inter, st.is0, st.is0 + st.Lis, dark);
  const rib = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, st.Lis * 0.94, 0.05), dark, 48), M = new THREE.Matrix4();
  for (let k = 0; k < 48; k++) { const a = 2 * Math.PI * k / 48; M.makeRotationY(-a).setPosition(Rs * Math.cos(a), st.is0 + st.Lis / 2, Rs * Math.sin(a)); rib.setMatrixAt(k, M); }
  inter.add(rib);
  // stage 2
  const eu = buildEngine(d.up, S.upper, tb, 1, 72); eu.position.y = st.is0 + st.Lis - 0.3; eng2.add(eu);
  const pu = plume(eu.userData.c, d.up.pe, 0, d.up.perf.Te, 32); pu.visible = false; eu.add(pu);
  shell(body2, st.s2, st.fair, white); seams(body2, st.s2, st.fair); race(body2, st.s2, st.fair);
  shell(body2, st.fair - 0.18, st.fair, dark, 1.003); roll(body2, st.fair - 0.18 - 1.8 * R, st.fair - 0.18, 2);
  for (const t of st.tanks) { const g = tankMesh({ r: t.r, L_cyl: Math.max(0, t.b - t.a - 2 * t.r) }, PROP_COL[t.fluid]); g.position.y = (t.a + t.b) / 2; (t.stage === 1 ? body1 : body2).add(g); }
  // payload and fairing halves
  const fh = 3.2 * R, prof = [], halves = [];
  for (let k = 0; k <= 48; k++) { const s = Math.sin(Math.PI / 2 * k / 48); prof.push(new THREE.Vector2(Rs * Math.sqrt(Math.max(0, 1 - (Math.max(0, s - 0.35) / 0.65) ** 2)) + 1e-3, s * fh)); }
  for (const k of [0, 1]) { const h = new THREE.Mesh(new THREE.LatheGeometry(prof, 48, k * Math.PI, Math.PI), white); h.position.y = st.fair; h.castShadow = true; nose.add(h); halves.push(h); }
  const sat = new THREE.Group(); sat.position.y = st.fair + 0.15 * R; body2.add(sat);
  const foil = new THREE.MeshStandardMaterial({ color: 0xe2b04a, metalness: 1, roughness: 0.32, flatShading: true });
  const bus = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.5, R * 0.56, R * 1.1, 8), foil); bus.position.y = R * 0.55; sat.add(bus);
  const cells = new THREE.MeshStandardMaterial({ color: 0x1b2f66, metalness: 0.7, roughness: 0.25 });
  for (const s of [1, -1]) { const w = new THREE.Mesh(new THREE.BoxGeometry(0.05, R * 0.95, R * 0.7), cells); w.position.set(s * R * 0.58, R * 0.56, 0); sat.add(w); }
  const dish = new THREE.Mesh(new THREE.SphereGeometry(R * 0.36, 32, 12, 0, 2 * Math.PI, 0, 1.0), new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: 0.4 })); dish.rotation.x = Math.PI; dish.position.y = R * 1.5; sat.add(dish);

  if (U) { rig.remove(U.root); disposeTree(U.root); }
  rig.add(root);
  U = { root, st, parts: [eng1, body1, inter, eng2, body2, nose], halves, engines: [first, eu], plumes, upperPlume: pu, show: [null, null], H: st.H, R, ringR: st.rr + st.c1.Re, Lb: st.Lb, H0: st.H };
  siteFor = "";
}
function needSite() {
  const u = U, key = [u.R, u.Lb, u.H, u.ringR].join(); if (key === siteFor) return; siteFor = key;
  site.remove(siteDyn); disposeTree(siteDyn); siteDyn = buildSite(u.R, u.Lb, u.H, u.ringR); site.add(siteDyn);
  const sc = sun.shadow.camera, e = Math.max(u.H * 0.7, 30);
  sun.target.position.set(0, u.H * 0.45, 0); sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, u.H * 3 + 60);
  sc.left = sc.bottom = -e; sc.right = sc.top = e; sc.near = 1; sc.far = u.H * 6 + 200; sc.updateProjectionMatrix();
}
// the plume of engine 0 or 1 at an outside pressure, for the engine section
export function setPlume(which, h) {
  if (!U) return;
  const e = U.engines[which], old = U.show[which], q = e.userData;
  if (old) { e.remove(old); old.geometry.dispose(); old.material.dispose(); }
  const p = plume(q.c, q.eng.pe, pressureAt(h), q.eng.perf.Te); p.material.blending = THREE.AdditiveBlending; e.add(p); U.show[which] = p;
}

// ------------------------------------------------------------------ posing the launcher in the studio
const gapOf = () => 0.08 * U.H;
export const OFFSET = [-1, 0, 1, 2, 3, 4];                  // how far each part moves along the axis, in gaps
export const alongAxis = (part, y, boom) => y + OFFSET[part] * boom * gapOf();
const qA = new THREE.Quaternion(), qB = new THREE.Quaternion(), qC = new THREE.Quaternion(), X = V3(1, 0, 0), Y = V3(0, 1, 0), Z = V3(0, 0, 1), axis = V3(), n0 = V3(), tmp = V3();
let mode = "";
function setMode(m) {
  if (m === mode) return; mode = m;
  const pad = m === "pad";
  site.visible = sky.visible = pad; stars.visible = pad; scene.fog = pad ? sceneFog : null; scene.background = pad ? null : BLACK;
  scene.environmentIntensity = pad ? 0.12 : 1; hemi.intensity = pad ? 1.15 : 0; sun.intensity = pad ? 2.4 : 0; sun.castShadow = pad;
  renderer.toneMapping = pad ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  scene.traverse(o => { if (o.material) [o.material].flat().forEach(x => { x.needsUpdate = true; }); });
  if (pad) needSite();
}
let W = 1, H = 1;
export function size(w, h) { W = w; H = h; if (!renderer) return; renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(w, h, false); camera.aspect = w / h; }
const shift = (ox, oy) => { camera.setViewOffset(W, H, -ox * W / 2, oy * H / 2, W, H); };

// pose: spin about its own axis, tilt in the screen plane, turn towards the viewer (rad); at = metres along the axis
// in the middle of the picture; vh = metres from top to bottom; ox, oy = shift in half screens; cut, boom, e1, e2 = 0..1
export function studio(p, now) {
  if (!renderer || !U) return;
  setMode("studio");
  const u = U, gap = gapOf();
  u.parts.forEach((g, i) => { g.position.set(0, OFFSET[i] * p.boom * gap, 0); g.visible = true; });
  // in an engine close-up the other parts fly on along the axis, out of the picture
  if (p.boom > 0) { const away = Math.max(p.e1, p.e2) * p.boom, k = p.e1 > p.e2 ? 0 : 3; u.parts.forEach((g, i) => { if (i !== k) { g.position.y += Math.sign(i - k) * away * u.H * 0.6; g.visible = away < 0.97; } }); }
  u.halves.forEach((h, k) => { h.position.x = 0; h.position.z = 0; h.position.x = (k ? -1 : 1) * Math.min(1, p.boom) * u.R * 1.5; });
  u.root.position.set(0, 0, 0);
  rig.quaternion.copy(qA.setFromAxisAngle(X, p.nod || 0)).multiply(qB.setFromAxisAngle(Y, p.turn)).multiply(qC.setFromAxisAngle(Z, p.tilt)).multiply(qB.setFromAxisAngle(Y, p.spin));
  axis.set(0, 1, 0).applyQuaternion(rig.quaternion); rig.position.copy(axis).multiplyScalar(-p.at);
  rig.updateMatrixWorld(true);
  camera.fov = 28; const D = p.vh / (2 * Math.tan(camera.fov * Math.PI / 360));
  camera.position.set(0, 0, D); camera.lookAt(0, 0, 0); shift(p.ox, p.oy);
  // open the half that faces the viewer, above the sweep height
  n0.set(0, 0, 1).addScaledVector(axis, -axis.z).normalize();
  front.setFromNormalAndCoplanarPoint(tmp.copy(n0).negate(), rig.position);
  const top = u.H + 4 * p.boom * gap + 0.5, low = -p.boom * gap - 0.5, plane = (pl, y) => pl.setFromNormalAndCoplanarPoint(tmp.copy(axis).negate(), tmp2.copy(rig.position).addScaledVector(axis, y));
  plane(sweep, top + (low - top) * p.cut);
  const inv = qA.copy(rig.quaternion).invert(), nl = n0.clone().applyQuaternion(inv), ang = Math.atan2(nl.x, nl.z);
  [p.e1, p.e2].forEach((e, i) => {
    const en = u.engines[i], y0 = en.position.y + OFFSET[i ? 3 : 0] * p.boom * gap, c = en.userData.c;
    plane(sweepE[i], y0 + 1.5 * c.Rc - (c.L + 2 * c.Rc) * e);
    en.userData.gas.visible = e > 0.001; en.userData.gas.rotation.y = ang;
    if (u.show[i]) { u.show[i].visible = e > 0.55 && p.boom > 0.5; u.show[i].material.uniforms.time.value = now / 1000; u.show[i].material.uniforms.gain.value = 1.6 * Math.max(0, (e - 0.55) / 0.45); }
  });
  u.plumes.forEach(q => { q.visible = false; }); u.upperPlume.visible = false;
  camera.updateMatrixWorld(); renderer.render(scene, camera);
}
const tmp2 = V3();

// where a point of a part appears on the screen, in pixels; off = radii to the side
export function project(part, y, side = 0) {
  tmp.set(0, y, 0); U.parts[part].localToWorld(tmp);
  if (side) { tmp2.set(-axis.y, axis.x, 0).normalize(); tmp.addScaledVector(tmp2, side * U.R * 1.04); }
  tmp.project(camera); return [(tmp.x * 0.5 + 0.5) * W, (-tmp.y * 0.5 + 0.5) * H];
}

// ------------------------------------------------------------------ the pad and the flight
function setSpace(f) {
  skyMat.uniforms.space.value = f; stars.material.opacity = Math.min(1, f * 1.4);
  sceneFog.color.copy(HORIZON).lerp(SPACE_FOG, f); hemi.intensity = 1.15 * (1 - 0.75 * f);
}
const NOCUT = new THREE.Plane(V3(0, 1, 0), 1e9);
export function pad(L, view, now) {
  if (!renderer || !U) return;
  setMode("pad");
  const u = U; rig.quaternion.identity(); rig.position.set(0, 0, 0);
  u.parts.forEach(g => { g.position.set(0, 0, 0); g.visible = true; }); u.halves.forEach(h => { h.position.x = 0; });
  [front, sweep, ...sweepE].forEach(p => p.copy(NOCUT)); u.engines.forEach(e => { e.userData.gas.visible = false; }); u.show.forEach(p => { if (p) p.visible = false; });
  u.root.position.y = 0;
  const h = L ? L.h : 0, burning = L ? L.phase : 0;
  if (L) {
    if (L.phase === 1) u.root.position.y = h;
    else {
      if (!L.drop) L.drop = { h: L.h, v: L.v };
      u.root.position.y = L.drop.h;
      for (const i of [3, 4, 5]) u.parts[i].position.y = h - L.drop.h;
    }
  }
  u.plumes.forEach(p => { p.visible = burning === 1; p.material.uniforms.time.value = now / 1000; });
  u.upperPlume.visible = burning === 2; u.upperPlume.material.uniforms.time.value = now / 1000;
  glow.position.set(0, Math.max(1, h), 0); glow.intensity = burning === 1 ? 2500 * Math.max(0, 1 - h / 400) : 0;
  setSpace(Math.min(1, h / 70000)); sceneFog.near = 500 + h; sceneFog.far = 11000 + 4 * h;
  // three places for the camera: beside the launcher, bolted to its side looking down, and close to the engines that burn
  const up = L?.drop ? u.engines[1].position.y : 0, cam = view.cam; camera.fov = cam ? (W < H ? 84 : 62) : 28;
  const D = cam === 2 ? u.R * 13 : u.H * view.dist, ty = cam === 2 ? h + up - u.R * 3.2 : h + u.H * view.aim;
  camera.position.set(Math.sin(view.az) * Math.cos(view.el) * D, ty + Math.sin(view.el) * D, Math.cos(view.az) * Math.cos(view.el) * D);
  camera.position.y = Math.max(camera.position.y, -1.2);
  if (view.shake) { camera.position.x += (Math.random() - 0.5) * view.shake; camera.position.y += (Math.random() - 0.5) * view.shake; }
  country.visible = cam === 1 && h > 8000; country.material.uniforms.alpha.value = Math.min(1, (h - 8000) / 14000); country.material.uniforms.h.value = h;
  if (cam === 1) {
    const y = h + (up ? up + 0.62 * (u.H - up) : 0.93 * u.engines[1].position.y), r = u.R * 3.1, az = view.az + 0.5;
    camera.position.set(Math.sin(az) * r, y, Math.cos(az) * r); camera.lookAt(Math.sin(az) * u.R * 1.7, y - 0.72 * (up ? u.H - up : u.engines[1].position.y), Math.cos(az) * u.R * 1.7); shift(view.ox, 0);
  } else { camera.lookAt(0, ty, 0); shift(view.ox, view.oy); }
  sky.position.copy(camera.position); stars.position.copy(camera.position);
  camera.updateMatrixWorld(); renderer.render(scene, camera);
}
export function fly(L, dt) {
  advanceLaunch(L, dt);                                        // uses only L.cfg, the configuration frozen at launch
  if (L.drop) { L.drop.v -= 9.80665 * dt; L.drop.h = Math.max(0, L.drop.h + L.drop.v * dt); }   // the spent stage falls (no drag)
}
