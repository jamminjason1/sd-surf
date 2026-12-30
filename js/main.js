// App entry: load cached data instantly, refresh from the network, render.

import { fetchAll, parseLocal } from './api.js';
import { buildSpots } from './model.js';
import { RATINGS, compass, tideState } from './surf.js';
import { CACHE_KEY, STALE_AFTER_MIN, SPOTS } from './config.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const hourFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric' });
const dayFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
const ratingColor = r => `var(--r${r ?? 0})`;

let data = null;
let loading = false;

// ---------- cache ----------
function loadCache() {
  try {
    const d = JSON.parse(localStorage.getItem(CACHE_KEY));
    // API arrays are positional, so a cache from a different spot list would mislabel spots.
    return d?.spotIds?.join() === SPOTS.map(s => s.id).join() ? d : null;
  } catch { return null; }
}
function saveCache(d) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(d)); } catch { /* storage full or disabled: fine */ }
}
const isStale = d => !d || Date.now() - d.fetchedAt > STALE_AFTER_MIN * 60_000;

// ---------- tide ----------
function renderTide(tides) {
  if (!tides?.events?.length) {
    $('tide-now').textContent = 'Tide data unavailable';
    $('tide-list').innerHTML = '';
    $('tide-chart').innerHTML = '';
    return;
  }
  const now = new Date();
  const events = tides.events.map(e => ({ ...e, t: new Date(e.t) }));
  const { next, rising } = tideState(events, now);
  $('tide-now').textContent = next
    ? `${rising ? 'Rising' : 'Falling'} · ${next.type === 'H' ? 'high' : 'low'} ${next.v.toFixed(1)} ft at ${timeFmt.format(next.t)}`
    : '—';

  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const end = new Date(start); end.setDate(end.getDate() + 1);
  const today = events.filter(e => e.t >= start && e.t < end);
  $('tide-list').innerHTML = today.map(e => `
    <li class="${e.t < now ? 'past' : ''}"><b>${e.v.toFixed(1)} ft</b>${e.type === 'H' ? 'High' : 'Low'} ${esc(timeFmt.format(e.t))}</li>`).join('');

  drawTideChart(tides.curve.map(p => ({ t: new Date(p.t), v: p.v })).filter(p => p.t >= start && p.t <= end), start, end, now);
}

function drawTideChart(pts, start, end, now) {
  const svg = $('tide-chart');
  const w = svg.clientWidth || 340, h = 92, padB = 16;
  if (pts.length < 2) { svg.innerHTML = ''; return; }
  const vs = pts.map(p => p.v);
  const lo = Math.min(...vs) - 0.3, hi = Math.max(...vs) + 0.3;
  const x = t => ((t - start) / (end - start)) * w;
  const y = v => (h - padB) - ((v - lo) / (hi - lo)) * (h - padB - 6);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const area = `${line}L${x(pts.at(-1).t).toFixed(1)},${h - padB}L${x(pts[0].t).toFixed(1)},${h - padB}Z`;
  const nx = x(now);
  // interpolate current level for the dot
  let nv = pts[0].v;
  for (let i = 1; i < pts.length; i++) if (pts[i].t >= now) { const a = pts[i - 1], b = pts[i]; nv = a.v + (b.v - a.v) * ((now - a.t) / (b.t - a.t)); break; }
  const ticks = [6, 12, 18].map(hr => { const t = new Date(start); t.setHours(hr); return `<text x="${x(t)}" y="${h - 2}" text-anchor="middle" font-size="11" fill="#a9cfd2">${hourFmt.format(t)}</text>`; }).join('');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.innerHTML = `
    <path d="${area}" fill="#2a8a96" opacity=".35"/>
    <path d="${line}" fill="none" stroke="#7fd3d8" stroke-width="2"/>
    <line x1="${nx}" x2="${nx}" y1="0" y2="${h - padB}" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="3 3"/>
    <circle cx="${nx}" cy="${y(nv)}" r="5" fill="var(--accent)" stroke="#0a3d47" stroke-width="2"/>
    ${ticks}`;
}

// ---------- spots ----------
const arrow = dir => dir == null ? '' :
  `<svg class="arrow" viewBox="0 0 16 16" style="transform:rotate(${(dir + 180) % 360}deg)" aria-hidden="true"><path d="M8 1 L13 13 L8 10 L3 13 Z" fill="currentColor"/></svg>`;

