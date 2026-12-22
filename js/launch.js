// Vertical launch illustration (not a trajectory model): 1-D vertical rise with thrust from the
// sized engines at the local ambient pressure, constant mass flow, gravity 9.80665 m/s^2, no drag,
// no pitch-over. Shows burn times and staging.
//
// launchConfig() freezes everything the flight uses at the moment of launch, so edits made in the
// panel during a flight cannot change it; they are applied by a new launch after Reset.
// advanceLaunch() integrates with a fixed step, so the result does not depend on the frame rate.
import { pressureAt, G0 } from "./rocket.js";

export const LAUNCH_STEP = 0.005;   // s, fixed integration step
const GRAV = 9.80665;               // m/s^2, constant gravity (assumption)

export function launchConfig(d, nBooster) {
  if (!Number.isInteger(nBooster) || nBooster < 1) throw new Error(`stage-1 engine count must be a positive integer (got ${nBooster})`);
  const st = d.staging.stages;
  // gas-generator flow gives no thrust but empties the tanks: propellant leaves at the total rate
  const engineIsp = e => { const isp = e.ispAt, useful = e.sizing.mdot / e.mdotTotal; return pa => useful * isp(pa); };
  const cfg = {
    nBooster,
    mdot1: nBooster * d.lo.mdotTotal, mdot2: d.up.mdotTotal,               // kg/s, chamber + turbine flow
    isp1: engineIsp(d.lo), isp2: engineIsp(d.up),                       // s, functions of ambient pressure (Pa)
    m0: d.staging.m0, mProp1: st[0].m_prop, mProp2: st[1].m_prop, mStruct1: st[0].m_struct,   // kg
  };
  for (const k of ["mdot1", "mdot2", "m0", "mProp1", "mProp2", "mStruct1"])
    if (!(Number.isFinite(cfg[k]) && cfg[k] > 0)) throw new Error(`launch configuration: ${k} must be positive and finite (got ${cfg[k]})`);
  cfg.tBurn1 = cfg.mProp1 / cfg.mdot1; cfg.tBurn2 = cfg.mProp2 / cfg.mdot2;
  return Object.freeze(cfg);
}

export function createLaunch(cfg) {
  return { cfg, t: 0, h: 0, v: 0, a: 0, F: 0, m: cfg.m0, phase: 1, mp1: cfg.mProp1, mp2: cfg.mProp2,
    sepAt: null, tSep: undefined, tBurnout: undefined, acc: 0, trace: [[0, 0]], events: [{ t: 0, type: "liftoff" }],
    tEnd: cfg.tBurn1 + cfg.tBurn2 };
}

// one fixed step of length dt; a stage that runs dry inside the step burns only what is left
function step(L, dt) {
  const c = L.cfg, pa = pressureAt(Math.max(0, L.h));
  let F = 0;
  if (L.phase === 1 || L.phase === 2) {
    const one = L.phase === 1, md = one ? c.mdot1 : c.mdot2, left = one ? L.mp1 : L.mp2;
    const burn = Math.min(dt, left / md);                 // s of this step with the stage burning
    F = md * G0 * Math.max(0, (one ? c.isp1 : c.isp2)(pa)) * burn / dt;   // step-averaged thrust
    const dm = md * burn;
    if (one) L.mp1 = burn < dt ? 0 : L.mp1 - dm; else L.mp2 = burn < dt ? 0 : L.mp2 - dm;
    L.m -= burn < dt ? left : dm;
    if (burn < dt || (one ? L.mp1 : L.mp2) <= 0) {
      const tEvent = L.t + burn;
      if (one) { L.phase = 2; L.tSep = tEvent; L.sepAt = L.h; L.events.push({ t: tEvent, type: "staging", h: L.h }); }
      else { L.phase = 3; L.tBurnout = tEvent; L.events.push({ t: tEvent, type: "burnout", v: L.v }); }
    }
  }
  const a = F / L.m - GRAV;                               // mass before the spent stage is dropped
  if (L.phase === 2 && L.tSep !== undefined && !L.dropped) { L.m -= c.mStruct1; L.dropped = true; }
  if (L.h <= 0 && a < 0 && L.v <= 0) L.v = 0;            // still held on the pad
  else { L.v += a * dt; L.h = Math.max(0, L.h + L.v * dt); }
  L.t += dt; L.a = a; L.F = F;
  if (L.t - L.trace[L.trace.length - 1][0] > 0.5) L.trace.push([L.t, L.h]);
}

// advance by dt seconds of simulated time in fixed steps; the remainder carries to the next call
export function advanceLaunch(L, dt, stepSize = LAUNCH_STEP) {
  if (!(dt >= 0)) return L;
  L.acc += dt;
  while (L.acc >= stepSize - 1e-12) { step(L, stepSize); L.acc -= stepSize; }
  return L;
}

// mass bookkeeping: lift-off mass minus burned propellant and dropped structure
export function massBalance(L) {
  const c = L.cfg, burned = (c.mProp1 - L.mp1) + (c.mProp2 - L.mp2);
  return c.m0 - burned - (L.dropped ? c.mStruct1 : 0) - L.m;
}
