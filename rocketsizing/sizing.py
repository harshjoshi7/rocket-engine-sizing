"""Engine sizing, turbopump power balance, tanks and stage mass budget.

References:
  * thrust/flow sizing: F = C_F pc At, mdot = pc At / c* (Sutton & Biblarz Ch. 3);
  * pump power P = mdot dp / (rho eta) (incompressible, Sutton & Biblarz Ch. 10;
    Humble, Henry & Larson, "Space Propulsion Analysis and Design", Ch. 5);
  * turbine power P = mdot eta cp T_in [1 - PR^(-(k-1)/k)] (ideal gas, same sources);
  * thin-walled pressure vessels: hoop stress sigma = p r / t (cylinder), p r / (2t)
    (sphere/hemispherical head) (Roark's Formulas for Stress and Strain, Table 13.1);
  * Tsiolkovsky rocket equation and optimal staging by Lagrange multipliers
    (Curtis, "Orbital Mechanics for Engineering Students", Sec. 11.6).
"""
from dataclasses import dataclass
import numpy as np
from scipy.optimize import brentq

G0 = 9.80665


# ------------------------------------------------------------------ thrust chamber
def size_chamber(F, pc, cstar, CF):
    """Throat area, exit area and mass flow for thrust F [N]."""
    At = F / (CF * pc)
    mdot = pc * At / cstar
    return dict(At=At, Dt=np.sqrt(4 * At / np.pi), mdot=mdot)


# ------------------------------------------------------------------ turbomachinery
def pump_power(mdot, dp, rho, eta):
    """Shaft power [W] for an incompressible pump."""
    return mdot * dp / (rho * eta)


def turbine_specific_work(T_in, cp, k, PR, eta):
    """Shaft work per kg of turbine gas [J/kg], PR = p_in / p_out > 1."""
    return eta * cp * T_in * (1.0 - PR ** (-(k - 1) / k))


@dataclass
class CycleInputs:
    """Turbopump cycle inputs. Pressures in Pa, densities kg/m^3, temperatures K."""
    pc: float
    mdot: float             # total engine propellant flow through the main chamber [kg/s]
    of: float               # main chamber O/F
    rho_f: float
    rho_o: float
    p_tank_f: float
    p_tank_o: float
    dp_inj_frac: float = 0.20   # injector pressure drop / pc
    dp_cool_frac: float = 0.15  # fuel regenerative-cooling pressure drop / pc
    eta_pump: float = 0.70
    eta_turb: float = 0.60
    fuel: str = ""              # if a cryogenic fluid name (e.g. 'CH4(L)'), pumps use the
    oxidiser: str = ""          # real-fluid isentropic enthalpy rise instead of dp/rho


def pump_requirements(ci: CycleInputs, p_dis_f=None, p_dis_o=None, mdot_f=None, mdot_o=None):
    mdot_f = ci.mdot / (1 + ci.of) if mdot_f is None else mdot_f
    mdot_o = ci.mdot * ci.of / (1 + ci.of) if mdot_o is None else mdot_o
    if p_dis_f is None:
        p_dis_f = ci.pc * (1 + ci.dp_inj_frac + ci.dp_cool_frac)
    if p_dis_o is None:
        p_dis_o = ci.pc * (1 + ci.dp_inj_frac)
    from .thermochem import _FLUIDS, pump_power_real

    def P(name, mdot, p_in, p_out, rho):
        if name in _FLUIDS:
            return pump_power_real(name, mdot, p_in, p_out, ci.eta_pump)
        return pump_power(mdot, p_out - p_in, rho, ci.eta_pump)
    Pf = P(ci.fuel, mdot_f, ci.p_tank_f, p_dis_f, ci.rho_f)
    Po = P(ci.oxidiser, mdot_o, ci.p_tank_o, p_dis_o, ci.rho_o)
    return dict(P_fuel=Pf, P_ox=Po, P_total=Pf + Po, p_dis_f=p_dis_f, p_dis_o=p_dis_o,
                mdot_f=mdot_f, mdot_o=mdot_o)


