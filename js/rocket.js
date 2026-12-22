// Browser port of rocketsizing/: equilibrium performance comes from tables pre-computed with the
// validated Python/Cantera models (tools/make_tables.py); everything downstream (engine sizing,
// gas-generator and staged-combustion power balance, tanks, optimal staging) is a line-by-line
// port of rocketsizing/design.py and rocketsizing/sizing.py.
// tests/js/check_port.mjs compares this file with exact Python results.
export const G0 = 9.80665;

// ------------------------------------------------------------------ interpolation helpers
// 4-point cubic Lagrange interpolation on a non-uniform grid (nodes clamped at the ends)
function lagr(xs, x) {
  const n = xs.length;
  let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
  const s = Math.max(0, Math.min(n - 4, i - 1)), idx = [];
  for (let k = s; k < Math.min(n, s + 4); k++) idx.push(k);
  const w = idx.map(a => idx.reduce((p, b) => b === a ? p : p * (x - xs[b]) / (xs[a] - xs[b]), 1));
  return { idx, w };
}
// monotone cubic Hermite (Fritsch-Carlson) through (x, y), x increasing
function pchip(x, y, xq) {
  const n = x.length;
  if (xq <= x[0]) return y[0] + (y[1] - y[0]) / (x[1] - x[0]) * (xq - x[0]);
  if (xq >= x[n - 1]) return y[n - 1] + (y[n - 1] - y[n - 2]) / (x[n - 1] - x[n - 2]) * (xq - x[n - 1]);
  let i = 0; while (x[i + 1] < xq) i++;
  const h = k => x[k + 1] - x[k], d = k => (y[k + 1] - y[k]) / h(k);
  const slope = k => {
    if (k === 0) return d(0);
    if (k === n - 1) return d(n - 2);
    const a = d(k - 1), b = d(k);
    if (a * b <= 0) return 0;
    const w1 = 2 * h(k) + h(k - 1), w2 = h(k) + 2 * h(k - 1);
    return (w1 + w2) / (w1 / a + w2 / b);
  };
  const t = (xq - x[i]) / h(i), t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y[i] + (t3 - 2 * t2 + t) * h(i) * slope(i) + (-2 * t3 + 3 * t2) * y[i + 1] + (t3 - t2) * h(i) * slope(i + 1);
}
export function brentq(f, a, b, xtol = 1e-12, rtol = 4.4e-16, maxit = 200) {
  let fa = f(a), fb = f(b);
  if (fa * fb > 0) throw new Error("brentq: root not bracketed");
  let c = a, fc = fa, d = b - a, e = d;
  for (let it = 0; it < maxit; it++) {
    if (fb * fc > 0) { c = a; fc = fa; d = e = b - a; }
    if (Math.abs(fc) < Math.abs(fb)) { a = b; b = c; c = a; fa = fb; fb = fc; fc = fa; }
    const tol = 2 * rtol * Math.abs(b) + 0.5 * xtol, m = 0.5 * (c - b);
    if (Math.abs(m) <= tol || fb === 0) return b;
    if (Math.abs(e) >= tol && Math.abs(fa) > Math.abs(fb)) {
      const s = fb / fa; let p, q;
      if (a === c) { p = 2 * m * s; q = 1 - s; }
      else { const qq = fa / fc, r = fb / fc; p = s * (2 * m * qq * (qq - r) - (b - a) * (r - 1)); q = (qq - 1) * (r - 1) * (s - 1); }
      if (p > 0) q = -q; else p = -p;
      if (2 * p < Math.min(3 * m * q - Math.abs(tol * q), Math.abs(e * q))) { e = d; d = p / q; } else { d = m; e = m; }
    } else { d = m; e = m; }
    a = b; fa = fb;
    b += Math.abs(d) > tol ? d : (m > 0 ? tol : -tol);
    fb = f(b);
  }
  return b;
}

// ------------------------------------------------------------------ equilibrium tables
export class Tables {
  constructor(T) { this.T = T; this.cfg = T.config; this.pairs = Object.keys(T.perf); this._cache = new Map(); }

