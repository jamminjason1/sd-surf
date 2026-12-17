// Combines raw API responses into one view model per spot.

import { SPOTS } from './config.js';
import { estimateSurf, heightRange, windType, rate, compass } from './surf.js';
import { parseLocal } from './api.js';

const toF = (v, unit) => (v == null ? null : unit && unit.includes('C') ? v * 9 / 5 + 32 : v);

// Index of the hourly slot containing `now` (last slot that has started).
export function hourIndex(times, now = new Date()) {
  let idx = 0;
  for (let i = 0; i < times.length; i++) {
    if (parseLocal(times[i]) <= now) idx = i; else break;
  }
  return idx;
}

function slot(spot, m, w, i) {
  const H = m?.hourly ?? {};
  const W = w?.hourly ?? {};
  const primary = { h: H.swell_wave_height?.[i], t: H.swell_wave_period?.[i], dir: H.swell_wave_direction?.[i] };
  const secondary = { h: H.secondary_swell_wave_height?.[i], t: H.secondary_swell_wave_period?.[i], dir: H.secondary_swell_wave_direction?.[i] };
  const hasSwell = primary.h != null;
  const ft = hasSwell ? estimateSurf([primary, secondary], spot) : null;
  const wind = { speed: W.wind_speed_10m?.[i] ?? null, gust: W.wind_gusts_10m?.[i] ?? null, dir: W.wind_direction_10m?.[i] ?? null };
  const kind = windType(wind.dir, wind.speed, spot.faces);
  return {
    time: H.time?.[i] ?? W.time?.[i],
    ft, range: heightRange(ft), primary, secondary, wind, windKind: kind,
    rating: rate(ft, kind, wind.speed),
  };
}

export function buildSpots(data, now = new Date()) {
  return SPOTS.map((spot, n) => {
    const m = data.marine?.[n];
    const w = data.wind?.[n];
    const times = m?.hourly?.time ?? w?.hourly?.time ?? [];
    const i = hourIndex(times, now);

    const current = slot(spot, m, w, i);
    // Prefer the "current" wind block for right-now conditions.
    if (w?.current) {
      current.wind = { speed: w.current.wind_speed_10m, gust: w.current.wind_gusts_10m, dir: w.current.wind_direction_10m };
      current.windKind = windType(current.wind.dir, current.wind.speed, spot.faces);
      current.rating = rate(current.ft, current.windKind, current.wind.speed);
    }

    // Next 24h at 3-hour steps for the detail strip.
    const next = [];
    for (let k = i; k < Math.min(times.length, i + 24); k += 3) next.push(slot(spot, m, w, k));

    // Daily outlook: best dawn-patrol hour (6–10am) per day.
    const days = [];
    for (let k = 0; k < times.length; k++) {
      const d = parseLocal(times[k]);
      if (d.getHours() !== 6) continue;
      const window = [6, 7, 8, 9, 10].map(h => k + h - 6).filter(j => j < times.length).map(j => slot(spot, m, w, j));
      const best = window.reduce((a, b) => ((b.rating ?? -1) > (a.rating ?? -1) ? b : a), window[0]);
      days.push({ date: d, ...best });
    }

    const H = m?.hourly ?? {};
    const water = toF(H.sea_surface_temperature?.[i], m?.hourly_units?.sea_surface_temperature);

    return {
      ...spot, current, next, days, water,
      airTemp: w?.current?.temperature_2m ?? null,
      swellLabel: s => (s?.h == null ? '—' : `${s.h.toFixed(1)} ft @ ${Math.round(s.t ?? 0)}s ${compass(s.dir)}`),
    };
  });
}
