// Spot configuration. Edit this file to add, remove or tune spots.
//
// beach:  where the wind is measured (on the sand).
// swell:  a point a few km offshore where the wave model has ocean data
//         (wave-model cells on land return nulls).
// faces:  compass bearing the beach looks out toward (degrees). A swell
//         arriving FROM this bearing hits the spot head-on.
// window: optional [from, to] swell window for spots shadowed by headlands
//         (overrides the symmetric cone around `faces`).
// boost:  local multiplier for spots that focus swell (Blacks sits on a
//         submarine canyon) or shrink it (sheltered spots). 1 = neutral.
// buoy:   NDBC id of the reference buoy (see BUOYS below).
// cam:    optional link-out to a public camera page (cam2 for a second one).
//         Linked, not embedded: these streams belong to their owners.

export const SPOTS = [
  { id: 'oceanside', buoy: '46224', name: 'Oceanside Pier', area: 'North County',
    beach: { lat: 33.1934, lon: -117.3866 }, swell: { lat: 33.18, lon: -117.43 },
    faces: 245, boost: 1.0 },
  { id: 'warmwater', buoy: '46224', name: 'Warm Water Jetty', area: 'Carlsbad',
    beach: { lat: 33.1385, lon: -117.3400 }, swell: { lat: 33.14, lon: -117.38 },
    faces: 255, boost: 1.0 }, // jetty at the Agua Hedionda outlet; sand peaks both sides
  { id: 'terramar', buoy: '46224', name: 'Terramar', area: 'Carlsbad',
    beach: { lat: 33.1262, lon: -117.3325 }, swell: { lat: 33.12, lon: -117.37 },
    faces: 245, boost: 1.0 }, // reef/point at Cerezo Dr
  { id: 'cardiff', buoy: '46225', name: 'Cardiff Reef', area: 'North County',
    beach: { lat: 33.0146, lon: -117.2826 }, swell: { lat: 33.01, lon: -117.33 },
    faces: 250, boost: 1.0 },
  { id: 'blacks', buoy: '46225', name: "Black's Beach", area: 'La Jolla',
    beach: { lat: 32.8790, lon: -117.2530 }, swell: { lat: 32.88, lon: -117.30 },
    faces: 265, boost: 1.3 },
  { id: 'tourmaline', buoy: '46225', name: "Tourmaline (Old Man's)", area: 'Pacific Beach',
    beach: { lat: 32.8053, lon: -117.2622 }, swell: { lat: 32.80, lon: -117.30 },
    faces: 240, boost: 0.85, // reef break, softer and longboard-friendly
    // Point La Jolla shadows W–NW swell here; open to S–WSW. Full 185–265°, gone by ~295°.
    window: [185, 265],
    cam: 'https://hdontap.com/stream/186699/pacific-beach-live-surf-webcam/',
    camLabel: 'Pacific Terrace cam (just south)' },
  { id: 'crystal', buoy: '46225', name: 'Crystal Pier', area: 'Pacific Beach',
    beach: { lat: 32.7969, lon: -117.2578 }, swell: { lat: 32.79, lon: -117.30 },
    faces: 255, boost: 1.0,
    cam: 'https://hdontap.com/stream/186699/pacific-beach-live-surf-webcam/',
    camLabel: 'Pacific Terrace cam (north of pier)',
    cam2: 'https://hdontap.com/stream/475932/mission-beach-and-crystal-pier-live-cam/',
    cam2Label: 'Mission Beach & Crystal Pier cam' },
  { id: 'ob', buoy: '46232', name: 'Ocean Beach', area: 'Central',
    beach: { lat: 32.7495, lon: -117.2520 }, swell: { lat: 32.75, lon: -117.30 },
    faces: 265, boost: 1.0 },
  { id: 'ib', buoy: '46232', name: 'Imperial Beach', area: 'South Bay',
    beach: { lat: 32.5790, lon: -117.1340 }, swell: { lat: 32.58, lon: -117.18 },
    faces: 255, boost: 1.0 },
];

// NOAA CO-OPS tide station 9410230 = La Jolla (Scripps Pier).
// Tide timing differs only by minutes along the SD coast.
export const TIDE_STATION = { id: '9410230', name: 'La Jolla' };

// Scripps/CDIP buoys, served by our Azure Function (backend/). Coordinates let us ask
// the wave model what it predicted at each buoy, to measure how far off it is.
export const BUOYS = {
  '46224': { name: 'Oceanside Offshore', lat: 33.179, lon: -117.471 },
  '46225': { name: 'Torrey Pines Outer', lat: 32.933, lon: -117.391 },
  '46232': { name: 'Point Loma South', lat: 32.530, lon: -117.431 },
};

// Set after deploying the backend (Bicep output "buoyApiUrl"). Empty = buoys off.
export const BUOY_API = 'https://func-sdsurf-silq2g5clvwue.azurewebsites.net/api/buoys';
export const BUOY_FRESH_MIN = 90;      // older readings aren't used for "now"
export const BIAS_FADE_HOURS = 12;     // forecast correction fades to zero over this

export const TIMEZONE = 'America/Los_Angeles';
export const FORECAST_DAYS = 3;
export const CACHE_KEY = 'sdsurf:data:v3';
export const STALE_AFTER_MIN = 30; // refetch if cached data is older than this
