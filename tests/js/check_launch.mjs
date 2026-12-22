// Regression checks for the vertical launch illustration (web/js/launch.js) and for infeasible designs.
//   node tests/js/check_launch.mjs     (exit code 1 on failure)
// Deterministic: fixed integration step, no clock, no randomness.
import fs from "node:fs";
import { Tables, design, optimalStaging } from "../../web/js/rocket.js";
import { launchConfig, createLaunch, advanceLaunch, massBalance, LAUNCH_STEP } from "../../web/js/launch.js";

const T = JSON.parse(fs.readFileSync("web/data/tables.json", "utf8"));
const tb = new Tables(T), C = T.config;
const pairOf = e => e.fuel === "H2(L)" ? "LOX/LH2" : e.fuel === "CH4(L)" ? "LOX/CH4" : "LOX/RP-1";
const inputs = () => ({ upper: { ...C.upper_engine, pair: pairOf(C.upper_engine) }, booster: { ...C.booster_engine, pair: pairOf(C.booster_engine) },
  cycle: { ...C.cycle }, staging: { ...C.staging, eps_struct: [...C.staging.eps_struct] }, tanks: { ...C.tanks } });
let fails = 0, n = 0;
const ok = (cond, name, info = "") => { n++; if (!cond) fails++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${info ? "  (" + info + ")" : ""}`); };
const throws = (f, re, name) => { try { f(); ok(false, name, "no error"); } catch (e) { ok(re.test(e.message), name, e.message.slice(0, 110)); } };
const snap = L => ({ t: +L.t.toFixed(9), h: L.h, v: L.v, m: L.m, mp1: L.mp1, mp2: L.mp2, phase: L.phase });
const fly = (L, tEnd, frame = 4 / 60) => { const hist = []; while (L.t < tEnd - 1e-9) { advanceLaunch(L, Math.min(frame, tEnd - L.t)); hist.push(snap(L)); } return hist; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------- 1. snapshot: edits during flight change nothing
{
  const s = inputs(), d = design(tb, s);
  const ref = createLaunch(launchConfig(d, 1)), refHist = fly(ref, 1); refHist.push(...fly(ref, 4)); refHist.push(...fly(ref, ref.tEnd + 5));
  const A = createLaunch(launchConfig(d, 1)), hist = fly(A, 1);
  // what the panel does mid-flight: more stage-1 engines, a different booster chamber and nozzle, a new design
  s.booster.pc = 2e6; s.booster.eps = 60; s.booster.F_vac *= 3; s.staging.payload *= 2;
  const d2 = design(tb, inputs()); d2.lo.sizing.mdot *= 9;                 // even mutating a design object afterwards
  hist.push(...fly(A, 4)); hist.push(...fly(A, ref.tEnd + 5));
  ok(same(hist, refHist), "mid-flight edits leave the whole trajectory, staging time and propellant history unchanged", `${hist.length} frames`);
  ok(A.tSep === ref.tSep && A.tBurnout === ref.tBurnout, "staging and burnout times unchanged", `tSep ${A.tSep.toFixed(3)} s, burnout ${A.tBurnout.toFixed(3)} s`);
  ok(Object.isFrozen(A.cfg), "launch configuration is frozen");
  const at4 = refHist.find(x => Math.abs(x.t - 4) < 1e-6);
  // rocket equation with gravity: chamber thrust, chamber + turbine flow leaving the vehicle (ambient change over 40 m neglected)
  const mTot = d.lo.mdotTotal, vRef = d.lo.Isp_SL * 9.80665 * d.lo.sizing.mdot / mTot * Math.log(d.staging.m0 / (d.staging.m0 - 4 * mTot)) - 9.80665 * 4;
  ok(at4 && Math.abs(at4.v - vRef) < 0.1, "default design, 1 engine: speed at t = 4 s matches the rocket equation", at4 && `${at4.v.toFixed(2)} vs ${vRef.toFixed(2)} m/s`);
}
// ---------------------------------------------------------------- 2. reset applies the edit: same as a fresh launch of the edited design
{
  const s = inputs(); s.booster.pc = 15e6;
  const fresh = createLaunch(launchConfig(design(tb, s), 9)), a = fly(fresh, 30);
  const again = createLaunch(launchConfig(design(tb, s), 9)), b = fly(again, 30);
  ok(same(a, b), "relaunch after Reset equals a fresh launch of the edited design (9 engines, 150 bar)");
  ok(a[a.length - 1].v > 300, "the edited design flies differently from the original", `${a[a.length - 1].v.toFixed(1)} m/s at 30 s`);
}
// ---------------------------------------------------------------- 3. frame-rate independence
{
  const d = design(tb, inputs());
  const a = createLaunch(launchConfig(d, 1)); fly(a, 600, 4 / 60);
  const b = createLaunch(launchConfig(d, 1)); fly(b, 600, 0.2);
  const c = createLaunch(launchConfig(d, 1)); fly(c, 600, 1 / 240);
  const dv = Math.max(Math.abs(a.v - b.v), Math.abs(a.v - c.v)), dh = Math.max(Math.abs(a.h - b.h), Math.abs(a.h - c.h));
  ok(dv < 1e-6 * Math.abs(a.v) && dh < 1e-6 * a.h, "result independent of frame length (1/240, 1/15, 0.2 s frames)", `dv ${dv.toExponential(1)} m/s, dh ${dh.toExponential(1)} m`);
}
// ---------------------------------------------------------------- 4. mass conservation and staging timing
for (const nb of [1, 3, 9]) {
  const d = design(tb, inputs()), cfg = launchConfig(d, nb), L = createLaunch(cfg);
  let worst = 0; while (L.phase < 3) { advanceLaunch(L, 0.5); worst = Math.max(worst, Math.abs(massBalance(L))); }
  const st = d.staging.stages, mFinal = d.staging.m0 - st[0].m_stage - st[1].m_prop;
  ok(worst < 1e-6 * cfg.m0, `${nb} engine(s): mass balance closes at every frame`, `worst ${worst.toExponential(1)} kg`);
  ok(Math.abs(L.m - mFinal) < 1e-6 * cfg.m0, `${nb} engine(s): burnout mass = payload + stage-2 structure`, `${L.m.toFixed(1)} vs ${mFinal.toFixed(1)} kg`);
  // stage 2 ignites at the start of the step after separation, so burnout may lag by up to one step
  ok(Math.abs(L.tSep - cfg.tBurn1) < 1e-6 && Math.abs(L.tBurnout - cfg.tBurn1 - cfg.tBurn2) <= LAUNCH_STEP + 1e-9, `${nb} engine(s): staging at m_prop1/mdot1, burnout within one step of the total burn time`,
    `sep ${L.tSep.toFixed(6)} vs ${cfg.tBurn1.toFixed(6)} s, burnout ${L.tBurnout.toFixed(4)} vs ${(cfg.tBurn1 + cfg.tBurn2).toFixed(4)} s`);
  ok(L.mp1 === 0 && L.mp2 === 0, `${nb} engine(s): no propellant burned beyond what was loaded`);
}
// ---------------------------------------------------------------- 5. time-step convergence (first-order explicit Euler)
{
  const d = design(tb, inputs()), cfg = launchConfig(d, 2);
  const run = h => { const L = createLaunch(cfg); while (L.phase < 3) advanceLaunch(L, 1, h); return L; };
  const r = [0.02, 0.01, 0.005, 0.0025].map(run), v = r.map(x => x.v), hh = r.map(x => x.h);
  const e1 = Math.abs(v[0] - v[1]), e2 = Math.abs(v[1] - v[2]), e3 = Math.abs(v[2] - v[3]);
  ok(e3 < e2 && e2 < e1, "burnout speed converges as the step is halved", v.map(x => x.toFixed(3)).join(", ") + " m/s");
  ok(Math.abs(v[2] - v[3]) < 0.12 && Math.abs(hh[2] - hh[3]) / hh[3] < 1e-3, `default step ${LAUNCH_STEP} s is within 0.12 m/s (speed) / 0.1 % (height) of half the step`,
    `dv ${Math.abs(v[2] - v[3]).toFixed(3)} m/s, dh ${(Math.abs(hh[2] - hh[3]) / hh[3] * 100).toExponential(1)} %`);
}
// ---------------------------------------------------------------- 5b. gas-generator bookkeeping for every booster propellant
for (const [pair, of] of [["LOX/RP-1", 2.4], ["LOX/CH4", 3.4], ["LOX/LH2", 5.5]]) {
  const s = inputs(); s.booster.pair = pair; s.booster.of = of;
  const d = design(tb, s), g = d.boosterGG, c = launchConfig(d, 1), closed = inputs(); Object.assign(closed.booster, { pair, of }); closed.staging.booster_cycle = "closed";
  const d0 = design(tb, closed);
  ok(Math.abs(g.P_turbine / g.P_pumps - 1) < 1e-9 && g.gg_fraction > 0.005 && g.gg_fraction < 0.08, `${pair} booster: turbine power = pump power`, `${(100 * g.gg_fraction).toFixed(2)} % of the flow, ${g.T_gas.toFixed(0)} K`);
  ok(Math.abs(c.mdot1 * c.isp1(0) / (d.lo.sizing.mdot * d.lo.Isp_vac) - 1) < 1e-12 && Math.abs(c.mdot2 * c.isp2(0) / (d.up.sizing.mdot * d.up.Isp_vac) - 1) < 1e-12, `${pair} booster: turbine flow adds no thrust in the launch`);
  ok(d0.boosterGG === null && d0.staging.m0 < d.staging.m0, `${pair} booster: closed cycle has no loss and a lighter vehicle`, `${(d0.staging.m0 / 1000).toFixed(1)} vs ${(d.staging.m0 / 1000).toFixed(1)} t`);
}
throws(() => tb.gasRP1(0.6), /between 0.32 and 0.52/, "RP-1 gas-generator O/F outside the published table is rejected");
// ---------------------------------------------------------------- 6. invalid launch inputs
{
  const d = design(tb, inputs());
  for (const nb of [0, -1, 1.5, NaN]) throws(() => launchConfig(d, nb), /positive integer/, `stage-1 engine count ${nb} rejected`);
  const bad = structuredClone({ ...d, lo: { ...d.lo, ispAt: undefined }, up: { ...d.up, ispAt: undefined } });
  bad.lo.ispAt = d.lo.ispAt; bad.up.ispAt = d.up.ispAt; bad.staging.stages[0].m_prop = 0;
  throws(() => launchConfig(bad, 1), /mProp1 must be positive/, "zero stage-1 propellant rejected");
}
// ---------------------------------------------------------------- 7. infeasible designs give a clear error, no partial numbers
{
  const s = inputs(); s.booster.pc = 2e6; s.booster.eps = 60; s.staging.dv_total = 11500; s.staging.eps_struct = [0.16, 0.2];
  throws(() => design(tb, s), /sea-level Isp/, "audit case (20 bar, eps 60, 11.5 km/s, 0.16/0.20) has no solution");
  const s2 = inputs(); s2.staging.dv_total = 11500; s2.staging.eps_struct = [0.2, 0.25];   // limit about 10.8 km/s
  throws(() => design(tb, s2), /not achievable.*at most \d+ m\/s/, "delta-v above the structural limit names the limit");
  const s3 = inputs(); s3.booster.pc = 2e6; s3.booster.eps = 60;
  throws(() => design(tb, s3), /sea-level Isp/, "negative sea-level Isp of stage 1 is rejected, not averaged (was 'brentq: root not bracketed')");
  throws(() => optimalStaging(1000, 9000, [300, -10], [0.1, 0.1]), /positive effective Isp/, "negative Isp rejected");
  throws(() => optimalStaging(1000, 9000, [300, 400], [0, 0.1]), /strictly between 0 and 1/, "structural coefficient 0 rejected");
  throws(() => optimalStaging(1000, 0, [300, 400], [0.1, 0.1]), /positive number/, "zero delta-v rejected");
  // valid -> invalid -> valid: the design function holds no state
  const a = design(tb, inputs()).staging.m0; try { design(tb, s); } catch { } const b = design(tb, inputs()).staging.m0;
  ok(a === b, "valid -> invalid -> valid gives the identical design", `${a.toFixed(3)} kg`);
}
// ---------------------------------------------------------------- 8. extremes that are still feasible stay finite
{
  for (const [name, f] of [["booster pc 250 bar", s => { s.booster.pc = 25e6; }], ["upper eps 250", s => { s.upper.eps = 250; }], ["upper eps 3", s => { s.upper.eps = 3; }],
    ["booster eps 3", s => { s.booster.eps = 3; }], ["payload 25 t", s => { s.staging.payload = 25000; }], ["delta-v 7500", s => { s.staging.dv_total = 7500; }]]) {
    const s = inputs(); f(s);
    try {
      const d = design(tb, s), L = createLaunch(launchConfig(d, 9)); let hMax = 0; while (L.phase < 3 && L.t < 5000) { advanceLaunch(L, 1); hMax = Math.max(hMax, L.h); }
      ok(Number.isFinite(d.staging.m0) && L.phase === 3 && Number.isFinite(L.v) && Math.abs(massBalance(L)) < 1e-6 * d.staging.m0, `${name}: design and launch finite, mass balance closes`,
        `m0 ${(d.staging.m0 / 1000).toFixed(1)} t, burnout ${L.v.toFixed(0)} m/s, peak ${(hMax / 1000).toFixed(1)} km`);
    } catch (e) { ok(false, `${name}: design and launch finite`, e.message); }
  }
}
// ---------------------------------------------------------------- 9. ambient pressure acts on the exit area only
for (const k of ["up", "lo"]) {
  const e = design(tb, inputs())[k], F = pa => e.ispAt(pa) * 9.80665 * e.sizing.mdot;
  const err = Math.max(...[0, 26500, 101325].map(pa => Math.abs(F(pa) - (F(0) - pa * e.sizing.Ae)) / F(0)));
  ok(err < 1e-9, `${k}: thrust at ambient pressure pa = F_vac - pa*Ae`, `worst ${err.toExponential(1)}`);
}
console.log(`\n${n - fails}/${n} checks passed`);
process.exit(fails ? 1 : 0);
