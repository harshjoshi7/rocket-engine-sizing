"""End-to-end design study driven by a JSON file: propellant performance, thrust-chamber
sizing, turbopump cycle comparison, tank sizing and two-stage mass budget."""
import json
import os
import numpy as np

from .thermochem import RocketCase, combustion_gas, kerosene_gg_gas, saturated_liquid, _FLUIDS
from .sizing import (size_chamber, CycleInputs, gas_generator_cycle, staged_combustion_cycle, tank,
                     optimal_staging, G0)


RP1_DENSITY = 810.0      # kg/m^3, assumed (RP-1 is not a Cantera fluid)


def booster_gas_generator(e, lo, cy):
    """Gas-generator cycle of one stage-1 engine, with the turbopump assumptions of the upper stage."""
    dens = [saturated_liquid(e[k], cy[p])["rho"] if e[k] in _FLUIDS else RP1_DENSITY
            for k, p in (("fuel", "p_tank_f"), ("oxidiser", "p_tank_o"))]
    ci = CycleInputs(pc=e["pc"], mdot=lo["sizing"]["mdot"], of=e["of"], rho_f=dens[0], rho_o=dens[1],
                     p_tank_f=cy["p_tank_f"], p_tank_o=cy["p_tank_o"], dp_inj_frac=cy["dp_inj_frac"],
                     dp_cool_frac=cy["dp_cool_frac"], eta_pump=cy["eta_pump"], eta_turb=cy["eta_turb"],
                     fuel=e["fuel"], oxidiser=e["oxidiser"])
    gas = kerosene_gg_gas(cy["rp1_gg_of"]) if e["fuel"] == "RP-1" else \
        combustion_gas(e["fuel"], e["oxidiser"], cy["gg_of"], e["pc"] * (1 + cy["dp_inj_frac"]))
    return dict(gas_generator_cycle(ci, gas, cy["gg_turbine_PR"], lo["Isp_vac"]), T_gas=gas["T"], of_gas=gas["of"])


def isp_at_ambient(isp_vac, cstar, eps, pc, pa):
    """Isp with ambient pressure pa: Isp_vac - pa Ae/mdot = Isp_vac - pa eps c*/pc  [m/s].
    Uses the delivered Isp_vac and c*; eta_CF does not scale the ambient term (pa acts on Ae)."""
    return isp_vac - pa * eps * cstar / pc


def engine_point(e):
    case = RocketCase(e["fuel"], e["oxidiser"], e["of"], e["pc"], frozen=e.get("frozen"))
    perf = case.at_area_ratio(e["eps"])
    eta_c, eta_f = e.get("eta_cstar", 1.0), e.get("eta_CF", 1.0)
    cstar_d = eta_c * case.cstar
    CFv_d = eta_f * perf["CF_vac"]
    out = dict(case=case, perf=perf, cstar_ideal=case.cstar, cstar=cstar_d, CF_vac=CFv_d,
               Isp_vac=cstar_d * CFv_d / G0, Tc=case.chamber.T, MWc=case.chamber.MW, pe=perf["p"])
    if "F_vac" in e:
        sz = size_chamber(e["F_vac"], e["pc"], cstar_d, CFv_d)
        sz["Ae"] = sz["At"] * e["eps"]
        sz["De"] = np.sqrt(4 * sz["Ae"] / np.pi)
        out.update(sizing=sz)
    pa = 101325.0
    out["Isp_SL"] = isp_at_ambient(cstar_d * CFv_d, cstar_d, e["eps"], e["pc"], pa) / G0
    out["pe_over_pa"] = perf["p"] / pa
    return out


def check_booster_sea_level(lo):
    """The stage-1 engine must give positive thrust at lift-off. With a very low exit pressure
    the 1-D relation Isp = Isp_vac - pa*Ae/mdot goes negative; a real nozzle would separate,
    which this model does not represent, so such a design is rejected rather than averaged."""
    if not lo["Isp_SL"] > 0:
        raise ValueError(
            f"stage-1 engine: the 1-D model gives a sea-level Isp of {lo['Isp_SL']:.0f} s because its exit "
            f"pressure ({lo['pe'] / 1e3:.1f} kPa) is far below sea-level ambient (101.3 kPa); "
            "lower the stage-1 area ratio or raise its chamber pressure")


