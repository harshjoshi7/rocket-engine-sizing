"""The booster pays for its gas generator: flow bookkeeping, power balance and the closed-cycle option."""
import copy
import json
import pathlib

import pytest

from rocketsizing.design import run
from rocketsizing.sizing import G0
from rocketsizing.thermochem import kerosene_gg_gas

CFG = json.loads((pathlib.Path(__file__).resolve().parents[1] / "configs" / "two_stage_hydrolox.json").read_text())


def study(tmp_path, **staging):
    c = copy.deepcopy(CFG)
    c["staging"].update(staging)
    p = tmp_path / "c.json"
    p.write_text(json.dumps(c))
    return run(p, outdir=tmp_path)


def test_booster_gas_generator_lowers_isp_and_raises_mass(tmp_path):
    a, b = study(tmp_path, booster_cycle="gg"), study(tmp_path, booster_cycle="closed")
    lo, gg = a["booster"], a["booster_gg"]
    main = lo["sizing"]["mdot"]
    assert gg["P_turbine"] == pytest.approx(gg["P_pumps"], rel=1e-9)
    # same thrust from the chamber, more propellant used
    assert a["staging"]["Isp"][0] == pytest.approx(b["staging"]["Isp"][0] * main / (main + gg["mdot_turbine"]), rel=1e-12)
    assert b["staging"]["Isp"][0] == pytest.approx(0.5 * (lo["Isp_SL"] + lo["Isp_vac"]), rel=1e-12)
    assert lo["Isp_vac"] * G0 * main == pytest.approx(CFG["booster_engine"]["F_vac"], rel=1e-9)
    assert a["staging"]["m0"] > b["staging"]["m0"] and b["booster_gg"] is None


def test_gas_table_nodes_interpolation_and_range():
    n = kerosene_gg_gas(0.408)
    assert n["T"] == pytest.approx(1859.67 / 1.8) and n["cp"] == pytest.approx(0.653 * 4186.8) and n["k"] == 1.124
    mid = kerosene_gg_gas(0.399)
    assert kerosene_gg_gas(0.390)["T"] < mid["T"] < n["T"]
    for bad in (0.31, 0.52, float("nan")):
        with pytest.raises(ValueError, match="0.32"):
            kerosene_gg_gas(bad)