"""Validation cases for every model in the suite (used by validate.py and tests/)."""
import numpy as np
import cantera as ct
from scipy.optimize import minimize

from . import ideal
from .reference_data import EX8, EX12
from .thermochem import RocketCase, mixture, combustion_gas, kerosene_gg_gas, liquid, pump_power_real
from .sizing import (pump_power, turbine_specific_work, CycleInputs, gas_generator_cycle,
                     staged_combustion_cycle, tank, lame_hoop_stress, stage_masses,
                     pressurant_mass_isothermal,
                     optimal_staging, delta_v, G0)

CEA_SRC = "NASA CEA, RP-1311 Example {n} (McBride & Gordon 1996; nasa.github.io/cea)"


def _case(name, computed, reference, tol, source, kind="rel", note=""):
    err = abs(computed - reference) / abs(reference) if kind == "rel" else abs(computed - reference)
    return dict(name=name, computed=float(computed), reference=float(reference), err=float(err),
                kind=kind, tol=tol, passed=bool(err <= tol), source=source, note=note)


# ------------------------------------------------------------------ equilibrium vs CEA
def cea_example8():
    R, src = EX8, CEA_SRC.format(n=8)
    out = []
    _, h = mixture("H2(L)", "O2(L)", R["of"])
    out.append(_case("Ex8 reactant enthalpy [kJ/kg]", h / 1e3, R["h_c_kJkg"], 1e-5, src,
                     note="from CEA thermo.inp assigned enthalpies"))
    c = RocketCase("H2(L)", "O2(L)", R["of"], R["pc_bar"] * 1e5)
    out += [_case("Ex8 chamber temperature [K]", c.chamber.T, R["T_c"], 0.003, src),
            _case("Ex8 chamber molar mass [g/mol]", c.chamber.MW, R["MW_c"], 0.002, src),
            _case("Ex8 throat pressure [bar]", c.throat.p / 1e5, R["p_t_bar"], 0.002, src),
            _case("Ex8 throat temperature [K]", c.throat.T, R["T_t"], 0.003, src),
            _case("Ex8 c* [m/s]", c.cstar, R["cstar"], 0.0015, src),
            _case("Ex8 chamber x_H2O", c.chamber.X["H2O"], R["x_c"]["H2O"], 0.005, src),
            _case("Ex8 chamber x_OH", c.chamber.X["OH"], R["x_c"]["OH"], 0.03, src,
                  note="uses CEA's 2002 OH data (see README)")]
    for pr, eps, T, iv, i, cf in R["pressure_ratio_points"]:
        r = c.at_pressure(c.pc / pr)
        out += [_case(f"Ex8 pc/p = {pr:g}: Ae/At", r["eps"], eps, 0.003, src),
                _case(f"Ex8 pc/p = {pr:g}: Isp_vac [m/s]", r["Isp_vac"], iv, 0.001, src),
                _case(f"Ex8 pc/p = {pr:g}: Isp (pa = pe) [m/s]", r["Isp"], i, 0.001, src),
                _case(f"Ex8 pc/p = {pr:g}: C_F", r["CF"], cf, 0.002, src)]
    for eps, pb, T, iv, i, cf in R["area_ratio_points"]:
        r = c.at_area_ratio(eps)
        out += [_case(f"Ex8 Ae/At = {eps:g}: exit pressure [bar]", r["p"] / 1e5, pb, 0.015, src,
                      note="reference printed to 2-3 significant figures"),
                _case(f"Ex8 Ae/At = {eps:g}: Isp_vac [m/s]", r["Isp_vac"], iv, 0.001, src)]
    return out


def cea_example12():
    R, src = EX12, CEA_SRC.format(n=12)
    out = []
    _, h = mixture("CH6N2(L)", "N2O4(L)", R["of"])
    out.append(_case("Ex12 reactant enthalpy [kJ/kg]", h / 1e3, R["h_c_kJkg"], 1e-4, src))
    c = RocketCase("CH6N2(L)", "N2O4(L)", R["of"], R["pc_bar"] * 1e5, frozen="throat")
    out += [_case("Ex12 chamber temperature [K]", c.chamber.T, R["T_c"], 0.003, src),
            _case("Ex12 chamber molar mass [g/mol]", c.chamber.MW, R["MW_c"], 0.002, src),
            _case("Ex12 throat temperature [K]", c.throat.T, R["T_t"], 0.003, src),
            _case("Ex12 throat molar mass (frozen thereafter)", c.throat.MW, R["MW_t"], 0.002, src),
            _case("Ex12 c* [m/s]", c.cstar, R["cstar"], 0.0015, src)]
    for eps, pb, T, iv, i, cf in R["area_ratio_points"]:
        r = c.at_area_ratio(eps)
        out += [_case(f"Ex12 frozen, Ae/At = {eps:g}: exit temperature [K]", r["T"], T, 0.004, src),
                _case(f"Ex12 frozen, Ae/At = {eps:g}: Isp_vac [m/s]", r["Isp_vac"], iv, 0.001, src),
                _case(f"Ex12 frozen, Ae/At = {eps:g}: Isp (pa = pe) [m/s]", r["Isp"], i, 0.001, src)]
    return out


