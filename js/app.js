// The page: inputs, figures and the scroll that moves the launcher.
// Numbers: rocket.js (port of rocketsizing/, equilibrium from Cantera tables). Picture: view.js.
import { Tables, design, G0, pressureAt, FLUID } from "./rocket.js";
import { stations } from "./stack.js";
import { launchConfig, createLaunch } from "./launch.js";
import * as V from "./view.js";

const $ = id => document.getElementById(id);
const fmt = (v, d = 0) => Number.isFinite(v) ? v.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d }) : "--";
const tb = new Tables(await (await fetch("data/tables.json")).json());
const C = tb.cfg;
const pairOf = e => e.fuel === "H2(L)" ? "LOX/LH2" : e.fuel === "CH4(L)" ? "LOX/CH4" : "LOX/RP-1";
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

const S = {
  upper: { ...C.upper_engine, pair: pairOf(C.upper_engine) }, booster: { ...C.booster_engine, pair: pairOf(C.booster_engine) },
  cycle: { ...C.cycle }, staging: { ...C.staging, eps_struct: [...C.staging.eps_struct] }, tanks: { ...C.tanks },
  nBooster: 1, alt: 0, eng: 1, dirty: true, plume: true, d: null, st: null, err: null, launch: null, study: null,
};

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
const TAB = { upper: "g2", booster: "g1", S: "g1", cycle: "g2", staging: "g0", eps0: "g1", eps1: "g2", tanks: "g0" };
const fill = e => e.style.setProperty("--f", `${(e.value - e.min) / (e.max - e.min) * 100}%`);
const inputs = [];
for (const [g, k, name, lo, hi, step, f] of SL) {
  const row = document.createElement("div"); row.className = "sl";
  const id = `s_${g}_${k}`;
  row.innerHTML = `<label for="${id}">${name}<span></span></label><input type="range" id="${id}" step="${step}">`;
  $(k === "rp1_gg_of" ? "g1" : TAB[g]).appendChild(row);
  const inp = row.querySelector("input"), out = row.querySelector("span");
  const show = () => { out.textContent = f(+inp.value); inp.setAttribute("aria-valuetext", f(+inp.value)); fill(inp); };
  const sync = () => {
    const [a, b] = lo === null ? RANGE(S[g].pair) : [lo, hi];
    inp.min = a; inp.max = b; inp.value = get(g, k); show();
    if (+inp.value !== get(g, k)) set(g, k, +inp.value);
  };
  inp.addEventListener("input", () => { set(g, k, +inp.value); show(); S.dirty = true; });
  inputs.push(sync); sync();
}
const PAIR = { "LOX/LH2": "Hydrogen and oxygen", "LOX/CH4": "Methane and oxygen", "LOX/RP-1": "Kerosene and oxygen" };
const NAME = { "O2(L)": "oxygen", "H2(L)": "hydrogen", "CH4(L)": "methane", "RP-1": "kerosene" };
for (const w of ["upper", "booster"]) {
  const sel = $(w + "Pair");
  (w === "upper" ? ["LOX/LH2", "LOX/CH4"] : ["LOX/RP-1", "LOX/CH4", "LOX/LH2"]).forEach(p => sel.add(new Option(PAIR[p], p)));
  sel.value = S[w].pair;
  sel.addEventListener("change", () => {
    S[w].pair = sel.value; const [a, b] = RANGE(sel.value);
    S[w].of = Math.min(b, Math.max(a, { "LOX/LH2": 5.5, "LOX/CH4": 3.4, "LOX/RP-1": 2.4 }[sel.value])); inputs.forEach(s => s()); S.dirty = true;
  });
}
const cycles = () => { $("cycleSel").value = S.staging.upper_cycle; $("cycle1Sel").value = S.staging.booster_cycle; }; cycles();
$("cycle1Sel").addEventListener("change", e => { S.staging.booster_cycle = e.target.value; S.dirty = true; });
$("cycleSel").addEventListener("change", e => { S.staging.upper_cycle = e.target.value; S.dirty = true; });
$("resetAll").addEventListener("click", () => {
  Object.assign(S.upper, C.upper_engine, { pair: pairOf(C.upper_engine) }); Object.assign(S.booster, C.booster_engine, { pair: pairOf(C.booster_engine) });
  Object.assign(S.cycle, C.cycle); Object.assign(S.staging, C.staging, { eps_struct: [...C.staging.eps_struct] }); Object.assign(S.tanks, C.tanks); S.nBooster = 1;
  $("upperPair").value = S.upper.pair; $("boosterPair").value = S.booster.pair; cycles(); inputs.forEach(s => s()); S.dirty = true;
});
const tabs = [0, 1, 2].map(i => $("t" + i));
const openTab = i => tabs.forEach((t, k) => { t.setAttribute("aria-selected", k === i); t.tabIndex = k === i ? 0 : -1; $("g" + k).hidden = k !== i; });
tabs.forEach((t, i) => { t.addEventListener("click", () => openTab(i)); t.addEventListener("keydown", e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const j = (i + d + 3) % 3; openTab(j); tabs[j].focus(); } }); });
$("alt").addEventListener("input", e => { S.own = true; S.alt = +e.target.value * 1000; S.plume = true; engineText(); });
document.querySelectorAll("[data-eng]").forEach(b => b.addEventListener("click", () => {
  S.eng = +b.dataset.eng; document.querySelectorAll("[data-eng]").forEach(x => x.setAttribute("aria-pressed", x === b)); S.plume = true; engineText();
}));