def gas_generator_cycle(ci: CycleInputs, gg, PR, Isp_main):
    """Open (gas-generator) cycle. gg: dict(T, cp, k) of the GG gas (from equilibrium).
    The turbine flow is extra propellant drawn through the same pumps (iterated), dumped
    overboard; its thrust is neglected (conservative). Returns the flow split and the
    effective engine specific impulse."""
    mdot_t = 0.0
    for _ in range(100):
        # pumps supply the main-chamber flow plus the GG flow (at GG mixture ratio gg['of'])
        mf = ci.mdot / (1 + ci.of) + mdot_t / (1 + gg["of"])
        mo = ci.mdot * ci.of / (1 + ci.of) + mdot_t * gg["of"] / (1 + gg["of"])
        pumps = pump_requirements(ci, mdot_f=mf, mdot_o=mo)
        w = turbine_specific_work(gg["T"], gg["cp"], gg["k"], PR, ci.eta_turb)
        new = pumps["P_total"] / w
        if abs(new - mdot_t) < 1e-12 * ci.mdot:
            mdot_t = new
            break
        mdot_t = new
    F_main = Isp_main * G0 * ci.mdot
    Isp_eff = F_main / (G0 * (ci.mdot + mdot_t))
    return dict(mdot_turbine=mdot_t, gg_fraction=mdot_t / (ci.mdot + mdot_t), w_turbine=w,
                P_pumps=pumps["P_total"], P_turbine=mdot_t * w, Isp_eff=Isp_eff, pumps=pumps)


def staged_combustion_cycle(ci: CycleInputs, pb, eta_turb=None):
    """Fuel-rich staged combustion: all fuel plus a little oxidiser burn in the preburner;
    the whole preburner flow drives the turbine and then enters the main chamber.
    Solves for the turbine pressure ratio PR (and pump discharge pressures) that balance
    power. The turbine exit must feed the main injector: p_turb_out = pc (1 + dp_inj).
    pb: dict(T, cp, k, of) of the preburner gas."""
    eta_t = ci.eta_turb if eta_turb is None else eta_turb
    mdot_f = ci.mdot / (1 + ci.of)
    mdot_pb = mdot_f * (1 + pb["of"])
    p_t_out = ci.pc * (1 + ci.dp_inj_frac)

    def balance(PR):
        p_pb = p_t_out * PR                       # preburner chamber pressure
        p_dis_f = p_pb * (1 + ci.dp_inj_frac) + ci.pc * ci.dp_cool_frac
        p_dis_o = p_pb * (1 + ci.dp_inj_frac)     # oxidiser pump feeds the preburner too
        pumps = pump_requirements(ci, p_dis_f=p_dis_f, p_dis_o=p_dis_o)
        w = turbine_specific_work(pb["T"], pb["cp"], pb["k"], PR, eta_t)
        return mdot_pb * w - pumps["P_total"], pumps, w, p_pb
    PR = brentq(lambda r: balance(r)[0], 1.0001, 20.0)
    _, pumps, w, p_pb = balance(PR)
    return dict(PR=PR, p_preburner=p_pb, mdot_turbine=mdot_pb, w_turbine=w,
                P_turbine=mdot_pb * w, P_pumps=pumps["P_total"], pumps=pumps)


# ------------------------------------------------------------------ tanks
def tank(volume, p, sigma_allow, rho_wall, shape="cylinder", radius=None, ullage=0.03,
         t_min=1.0e-3):
    """Thin-wall tank. Cylinder with two hemispherical heads (radius given) or sphere.
    Wall thickness from hoop stress (cylinder p r/t, heads/sphere p r/(2t)), at least t_min."""
    V = volume * (1 + ullage)
    if shape == "sphere":
        r = (3 * V / (4 * np.pi)) ** (1 / 3)
        t = max(p * r / (2 * sigma_allow), t_min)
        m = 4 * np.pi * r ** 2 * t * rho_wall
        return dict(V=V, r=r, L_cyl=0.0, t_head=t, t_cyl=t, mass=m, length=2 * r)
    r = radius
    V_heads = 4 / 3 * np.pi * r ** 3
    if V < V_heads:
        raise ValueError("tank radius too large for the volume (heads alone exceed it); use a sphere")
    L = (V - V_heads) / (np.pi * r ** 2)
    t_c = max(p * r / sigma_allow, t_min)
    t_h = max(p * r / (2 * sigma_allow), t_min)
    m = (2 * np.pi * r * L * t_c + 4 * np.pi * r ** 2 * t_h) * rho_wall
    return dict(V=V, r=r, L_cyl=L, t_head=t_h, t_cyl=t_c, mass=m, length=L + 2 * r)


