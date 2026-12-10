"""Runs tests/js/check_port.mjs when Node.js is available: the browser explorer (tables plus
ported sizing models) must reproduce the exact Python results within the stated tolerances."""
import pathlib
import shutil
import subprocess
import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js not installed")
def test_browser_port_matches_python():
    r = subprocess.run(["node", "tests/js/check_port.mjs"], cwd=ROOT, capture_output=True, text=True, timeout=600)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-2000:]