  // one tabulated case at grid node (pair, i_of, j_pc): pre-split branches in log(eps)
  _node(pair, i, j) {
    const key = pair + i + "," + j;
    let c = this._cache.get(key);
    if (c) return c;
    const raw = this.T.perf[pair].cases[i][j], sub = [], sup = [];
    for (const [r, eps, iv, T] of raw.pts) (r > raw.rt ? sub : sup).push([Math.log(eps), iv, T, Math.log(r)]);
    sub.reverse();                               // increasing eps towards the chamber
    const col = (a, k) => a.map(p => p[k]);
    c = { ...raw, sup: { le: col(sup, 0), iv: col(sup, 1), T: col(sup, 2), lr: col(sup, 3) },
                  sub: { le: col(sub, 0), T: col(sub, 2), lr: col(sub, 3) } };
    this._cache.set(key, c);
    return c;
  }
  _blend(pair, of, pc, fn) {
    const P = this.T.perf[pair];
    const a = lagr(P.of, of), b = lagr(P.pc.map(Math.log), Math.log(pc));
    let s = 0;
    a.idx.forEach((i, ii) => b.idx.forEach((j, jj) => { s += a.w[ii] * b.w[jj] * fn(this._node(pair, i, j)); }));
    return s;
  }
  // shifting-equilibrium performance at area ratio eps (supersonic), as RocketCase.at_area_ratio
  perf(pair, of, pc, eps) {
    const le = Math.log(eps);
    const Tc = this._blend(pair, of, pc, c => c.Tc), MW = this._blend(pair, of, pc, c => c.MW), cstar = this._blend(pair, of, pc, c => c.cstar);
    const Isp_vac = this._blend(pair, of, pc, c => pchip(c.sup.le, c.sup.iv, le));
    const pe = pc * Math.exp(this._blend(pair, of, pc, c => pchip(c.sup.le, c.sup.lr, le)));
    const Te = this._blend(pair, of, pc, c => pchip(c.sup.le, c.sup.T, le));
    return { Tc, MW, cstar, Isp_vac, CF_vac: Isp_vac / cstar, pe, Te, eps };
  }
  // gas temperature along the nozzle: branch 'sub' (convergent) or 'sup' (divergent)
  temperatureAt(pair, of, pc, eps, branch) {
    return this._blend(pair, of, pc, c => eps <= 1 ? c.Tt : pchip(c[branch].le, c[branch].T, Math.log(eps)));
  }
  throatT(pair, of, pc) { return this._blend(pair, of, pc, c => c.Tt); }
  // equilibrium gas-generator / preburner products, as thermochem.combustion_gas
  gas(pair, of, p) {
    const G = this.T.gas, a = lagr(G.of, of), b = lagr(G.p.map(Math.log), Math.log(p)), out = { T: 0, cp: 0, k: 0, of };
    a.idx.forEach((i, ii) => b.idx.forEach((j, jj) => { const g = G.pairs[pair][i][j], w = a.w[ii] * b.w[jj]; out.T += w * g.T; out.cp += w * g.cp; out.k += w * g.k; }));
    return out;
  }
  // published LOX/RP-1 gas-generator gas, linear between table rows, as thermochem.kerosene_gg_gas
  gasRP1(of) {
    const R = this.T.gg_rp1, n = R.length;
    if (!(of >= R[0].of && of <= R[n - 1].of)) throw new Error(`LOX/RP-1 gas-generator O/F must be between ${R[0].of.toFixed(2)} and ${R[n - 1].of.toFixed(2)} (table range), got ${of}`);
    const i = Math.min(n - 2, R.findLastIndex(r => r.of <= of)), a = R[i], b = R[i + 1], w = (of - a.of) / (b.of - a.of), mix = k => a[k] + w * (b[k] - a[k]);
    return { T: mix("T"), cp: mix("cp"), k: mix("k"), of };
  }
  // real-fluid isentropic enthalpy rise from saturated liquid at the tabulated tank pressure
  pumpDh(fluid, p_out) {
    const P = this.T.pump, f = P.fluids[fluid];
    return pchip(P.p_out.map(Math.log), f.dh, Math.log(p_out));
  }
  density(fluid) { return this.T.pump.fluids[fluid]?.rho; }
}

export const FLUID = { "LOX/LH2": ["H2(L)", "O2(L)"], "LOX/CH4": ["CH4(L)", "O2(L)"], "LOX/RP-1": ["RP-1", "O2(L)"] };
// RP-1 is not a Cantera fluid: density is an assumption used for the booster tanks and fuel pump
export const RP1_DENSITY = 810;

