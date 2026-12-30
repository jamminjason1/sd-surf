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

1. **Exposure.** Swell arriving within 45° of the direction the beach faces counts fully, fades out by 90°, and is blocked beyond that. Spots in a headland's shadow set an explicit `window` instead. Tourmaline is open 185–265° and loses most W–NW swell to Point La Jolla.
2. **Period factor.** Longer-period swell stands up taller (8s ≈ 1.0×, 14s ≈ 1.3×, 18s+ ≈ 1.5×).
3. **Spot boost.** Black's sits on a submarine canyon, so it gets 1.3×.
4. Primary and secondary swells combine by energy (root-sum-square).

**Rating** = a size score (capped, because bigger isn't better past overhead), adjusted by:
- **Wind** by direction and *effective* speed, which weights gusts in (`max(avg, 0.7 × gust)`). Glassy or light offshore adds a step; onshore or cross takes off 1 to 4 steps as it builds; howling offshore costs one.
- **Chop**: wind-wave height ÷ swell height, from the buoy when fresh, otherwise the model. At 0.6× or more, the surf is lumpy and takes another hit.
- **Cap**: onshore or cross wind at 10 mph or more can't rate above Poor–fair, however big the swell.

These are heuristics, and tuning them against what you see in the water is the fun part. Real-world cases are locked in as tests in `tests/surf.test.js`.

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

## Phase 2: live Scripps buoys (Azure Functions)

```
NOAA NDBC (.spec/.txt) ──► Azure Function timer, every 15 min (Python)
                               │  parse → surf/buoys.json (Blob Storage, private)
Phone ──► GET /api/buoys ◄─────┘  HTTP function, CORS: github.io only
```

| Path | What |
|---|---|
| `backend/buoys.py` | Fetch and parse NDBC files (pure Python, stdlib only). |
| `backend/function_app.py` | `refresh_buoys` (timer) + `get_buoys` (HTTP). The HTTP function self-heals: if the blob is missing or older than 40 min, it refreshes inline. |
| `backend/tests/` | pytest with sample NDBC files: `cd backend && python -m pytest` |
| `infra/main.bicep` | Flex Consumption plan, storage (no shared keys, no public blobs), user-assigned managed identity + least-privilege RBAC, App Insights, CORS. |

**How buoys change the readings:** `ratio = buoy swell ÷ model swell` (both at the buoy, same time). The spot's model swell is multiplied by that ratio now, and the correction fades to zero over 12 h. Buoy water temperature replaces the model's. A reading older than 90 min is shown but not used.

### Deploy

Prereqs: [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) and [Azure Functions Core Tools v4](https://learn.microsoft.com/azure/azure-functions/functions-run-local). Your account needs **Owner** or **User Access Administrator** on the resource group, because the template creates role assignments. Contributor alone fails at that step.

```bash
az login
az account show -o table                                  # confirm the right subscription
az functionapp list-flexconsumption-locations -o table    # pick a region, e.g. westus3

az group create -n rg-sdsurf -l westus3
az bicep build -f infra/main.bicep                        # compile + lint
az deployment group what-if -g rg-sdsurf -f infra/main.bicep   # dry run: review what gets created
az deployment group create  -g rg-sdsurf -f infra/main.bicep --query properties.outputs

cd backend
func azure functionapp publish <functionAppName> --python   # name from the outputs above
curl <buoyApiUrl>                                         # first call fetches inline (~5 s)
```

Then set `BUOY_API` in `js/config.js` to `buoyApiUrl`, bump `VERSION` in `sw.js`, and push.

**Cost:** one timer run every 15 minutes is about 3,000 short executions a month, which is tiny on Flex Consumption. Log Analytics is capped at 1 GB/day. Set a $5 budget alert anyway (Cost Management → Budgets).

**Tear down:** `az group delete -n rg-sdsurf`

## Roadmap

- **Phase 2b:** GitHub Actions deploys the function with OIDC (no secrets), plus a budget resource in Bicep.
- **Phase 3:** Camera links/embeds (public streams only), a "best spot right now" sort, and alerts when a spot hits Good.
