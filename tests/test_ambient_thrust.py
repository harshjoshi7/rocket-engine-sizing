"""Thrust at ambient pressure pa must be F_vac - pa * Ae: the ambient term is a pressure acting on
the exit area, so the nozzle efficiency eta_CF must not scale it."""
import json
import pathlib

import pytest

from rocketsizing.design import engine_point
from rocketsizing.sizing import G0

CFG = json.loads((pathlib.Path(__file__).resolve().parents[1] / "configs" / "two_stage_hydrolox.json").read_text())


@pytest.mark.parametrize("name", ["upper_engine", "booster_engine"])
def test_sea_level_thrust_is_vacuum_thrust_minus_pa_ae(name):
    e = CFG[name]
    p = engine_point(e)
    thrust = p["Isp_SL"] * G0 * p["sizing"]["mdot"]
    assert thrust == pytest.approx(e["F_vac"] - 101325.0 * p["sizing"]["Ae"], rel=1e-9)