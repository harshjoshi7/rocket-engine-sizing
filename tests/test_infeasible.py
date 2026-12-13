"""Infeasible staging inputs give a clear error (Python model), matching the browser port, and the
launch regression checks in tests/js/check_launch.mjs pass."""
import math
import pathlib
import shutil
import subprocess

import pytest

from rocketsizing.design import check_booster_sea_level
from rocketsizing.sizing import optimal_staging

ROOT = pathlib.Path(__file__).resolve().parents[1]
G0 = 9.80665


def test_feasible_split_unchanged():
    r = optimal_staging(1000.0, 9000.0, [300.0, 440.0], [0.08, 0.1])
    assert math.isfinite(r["m0"]) and abs(sum(r["dv"]) - 9000.0) < 1e-6


def test_delta_v_above_structural_limit_names_limit():
    dv_max = sum(i * G0 * math.log(1 / e) for i, e in zip([300.0, 440.0], [0.2, 0.25]))
    with pytest.raises(ValueError, match=rf"at most {dv_max:.0f} m/s"):
        optimal_staging(1000.0, dv_max + 100, [300.0, 440.0], [0.2, 0.25])


@pytest.mark.parametrize("isp, eps, dv, msg", [
    ([300.0, -10.0], [0.1, 0.1], 9000.0, "positive effective Isp"),
    ([float("nan"), 400.0], [0.1, 0.1], 9000.0, "positive effective Isp"),
    ([300.0, 400.0], [0.0, 0.1], 9000.0, "strictly between 0 and 1"),
    ([300.0, 400.0], [0.1, 1.0], 9000.0, "strictly between 0 and 1"),
    ([300.0, 400.0], [0.1, 0.1], 0.0, "positive number"),
    ([300.0, 400.0], [0.1, 0.1], -5.0, "positive number"),
])
def test_invalid_staging_inputs(isp, eps, dv, msg):
    with pytest.raises(ValueError, match=msg):
        optimal_staging(1000.0, dv, isp, eps)


def test_negative_sea_level_isp_rejected():
    with pytest.raises(ValueError, match="sea-level Isp of -184 s"):
        check_booster_sea_level({"Isp_SL": -183.97, "pe": 2734.0})
    check_booster_sea_level({"Isp_SL": 280.0, "pe": 60000.0})      # a normal engine passes


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js not installed")
def test_launch_snapshot_and_infeasible_checks():
    r = subprocess.run(["node", "tests/js/check_launch.mjs"], cwd=ROOT, capture_output=True, text=True, timeout=600)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-2000:]
