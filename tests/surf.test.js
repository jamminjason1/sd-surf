// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { angleDiff, compass, exposure, estimateSurf, heightRange, windType, rate, tideState, biasRatio, biasFactor, RATINGS } from '../js/surf.js';
import { parseLocal } from '../js/api.js';

const blacks = { faces: 265, boost: 1.3 };
const pb = { faces: 255, boost: 1 };

test('angleDiff wraps around north', () => {
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(10, 350), 20);
  assert.equal(angleDiff(0, 180), 180);
});

test('compass labels', () => {
  assert.equal(compass(0), 'N');
  assert.equal(compass(205), 'SSW');
  assert.equal(compass(359), 'N');
  assert.equal(compass(null), '—');
});

test('swell from behind the coast is blocked', () => {
  assert.equal(exposure(80, 255), 0.05);   // east swell can't reach a west-facing beach
  assert.equal(exposure(255, 255), 1);
});

test('long-period head-on swell reads bigger than short-period', () => {
  const longP = estimateSurf([{ h: 3, t: 15, dir: 260 }], pb);
  const shortP = estimateSurf([{ h: 3, t: 7, dir: 260 }], pb);
  assert.ok(longP > shortP);
});

test("Black's canyon boost", () => {
  const s = [{ h: 3, t: 14, dir: 265 }];
  assert.ok(estimateSurf(s, blacks) > estimateSurf(s, pb));
});

test('two swells combine by energy, not addition', () => {
  const a = estimateSurf([{ h: 2, t: 10, dir: 255 }], pb);
  const both = estimateSurf([{ h: 2, t: 10, dir: 255 }, { h: 2, t: 10, dir: 255 }], pb);
  assert.ok(Math.abs(both - a * Math.SQRT2) < 1e-9);
});

test('missing data is ignored, not NaN', () => {
  assert.equal(estimateSurf([{ h: null, t: 10, dir: 255 }], pb), 0);
  assert.equal(heightRange(null).label, '—');
});

test('heightRange buckets', () => {
  assert.equal(heightRange(0.4).label, 'Flat');
  assert.equal(heightRange(3).label, '3–4');
  assert.equal(heightRange(5).label, '4–6');
  assert.equal(heightRange(2.1).label, '2–3');
});

test('wind relative to a west-facing beach', () => {
  assert.equal(windType(75, 8, 255), 'offshore');  // ENE blows from land
  assert.equal(windType(260, 12, 255), 'onshore'); // W blows from sea
  assert.equal(windType(180, 10, 255), 'cross');
  assert.equal(windType(260, 3, 255), 'glassy');
});

test('rating: wind changes the call', () => {
  assert.ok(rate(3, 'offshore', 8) > rate(3, 'onshore', 15));
  assert.equal(rate(0.3, 'glassy', 2), 0);
});

const R = i => RATINGS[i];
test('rating: overhead swell + onshore wind is not good (2026-12-30 Crystal Pier)', () => {
  assert.equal(R(rate(7, 'onshore', 12, 18)), 'Poor–fair');
  assert.equal(R(rate(7, 'onshore', 7, 9, 0.9)), 'Poor–fair');   // light onshore, but wind chop as big as the swell
  assert.equal(R(rate(7, 'cross', 14, 20)), 'Poor–fair');
  assert.equal(R(rate(7, 'onshore', 20, 28)), 'Poor');
});

test('rating: clean conditions still score well', () => {
  assert.equal(R(rate(7, 'offshore', 8, 12)), 'Good');
  assert.equal(R(rate(3, 'glassy', 2, 4)), 'Fair–good');
  assert.equal(R(rate(5, 'offshore', 30, 40)), 'Fair');          // howling offshore: clean but hard to get in
});

test('gusts count toward effective wind', () => {
  assert.ok(rate(5, 'cross', 7, 22) < rate(5, 'cross', 7, 8));
});

test('tideState finds the next event', () => {
  const t = h => new Date(2026, 11, 17, h);
  const ev = [{ t: t(4), v: 5, type: 'H' }, { t: t(11), v: 0.2, type: 'L' }, { t: t(17), v: 4, type: 'H' }];
  const s = tideState(ev, t(12));
  assert.equal(s.next.type, 'H');
  assert.equal(s.rising, true);
});

test('parseLocal treats NOAA and Open-Meteo times as local', () => {
  const d = parseLocal('2026-12-17 04:12');
  assert.equal(d.getHours(), 4);
  assert.equal(d.getMinutes(), 12);
  assert.equal(parseLocal('2026-12-17T15:00').getHours(), 15);
});

test('biasRatio clamps and ignores tiny swell', () => {
  assert.equal(biasRatio(3.6, 3), 1.2);
  assert.equal(biasRatio(10, 2), 1.5);      // clamped
  assert.equal(biasRatio(2, 10), 0.67);     // clamped
  assert.equal(biasRatio(0.8, 2), null);    // too small to trust
  assert.equal(biasRatio(null, 2), null);
});

test('biasFactor fades out over the fade window', () => {
  assert.equal(biasFactor(1.2, 0), 1.2);
  assert.ok(Math.abs(biasFactor(1.2, 6) - 1.1) < 1e-9);
  assert.equal(biasFactor(1.2, 12), 1);
  assert.equal(biasFactor(1.2, 30), 1);
  assert.equal(biasFactor(null, 0), 1);
});

test('swell window shadows NW swell at Tourmaline but keeps south swell', () => {
  const win = [185, 265];
  assert.equal(exposure(210, 240, win), 1);          // SSW: wide open
  assert.equal(exposure(265, 240, win), 1);          // edge of window
  assert.ok(exposure(282, 240, win) < 0.5);          // WNW: mostly blocked
  assert.ok(exposure(282, 240, win) > 0.3);          //   ...but not zero
  assert.equal(exposure(300, 240, win), 0.05);       // NW: shadowed
  assert.ok(exposure(175, 240, win) > 0.6);          // S just outside: tapers gently
});

test('Tourmaline on a WNW day reads well under the open-coast number', () => {
  const tourmaline = { faces: 240, boost: 0.85, window: [185, 265] };
  const trains = [{ h: 5.25, t: 13.3, dir: 282 }, { h: 2.62, t: 9.9, dir: 292.5 }];
  const shadowed = estimateSurf(trains, tourmaline);
  const open = estimateSurf(trains, { faces: 240, boost: 0.85 });
  assert.ok(shadowed < open * 0.6);
  assert.equal(heightRange(shadowed).label, '2–3');
});

// Real-world calibration cases: buoy readings + what the beach/Surfline showed.
test('calibration 2026-12-29: Torrey Pines 7.6 ft Hs -> Crystal Pier 6–8 ft (Surfline 6–8)', () => {
  const crystal = { faces: 255, boost: 1 };
  const trains = [{ h: 6.56, t: 12.5, dir: 280 }, { h: 3.61, t: 9.9, dir: 270 }];
  assert.equal(heightRange(estimateSurf(trains, crystal)).label, '6–8');
});
