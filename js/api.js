// Data fetching: Open-Meteo (swell + wind) and NOAA CO-OPS (tides).
// All three APIs are free, keyless and CORS-enabled, so the browser can call
// them directly. No backend needed for Phase 1.

import { SPOTS, TIDE_STATION, TIMEZONE, FORECAST_DAYS, BUOYS, BUOY_API } from './config.js';

const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';
const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
const TIDES_URL = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter';

const MARINE_VARS = [
  'wave_height', 'wind_wave_height',
  'swell_wave_height', 'swell_wave_period', 'swell_wave_direction',
  'secondary_swell_wave_height', 'secondary_swell_wave_period', 'secondary_swell_wave_direction',
  'sea_surface_temperature',
];
const WIND_VARS = ['wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'];

async function getJSON(url, label, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
    const body = await res.json();
    if (body?.error) throw new Error(`${label}: ${body.reason ?? body.error?.message ?? 'API error'}`);
    return body;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`${label}: timed out`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const coords = key => ({
  latitude: SPOTS.map(s => s[key].lat).join(','),
  longitude: SPOTS.map(s => s[key].lon).join(','),
});
const BUOY_IDS = Object.keys(BUOYS);

// Open-Meteo returns a single object for one location, an array for several.
const asArray = x => (Array.isArray(x) ? x : [x]);

// Spot points first, then one point per buoy (so we can compare model vs buoy).
export async function fetchMarine() {
  const pts = [...SPOTS.map(s => s.swell), ...BUOY_IDS.map(id => BUOYS[id])];
  const q = new URLSearchParams({
    latitude: pts.map(p => p.lat).join(','),
    longitude: pts.map(p => p.lon).join(','),
    hourly: MARINE_VARS.join(','),
    length_unit: 'imperial',
    cell_selection: 'sea',
    timezone: TIMEZONE,
    forecast_days: FORECAST_DAYS,
  });
  const all = asArray(await getJSON(`${MARINE_URL}?${q}`, 'Swell forecast'));
  const atBuoys = {};
  BUOY_IDS.forEach((id, i) => { atBuoys[id] = all[SPOTS.length + i] ?? null; });
  return { spots: all.slice(0, SPOTS.length), atBuoys };
}

// Our Azure Function: latest Scripps buoy readings, already parsed to JSON.
export async function fetchBuoys() {
  if (!BUOY_API) return null;
  return getJSON(BUOY_API, 'Buoys', 20000); // allow for a serverless cold start
}

export async function fetchWind() {
  const q = new URLSearchParams({
    ...coords('beach'),
    hourly: WIND_VARS.join(','),
    current: [...WIND_VARS, 'temperature_2m', 'weather_code'].join(','),
    wind_speed_unit: 'mph',
    temperature_unit: 'fahrenheit',
    timezone: TIMEZONE,
    forecast_days: FORECAST_DAYS,
  });
  return asArray(await getJSON(`${WEATHER_URL}?${q}`, 'Wind forecast'));
}

function ymd(d) {
  // Local date as YYYYMMDD (NOT toISOString, which is UTC).
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

export async function fetchTides(now = new Date()) {
  const base = {
    product: 'predictions', station: TIDE_STATION.id, datum: 'MLLW',
    units: 'english', time_zone: 'lst_ldt', format: 'json',
    application: 'sd_surf_dashboard', begin_date: ymd(now), range: String(FORECAST_DAYS * 24),
  };
  const [hilo, hourly] = await Promise.all([
    getJSON(`${TIDES_URL}?${new URLSearchParams({ ...base, interval: 'hilo' })}`, 'Tides'),
    getJSON(`${TIDES_URL}?${new URLSearchParams({ ...base, interval: 'h' })}`, 'Tide curve'),
  ]);
  // NOAA times are local "YYYY-MM-DD HH:MM"; parse as local, not UTC.
  const parse = rows => (rows ?? []).map(r => ({ t: parseLocal(r.t), v: Number(r.v), type: r.type }));
  return { events: parse(hilo.predictions), curve: parse(hourly.predictions) };
}

// "2026-12-17 04:12" or "2026-12-17T04:00" → local Date.
export function parseLocal(s) {
  const [d, t = '00:00'] = s.replace('T', ' ').split(' ');
  const [y, m, day] = d.split('-').map(Number);
  const [hh, mm] = t.split(':').map(Number);
  return new Date(y, m - 1, day, hh, mm);
}

// Fetch everything in parallel. One failing source doesn't sink the others.
export async function fetchAll() {
  const [marine, wind, tides, buoys] = await Promise.allSettled([fetchMarine(), fetchWind(), fetchTides(), fetchBuoys()]);
  const errors = [marine, wind, tides, buoys].filter(r => r.status === 'rejected').map(r => r.reason.message);
  if (errors.length) console.warn('[sd-surf] partial data:', errors);
  return {
    fetchedAt: Date.now(),
    spotIds: SPOTS.map(s => s.id), // cache is only valid for this exact spot list
    marine: marine.value?.spots ?? null,
    marineAtBuoys: marine.value?.atBuoys ?? null,
    buoys: buoys.value ?? null,
    wind: wind.value ?? null,
    tides: tides.value ? { events: tides.value.events.map(e => ({ ...e, t: +e.t })), curve: tides.value.curve.map(e => ({ ...e, t: +e.t })) } : null,
    errors,
  };
}
