// Combines raw API responses into one view model per spot.
//
// Phase 2 blend: the model knows how swell wraps into each spot; the buoys know how big
// it really is. So: ratio = buoy / model (both at the buoy), applied to the spot's model
// swell at full strength now and fading to zero over BIAS_FADE_HOURS.

import { SPOTS, BUOYS, BUOY_FRESH_MIN, BIAS_FADE_HOURS } from './config.js';
import { estimateSurf, heightRange, windType, rate, compass, biasRatio, biasFactor } from './surf.js';
import { parseLocal } from './api.js';

const toF = (v, unit) => (v == null ? null : unit && unit.includes('C') ? v * 9 / 5 + 32 : v);
const scale = (train, f) => (train?.h == null ? train : { ...train, h: train.h * f });

// Index of the hourly slot containing `now` (last slot that has started).
export function hourIndex(times, now = new Date()) {
  let idx = 0;
  for (let i = 0; i < times.length; i++) {
    if (parseLocal(times[i]) <= now) idx = i; else break;
  }
  return idx;
}

// Everything we know about one buoy: latest reading, age, and model bias there.
export function buoyInfo(id, data, now = new Date()) {
  const b = data.buoys?.buoys?.[id];
  const latest = b?.latest;
  if (!latest?.swell || latest.swell.h == null || latest.waveHeightFt == null) return null;

  const obsTime = new Date(latest.time);
  const ageMin = Math.round((now - obsTime) / 60000);
  const m = data.marineAtBuoys?.[id];
  const times = m?.hourly?.time ?? [];
  // Total Hs at the buoy: the like-for-like comparison (see biasRatio).
  const modelHs = times.length ? m.hourly.wave_height?.[hourIndex(times, obsTime)] : null;
  const fresh = ageMin <= BUOY_FRESH_MIN;
  const water = b.water && (now - new Date(b.water.time)) < 3 * 3600_000 ? b.water.waterTempF : null;

  return {
    id, name: b.name ?? BUOYS[id]?.name ?? id, latest, ageMin, fresh, water,
    buoyHs: latest.waveHeightFt,
    modelHs: modelHs ?? null,
    ratio: fresh ? biasRatio(latest.waveHeightFt, modelHs) : null,
    history: (b.history ?? []).filter(o => o.swell?.h != null),
  };
}

function slot(spot, m, w, i, factor = 1) {
  const H = m?.hourly ?? {};
  const W = w?.hourly ?? {};
  const primary = scale({ h: H.swell_wave_height?.[i], t: H.swell_wave_period?.[i], dir: H.swell_wave_direction?.[i] }, factor);
  const secondary = scale({ h: H.secondary_swell_wave_height?.[i], t: H.secondary_swell_wave_period?.[i], dir: H.secondary_swell_wave_direction?.[i] }, factor);
  const ft = primary.h != null ? estimateSurf([primary, secondary], spot) : null;
  const wind = { speed: W.wind_speed_10m?.[i] ?? null, gust: W.wind_gusts_10m?.[i] ?? null, dir: W.wind_direction_10m?.[i] ?? null };
  const kind = windType(wind.dir, wind.speed, spot.faces);
  const ww = H.wind_wave_height?.[i], sw = H.swell_wave_height?.[i];
  const chop = ww != null && sw > 0.3 ? ww / sw : null;
  return {
    time: H.time?.[i] ?? W.time?.[i],
    ft, range: heightRange(ft), primary, secondary, wind, windKind: kind, chop,
    rating: rate(ft, kind, wind.speed, wind.gust, chop), source: 'model',
  };
}

export function buildSpots(data, now = new Date()) {
  const buoyCache = {};
  return SPOTS.map((spot, n) => {
    const m = data.marine?.[n];
    const w = data.wind?.[n];
    const times = m?.hourly?.time ?? w?.hourly?.time ?? [];
    const i = hourIndex(times, now);
    const buoy = spot.buoy ? (buoyCache[spot.buoy] ??= buoyInfo(spot.buoy, data, now)) : null;
    const ratio = buoy?.ratio ?? null;
    const f = k => biasFactor(ratio, k - i, BIAS_FADE_HOURS); // hours ahead of now

    const current = slot(spot, m, w, i, f(i));
    // The buoys sit miles offshore, so their reading isn't dropped onto the beach as-is.
    // Instead the model's swell at this spot is scaled by the buoy-measured bias (f(i) above).
    if (ratio != null) current.source = 'buoy-corrected';
    if (w?.current) {
      current.wind = { speed: w.current.wind_speed_10m, gust: w.current.wind_gusts_10m, dir: w.current.wind_direction_10m };
      current.windKind = windType(current.wind.dir, current.wind.speed, spot.faces);
    }
    // Measured chop beats modelled chop for right now.
    const bl = buoy?.fresh ? buoy.latest : null;
    if (bl?.windWave?.h != null && bl.swell.h > 0.3) current.chop = bl.windWave.h / bl.swell.h;
    current.rating = rate(current.ft, current.windKind, current.wind.speed, current.wind.gust, current.chop);

    // Next 24h at 3-hour steps for the detail strip (bias-corrected).
    const next = [];
    for (let k = i; k < Math.min(times.length, i + 24); k += 3) next.push(k === i ? current : slot(spot, m, w, k, f(k)));

    // Daily outlook: best dawn-patrol hour (6–10am) per day.
    const days = [];
    for (let k = 0; k < times.length; k++) {
      const d = parseLocal(times[k]);
      if (d.getHours() !== 6) continue;
      const window = [6, 7, 8, 9, 10].map(h => k + h - 6).filter(j => j < times.length).map(j => slot(spot, m, w, j, f(j)));
      const best = window.reduce((a, b) => ((b.rating ?? -1) > (a.rating ?? -1) ? b : a), window[0]);
      days.push({ date: d, ...best });
    }

    const H = m?.hourly ?? {};
    const modelWater = toF(H.sea_surface_temperature?.[i], m?.hourly_units?.sea_surface_temperature);

    return {
      ...spot, current, next, days, buoy,
      water: buoy?.water ?? modelWater,
      waterSource: buoy?.water != null ? 'buoy' : 'model',
      airTemp: w?.current?.temperature_2m ?? null,
      swellLabel: s => (s?.h == null ? '—' : `${s.h.toFixed(1)} ft @ ${Math.round(s.t ?? 0)}s ${compass(s.dir)}`),
    };
  });
}
