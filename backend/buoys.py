"""Fetch and parse NDBC real-time buoy files for the Scripps/CDIP buoys off San Diego.

Pure parsing lives here (no Azure imports) so it can be unit tested with pytest.

NDBC real-time files (last 45 days, newest row first):
  https://www.ndbc.noaa.gov/data/realtime2/<station>.spec  -> swell vs wind-wave split
  https://www.ndbc.noaa.gov/data/realtime2/<station>.txt   -> standard met (water temp etc.)
Missing values are the literal "MM". Times are UTC. Heights are meters.
"""

from __future__ import annotations

import logging
import urllib.request
from datetime import datetime, timezone

log = logging.getLogger(__name__)

NDBC_BASE = "https://www.ndbc.noaa.gov/data/realtime2"
USER_AGENT = "sd-surf/0.2 (personal surf dashboard; github.com/jamminjason1/sd-surf)"

# NDBC id -> (name, CDIP station, approx lat, lon). Coordinates are only used to
# ask the wave model "what did you predict here?" so ~1 km precision is plenty.
BUOYS: dict[str, tuple[str, str, float, float]] = {
    "46224": ("Oceanside Offshore", "045", 33.179, -117.471),
    "46225": ("Torrey Pines Outer", "100", 32.933, -117.391),
    "46232": ("Point Loma South", "191", 32.530, -117.431),
    "46254": ("Scripps Nearshore", "201", 32.868, -117.267),
}

HISTORY_ROWS = 12          # ~6 hours at 30-minute reporting
M_TO_FT = 3.28084

COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
           "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]


# ---------------------------------------------------------------- parsing helpers

def _num(tok: str) -> float | None:
    if tok in ("MM", "N/A", ""):
        return None
    try:
        return float(tok)
    except ValueError:
        return None


def _compass_to_deg(tok: str) -> float | None:
    tok = tok.upper()
    return COMPASS.index(tok) * 22.5 if tok in COMPASS else None


def _ft(m: float | None) -> float | None:
    return None if m is None else round(m * M_TO_FT, 2)


def _rows(text: str) -> tuple[list[str], list[list[str]]]:
    """Return (header columns, data rows). Header line starts with '#YY'."""
    header: list[str] = []
    rows: list[list[str]] = []
    for line in text.splitlines():
        if not line.strip():
            continue
        if line.startswith("#"):
            if not header:
                header = line.lstrip("#").split()
            continue
        rows.append(line.split())
    if not header:
        raise ValueError("no header row found")
    return header, rows


def _time(row: dict[str, str]) -> datetime:
    return datetime(int(row["YY"]), int(row["MM"]), int(row["DD"]),
                    int(row["hh"]), int(row["mm"]), tzinfo=timezone.utc)


def parse_spec(text: str) -> list[dict]:
    """Parse a .spec file into observations, newest first."""
    header, rows = _rows(text)
    out = []
    for parts in rows[:HISTORY_ROWS]:
        if len(parts) < len(header):
            continue
        r = dict(zip(header, parts))
        # MWD (degrees, at the dominant period) is finer than the 16-point SwD label;
        # use it for the swell train when present.
        swell_dir = _num(r.get("MWD", "MM"))
        if swell_dir is None:
            swell_dir = _compass_to_deg(r.get("SwD", ""))
        out.append({
            "time": _time(r).isoformat(),
            "waveHeightFt": _ft(_num(r.get("WVHT", "MM"))),
            "swell": {"h": _ft(_num(r.get("SwH", "MM"))), "t": _num(r.get("SwP", "MM")), "dir": swell_dir},
            "windWave": {"h": _ft(_num(r.get("WWH", "MM"))), "t": _num(r.get("WWP", "MM")),
                         "dir": _compass_to_deg(r.get("WWD", ""))},
            "steepness": r.get("STEEPNESS") if r.get("STEEPNESS") not in (None, "MM", "N/A") else None,
        })
    return out


def parse_txt(text: str) -> dict | None:
    """Latest water temperature (°F) from a standard-met .txt file."""
    header, rows = _rows(text)
    for parts in rows[:6]:  # newest few rows; WTMP is sometimes MM on one row
        if len(parts) < len(header):
            continue
        r = dict(zip(header, parts))
        c = _num(r.get("WTMP", "MM"))
        if c is not None:
            return {"time": _time(r).isoformat(), "waterTempF": round(c * 9 / 5 + 32, 1)}
    return None


# ---------------------------------------------------------------- network

def _get(url: str, timeout: float = 15.0) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as res:  # noqa: S310 (fixed https host)
        return res.read().decode("utf-8", errors="replace")


def fetch_buoy(station: str) -> dict:
    name, cdip, lat, lon = BUOYS[station]
    result: dict = {"id": station, "name": name, "cdip": cdip, "lat": lat, "lon": lon,
                    "latest": None, "history": [], "water": None, "error": None}
    try:
        obs = parse_spec(_get(f"{NDBC_BASE}/{station}.spec"))
        result["history"] = obs
        result["latest"] = obs[0] if obs else None
    except Exception as exc:  # one buoy failing must not sink the rest
        log.warning("spec fetch/parse failed for %s: %s", station, exc)
        result["error"] = f"spec: {exc}"
    try:
        result["water"] = parse_txt(_get(f"{NDBC_BASE}/{station}.txt"))
    except Exception as exc:
        log.warning("txt fetch/parse failed for %s: %s", station, exc)
        result["error"] = (result["error"] + "; " if result["error"] else "") + f"txt: {exc}"
    return result


def fetch_all() -> dict:
    buoys = {sid: fetch_buoy(sid) for sid in BUOYS}
    ok = sum(1 for b in buoys.values() if b["latest"])
    log.info("buoy refresh: %d/%d buoys have data", ok, len(buoys))
    return {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "source": "NOAA NDBC real-time (CDIP/Scripps buoys)",
        "units": {"height": "ft", "period": "s", "direction": "deg from (true)", "temp": "F"},
        "buoys": buoys,
    }