// ------------------------------------------------------------------ figures
const thrustToWeight = () => { const b = S.d.lo; return S.nBooster * b.sizing.mdot * b.Isp_SL / S.d.staging.m0; };
const t1 = kg => fmt(kg / 1000, 1) + " t";
const round = v => Number.isInteger(+v.toFixed(1)) ? fmt(v) : fmt(v, 1);
function expansionState(pa, pe) {
  const r = pa > 1 ? pe / pa : Infinity;
  return { r, bad: r < 0.4, text: pa <= 1 ? "vacuum" : r < 0.4 ? "flow separation likely (pe < 0.4 pa, Summerfield)" : r < 0.95 ? "over-expanded" : r > 1.05 ? "under-expanded" : "near ideal expansion" };
}
function engineText() {
  $("altV").textContent = fmt(S.alt / 1000, 1) + " km"; fill($("alt"));
  if (S.err) { for (const id of ["hot", "hotSay", "eF", "eI", "flow"]) $(id).textContent = ""; return; }
  const e = S.eng ? S.d.up : S.d.lo, pa = pressureAt(S.alt), isp = e.ispAt(pa);
  $("hot").textContent = `${fmt(e.Tc)} K inside`;
  $("hotSay").textContent = `By the end of the nozzle the gas has cooled to ${fmt(e.perf.Te)} K, because its heat has turned into speed. Scroll or drag the slider to take the engine up, and the flame spreads as the air thins.`;
  $("eF").textContent = fmt(e.sizing.mdot * G0 * isp / 1e3) + " kN"; $("eI").textContent = fmt(isp, 1) + " s";
  $("flow").textContent = `Outside pressure ${fmt(pa / 1e3, 2)} kPa, exit pressure ${fmt(e.pe / 1e3, 2)} kPa: ${expansionState(pa, e.pe).text}.`;
}
let caps = [];
function setCaps() {
  const st = S.st, d = S.d, T = { 1: d.boosterTanks, 2: d.tanks }, wall = t => T[t.stage][t.fluid === "O2(L)" ? "ox" : "fuel"].mass, cap = n => n[0].toUpperCase() + n.slice(1);
  const tank = i => { const t = st.tanks[i]; return { y: (t.a + t.b) / 2, part: t.stage === 1 ? 1 : 4, big: [fmt(t.m / 1000, 1), "t"], h: `${cap(NAME[t.fluid])}, stage ${t.stage}`, p: `A tank ${fmt(t.b - t.a, 1)} m long. Its walls weigh ${fmt(wall(t))}&nbsp;kg.`, c: V.PROP_COL[t.fluid] }; };
  const all = (d.staging.stages[0].m_prop + d.staging.stages[1].m_prop) / d.staging.m0;
  caps = [
    { y: st.fair + 0.9 * st.R, big: [round(S.staging.payload / 1000), "t"], h: "Payload", p: `This is what reaches orbit: ${fmt(S.staging.payload / d.staging.m0 * 100, 1)} % of the launcher's mass.`, c: "#e2b04a" },
    tank(3), tank(2),
    { y: st.is0 + st.Lis * 0.5, big: [fmt(d.up.Isp_vac), "s"], h: "Stage 2 engine", p: "Specific impulse in vacuum. The long nozzle is there because no air presses back up here.", c: "#b9bec6" },
    tank(1), tank(0),
    { y: st.Lb * 0.6, big: [fmt(all * 100), "%"], h: "of it is propellant", p: `${S.nBooster === 1 ? "One engine burns" : S.nBooster + " engines burn"} stage 1's share in ${fmt(d.staging.stages[0].m_prop / (S.nBooster * d.lo.mdotTotal))} seconds.`, c: "#ff8a4a" },
  ];
  $("caps").innerHTML = caps.map(c => `<div class="cap"><p class="big" style="margin:0;color:${c.c};max-width:none">${c.big[0]}<small>${c.big[1]}</small></p><h2 style="font-size:clamp(24px,2.5vw,40px);margin-top:14px">${c.h}</h2><p>${c.p}</p></div>`).join("");
  caps.forEach((c, i) => { c.el = $("caps").children[i]; });
}
let marks = [];
function setMarks() {
  const st = S.st, [s1, s2] = S.d.staging.stages, c1 = st.Lb / 2;
  marks = [
    [0, c1, S.nBooster === 1 ? "Stage 1 engine" : `${S.nBooster} stage 1 engines`, fmt(S.nBooster * S.d.lo.sizing.mdot * G0 * S.d.lo.Isp_SL / 1e3) + " kN at sea level"],
    [1, (st.Lb + st.is0) / 2, "Stage 1", `${t1(s1.m_prop)} propellant, ${t1(s1.m_struct)} structure`],
    [2, st.is0 + st.Lis / 2, "Interstage", fmt(st.Lis, 1) + " m long"],
    [3, st.is0 + st.Lis * 0.5, "Stage 2 engine", fmt(S.d.up.sizing.mdot * G0 * S.d.up.Isp_vac / 1e3) + " kN in vacuum"],
    [4, (st.s2 + st.fair) / 2, "Stage 2", `${t1(s2.m_prop)} propellant, ${t1(s2.m_struct)} structure`],
    [5, st.fair + 1.6 * st.R, "Payload and fairing", t1(S.staging.payload)],
  ];
  $("marks").innerHTML = marks.map(m => `<div class="mark"><b>${m[2]}</b>${m[3]}</div>`).join("");
  marks.forEach((m, i) => { m.el = $("marks").children[i]; });
}
function figures() {
  $("launch").disabled = !!S.err;
  $("s_cycle_rp1_gg_of").closest(".sl").hidden = S.booster.pair !== "LOX/RP-1" || S.staging.booster_cycle !== "gg";
  $("s_cycle_pb_of").closest(".sl").hidden = S.staging.upper_cycle !== "sc"; $("s_cycle_gg_of").closest(".sl").hidden = S.staging.upper_cycle === "sc";
  engineText();
  if (S.err) {                                   // no solution: clear every figure that came from the last design
    $("title").textContent = $("buildT").textContent = "These numbers make no launcher";
    $("say").className = "bad"; $("say").textContent = S.err[0].toUpperCase() + S.err.slice(1) + ".";
    for (const id of ["out", "sub", "apartSay", "goSay", "caps", "marks", "d1", "d2", "d3", "d4"]) $(id).textContent = "";
    for (const id of ["k1", "k2", "k3", "k4"]) $(id).textContent = "--";
    caps = []; marks = []; return;
  }
  const d = S.d, u = d.up, b = d.lo, gg = d.cycle.gg, sc = d.cycle.sc, st = d.staging, g1 = d.boosterGG, [s1, s2] = st.stages, tw = thrustToWeight();
  const F = x => x.sizing.mdot * G0, now = [st.m0 / 1000, S.staging.payload / st.m0 * 100, tw, S.st.H];
  S.study ??= now;
  [["t", 1], ["%", 2], ["", 2], ["m", 1]].forEach(([un, n], i) => {
    $("k" + (i + 1)).textContent = `${fmt(now[i], n)} ${un}`.trim();
    const diff = +(now[i] - S.study[i]).toFixed(n); $("d" + (i + 1)).textContent = diff ? `(${diff > 0 ? "+" : "−"}${fmt(Math.abs(diff), n)})` : "";
  });
  const load = `${round(S.staging.payload / 1000)} tonne${S.staging.payload === 1000 ? "" : "s"}`;
  $("title").textContent = `${load} to orbit`; $("buildT").textContent = "Now change it";
  $("sub").textContent = `It takes a rocket ${fmt(S.st.H)} metres tall that weighs ${fmt(st.m0 / 1000)} tonnes on the pad.`;
  const burn1 = s1.m_prop / (S.nBooster * b.mdotTotal), burn2 = s2.m_prop / u.mdotTotal;
  $("apartSay").textContent = `Stage 1 burns for ${fmt(burn1)} seconds and falls away. Stage 2 then burns for ${fmt(burn2)} seconds with ${fmt(s2.m_prop / 1000, 1)} tonnes of propellant.`;
  $("goT").textContent = tw < 1 ? "Your launcher is too heavy to lift off" : "Your launcher is on the pad";
  $("goSay").textContent = tw < 1 ? `Its thrust is only ${fmt(tw, 2)} times its weight. Go back up and add stage 1 engines or thrust.` : `${t1(st.m0)}, lifted with ${fmt(tw, 2)} times its own weight in thrust.`;
  $("launch").disabled = tw < 1;
  const warns = [];
  if (tw < 1.15) warns.push(`Thrust to weight at lift-off is ${fmt(tw, 2)}, and it should be about 1.2 or more. Add stage 1 engines or thrust.`);
  if (!S.st.fits) warns.push("The stage 1 nozzles do not fit under the stage. Use fewer engines, a smaller area ratio or a wider stage.");
  if (b.pe < 0.4 * 101325) warns.push("The stage 1 nozzle flow separates at sea level (exit pressure below 0.4 of ambient, Summerfield). Lower its area ratio.");
  if (!sc && S.staging.upper_cycle === "sc") warns.push("Staged combustion finds no turbine power balance for pressure ratios from 1 to 20 with these inputs.");
  $("say").className = warns.length ? "bad" : "";
  $("say").textContent = warns.length ? warns.join(" ") : "The rocket is sized again while you drag. Differences are against the study launcher.";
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
  setCaps(); setMarks();
}
function rebuild() {
  try { S.d = design(tb, S); S.st = stations(S, S.d, V.drawnContour(S.d.lo, S.booster), V.drawnContour(S.d.up, S.upper)); S.err = null; } catch (e) { S.d = S.st = null; S.err = e.message; }
  figures();
  if (!S.err) { V.build(S, tb); S.plume = true; measure(); }
}

