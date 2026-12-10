"""Ideal-rocket (calorically perfect gas, frozen, 1-D isentropic) relations.

Sutton & Biblarz, "Rocket Propulsion Elements", Ch. 3; NACA Report 1135 (Ames Research
Staff, 1953) for the isentropic-flow relations. Symbols: k = ratio of specific heats,
M = Mach number, eps = Ae/At.
"""
import numpy as np
from scipy.optimize import brentq

R_U = 8.314462618
G0 = 9.80665


def p_ratio(M, k):
    """Static-to-stagnation pressure p/p0 (NACA 1135 Eq. 44)."""
    return (1 + 0.5 * (k - 1) * M * M) ** (-k / (k - 1))


def T_ratio(M, k):
    return 1.0 / (1 + 0.5 * (k - 1) * M * M)


def area_ratio(M, k):
    """A/A* (NACA 1135 Eq. 80)."""
    return (1 / M) * ((2 / (k + 1)) * (1 + 0.5 * (k - 1) * M * M)) ** ((k + 1) / (2 * (k - 1)))


def mach_from_area_ratio(eps, k, supersonic=True):
    if eps < 1:
        raise ValueError("area ratio must be >= 1")
    f = lambda M: area_ratio(M, k) - eps
    return brentq(f, 1.0, 200.0) if supersonic else brentq(f, 1e-9, 1.0)


def cstar(Tc, MW, k):
    """Characteristic velocity c* = sqrt(R Tc / (k (2/(k+1))^((k+1)/(k-1)))) (Sutton Eq. 3-32)."""
    R = R_U / (MW * 1e-3)
    return np.sqrt(k * R * Tc) / (k * np.sqrt((2 / (k + 1)) ** ((k + 1) / (k - 1))))


def thrust_coefficient(k, pe_pc, eps, pa_pc=0.0):
    """C_F = sqrt(2k^2/(k-1) (2/(k+1))^((k+1)/(k-1)) (1 - (pe/pc)^((k-1)/k))) + (pe - pa)/pc eps
    (Sutton Eq. 3-30)."""
    mom = np.sqrt(2 * k * k / (k - 1) * (2 / (k + 1)) ** ((k + 1) / (k - 1))
                  * (1 - pe_pc ** ((k - 1) / k)))
    return mom + (pe_pc - pa_pc) * eps


def cf_vacuum_limit(k):
    """C_F as eps -> infinity in vacuum: sqrt(2k^2/(k-1) (2/(k+1))^((k+1)/(k-1)))."""
    return np.sqrt(2 * k * k / (k - 1) * (2 / (k + 1)) ** ((k + 1) / (k - 1)))


def exhaust_velocity(Tc, MW, k, pe_pc):
    """v_e = sqrt(2k/(k-1) R Tc (1 - (pe/pc)^((k-1)/k))) (Sutton Eq. 3-16)."""
    R = R_U / (MW * 1e-3)
    return np.sqrt(2 * k / (k - 1) * R * Tc * (1 - pe_pc ** ((k - 1) / k)))


def nozzle(Tc, MW, k, pc, eps, pa=0.0):
    """Complete ideal nozzle solution at area ratio eps."""
    Me = mach_from_area_ratio(eps, k)
    pe_pc = p_ratio(Me, k)
    cs = cstar(Tc, MW, k)
    cf = thrust_coefficient(k, pe_pc, eps, pa / pc)
    return dict(Me=Me, pe=pe_pc * pc, Te=Tc * T_ratio(Me, k), cstar=cs, CF=cf,
                Isp=cs * cf / G0, ve=exhaust_velocity(Tc, MW, k, pe_pc))