def run(cfg_path, outdir="results"):
    cfg = json.load(open(cfg_path))
    name = os.path.splitext(os.path.basename(cfg_path))[0]
    os.makedirs(outdir, exist_ok=True)
    rep = dict(name=name, cfg=cfg)

    # 1. O/F and area-ratio scans for the upper-stage engine (shifting and frozen)
    e2 = cfg["upper_engine"]
    ofs = np.linspace(*e2["of_scan"], 25)
    scan = {}
    for mode in (None, "throat"):
        scan[mode or "shifting"] = [RocketCase(e2["fuel"], e2["oxidiser"], of, e2["pc"], mode)
                                    .at_area_ratio(e2["eps"])["Isp_vac"] / G0 for of in ofs]
    rep["of_scan"] = dict(of=list(ofs), **scan)
    epss = [2, 5, 10, 20, 40, 60, 80, 120, 160, 200]
    c2 = RocketCase(e2["fuel"], e2["oxidiser"], e2["of"], e2["pc"])
    rep["eps_scan"] = dict(eps=epss, Isp_vac=[c2.at_area_ratio(x)["Isp_vac"] / G0 for x in epss])

    # 2. engine design points
    up = engine_point(e2)
    lo = engine_point(cfg["booster_engine"])
    rep["upper"], rep["booster"] = up, lo

    # 3. turbopump cycles for the upper-stage engine
    cy = cfg["cycle"]
    dens = {}
    for k in ("fuel", "oxidiser"):
        nm = e2[k]
        dens[k] = saturated_liquid(nm, cy["p_tank_" + ("f" if k == "fuel" else "o")])["rho"] \
            if nm in _FLUIDS else cy["rho_" + k]
    mdot = up["sizing"]["mdot"]
    ci = CycleInputs(pc=e2["pc"], mdot=mdot, of=e2["of"], rho_f=dens["fuel"], rho_o=dens["oxidiser"],
                     p_tank_f=cy["p_tank_f"], p_tank_o=cy["p_tank_o"], dp_inj_frac=cy["dp_inj_frac"],
                     dp_cool_frac=cy["dp_cool_frac"], eta_pump=cy["eta_pump"], eta_turb=cy["eta_turb"],
                     fuel=e2["fuel"], oxidiser=e2["oxidiser"])
    gg = combustion_gas(e2["fuel"], e2["oxidiser"], cy["gg_of"], e2["pc"] * (1 + cy["dp_inj_frac"]))
    ggr = gas_generator_cycle(ci, gg, cy["gg_turbine_PR"], up["Isp_vac"])
    pb = combustion_gas(e2["fuel"], e2["oxidiser"], cy["pb_of"], 2.0 * e2["pc"])
    scr = staged_combustion_cycle(ci, pb)
    pb2 = combustion_gas(e2["fuel"], e2["oxidiser"], cy["pb_of"], scr["p_preburner"])  # re-evaluate at solved p
    scr = staged_combustion_cycle(ci, pb2)
    rep["cycle"] = dict(gg_gas=dict(T=gg["T"], cp=gg["cp"], k=gg["k"]), gg=ggr,
                        pb_gas=dict(T=pb2["T"], cp=pb2["cp"], k=pb2["k"]), sc=scr, densities=dens)

    # 4. two-stage mass budget (optimal staging) and upper-stage tanks
    st = cfg["staging"]
    check_booster_sea_level(lo)
    Isp1 = 0.5 * (lo["Isp_SL"] + lo["Isp_vac"])           # crude trajectory average (assumption)
    gg1 = booster_gas_generator(cfg["booster_engine"], lo, cy) if st.get("booster_cycle", "gg") == "gg" else None
    rep["booster_gg"] = gg1
    if gg1:                                               # the dumped turbine flow is burnt without thrust
        Isp1 *= 1 - gg1["gg_fraction"]
    Isp2 = ggr["Isp_eff"] if st.get("upper_cycle", "gg") == "gg" else up["Isp_vac"]
    opt = optimal_staging(st["payload"], st["dv_total"], [Isp1, Isp2], st["eps_struct"])
    rep["staging"] = dict(Isp=[Isp1, Isp2], **opt)
    s2 = opt["stages"][1]
    mp2 = s2["m_prop"]
    gg_on = st.get("upper_cycle", "gg") == "gg"           # the fuel-rich turbine flow comes from the same tanks
    of2 = ggr["pumps"]["mdot_o"] / ggr["pumps"]["mdot_f"] if gg_on else e2["of"]
    m_ox = mp2 * of2 / (1 + of2)
    m_f = mp2 / (1 + of2)
    tk = cfg["tanks"]
    t_o = tank(m_ox / dens["oxidiser"], cy["p_tank_o"] * tk["pressure_factor"], tk["sigma_allow"],
               tk["rho_wall"], radius=tk["radius"], ullage=tk["ullage"])
    t_f = tank(m_f / dens["fuel"], cy["p_tank_f"] * tk["pressure_factor"], tk["sigma_allow"],
               tk["rho_wall"], radius=tk["radius"], ullage=tk["ullage"])
    rep["tanks"] = dict(ox=t_o, fuel=t_f, m_ox=m_ox, m_f=m_f,
                        fraction_of_struct=(t_o["mass"] + t_f["mass"]) / s2["m_struct"])
    return rep
