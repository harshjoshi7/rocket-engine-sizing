"""Runs tests/js/check_port.mjs when Node.js is available: the browser explorer (tables plus
ported sizing models) must reproduce the exact Python results within the stated tolerances."""
import pathlib
import shutil
import subprocess
import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js not installed")
def test_browser_port_matches_python(tmp_path):
    tracked = ROOT / "results/js_port_check.md"
    before = tracked.stat().st_mtime_ns
    report = tmp_path / "js_port_check.md"
    r = subprocess.run(["node", "tests/js/check_port.mjs", str(report)], cwd=ROOT, capture_output=True, text=True, timeout=600)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-2000:]
    assert report.exists() and tracked.stat().st_mtime_ns == before   # a test run leaves the tracked report alone
