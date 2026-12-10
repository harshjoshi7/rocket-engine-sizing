"""Command-line interface.

  python -m rocketsizing perf  --fuel H2(L) --ox O2(L) --of 6 --pc 60e5 --eps 40 [--frozen throat]
  python -m rocketsizing ofscan --fuel CH4(L) --ox O2(L) --pc 100e5 --eps 30 --of-min 2.5 --of-max 4
  python -m rocketsizing design configs/two_stage_hydrolox.json
"""
import argparse
import os
import numpy as np

from .thermochem import RocketCase, REACTANTS

G0 = 9.80665


def cmd_perf(a):
    c = RocketCase(a.fuel, a.ox, a.of, a.pc, frozen=a.frozen)
    r = c.at_area_ratio(a.eps)
    print(f"{a.fuel}/{a.ox}  O/F {a.of}  pc {a.pc/1e5:.2f} bar  Ae/At {a.eps}  "
          f"({'shifting equilibrium' if not a.frozen else 'frozen from ' + a.frozen})")
    print(f"  chamber:  T {c.chamber.T:8.1f} K   M {c.chamber.MW:7.3f} g/mol")
    print(f"  throat:   T {c.throat.T:8.1f} K   p {c.throat.p/1e5:8.3f} bar")
    print(f"  exit:     T {r['T']:8.1f} K   p {r['p']/1e5:8.4f} bar")
    print(f"  c*      {c.cstar:9.2f} m/s")
    print(f"  CF_vac  {r['CF_vac']:9.4f}     Isp_vac {r['Isp_vac']:9.2f} m/s = {r['Isp_vac']/G0:7.2f} s")
    sl = r["Isp_vac"] - 101325.0 * r["eps"] * c.cstar / c.pc
    print(f"  Isp at sea level {sl/G0:7.2f} s  (pe/pa = {r['p']/101325:.3f}; "
          f"{'risk of flow separation, pe < 0.4 pa' if r['p'] < 0.4 * 101325 else 'no separation by Summerfield criterion'})")


def cmd_ofscan(a):
    for of in np.linspace(a.of_min, a.of_max, a.n):
        r = RocketCase(a.fuel, a.ox, of, a.pc, frozen=a.frozen).at_area_ratio(a.eps)
        print(f"O/F {of:6.3f}   Isp_vac {r['Isp_vac']/G0:8.2f} s   Te {r['T']:7.1f} K")


def cmd_design(a):
    from .report import write_report
    path = write_report(a.config, a.outdir)
    print("report written to", path)


def main():
    p = argparse.ArgumentParser(prog="rocketsizing", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("perf", "ofscan"):
        s = sub.add_parser(name)
        s.add_argument("--fuel", required=True, choices=list(REACTANTS))
        s.add_argument("--ox", required=True, choices=list(REACTANTS))
        s.add_argument("--pc", type=float, required=True, help="chamber pressure [Pa]")
        s.add_argument("--eps", type=float, required=True, help="nozzle area ratio Ae/At")
        s.add_argument("--frozen", choices=["throat", "chamber"], default=None)
        if name == "perf":
            s.add_argument("--of", type=float, required=True)
        else:
            s.add_argument("--of-min", type=float, required=True)
            s.add_argument("--of-max", type=float, required=True)
            s.add_argument("--n", type=int, default=11)
    s = sub.add_parser("design")
    s.add_argument("config")
    s.add_argument("--outdir", default="results")
    a = p.parse_args()
    {"perf": cmd_perf, "ofscan": cmd_ofscan, "design": cmd_design}[a.cmd](a)


if __name__ == "__main__":
    main()
