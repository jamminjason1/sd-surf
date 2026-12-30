// Pure functions that turn raw ocean/wind numbers into surf-speak.
// No DOM, no network: easy to unit test (see tests/surf.test.js).

const COMPASS = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];

export function compass(deg) {
  if (deg == null || Number.isNaN(deg)) return '—';
  return COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

// Smallest angle between two bearings, 0..180.
export function angleDiff(a, b) {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

// How much of a swell reaches the spot, given where it comes from.
// Default: head-on (within 45° of `faces`) = full, fading to a sliver at 90°, blocked beyond.
// Spots shadowed by headlands set `window: [from, to]` (clockwise, degrees): full inside,
// fading to almost nothing `taper` degrees outside it. That captures asymmetric blocking,
// e.g. Point La Jolla shadowing W–NW swell at Tourmaline.
export function exposure(swellDir, faces, window = null, taper = 30) {
  if (window) {
    const [from, to] = window;
    const span = ((to - from) % 360 + 360) % 360;
    const into = ((swellDir - from) % 360 + 360) % 360;
    if (into <= span) return 1;
    const outside = Math.min(angleDiff(swellDir, from), angleDiff(swellDir, to));
    return outside >= taper ? 0.05 : 1 - (outside / taper) * 0.95;
  }
  const d = angleDiff(swellDir, faces);
  if (d <= 45) return 1;
  if (d <= 90) return 1 - ((d - 45) / 45) * 0.85;
  return 0.05;
}

// Longer-period swell carries more energy and stands up taller on the reef;
// short-period wind swell breaks smaller than its offshore height suggests.
// Calibrated against Surfline + buoy (2026-12-29: 7.6 ft Hs at Torrey Pines -> Crystal Pier 6-8 ft).
// 8s ≈ 0.7x, 10s ≈ 0.8x, 12.5s ≈ 0.93x, 16s ≈ 1.1x, 19s+ ≈ 1.25x.
export function periodFactor(period) {
  if (!period) return 0.8;
  return Math.min(1.25, Math.max(0.6, 0.3 + period * 0.05));
}

// Rough breaking-wave (face) height in feet from up to two swell trains.
// Each train: { h: ft, t: seconds, dir: degrees-from }.
// Trains combine by energy (root-sum-square), not by simple addition.
export function estimateSurf(trains, spot) {
  let energy = 0;
  for (const s of trains) {
    if (!s || s.h == null || s.dir == null) continue;
    const ft = s.h * periodFactor(s.t) * exposure(s.dir, spot.faces, spot.window) * (spot.boost ?? 1);
    energy += ft * ft;
  }
  return Math.sqrt(energy);
}

// "2–3 ft" style range shown to the user (about ±15%, like a surf report).
export function heightRange(ft) {
  if (ft == null || Number.isNaN(ft)) return { lo: null, hi: null, label: '—' };
  if (ft < 0.75) return { lo: 0, hi: 1, label: 'Flat' };
  const lo = Math.max(1, Math.round(ft * 0.85));
  const hi = Math.max(lo + 1, Math.round(ft * 1.15));
  return { lo, hi, label: `${lo}–${hi}` };
}

// Wind relative to the beach. Offshore = blowing from land out to sea.
export function windType(windDir, speed, faces) {
  if (speed == null || windDir == null) return 'unknown';
  if (speed < 5) return 'glassy';
  const fromLand = (faces + 180) % 360;
  if (angleDiff(windDir, fromLand) <= 45) return 'offshore';
  if (angleDiff(windDir, faces) <= 45) return 'onshore';
  return 'cross';
}

export const RATINGS = ['Flat', 'Poor', 'Poor–fair', 'Fair', 'Fair–good', 'Good', 'Epic'];

// 0..6 index into RATINGS. Size sets the ceiling, wind pulls it down (or up).
export function rate(ft, windKind, speed) {
  if (ft == null) return null;
  let score;
  if (ft < 0.75) return 0;
  else if (ft < 1.5) score = 1;
  else if (ft < 2.5) score = 2;
  else if (ft < 4) score = 3;
  else if (ft < 6) score = 4;
  else score = 4.5;

  const s = speed ?? 0;
  if (windKind === 'glassy') score += 1;
  else if (windKind === 'offshore') score += s < 15 ? 1 : 0;
  else if (windKind === 'cross') score -= s < 12 ? 0.5 : 1.5;
  else if (windKind === 'onshore') score -= s < 10 ? 1 : 2;

  return Math.max(1, Math.min(6, Math.round(score)));
}

// Given sorted hi/lo tide events [{t: Date, v: ft, type: 'H'|'L'}] and now,
// return the next event and whether the tide is rising.
export function tideState(events, now = new Date()) {
  const next = events.find(e => e.t > now) ?? null;
  return { next, rising: next ? next.type === 'H' : null };
}

// ---------- buoy vs model ----------

// How much bigger (>1) or smaller (<1) the buoy reads than the model predicted at the
// same place and time. Compare TOTAL significant wave height (Hs): buoy and model define
// "swell" vs "wind wave" differently, so comparing those partitions gives false ratios.
// Ignores tiny seas (ratios are noise) and caps the nudge at ±50%.
export function biasRatio(buoyFt, modelFt) {
  if (buoyFt == null || modelFt == null || buoyFt < 1 || modelFt < 1) return null;
  return Math.min(1.5, Math.max(0.67, buoyFt / modelFt));
}

// Correction multiplier for a forecast hour: full strength now, fading linearly
// to no correction after `fadeHours` (the model's own skill takes over).
export function biasFactor(ratio, hoursAhead, fadeHours = 12) {
  if (ratio == null) return 1;
  const w = Math.max(0, 1 - Math.max(0, hoursAhead) / fadeHours);
  return 1 + (ratio - 1) * w;
}
