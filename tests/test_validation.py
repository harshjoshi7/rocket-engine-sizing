"""Each validation case in rocketsizing.validation becomes one pytest test."""
import pytest
from rocketsizing.validation import all_cases

CASES = all_cases()


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_case(case):
    assert case["passed"], (f"{case['name']}: computed {case['computed']:.6g}, reference "
                            f"{case['reference']:.6g}, error {case['err']:.3g} > {case['tol']:.3g}")


def test_design_example_runs(tmp_path):
    from rocketsizing.report import write_report
    path = write_report("configs/two_stage_hydrolox.json", str(tmp_path))
    text = open(path, encoding="utf-8").read()
    assert "Lift-off mass" in text and "nan" not in text.lower()