const ago = min => (min < 60 ? `${min} min ago` : `${Math.floor(min / 60)}h ${min % 60}m ago`);
const pct = r => `${Math.round(Math.abs(r - 1) * 100)}%`;

function buoyLine(b) {
  if (!b) return '';
  const sw = b.latest.swell;
  return `<p class="buoyline"><span class="dot ${b.fresh ? 'live' : 'stale'}"></span>
    ${esc(b.name)} buoy: ${sw.h.toFixed(1)} ft @ ${Math.round(sw.t ?? 0)}s ${compass(sw.dir)} · ${esc(ago(b.ageMin))}</p>`;
}

function buoyDetail(b) {
  if (!b) return '';
  const hist = [...b.history].reverse(); // oldest -> newest
  const max = Math.max(2, ...hist.map(o => o.swell.h));
  let verdict;
  if (!b.fresh) verdict = 'Buoy reading is stale, so the forecast is model-only.';
  else if (b.ratio == null) verdict = 'Swell too small to compare buoy and model.';
  else if (Math.abs(b.ratio - 1) < 0.08) verdict = 'Model is on the money at the buoy.';
  else verdict = `Model is running ${pct(b.ratio)} ${b.ratio > 1 ? 'low' : 'high'}, so the forecast is nudged ${b.ratio > 1 ? 'up' : 'down'} (fading out over 12h).`;
  return `
      <div>
        <h2>Buoy vs model · ${esc(b.name)}</h2>
        <p class="bvm"><span>Buoy</span> <b>${b.buoyHs.toFixed(1)} ft</b> <span>Model</span> <b>${b.modelHs == null ? '—' : `${b.modelHs.toFixed(1)} ft`}</b></p>
        <p class="wk">Total wave height (swell + wind waves) at the buoy</p>
        <p class="wk">${esc(verdict)}</p>
        ${hist.length > 1 ? `<div class="hist" aria-label="Buoy swell height, last ${hist.length} readings">${hist.map(o =>
          `<div title="${o.swell.h.toFixed(1)} ft" style="height:${Math.round((o.swell.h / max) * 100)}%"></div>`).join('')}</div>
        <p class="wk">Swell height at the buoy, last ~${Math.round(hist.length / 2)}h</p>` : ''}
      </div>`;
}

function spotCard(s, open) {
  const c = s.current;
  const r = c.rating;
  const ht = c.range.label === 'Flat' || c.range.label === '—'
    ? `<span class="height">${esc(c.range.label)}</span>`
    : `<span class="height">${esc(c.range.label)}</span><span class="unit">ft</span>`;
  const wind = c.wind.speed == null ? '—' : `${Math.round(c.wind.speed)} mph ${compass(c.wind.dir)}`;
  const maxFt = Math.max(4, ...s.next.map(n => n.ft ?? 0));

  return `
  <details class="card" data-id="${esc(s.id)}" ${open ? 'open' : ''}>
    <summary>
      <div class="row1">
        <div><p class="name">${esc(s.name)}</p><p class="area">${esc(s.area)}</p></div>
        <div class="tags">
          ${r == null ? '' : `<span class="chip" style="background:${ratingColor(r)}">${RATINGS[r]}</span>`}
          ${s.cam ? `<a class="cam" href="${esc(s.cam)}" target="_blank" rel="noopener">Cam ↗</a>` : ''}
        </div>
      </div>
      <div class="row2">${ht}</div>
      <div class="facts">
        <div><p>Swell${c.source === 'buoy-corrected' ? ' · buoy-adj' : ''}</p><strong>${c.primary.h == null ? '—' : `${c.primary.h.toFixed(1)} ft · ${Math.round(c.primary.t)}s`}</strong>
          <p class="wk">${c.primary.dir == null ? '' : `${compass(c.primary.dir)} ${Math.round(c.primary.dir)}°`}</p></div>
        <div><p>Wind</p><strong>${arrow(c.wind.dir)}${esc(wind)}</strong>
          <p class="wk ${esc(c.windKind)}">${c.windKind === 'unknown' ? '' : esc(c.windKind)}${c.wind.gust ? ` · g${Math.round(c.wind.gust)}` : ''}${c.chop >= 0.6 && c.windKind !== 'offshore' && c.windKind !== 'glassy' ? ' · choppy' : ''}</p></div>
        <div><p>Water${s.waterSource === 'buoy' ? ' · buoy' : ''}</p><strong>${s.water == null ? '—' : `${Math.round(s.water)}°F`}</strong>
          <p class="wk">${s.airTemp == null ? '' : `Air ${Math.round(s.airTemp)}°F`}</p></div>
      </div>
      ${buoyLine(s.buoy)}
      <p class="more">Tap for 24h + 3-day outlook</p>
    </summary>
    <div class="detail">
      <div>
        <h2>Next 24 hours</h2>
        <div class="strip">${s.next.map(n => `
          <div class="col">
            <span class="v">${n.ft == null ? '–' : n.range.label === 'Flat' ? '0' : n.range.hi}</span>
            <div class="bar-wrap"><div class="b" style="height:${Math.round(((n.ft ?? 0) / maxFt) * 100)}%;background:${ratingColor(n.rating)}"></div></div>
            <span class="t">${esc(hourFmt.format(parseLocal(n.time)))}</span>
          </div>`).join('')}</div>
      </div>
      <div>
        <h2>Dawn patrol outlook (best of 6–10am)</h2>
        <div class="days">${s.days.slice(0, 3).map(d => `
          <div class="day">
            <p class="d">${esc(dayFmt.format(d.date))}</p>
            <p class="h">${esc(d.range.label)}${/\d/.test(d.range.label) ? ' ft' : ''}</p>
            <p class="r" style="color:${ratingColor(d.rating)}">${d.rating == null ? '' : RATINGS[d.rating]}</p>
            <p class="wk">${d.wind.speed == null ? '' : `${Math.round(d.wind.speed)} mph ${esc(d.windKind)}`}</p>
          </div>`).join('')}</div>
      </div>
      ${buoyDetail(s.buoy)}
      <div class="swells">
        <h2>Swell trains now (${c.source})</h2>
        <p><span>Primary</span> ${esc(s.swellLabel(c.primary))}</p>
        <p><span>Secondary</span> ${esc(s.swellLabel(c.secondary))}</p>
      </div>
      ${s.cam ? `<div class="links"><h2>Cameras</h2>
        <a href="${esc(s.cam)}" target="_blank" rel="noopener">${esc(s.camLabel ?? 'Camera')} ↗</a>
        ${s.cam2 ? `<a href="${esc(s.cam2)}" target="_blank" rel="noopener">${esc(s.cam2Label ?? 'Camera 2')} ↗</a>` : ''}
      </div>` : ''}
    </div>
  </details>`;
}

