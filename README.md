# SD Surf

A quick-glance San Diego surf dashboard: estimated wave height, rating, swell, wind, tide and water temp for six spots. It's a static Progressive Web App (PWA), so there's no server to run, and you can add it to your phone's home screen like a native app.

## Architecture (Phase 1)

```
Phone browser ──► GitHub Pages (static files: HTML/CSS/JS)
      │
      ├──► Open-Meteo Marine API   (swell height/period/direction, water temp)
      ├──► Open-Meteo Forecast API (wind speed/direction/gusts, air temp)
      └──► NOAA CO-OPS API         (tide predictions, La Jolla 9410230)
```

All three APIs are free, need no key, and allow browser (CORS) requests, so the browser calls them directly. Requests for all six spots are batched: one call per API, not one per spot.

| File | Job |
|---|---|
| `js/config.js` | Spots (coordinates, which way each beach faces, canyon boost), tide station. **Edit this to add spots.** |
| `js/api.js` | Fetching, timeouts and error handling. One failing source doesn't take down the others (`Promise.allSettled`). |
| `js/surf.js` | Pure surf math: swell exposure, period factor, height estimate, wind type, rating. No DOM, unit tested. |
| `js/model.js` | Joins API responses into one view model per spot (now, next 24h, 3-day dawn outlook). |
| `js/main.js` | Rendering, localStorage cache (instant load, works offline), refresh logic. |
| `sw.js` | Service worker: caches the app shell so it opens instantly and offline. |
| `tests/` | `node:test` unit tests for the surf math. |

## How the height estimate works

Open-Meteo gives open-ocean swell a few km offshore. To turn that into a rough breaking-wave (face) height at a beach:

1. **Exposure.** Swell arriving within 45° of the direction the beach faces counts fully, fades out by 90°, and is blocked beyond that.
2. **Period factor.** Longer-period swell stands up taller (8s ≈ 1.0×, 14s ≈ 1.3×, 18s+ ≈ 1.5×).
3. **Spot boost.** Black's sits on a submarine canyon, so it gets 1.3×.
4. Primary and secondary swells combine by energy (root-sum-square).

**Rating** = a size score adjusted by wind: offshore or glassy bumps it up, onshore knocks it down. These are heuristics, and tuning them against what you actually see in the water is the fun part.

## Run locally

```bash
npm test          # unit tests (Node 18+)
npm run serve     # http://localhost:8080
```

## Deploy (GitHub Pages)

1. Create a repo and push this folder to `main`.
2. In the repo, go to **Settings → Pages → Source: Deploy from a branch → `main` / root**.
3. After about a minute it's live at `https://<you>.github.io/<repo>/`.
4. On iPhone, open it in Safari, tap **Share → Add to Home Screen**. On Android/Chrome, use **⋮ → Add to Home screen** (or Install app).

After changing files, bump `VERSION` in `sw.js` so phones pick up the new app shell.

## Roadmap

- **Phase 2:** Live buoy observations (CDIP/NDBC). Those feeds don't allow browser requests, so this needs a small backend: an Azure Function on a timer that fetches, parses and caches JSON. It's the natural reason to add a backend and IaC.
- **Phase 3:** Camera links/embeds (public streams only), a "best spot right now" sort, and alerts when a spot hits Good.