// ------------------------------------------------------------------ the scroll: poses along the page
const mix = (a, b, t) => a + (b - a) * t, ease = t => t * t * (3 - 2 * t), clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const D2 = Math.PI / 180;
let W = 1, H = 1, keys = [], at = {}, wide = true;
function measure() {
  W = $("stage").clientWidth; H = $("stage").clientHeight; wide = W > 760; V.size(W, H);
  for (const s of document.querySelectorAll("main > section")) at[s.id] = [s.offsetTop, s.offsetTop + s.offsetHeight - innerHeight];
  if (!S.st) return;
  const st = S.st, L = st.H, a = W / H, G = 0.08 * L, base = { nod: 0, turn: 0, tilt: 0, spin: 0, ox: 0, oy: 0, cut: 0, boom: 0, e1: 0, e2: 0 };
  // metres from top to bottom so that something of a given width or height fills a share of the picture
  const byW = (m, share) => m / share / a, close = wide ? Math.max(st.R * 7.5, byW(2.08 * st.R, 0.42)) : byW(2.08 * st.R, 0.62);
  const P = (y, o) => keys.push({ y, ...base, ...o });
  keys = [];
  P(0, { at: L * 0.76, vh: wide ? L * 0.5 : L * 0.62, tilt: -24 * D2, turn: -16 * D2, ox: wide ? 0.42 : 0.2, oy: wide ? 0 : -0.3, spin: -0.5 });
  P(at.hero[1], { at: L * 0.78, vh: wide ? L * 0.42 : L * 0.5, tilt: -20 * D2, turn: -10 * D2, ox: wide ? 0.45 : 0.24, oy: wide ? 0 : -0.24, spin: 0.2 });
  // down the open rocket, one stop for each caption
  const [i0, i1] = at.inside, n = caps.length;
  caps.forEach((c, i) => {
    const y = mix(i0 + 0.3 * H, i1 - 0.2 * H, i / (n - 1)), hold = 0.16 * (i1 - i0) / n, open = 1 - (c.y - close * 0.62 + 0.5) / (L + 1);
    c.at = y; for (const s of [-1, 1]) P(y + s * hold, { at: c.y, vh: close, tilt: wide ? -5 * D2 : 0, ox: wide ? 0.42 : 0.12, oy: wide ? 0 : 0.2, cut: clamp(open), spin: 0.2 + (i + s * 0.2) * 0.16, e2: i === 3 ? 1 : 0 });
  });
  // distance and middle so that both ends of something lying across the picture, turned towards the viewer, sit at the same margin
  const T = Math.tan(14 * D2), fit = (lo, hi, turn, share) => {
    const q = share * T * (turn || wide ? a : 1), c = Math.cos(turn), n = Math.sin(Math.abs(turn)), D = (hi - lo) / (q / (c + q * n) + q / (c - q * n));
    return { at: hi - q * D / (c + q * n), vh: 2 * T * D };
  };
  const turn = wide ? -34 * D2 : 0, flat = wide ? -90 * D2 : 0, lo = -G - st.c1.L, hi = L + 4 * G;
  P(at.apart[0] + 0.1 * H, { tilt: flat, turn, oy: wide ? -0.2 : -0.27, ox: wide ? 0 : -0.45, cut: 1, spin: 1.5, ...fit(-st.c1.L, L, turn, wide ? 0.86 : 0.62) });
  P(mix(...at.apart, 0.55), { ...fit(lo, hi, turn, wide ? 0.88 : 0.66), tilt: flat, turn, oy: wide ? -0.2 : -0.24, ox: wide ? 0 : -0.45, boom: 1, cut: 0.0, spin: 2.6 });
  P(at.apart[1], { ...fit(lo, hi, turn, wide ? 0.9 : 0.68), tilt: flat, turn, oy: wide ? -0.2 : -0.24, ox: wide ? 0 : -0.45, boom: 1, spin: 3 });
  for (const f of [0.12, 1]) P(mix(...at.engine, f), { eng: 1, ox: wide ? 0.45 : 0, oy: wide ? 0.22 : 0.68, boom: 1, spin: 4 });
  const across = wide ? turn : -50 * D2, lay = { ...fit(-st.c1.L, L, across, 0.88), tilt: -90 * D2, turn: across, oy: wide ? 0.3 : 0.36, spin: 5.2, cut: 1 };
  for (const f of [0.15, 1]) P(mix(...at.build, f), lay);
  keys.sort((p, q) => p.y - q.y);
  // the scene changes to the pad under a short fade between the two sections
  at.swap = (at.build[1] + at.go[0]) / 2;
}
const NUM = ["at", "vh", "nod", "turn", "tilt", "spin", "ox", "oy", "cut", "boom", "e1", "e2"];
function engineKey(k) {                                       // the engine close-up follows the chosen engine
  const st = S.st, c = k.which ? st.c2 : st.c1, y0 = k.which ? st.is0 + st.Lis - 0.3 : st.Lb, i = k.which ? 3 : 0;
  k.at = V.alongAxis(i, y0, 1) - c.L * (wide ? 0.75 : 0.62); k.vh = wide ? c.L * 2.5 : c.L * 4.4; k.tilt = 0; k.turn = 0; k.e1 = k.which ? 0 : 1; k.e2 = k.which ? 1 : 0;
}
function poseAt(y) {
  for (const k of keys) if (k.eng !== undefined) { k.which = S.eng; engineKey(k); }
  if (y <= keys[0].y) return { ...keys[0] };
  for (let i = 1; i < keys.length; i++) if (y <= keys[i].y) {
    const a = keys[i - 1], b = keys[i], t = ease((y - a.y) / Math.max(1, b.y - a.y)), p = {};
    for (const n of NUM) p[n] = n === "vh" ? Math.exp(mix(Math.log(a[n]), Math.log(b[n]), t)) : mix(a[n], b[n], t);
    p.solo = a.eng !== undefined && b.eng !== undefined; return p;
  }
  return { ...keys[keys.length - 1] };
}