function render() {
  if (!data) return;
  const openIds = new Set([...document.querySelectorAll('.card[open]')].map(d => d.dataset.id));
  const spots = buildSpots(data);
  $('spots').innerHTML = spots.map(s => spotCard(s, openIds.has(s.id))).join('');
  renderTide(data.tides);

  const age = Math.round((Date.now() - data.fetchedAt) / 60000);
  $('status').textContent = `Updated ${timeFmt.format(new Date(data.fetchedAt))}${age > 1 ? ` · ${age} min ago` : ''}`;
  const banner = $('banner');
  banner.hidden = !data.errors?.length;
  banner.textContent = data.errors?.length ? `Some data didn't load: ${data.errors.join('; ')}` : '';
}

function skeleton() {
  $('spots').innerHTML = Array.from({ length: 4 }, () => '<div class="skeleton"></div>').join('');
}

async function refresh() {
  if (loading) return;
  loading = true;
  $('refresh').classList.add('spin');
  $('status').textContent = data ? 'Refreshing…' : 'Loading conditions…';
  try {
    const fresh = await fetchAll();
    if (fresh.marine || fresh.wind || fresh.tides) {
      data = fresh;
      saveCache(fresh);
    } else if (data) {
      data = { ...data, errors: fresh.errors };
    } else {
      throw new Error(fresh.errors.join('; ') || 'No data');
    }
    render();
  } catch (err) {
    console.error('[sd-surf]', err);
    $('status').textContent = data ? 'Offline · showing last update' : 'Could not load conditions';
    const banner = $('banner');
    banner.hidden = false;
    banner.textContent = `Couldn't reach the data sources (${err.message}). Pull down or tap refresh to retry.`;
  } finally {
    loading = false;
    $('refresh').classList.remove('spin');
  }
}

// ---------- boot ----------
{
  data = loadCache();
  if (data) render(); else skeleton();
  if (isStale(data)) refresh();

  $('refresh').addEventListener('click', refresh);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { render(); if (isStale(data)) refresh(); }
  });
  let rw;
  addEventListener('resize', () => { clearTimeout(rw); rw = setTimeout(() => data && renderTide(data.tides), 150); });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('[sd-surf] SW failed', err));
  }
}