# ------------------------------------------------------------------ ideal-rocket relations
def ideal_relations():
    s = "NACA Report 1135 (1953), isentropic flow tables, k = 1.4"
    out = [_case("A/A* at M = 2", ideal.area_ratio(2.0, 1.4), 1.6875, 1e-4, s),
           _case("p/p0 at M = 2", ideal.p_ratio(2.0, 1.4), 0.1278, 5e-4, s),
           _case("T/T0 at M = 2", ideal.T_ratio(2.0, 1.4), 0.5556, 1e-4, s),
           _case("A/A* at M = 3", ideal.area_ratio(3.0, 1.4), 4.2346, 1e-4, s),
           _case("p/p0 at M = 3", ideal.p_ratio(3.0, 1.4), 0.02722, 5e-4, s),
           _case("Inverse: M from A/A* = 4.2346", ideal.mach_from_area_ratio(4.2346, 1.4), 3.0, 1e-4, s)]
    k = 1.4
    Me = ideal.mach_from_area_ratio(1e8, k)
    pe = ideal.p_ratio(Me, k)
    cf_big = ideal.thrust_coefficient(k, pe, 1e8)
    out.append(_case("C_F at eps = 1e8 (vacuum, k = 1.4) -> infinite-expansion limit", cf_big,
                     ideal.cf_vacuum_limit(k), 1e-3, "Sutton & Biblarz Ch. 3, C_F limit for infinite expansion"))
    k = 1.2
    # identity: F = C_F pc At must equal mdot ve + (pe - pa) Ae
    Tc, MW, pc, eps = 3500.0, 22.0, 70e5, 40.0
    n = ideal.nozzle(Tc, MW, k, pc, eps, pa=101325.0)
    At = 1.0
    mdot = pc * At / n["cstar"]
    F_mom = mdot * n["ve"] + (n["pe"] - 101325.0) * eps * At
    out.append(_case("Identity: C_F pc At = mdot v_e + (pe - pa) Ae", n["CF"] * pc * At, F_mom, 1e-12,
                     "Sutton & Biblarz Eq. 3-29/3-30 (internal consistency)"))
    return out


def argon_frozen_vs_ideal():
    """The Cantera-based expansion procedure applied to argon (monatomic, cp = 5/2 R exactly)
    must reproduce the closed-form ideal-gas nozzle with k = 5/3."""
    sp = [s for s in ct.Species.list_from_file("nasa_gas.yaml") if s.name == "Ar"]
    g = ct.Solution(thermo="ideal-gas", species=sp)
    Tc, pc, eps, k = 3000.0, 50e5, 20.0, 5.0 / 3.0
    g.TPX = Tc, pc, "Ar:1"
    c = RocketCase.from_gas(g)
    r = c.at_area_ratio(eps)
    n = ideal.nozzle(Tc, g.mean_molecular_weight, k, pc, eps)
    src = "Closed-form ideal nozzle (Sutton & Biblarz Ch. 3), k = 5/3"
    return [_case("Argon: c* (procedure vs closed form)", c.cstar, n["cstar"], 1e-4, src),
            _case("Argon: throat p/pc vs (2/(k+1))^(k/(k-1))", c.throat.p / pc, ideal.p_ratio(1.0, k), 1e-4, src),
            _case("Argon: exit pressure at eps = 20", r["p"], n["pe"], 1e-6, src),
            _case("Argon: vacuum C_F at eps = 20", r["CF_vac"],
                  ideal.thrust_coefficient(k, n["pe"] / pc, eps), 1e-4, src)]


# ------------------------------------------------------------------ fluids and turbomachinery
NIST = {  # NIST Chemistry WebBook SRD 69, isobaric data at 1.01325 bar (liquid)
    "O2(L)": (90.0, 1142.11), "CH4(L)": (111.0, 423.333), "H2(L)": (20.0, 71.2788)}


