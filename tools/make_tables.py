"""Pre-computes the chemical-equilibrium data used by the browser explorer (web/).

The browser cannot run Cantera, so this script evaluates the validated Python models on grids
and writes web/data/tables.json:
  perf   shifting-equilibrium expansion for each propellant pair, O/F and chamber pressure:
         chamber T, molar mass, c*, and (eps, Isp_vac, T) at static pressures from the chamber
         to p/pc = 2e-5, both sides of the throat (RocketCase.state, same as at_area_ratio);
  gas    equilibrium gas-generator / preburner products (combustion_gas): T, cp, k;
  pump   real-fluid isentropic enthalpy rise of the cryogenic propellants from saturated liquid
         at the tank pressure of configs/two_stage_hydrolox.json (pump_power_real).
It also writes tests/js/reference.json: exact Python results at off-grid points and for the
whole design study, which tests/js/check_port.mjs compares with the browser code.

Run:  .venv\\Scripts\\python.exe tools/make_tables.py      (about 3 minutes)
"""
import json
import os
import sys
import time
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from rocketsizing.thermochem import RP1_GG, RocketCase, combustion_gas, kerosene_gg_gas, liquid, saturated_liquid  # noqa: E402
from rocketsizing.design import run  # noqa: E402

G0 = 9.80665
CFG = "configs/two_stage_hydrolox.json"
PAIRS = {
    "LOX/LH2": ("H2(L)", "O2(L)", np.round(np.arange(3.0, 8.001, 0.2), 3)),
    "LOX/CH4": ("CH4(L)", "O2(L)", np.round(np.arange(2.0, 4.401, 0.1), 3)),
    "LOX/RP-1": ("RP-1", "O2(L)", np.round(np.arange(1.6, 3.401, 0.1), 3)),
}
PC = [2e6, 3e6, 5e6, 7e6, 10e6, 14e6, 20e6, 25e6]
PR = list(np.geomspace(0.995, 2e-5, 90))
GAS_OF = list(np.round(np.arange(0.5, 1.601, 0.1), 3))   # gas-only equilibrium fails or is unphysical below ~0.5
GAS_P = [2e6, 5e6, 10e6, 20e6, 40e6, 60e6]
PUMP_POUT = list(np.geomspace(5e5, 8e7, 40))
r6 = lambda x: float(f"{x:.7g}")


def perf_tables():
    out = {}
    for name, (fu, ox, ofs) in PAIRS.items():
        cases = []
        for of in ofs:
            row = []
            for pc in PC:
                c = RocketCase(fu, ox, float(of), pc)
                Gt = c.throat.G
                pts = []
                for r in PR:
                    st = c.state(r * pc)
                    if st.u <= 0:
                        continue
                    eps = Gt / st.G
                    pts.append([r6(r), r6(eps), r6(st.u + st.p / (st.rho * st.u)), r6(st.T)])
                row.append(dict(Tc=r6(c.chamber.T), MW=r6(c.chamber.MW), cstar=r6(c.cstar),
                                rt=r6(c.throat.p / pc), Tt=r6(c.throat.T), pts=pts))
            cases.append(row)
            print(name, of, flush=True)
        out[name] = dict(fuel=fu, ox=ox, of=[float(x) for x in ofs], pc=PC, cases=cases)
    return out


def gas_tables():
    out = {}
    for name, (fu, ox, _) in PAIRS.items():
        tab = [[{k: r6(v) for k, v in combustion_gas(fu, ox, of, p).items() if k in ("T", "cp", "k")}
                for p in GAS_P] for of in GAS_OF]
        out[name] = tab
    return dict(of=GAS_OF, p=GAS_P, pairs=out)


def pump_tables(cfg):
    cy = cfg["cycle"]
    out = {}
    for fl, pin in (("O2(L)", cy["p_tank_o"]), ("H2(L)", cy["p_tank_f"]), ("CH4(L)", cy["p_tank_f"])):
        f = liquid(fl)
        f.PQ = pin, 0.0
        h1, s1, rho = f.h, f.s, f.density
        dh = []
        for po in PUMP_POUT:
            f.SP = s1, po
            dh.append(r6(f.h - h1))
        out[fl] = dict(p_in=pin, rho=r6(rho), dh=dh)
    return dict(p_out=[r6(p) for p in PUMP_POUT], fluids=out)