// ------------------------------------------------------------------ design.py
export function enginePoint(tb, e) {
  const pr = tb.perf(e.pair, e.of, e.pc, e.eps);
  const ec = e.eta_cstar ?? 1, ef = e.eta_CF ?? 1;
  const cstar = ec * pr.cstar, CF_vac = ef * pr.CF_vac;
  const out = { perf: pr, cstar_ideal: pr.cstar, cstar, CF_vac, Isp_vac: cstar * CF_vac / G0, Tc: pr.Tc, MWc: pr.MW, pe: pr.pe };
  if (e.F_vac) {
    const At = e.F_vac / (CF_vac * e.pc), mdot = e.pc * At / cstar;
    out.sizing = { At, Dt: Math.sqrt(4 * At / Math.PI), mdot, Ae: At * e.eps, De: Math.sqrt(4 * At * e.eps / Math.PI) };
  }
  // capture the inputs by value: the returned point must not change if the caller later edits `e`
  const eps = e.eps, pc = e.pc;
  out.ispAt = pa => (cstar * CF_vac - pa * eps * cstar / pc) / G0;   // design.isp_at_ambient
  out.Isp_SL = out.ispAt(101325);
  return out;
}

// ------------------------------------------------------------------ sizing.py: turbomachinery
const turbineWork = (T, cp, k, PR, eta) => eta * cp * T * (1 - Math.pow(PR, -(k - 1) / k));
function pumps(tb, ci, o = {}) {
  const mf = o.mdot_f ?? ci.mdot / (1 + ci.of), mo = o.mdot_o ?? ci.mdot * ci.of / (1 + ci.of);
  const pf = o.p_dis_f ?? ci.pc * (1 + ci.dp_inj_frac + ci.dp_cool_frac), po = o.p_dis_o ?? ci.pc * (1 + ci.dp_inj_frac);
  const dhf = ci.fuel === "RP-1" ? (pf - ci.p_tank_f) / ci.rho_f : tb.pumpDh(ci.fuel, pf);   // RP-1: incompressible
  const Pf = mf * dhf / ci.eta_pump, Po = mo * tb.pumpDh(ci.oxidiser, po) / ci.eta_pump;
  return { P_fuel: Pf, P_ox: Po, P_total: Pf + Po, p_dis_f: pf, p_dis_o: po, mdot_f: mf, mdot_o: mo };
}
export function gasGeneratorCycle(tb, ci, gg, PR, Isp_main) {
  let mt = 0, w = 0, pp = null;
  for (let it = 0; it < 100; it++) {
    const mf = ci.mdot / (1 + ci.of) + mt / (1 + gg.of), mo = ci.mdot * ci.of / (1 + ci.of) + mt * gg.of / (1 + gg.of);
    pp = pumps(tb, ci, { mdot_f: mf, mdot_o: mo });
    w = turbineWork(gg.T, gg.cp, gg.k, PR, ci.eta_turb);
    const nw = pp.P_total / w;
    if (Math.abs(nw - mt) < 1e-12 * ci.mdot) { mt = nw; break; }
    mt = nw;
  }
  const Isp_eff = Isp_main * G0 * ci.mdot / (G0 * (ci.mdot + mt));
  return { mdot_turbine: mt, gg_fraction: mt / (ci.mdot + mt), w_turbine: w, P_pumps: pp.P_total, P_turbine: mt * w, Isp_eff, pumps: pp };
}
export function stagedCombustionCycle(tb, ci, pb) {
  const mdot_f = ci.mdot / (1 + ci.of), mpb = mdot_f * (1 + pb.of), pto = ci.pc * (1 + ci.dp_inj_frac);
  const bal = PR => {
    const ppb = pto * PR, pf = ppb * (1 + ci.dp_inj_frac) + ci.pc * ci.dp_cool_frac, po = ppb * (1 + ci.dp_inj_frac);
    const pp = pumps(tb, ci, { p_dis_f: pf, p_dis_o: po }), w = turbineWork(pb.T, pb.cp, pb.k, PR, ci.eta_turb);
    return { r: mpb * w - pp.P_total, pp, w, ppb };
  };
  const PR = brentq(r => bal(r).r, 1.0001, 20);
  const b = bal(PR);
  return { PR, p_preburner: b.ppb, mdot_turbine: mpb, w_turbine: b.w, P_turbine: mpb * b.w, P_pumps: b.pp.P_total, pumps: b.pp };
}