def fluids_and_pumps():
    out = []
    for name, (T, rho_ref) in NIST.items():
        f = liquid(name)
        f.TP = T, 101325.0
        out.append(_case(f"{name} density at {T:g} K, 1 atm [kg/m^3]", f.density, rho_ref, 0.005,
                         "NIST Chemistry WebBook (Lemmon, McLinden & Friend), SRD 69",
                         note="Cantera Reynolds (1979) equation of state"))
    # LOX pump: real-fluid isentropic dh vs incompressible dp/rho (should agree closely)
    f = liquid("O2(L)")
    f.PQ = 3e5, 0.0
    rho = f.density
    P_real = pump_power_real("O2(L)", 1.0, 3e5, 120e5, 1.0)
    out.append(_case("LOX pump 3 -> 120 bar: real-fluid dh_s vs dp/rho", P_real, (120e5 - 3e5) / rho, 0.01,
                     "Incompressible pump work (Sutton & Biblarz Ch. 10)",
                     note="LH2 differs by about 4%, so the cycle model uses real-fluid enthalpy"))
    # turbine: ideal-gas formula vs Cantera frozen isentropic expansion of GG gas
    gg = combustion_gas("H2(L)", "O2(L)", 0.9, 60e5)
    g = gg["gas"]
    h1, s1, PR = g.h, g.s, 15.0
    g.SP = s1, 60e5 / PR
    dh_frozen = h1 - g.h
    w_ideal = turbine_specific_work(gg["T"], gg["cp"], gg["k"], PR, 1.0)
    out.append(_case("GG turbine work (H2-rich, PR 15): ideal-gas formula vs frozen real cp(T)",
                     w_ideal, dh_frozen, 0.02, "Isentropic expansion with NASA cp(T) (Cantera)",
                     note="constant-cp formula evaluated at inlet cp and k"))
    return out


def kerosene_gas_generator():
    """The A-1 stage engine worked through in NASA SP-125 (LOX/RP-1, 750 klbf, hypothetical but fully specified)."""
    src = "Huzel & Huang, NASA SP-125 (1967), A-1 stage engine: figs. 3-1 to 3-3, sample calculations 6-4, 6-5"
    LB, PSI, HP = 0.45359237, 6894.757, 745.69987
    gg = kerosene_gg_gas(0.408)
    w = turbine_specific_work(gg["T"], gg["cp"], gg["k"], 640 / 27, 1.0)
    # one pump efficiency for both pumps: published hydraulic power over published shaft power
    eta = (14850 * 0.707 + 11790 * 0.658) / (14850 + 11790)
    ci = CycleInputs(pc=1000 * PSI, mdot=(1941 + 827) * LB, of=1941 / 827, rho_f=50.45 * 16.018463, rho_o=71.38 * 16.018463,
                     p_tank_f=45 * PSI, p_tank_o=55 * PSI, dp_inj_frac=0.505, dp_cool_frac=0.215, eta_pump=eta, eta_turb=0.582)
    r = gas_generator_cycle(ci, gg, 640 / 27, 270.0)     # discharge pressures 1505 and 1720 psia
    return [_case("RP-1 gas generator: available turbine work, 640 -> 27 psia [Btu/lb]", w / 2326.0, 359.0, 0.005, src),
            _case("A-1 engine: pump shaft power [hp]", r["P_pumps"] / HP, 14850 + 11790, 0.01, src),
            _case("A-1 engine: turbine gas flow [lb/s]", r["mdot_turbine"] / LB, 92 * 26640 / 27140, 0.01, src,
                  note="published 92 lb/s less the share for the 500 hp auxiliary drive")]


def cycle_balances():
    ci = CycleInputs(pc=60e5, mdot=20.0, of=6.0, rho_f=70.8, rho_o=1141.0, p_tank_f=2.5e5,
                     p_tank_o=3e5, fuel="H2(L)", oxidiser="O2(L)")
    gg = combustion_gas("H2(L)", "O2(L)", 0.9, 60e5)
    r = gas_generator_cycle(ci, gg, PR=15.0, Isp_main=4300.0 / G0)
    pb = combustion_gas("H2(L)", "O2(L)", 0.8, 200e5)
    s = staged_combustion_cycle(ci, pb)
    src = "Energy conservation on the turbopump shaft"
    return [_case("Gas-generator cycle: turbine power = pump power", r["P_turbine"], r["P_pumps"], 1e-9, src),
            _case("Staged-combustion cycle: turbine power = pump power", s["P_turbine"], s["P_pumps"], 1e-9, src),
            _case("GG effective Isp = Isp_main * mdot_main / mdot_total", r["Isp_eff"],
                  4300.0 / G0 * ci.mdot / (ci.mdot + r["mdot_turbine"]), 1e-12, "Mass and momentum bookkeeping")]


