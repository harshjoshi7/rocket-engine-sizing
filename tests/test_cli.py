"""Command-line input validation: invalid options are named and exit with status 2."""
import pytest

from rocketsizing.__main__ import main

PERF = ["perf", "--fuel", "H2(L)", "--ox", "O2(L)", "--of", "6", "--pc", "60e5"]
SCAN = ["ofscan", "--fuel", "CH4(L)", "--ox", "O2(L)", "--pc", "100e5", "--eps", "30",
        "--of-min", "2.5", "--of-max", "4"]


@pytest.mark.parametrize("argv, option", [
    (PERF + ["--eps", "0.5"], "--eps"),
    (PERF + ["--eps", "1"], "--eps"),
    (PERF + ["--eps", "nan"], "--eps"),
    (["perf", "--fuel", "H2(L)", "--ox", "O2(L)", "--of", "-1", "--pc", "60e5", "--eps", "40"], "--of"),
    (["perf", "--fuel", "H2(L)", "--ox", "O2(L)", "--of", "6", "--pc", "0", "--eps", "40"], "--pc"),
    (SCAN + ["--n", "0"], "--n"),
    (SCAN + ["--n", "-3"], "--n"),
    (SCAN[:-4] + ["--of-min", "4", "--of-max", "2.5"], "--of-min"),
])
def test_invalid_input_rejected(argv, option, capsys):
    with pytest.raises(SystemExit) as e:
        main(argv)
    assert e.value.code == 2
    assert option in capsys.readouterr().err


def test_valid_scan_still_runs(capsys):
    main(SCAN + ["--n", "2"])
    lines = [l for l in capsys.readouterr().out.splitlines() if l.startswith("O/F")]
    assert len(lines) == 2