// ------------------------------------------------------------------ tanks and staging
export function tank(volume, p, sigma, rhoW, radius, ullage = 0.03, tmin = 1e-3) {
  const V = volume * (1 + ullage), r = radius, Vh = 4 / 3 * Math.PI * r ** 3;
  if (V < Vh) {                                   // heads alone exceed the volume: sphere (as tank(shape='sphere'))
    const rs = Math.cbrt(3 * V / (4 * Math.PI)), t = Math.max(p * rs / (2 * sigma), tmin);
    return { V, r: rs, L_cyl: 0, t_head: t, t_cyl: t, mass: 4 * Math.PI * rs * rs * t * rhoW, length: 2 * rs, sphere: true };
  }
  const L = (V - Vh) / (Math.PI * r * r), tc = Math.max(p * r / sigma, tmin), th = Math.max(p * r / (2 * sigma), tmin);
  return { V, r, L_cyl: L, t_head: th, t_cyl: tc, mass: (2 * Math.PI * r * L * tc + 4 * Math.PI * r * r * th) * rhoW, length: L + 2 * r };
}
export function stageMasses(payload, dv, Isp, eps) {
  let above = payload; const out = [];
  for (let i = dv.length - 1; i >= 0; i--) {
    const R = Math.exp(dv[i] / (Isp[i] * G0)), den = 1 - eps[i] * R;
    if (den <= 0) throw new Error("delta-v not achievable with this structural coefficient");
    const ms = above * (R - 1) / den;
    out.unshift({ dv: dv[i], Isp: Isp[i], eps: eps[i], mass_ratio: R, m_prop: ms * (1 - eps[i]), m_struct: ms * eps[i], m_stage: ms, m_above: above });
    above += ms;
  }
  return { stages: out, m0: above };
}
export function optimalStaging(payload, dvTotal, Isp, eps) {
  const c = Isp.map(i => i * G0);
  if (!c.every(ci => Number.isFinite(ci) && ci > 0))
    throw new Error(`every stage needs a positive effective Isp (got ${Isp.map(i => i.toFixed(1)).join(", ")} s)`);
  if (!eps.every(e => Number.isFinite(e) && e > 0 && e < 1)) throw new Error("structural coefficients must lie strictly between 0 and 1");
  if (!(Number.isFinite(dvTotal) && dvTotal > 0)) throw new Error("total delta-v must be a positive number");
  const n = eta => c.map((ci, k) => (eta * ci - 1) / (eta * ci * eps[k]));
  const resid = eta => n(eta).reduce((s, nk, k) => s + c[k] * Math.log(nk), 0) - dvTotal;
  const lo = 1 / Math.min(...c.map((ci, k) => ci * (1 - eps[k]))) * (1 + 1e-12);
  if (!(resid(1e3) > 0)) {                       // eta -> infinity gives n_k -> 1/eps_k
    const dvMax = c.reduce((s, ci, k) => s + ci * Math.log(1 / eps[k]), 0);
    throw new Error(`delta-v not achievable with these stages: ${dvTotal.toFixed(0)} m/s requested, at most ${dvMax.toFixed(0)} m/s possible with these Isp and structural coefficients`);
  }
  if (!(resid(lo) < 0)) throw new Error(`delta-v of ${dvTotal.toFixed(0)} m/s is too small for an optimal split over ${c.length} stages with these Isp values`);
  const eta = brentq(resid, lo, 1e3, 1e-16, 1e-15);
  const nn = n(eta), dv = c.map((ci, k) => ci * Math.log(nn[k]));
  return { eta, n: nn, dv, ...stageMasses(payload, dv, Isp, eps) };
}

