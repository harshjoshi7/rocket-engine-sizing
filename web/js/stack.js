// Where every part of the launcher sits along its axis, to scale, from the sized design.
import { FLUID } from "./rocket.js";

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