def lame_hoop_stress(p, r_in, t):
    """Thick-wall (Lame) cylinder maximum hoop stress at the bore, internal pressure only
    (Roark Table 13.5): sigma = p (ro^2 + ri^2) / (ro^2 - ri^2)."""
    ro = r_in + t
    return p * (ro ** 2 + r_in ** 2) / (ro ** 2 - r_in ** 2)


def pressurant_mass_isothermal(p_tank, V_tank, p_bottle_0, p_bottle_f, T, R_gas=2077.1):
    """Helium needed to expel V_tank at constant p_tank, isothermal ideal gas.
    Bottle mass balance: m0 = m_tank + m_f, with m_f = m0 p_f/p_0. R for He = 2077.1 J/kgK.
    Returns (m_pressurant, V_bottle)."""
    m_tank = p_tank * V_tank / (R_gas * T)
    m0 = m_tank / (1 - p_bottle_f / p_bottle_0)
    V_b = m0 * R_gas * T / p_bottle_0
    return m0, V_b


# ------------------------------------------------------------------ staging
def delta_v(Isp, m0, mf):
    return Isp * G0 * np.log(m0 / mf)


def stage_masses(payload, dv_stages, Isp, eps_struct):
    """Masses of a serial stack for given per-stage delta-v (top stage last in lists).
    eps_struct = m_structure / (m_structure + m_propellant). Returns list of dicts
    bottom-to-top and the lift-off mass."""
    above = payload
    out = []
    for dv, isp, e in reversed(list(zip(dv_stages, Isp, eps_struct))):
        R = np.exp(dv / (isp * G0))
        denom = 1 - e * R
        if denom <= 0:
            raise ValueError("delta-v not achievable with this structural coefficient")
        m_stage = above * (R - 1) / denom            # propellant + structure
        mp = m_stage * (1 - e)
        out.append(dict(dv=dv, Isp=isp, eps=e, mass_ratio=R, m_prop=mp, m_struct=m_stage * e,
                        m_stage=m_stage, m_above=above))
        above += m_stage
    return list(reversed(out)), above


def optimal_staging(payload, dv_total, Isp, eps_struct):
    """Minimum lift-off mass split of dv_total over N stages (Lagrange multiplier method).
    For stage i with c_i = Isp_i g0: optimum mass ratio n_i = (eta c_i - 1)/(eta c_i eps_i),
    with eta found from sum c_i ln n_i = dv_total."""
    c = np.array(Isp, dtype=float) * G0
    e = np.array(eps_struct, dtype=float)
    if not (np.all(np.isfinite(c)) and np.all(c > 0)):
        raise ValueError(f"every stage needs a positive effective Isp (got {', '.join(f'{x:.1f}' for x in Isp)} s)")
    if not (np.all(np.isfinite(e)) and np.all((e > 0) & (e < 1))):
        raise ValueError("structural coefficients must lie strictly between 0 and 1")
    if not (np.isfinite(dv_total) and dv_total > 0):
        raise ValueError("total delta-v must be a positive number")

    def resid(eta):
        n = (eta * c - 1) / (eta * c * e)
        return np.sum(c * np.log(n)) - dv_total
    lo = 1.0 / np.min(c * (1 - e)) * (1 + 1e-12)        # every n_i must exceed 1
    if not resid(1e3) > 0:                              # eta -> inf gives n_i -> 1/eps_i
        dv_max = float(np.sum(c * np.log(1 / e)))
        raise ValueError(f"delta-v not achievable with these stages: {dv_total:.0f} m/s requested, "
                         f"at most {dv_max:.0f} m/s possible with these Isp and structural coefficients")
    if not resid(lo) < 0:
        raise ValueError(f"delta-v of {dv_total:.0f} m/s is too small for an optimal split over "
                         f"{len(c)} stages with these Isp values")
    eta = brentq(resid, lo, 1e3, xtol=1e-16, rtol=1e-15)
    n = (eta * c - 1) / (eta * c * e)
    dv = c * np.log(n)
    stages, m0 = stage_masses(payload, list(dv), list(Isp), list(eps_struct))
    return dict(eta=eta, n=n, dv=dv, stages=stages, m0=m0)