def structures():
    p, r, sig = 3e5, 1.5, 200e6
    r = 1.0
    t = tank(10.0, p, sig, 2800.0, radius=r, t_min=0.0)
    out = [_case("Thin-wall cylinder hoop stress p r / t = allowable", p * r / t["t_cyl"], sig, 1e-12,
                 "Roark Table 13.1 (thin-walled cylinder)")]
    # thin vs thick wall at t/r = 0.01: Lame bore stress = thin-wall * (1 + t/r + O((t/r)^2))
    ri, tt = 1.0, 0.01
    out.append(_case("Thin-wall vs Lame thick-wall hoop stress at t/r = 0.01", p * (ri + tt / 2) / tt,
                     lame_hoop_stress(p, ri, tt), 0.006, "Roark Table 13.5 (Lame)",
                     note="mean-radius thin-wall formula; difference of order t/(2r)"))
    V = t["V"]
    Vgeom = np.pi * r ** 2 * t["L_cyl"] + 4 / 3 * np.pi * r ** 3
    out.append(_case("Tank geometry: cylinder + two hemispheres volume", Vgeom, V, 1e-12, "Geometry"))
    # pressurant: helium mass conservation with the returned bottle volume
    R_he = 8.314462618 / 4.002602e-3
    T, pt, Vt, p0, pf = 290.0, 3e5, 20.0, 300e5, 40e5
    m0, Vb = pressurant_mass_isothermal(pt, Vt, p0, pf, T, R_gas=R_he)
    out.append(_case("Pressurant: initial He mass = final bottle + final tank-ullage mass",
                     p0 * Vb / (R_he * T), pf * Vb / (R_he * T) + pt * Vt / (R_he * T), 1e-12,
                     "Ideal-gas mass balance (Humble, Henry & Larson Ch. 6)"))
    out.append(_case("Pressurant: m0 = (initial bottle mass) consistency", m0, p0 * Vb / (R_he * T), 1e-12,
                     "Ideal-gas law"))
    return out


def staging():
    out = []
    # identical stages: Lagrange optimum is an equal split
    res = optimal_staging(1000.0, 9000.0, [350.0, 350.0, 350.0], [0.1, 0.1, 0.1])
    out.append(_case("Optimal staging, identical stages: dv split equal (max/min)",
                     np.max(res["dv"]) / np.min(res["dv"]), 1.0, 1e-9,
                     "Curtis, Orbital Mechanics for Engineering Students, Sec. 11.6"))
    out.append(_case("Optimal staging: sum of stage dv = required dv", np.sum(res["dv"]), 9000.0, 1e-10,
                     "Constraint"))
    # rocket-equation round trip per stage
    st = res["stages"][0]
    m0 = st["m_above"] + st["m_stage"]
    mf = st["m_above"] + st["m_struct"]
    out.append(_case("Stage 1 dv from masses (Tsiolkovsky)", delta_v(st["Isp"], m0, mf), st["dv"], 1e-12,
                     "Tsiolkovsky rocket equation"))
    # dissimilar stages: Lagrange vs brute-force numerical minimisation
    Isp, eps, dv_tot, mpl = [300.0, 350.0, 450.0], [0.08, 0.10, 0.12], 9500.0, 2000.0
    lag = optimal_staging(mpl, dv_tot, Isp, eps)

    def m0_of(x):
        dv = np.array([x[0], x[1], dv_tot - x[0] - x[1]])
        try:
            return stage_masses(mpl, list(dv), Isp, eps)[1]
        except ValueError:
            return 1e30
    best = minimize(m0_of, lag["dv"][:2] * np.array([0.9, 1.1]), method="Nelder-Mead",
                    options=dict(xatol=1e-6, fatol=1e-9, maxiter=20000))
    out.append(_case("Optimal staging, dissimilar stages: Lagrange m0 vs numerical minimum",
                     lag["m0"], best.fun, 1e-7, "Independent numerical optimisation (Nelder-Mead)"))
    return out


def all_cases():
    out = []
    for f in (cea_example8, cea_example12, ideal_relations, argon_frozen_vs_ideal, fluids_and_pumps,
              kerosene_gas_generator, cycle_balances, structures, staging):
        out += f()
    return out
