from pathlib import Path

import pytest

import buoys

FIX = Path(__file__).parent / "fixtures"


def test_parse_spec_newest_first_and_units():
    obs = buoys.parse_spec((FIX / "46225.spec").read_text())
    assert obs[0]["time"].startswith("2026-12-17T22:00")
    assert obs[0]["swell"]["h"] == pytest.approx(3.28, abs=0.01)   # 1.0 m -> ft
    assert obs[0]["swell"]["t"] == 14.3
    assert obs[0]["swell"]["dir"] == 208                            # MWD preferred over SwD
    assert obs[0]["windWave"]["dir"] == 270                         # 'W' compass -> degrees


def test_parse_spec_missing_values_are_none():
    obs = buoys.parse_spec((FIX / "46225.spec").read_text())
    assert obs[2]["swell"] == {"h": None, "t": None, "dir": None}
    assert obs[2]["waveHeightFt"] is None


def test_parse_txt_skips_missing_water_temp():
    w = buoys.parse_txt((FIX / "46225.txt").read_text())
    assert w["waterTempF"] == pytest.approx(59.7, abs=0.1)
    assert w["time"].startswith("2026-12-17T21:56")


def test_parse_rejects_garbage():
    with pytest.raises(ValueError):
        buoys.parse_spec("<html>404</html>")


def test_fetch_buoy_isolates_failures(monkeypatch):
    def boom(url, timeout=15.0):
        raise TimeoutError("down")
    monkeypatch.setattr(buoys, "_get", boom)
    b = buoys.fetch_buoy("46225")
    assert b["latest"] is None and "down" in b["error"]


def test_fetch_all_shape(monkeypatch):
    def fake(url, timeout=15.0):
        return (FIX / ("46225.spec" if url.endswith(".spec") else "46225.txt")).read_text()
    monkeypatch.setattr(buoys, "_get", fake)
    data = buoys.fetch_all()
    assert set(data["buoys"]) == set(buoys.BUOYS)
    assert data["buoys"]["46232"]["latest"]["swell"]["t"] == 14.3