// ------------------------------------------------------------------ dragging turns the launcher, or walks around the pad
const hand = { spin: 0, v: 0, az: 0, el: 0, on: false }, view = $("view");
view.addEventListener("pointerdown", e => { hand.on = true; hand.x = e.clientX; hand.y = e.clientY; hand.v = 0; view.setPointerCapture(e.pointerId); });
view.addEventListener("pointermove", e => {
  if (!hand.on) return; const dx = e.clientX - hand.x, dy = e.clientY - hand.y; hand.x = e.clientX; hand.y = e.clientY;
  hand.spin += dx * 0.008; hand.v = dx * 0.008; hand.az -= dx * 0.005; if (S.launch) hand.el = clamp(hand.el + dy * 0.004, -0.1, 1.2);
});
for (const n of ["pointerup", "pointercancel"]) view.addEventListener(n, () => { hand.on = false; });

// ------------------------------------------------------------------ the flight
const mmss = t => `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const eventText = e => e.type === "liftoff" ? "Lift-off" : e.type === "staging" ? `Stage 1 falls away at ${fmt(e.h / 1000, 1)} km` : e.type === "top" ? `Peak: ${fmt(e.h / 1000)} km` : e.v >= 0 ? `Stage 2 is empty at ${fmt(e.v)} m/s` : `Stage 2 is empty and sinking at ${fmt(-e.v)} m/s: too heavy for its thrust in a straight-up burn (real launchers pitch over)`;
const over = L => L.phase !== 1 && L.v <= 0 || L.phase === 3;
function startLaunch() {
  if (S.err || !S.d) return;
  if (S.dirty) { S.dirty = false; rebuild(); if (S.err) return; }
  let cfg; try { cfg = launchConfig(S.d, S.nBooster); } catch (e) { S.err = e.message; figures(); return; }
  if ($("launch").disabled) return;
  if (!S.launch) scrollTo({ top: mix(...at.go, 0.6), behavior: "instant" });
  // fly it once in advance, up to the highest point, for the timeline
  const f = createLaunch(cfg); let fast = 1; while (!over(f) && f.t < 3000) { V.fly(f, 0.5); fast = Math.max(fast, f.v); }
  S.plan = { end: f.t, stage: f.tSep, top: Math.max(f.h, 1), fast }; S.done = false; S.hold = 5.99;
  $("line").innerHTML = [[0, "Lift-off"], [f.tSep, "Stage 1 falls away"], [f.t, f.h > 0 ? "Highest point" : "Burnout"]].filter(e => e[0] !== undefined).map(([t, n]) => `<li style="left:${t / f.t * 100}%"><b>${mmss(t)}</b>${n}</li>`).join("");
  S.launch = createLaunch(cfg); hand.el = 0;
  document.body.classList.add("flying"); $("flight").hidden = false; $("after").hidden = true; $("close").focus({ preventScroll: true });
}
let cam = 0;
const camera = k => { cam = k; [...$("cams").children].forEach((b, i) => b.setAttribute("aria-pressed", i === k)); };
[...$("cams").children].forEach((b, i) => { b.onclick = () => camera(i); });
function endLaunch() {
  if (!S.launch) return;
  S.launch = null; document.body.classList.remove("flying"); $("flight").hidden = true; $("launch").focus({ preventScroll: true });
}
$("launch").addEventListener("click", startLaunch); $("close").addEventListener("click", endLaunch); $("again").addEventListener("click", startLaunch);
addEventListener("keydown", e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.tagName === "SELECT") return;
  const k = e.key.toLowerCase();
  if (k === "l" && !S.launch) startLaunch(); else if (k === "r" && S.launch) startLaunch(); else if (k === "escape") endLaunch(); else if (k === "c" && S.launch) camera((cam + 1) % 3);
});
// a dial like the ones on a launch broadcast: the arc is full at the highest value of this flight
const ARC = 2 * Math.PI * 44 * 0.75;
const gauge = (name, v, unit, f) => `<div class="gauge"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="44" stroke-dasharray="${ARC} 999"/><circle class="full" cx="50" cy="50" r="44" stroke-dasharray="${(ARC * clamp(f)).toFixed(1)} 999"/></svg><b>${v}<em>${unit}</em></b><small>${name}</small></div>`;
const pair = (h, v) => gauge("speed", fmt(Math.abs(v)), "m/s", Math.abs(v) / S.plan.fast) + gauge("altitude", fmt(h / 1000, 1), "km", h / S.plan.top);
function telemetry(L) {
  const c = L.cfg, cell = (k, v, u) => `<div><b>${v}<em>${u}</em></b><small>${k}</small></div>`, bar = (k, f) => `<div class="tank"><i><i style="height:100%;transform:scaleX(${Math.max(0, f)})"></i></i><small>${k}</small></div>`;
  $("tele").innerHTML = cell("mission time", S.hold > 0 ? `T−${mmss(S.hold)}` : `T+${mmss(L.t)}`, "") + cell("on board", fmt((L.a + 9.80665) / 9.80665, 2), "g") + cell("mass", fmt(L.m / 1000, 1), "t") + `<div class="tanks">${bar("stage 1 propellant", L.mp1 / c.mProp1)}${bar("stage 2 propellant", L.mp2 / c.mProp2)}</div>`;
  // after staging there are two vehicles to follow
  $("dials").innerHTML = `<div class="set"><p>${L.drop ? "Stage 2" : "Both stages"}</p>${pair(L.h, L.v)}</div>` + (L.drop ? `<div class="set spent"><p>${L.drop.h > 0 ? "Stage 1, falling" : "Stage 1, down"}</p>${pair(L.drop.h, L.drop.h > 0 ? L.drop.v : 0)}</div>` : "");
  $("prog").style.transform = `scaleX(${clamp(L.t / S.plan.end)})`;
  const e = S.hold > 0 ? (S.hold < 1 ? "Ignition" : String(Math.floor(S.hold))) : S.done && L.v <= 0 && L.h > 0 ? eventText({ type: "top", h: L.h }) : eventText(L.events[L.events.length - 1]); if ($("event").textContent !== e) $("event").textContent = e;
}

// ------------------------------------------------------------------ loop
if (!V.renderer) { $("no3d").hidden = false; document.body.classList.add("no3d"); }
let pos = scrollY, last = performance.now(), idle = 0;
addEventListener("resize", () => measure());
document.fonts?.ready.then(measure);
function place(el, x, y) { el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; }
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (S.dirty && !S.launch) { S.dirty = false; rebuild(); }
  const goal = scrollY; pos = calm ? goal : pos + (goal - pos) * (1 - Math.exp(-dt * 9)); if (Math.abs(goal - pos) < 0.3) pos = goal;
  if (!hand.on) { hand.spin += hand.v; hand.v *= Math.exp(-dt * 3); }
  if (S.launch) {
    const T = S.launch;
    if (S.hold > 0) S.hold -= dt; else if (!S.done) { V.fly(T, dt * (T.phase === 1 ? 4 : 10)); if (over(T)) { S.done = true; $("after").hidden = false; } }
    telemetry(T); $("veil").style.opacity = 0;
    const L = S.launch; V.pad(S.hold > 0.9 ? null : L, { az: 0.48 + hand.az, el: 0.1 + hand.el + Math.min(0.12, L.h / 4e5), cam, dist: 3.6, aim: 0.22, ox: wide ? 0.22 : 0, oy: 0, shake: calm || L.phase !== 1 || S.hold > 0.9 ? 0 : 0.12 * Math.exp(-L.h / 900) }, now);
  }
  for (const c of caps) { const q = clamp(1.25 - Math.abs(pos - c.at) / (0.4 * (at.inside[1] - at.inside[0]) / caps.length)); c.el.style.opacity = q; c.el.style.transform = wide ? `translateY(calc(-50% + ${((c.at - pos) * 0.12).toFixed(1)}px))` : `translateY(${((c.at - pos) * 0.06).toFixed(1)}px)`; }
  if (S.err || !keys.length || !V.renderer || S.launch) return;
  // scrolling through the engine section takes the engine up, until someone moves the slider
  if (!S.own) { const km = Math.round(80 * clamp((pos - mix(...at.engine, 0.2)) / (0.65 * (at.engine[1] - at.engine[0])))); if (km * 1000 !== S.alt) { S.alt = km * 1000; $("alt").value = km; S.plume = true; engineText(); } }
  const onPad = pos > at.swap, veil = clamp(1.15 - Math.abs(pos - at.swap) / (0.3 * H));
  $("veil").style.opacity = veil;
  if (pos > at.more[0] + 4 && pos > at.go[1] + H) return;                                 // the white section covers the picture
  if (onPad) V.pad(null, { az: 0.48 + hand.az + (calm ? 0 : clamp((pos - at.go[0]) / H) * 0.18), el: 0.04, dist: wide ? 2.5 : 4.6, aim: wide ? 0.5 : 0.85, ox: wide ? 0.42 : 0.1, oy: 0 }, now);
  else {
    const p = poseAt(pos); if (!calm) idle += dt * 0.12;
    p.spin += hand.spin + idle;
    if (S.plume) { S.plume = false; V.setPlume(0, S.alt); V.setPlume(1, S.alt); }
    V.studio(p, now);
    const show = clamp((p.boom - 0.75) * 5) * clamp((at.apart[1] + 0.12 * H - pos) / (0.15 * H));
    let lastY = -1e9;
    marks.map((m, i) => i).reverse().forEach(i => {
      const m = marks[i]; m.el.style.opacity = show; if (!show) return;
      const w = m.w ??= m.el.offsetWidth, h = m.h ??= m.el.offsetHeight;
      if (wide) { const up = i % 2 === 1, [x, y] = V.project(m[0], m[1], (up ? 1.5 : -1.5) * (m[0] === 5 ? 1.9 : 1)); m.el.className = "mark " + (up ? "up" : "down"); place(m.el, clamp(x - w / 2, 10, W - w - 10), up ? Math.min(y, V.project(m[0], m[1], m[0] === 5 ? -2.85 : -1.5)[1]) - h - 36 : Math.max(y, V.project(m[0], m[1], m[0] === 5 ? 2.85 : 1.5)[1]) + 36); }
      else { const [x, y] = V.project(m[0], m[1]); const yy = Math.max(y - h / 2, lastY + 8); lastY = yy + h; m.el.className = "mark right"; place(m.el, x + 74, yy); }
    });
  }
  if (onPad) marks.forEach(m => { m.el.style.opacity = 0; });
}
requestAnimationFrame(frame);
window.__app = { S, tb, poseAt, at };
