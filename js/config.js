// Spot configuration. Edit this file to add, remove or tune spots.
//
// beach:  where the wind is measured (on the sand).
// swell:  a point a few km offshore where the wave model has ocean data
//         (wave-model cells on land return nulls).
// faces:  compass bearing the beach looks out toward (degrees). A swell
//         arriving FROM this bearing hits the spot head-on.
// boost:  local multiplier for spots that focus swell (Blacks sits on a
//         submarine canyon) or shrink it (sheltered spots). 1 = neutral.
// cam:    optional link-out to a public camera page.

export const SPOTS = [
  { id: 'oceanside', name: 'Oceanside Pier', area: 'North County',
    beach: { lat: 33.1934, lon: -117.3866 }, swell: { lat: 33.18, lon: -117.43 },
    faces: 245, boost: 1.0 },
  { id: 'cardiff', name: 'Cardiff Reef', area: 'North County',
    beach: { lat: 33.0146, lon: -117.2826 }, swell: { lat: 33.01, lon: -117.33 },
    faces: 250, boost: 1.0 },
  { id: 'blacks', name: "Black's Beach", area: 'La Jolla',
    beach: { lat: 32.8790, lon: -117.2530 }, swell: { lat: 32.88, lon: -117.30 },
    faces: 265, boost: 1.3 },
  { id: 'pb', name: 'Pacific Beach', area: 'Central',
    beach: { lat: 32.7966, lon: -117.2560 }, swell: { lat: 32.79, lon: -117.30 },
    faces: 255, boost: 1.0 },
  { id: 'ob', name: 'Ocean Beach', area: 'Central',
    beach: { lat: 32.7495, lon: -117.2520 }, swell: { lat: 32.75, lon: -117.30 },
    faces: 265, boost: 1.0 },
  { id: 'ib', name: 'Imperial Beach', area: 'South Bay',
    beach: { lat: 32.5790, lon: -117.1340 }, swell: { lat: 32.58, lon: -117.18 },
    faces: 255, boost: 1.0 },
];

// NOAA CO-OPS tide station 9410230 = La Jolla (Scripps Pier).
// Tide timing differs only by minutes along the SD coast.
export const TIDE_STATION = { id: '9410230', name: 'La Jolla' };

export const TIMEZONE = 'America/Los_Angeles';
export const FORECAST_DAYS = 3;
export const CACHE_KEY = 'sdsurf:data:v1';
export const STALE_AFTER_MIN = 30; // refetch if cached data is older than this