// ------------------------------------------------------------------ full study (design.run)
// design.check_booster_sea_level: stage 1 must give positive thrust at lift-off in the 1-D model
export function checkBoosterSeaLevel(lo) {
  if (!(lo.Isp_SL > 0))
    throw new Error(`stage-1 engine: the 1-D model gives a sea-level Isp of ${lo.Isp_SL.toFixed(0)} s because its exit pressure (${(lo.pe / 1e3).toFixed(1)} kPa) is far below sea-level ambient (101.3 kPa); lower the stage-1 area ratio or raise its chamber pressure`);
}
// d: { upper:{pair,of,pc,eps,F_vac,eta_cstar,eta_CF}, booster:{...}, cycle:{...}, staging:{...}, tanks:{...} }
export function design(tb, d) {
  const e2 = d.upper, cy = d.cycle, [fu2, ox2] = FLUID[e2.pair];
  const up = enginePoint(tb, e2), lo = enginePoint(tb, d.booster);
  const dens = { fuel: tb.density(fu2), oxidiser: tb.density(ox2) };
  const ci = { pc: e2.pc, mdot: up.sizing.mdot, of: e2.of, rho_f: dens.fuel, rho_o: dens.oxidiser, p_tank_f: cy.p_tank_f, p_tank_o: cy.p_tank_o,
    dp_inj_frac: cy.dp_inj_frac, dp_cool_frac: cy.dp_cool_frac, eta_pump: cy.eta_pump, eta_turb: cy.eta_turb, fuel: fu2, oxidiser: ox2 };
  const ggGas = tb.gas(e2.pair, cy.gg_of, e2.pc * (1 + cy.dp_inj_frac));
  const gg = gasGeneratorCycle(tb, ci, ggGas, cy.gg_turbine_PR, up.Isp_vac);
  let sc = null, pbGas = null, scError = null;
  try {
    sc = stagedCombustionCycle(tb, ci, tb.gas(e2.pair, cy.pb_of, 2 * e2.pc));
    pbGas = tb.gas(e2.pair, cy.pb_of, sc.p_preburner);            // re-evaluate at the solved pressure
    sc = stagedCombustionCycle(tb, ci, pbGas);
  } catch (err) { scError = "no power balance for turbine pressure ratio 1-20"; }
  const st = d.staging;
  checkBoosterSeaLevel(lo);
  const [fu1, ox1] = FLUID[d.booster.pair], rho1f = fu1 === "RP-1" ? RP1_DENSITY : tb.density(fu1);
  let gg1 = null;                                                               // design.booster_gas_generator
  if (st.booster_cycle === "gg") {
    const e = d.booster, gas = fu1 === "RP-1" ? tb.gasRP1(cy.rp1_gg_of) : tb.gas(e.pair, cy.gg_of, e.pc * (1 + cy.dp_inj_frac));
    gg1 = { ...gasGeneratorCycle(tb, { ...ci, pc: e.pc, mdot: lo.sizing.mdot, of: e.of, rho_f: rho1f, rho_o: tb.density(ox1), fuel: fu1, oxidiser: ox1 },
      gas, cy.gg_turbine_PR, lo.Isp_vac), T_gas: gas.T };
  }
  lo.mdotTotal = lo.sizing.mdot + (gg1 ? gg1.mdot_turbine : 0);                 // kg/s per engine, chamber + turbine flow
  const Isp1 = 0.5 * (lo.Isp_SL + lo.Isp_vac) * lo.sizing.mdot / lo.mdotTotal;
  const Isp2 = st.upper_cycle === "gg" ? gg.Isp_eff : up.Isp_vac;
  up.mdotTotal = up.sizing.mdot + (st.upper_cycle === "gg" ? gg.mdot_turbine : 0);
  const opt = optimalStaging(st.payload, st.dv_total, [Isp1, Isp2], st.eps_struct);
  const tk = d.tanks, tanksFor = (stage, e, rhoF, rhoO) => {
    const mp = stage.m_prop, m_ox = mp * e.of / (1 + e.of), m_f = mp / (1 + e.of);
    return { m_ox, m_f,
      ox: tank(m_ox / rhoO, cy.p_tank_o * tk.pressure_factor, tk.sigma_allow, tk.rho_wall, tk.radius, tk.ullage),
      fuel: tank(m_f / rhoF, cy.p_tank_f * tk.pressure_factor, tk.sigma_allow, tk.rho_wall, tk.radius, tk.ullage) };
  };
  // the fuel-rich turbine flow comes from the same tanks, so stages are loaded at the engine mixture ratio
  const loaded = (cyc, e) => ({ of: cyc ? cyc.pumps.mdot_o / cyc.pumps.mdot_f : e.of });
  const t2 = tanksFor(opt.stages[1], loaded(st.upper_cycle === "gg" ? gg : null, e2), dens.fuel, dens.oxidiser);
  const t1 = tanksFor(opt.stages[0], loaded(gg1, d.booster), rho1f, tb.density(ox1));       // browser addition (see README)
  return { up, lo, boosterGG: gg1, cycle: { gg, ggGas, sc, pbGas, scError, densities: dens }, staging: { Isp: [Isp1, Isp2], ...opt }, tanks: t2, boosterTanks: t1 };
}

// ------------------------------------------------------------------ atmosphere (US 1976, 0-86 km)
export function pressureAt(h) {
  const L = [[0, 288.15, -0.0065, 101325], [11000, 216.65, 0, 22632.06], [20000, 216.65, 0.001, 5474.889], [32000, 228.65, 0.0028, 868.0187],
    [47000, 270.65, 0, 110.9063], [51000, 270.65, -0.0028, 66.93887], [71000, 214.65, -0.002, 3.956420]];
  if (h >= 86000) return 0.3734 * Math.exp(-(h - 86000) / 6500);
  let k = L.length - 1; while (h < L[k][0]) k--;
  const [hb, Tb, a, pb] = L[k], g = G0 * 0.0289644 / 8.3144598;
  return a === 0 ? pb * Math.exp(-g * (h - hb) / Tb) : pb * Math.pow(Tb / (Tb + a * (h - hb)), g / a);
}