def reference(cfg):
    rng = np.random.default_rng(7)
    pts = []
    for name, (fu, ox, ofs) in PAIRS.items():
        for _ in range(12):
            of = float(rng.uniform(ofs[0], ofs[-1]))
            pc = float(np.exp(rng.uniform(np.log(PC[0]), np.log(PC[-1]))))
            eps = float(np.exp(rng.uniform(np.log(3), np.log(250))))
            c = RocketCase(fu, ox, of, pc)
            r = c.at_area_ratio(eps)
            pts.append(dict(pair=name, of=of, pc=pc, eps=eps, Tc=c.chamber.T, cstar=c.cstar,
                            Isp_vac=r["Isp_vac"], pe=r["p"], Te=r["T"]))
    gas = []
    for name, (fu, ox, _) in PAIRS.items():
        for _ in range(6):
            of, p = float(rng.uniform(0.55, 1.55)), float(np.exp(rng.uniform(np.log(2.5e6), np.log(55e6))))
            g = combustion_gas(fu, ox, of, p)
            gas.append(dict(pair=name, of=of, p=p, T=g["T"], cp=g["cp"], k=g["k"]))
    rep = run(CFG, outdir=os.path.join("results", "_tmp_ref"))
    up, lo, cyc, stg, tk = rep["upper"], rep["booster"], rep["cycle"], rep["staging"], rep["tanks"]
    design = dict(
        upper=dict(cstar=up["cstar"], Isp_vac=up["Isp_vac"], Isp_SL=up["Isp_SL"], Tc=up["Tc"],
                   mdot=up["sizing"]["mdot"], Dt=up["sizing"]["Dt"], De=up["sizing"]["De"], pe=up["pe"]),
        booster=dict(cstar=lo["cstar"], Isp_vac=lo["Isp_vac"], Isp_SL=lo["Isp_SL"], Tc=lo["Tc"],
                     mdot=lo["sizing"]["mdot"], Dt=lo["sizing"]["Dt"], De=lo["sizing"]["De"], pe=lo["pe"]),
        gg=dict(T=cyc["gg_gas"]["T"], fraction=cyc["gg"]["gg_fraction"], P_pumps=cyc["gg"]["P_pumps"],
                Isp_eff=cyc["gg"]["Isp_eff"]),
        booster_gg=dict(T=rep["booster_gg"]["T_gas"], fraction=rep["booster_gg"]["gg_fraction"], P_pumps=rep["booster_gg"]["P_pumps"]),
        sc=dict(PR=cyc["sc"]["PR"], p_preburner=cyc["sc"]["p_preburner"], P_pumps=cyc["sc"]["P_pumps"]),
        densities=cyc["densities"],
        staging=dict(Isp=stg["Isp"], dv=list(stg["dv"]), m0=stg["m0"],
                     m_prop=[s["m_prop"] for s in stg["stages"]], m_struct=[s["m_struct"] for s in stg["stages"]]),
        tanks=dict(ox_L=tk["ox"]["length"], fuel_L=tk["fuel"]["length"], ox_mass=tk["ox"]["mass"],
                   fuel_mass=tk["fuel"]["mass"]))
    import shutil
    shutil.rmtree(os.path.join("results", "_tmp_ref"), ignore_errors=True)
    return dict(perf=pts, gas=gas, design=json.loads(json.dumps(design, default=float)))


if __name__ == "__main__":
    t0 = time.time()
    cfg = json.load(open(CFG))
    tables = dict(_note="Generated by tools/make_tables.py from the validated Python models (Cantera, NASA Glenn data). Do not edit.",
                  config=cfg, perf=perf_tables(), gas=gas_tables(),
                  gg_rp1=[kerosene_gg_gas(row[0]) for row in RP1_GG], pump=pump_tables(cfg), PR=[r6(x) for x in PR])
    with open("web/data/tables.json", "w") as f:
        json.dump(tables, f, separators=(",", ":"))
    with open("tests/js/reference.json", "w") as f:
        json.dump(reference(cfg), f, indent=1)
    print(f"done in {time.time() - t0:.0f} s; tables {os.path.getsize('web/data/tables.json') / 1e6:.2f} MB")
