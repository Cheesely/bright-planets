// Free data sources: the Victoria airport (CYYJ) weather observation for the sky right now, Open-Meteo
// for forecast cloud cover, NOAA SWPC for the aurora (Kp) forecast.
import { SITE } from './sky.mjs';

const HOUR = 3600e3;

// Returns a function (Date) => cloud cover percent, or null when the time is outside the forecast.
export async function fetchCloudCover() {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${SITE.lat}&longitude=${SITE.lon}` +
    '&hourly=cloud_cover&timeformat=unixtime&timezone=UTC&forecast_days=16&past_hours=6';
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  const j = await res.json();
  const byHour = new Map();
  j.hourly.time.forEach((t, i) => byHour.set(t * 1000, j.hourly.cloud_cover[i]));
  return (date) => {
    const h = Math.round(date.getTime() / HOUR) * HOUR;
    const v = byHour.get(h);
    return v === undefined || v === null ? null : v;
  };
}

// Cloud cover right now, for the clear/cloudy decision: { cloud, source, at } (cloud null when nothing worked).
// 1. The latest METAR from Victoria International (CYYJ), a real observation, if it is under 90 minutes old.
//    Its cover codes become percent at the middle of their okta range (FEW 1-2/8 = 19%, SCT 3-4/8 = 44%,
//    BKN 5-7/8 = 75%, OVC 100%), using the cloudiest layer. So with the 50% limit, up to scattered is clear.
// 2. Open-Meteo's current cloud cover (model data for the current 15 minutes).
// 3. `forecast`, if given: the hourly forecast function from fetchCloudCover, at `now`.
// The hourly forecast for the nearest hour can be revised between runs while the sky stays the same,
// which flipped the lights on 2026-12-15, so it is only the last resort.
export const METAR_STATION = 'CYYJ';
export const METAR_MAX_AGE_MIN = 90;
const COVER = { SKC: 0, CLR: 0, NSC: 0, NCD: 0, CAVOK: 0, FEW: 19, SCT: 44, BKN: 75, OVC: 100, OVX: 100, VV: 100 };
export function metarCloud(m) {
  if (!m) return null;
  const layers = Array.isArray(m.clouds) ? m.clouds : [];
  const codes = layers.map((l) => String(l.cover || '').toUpperCase());
  if (m.vertVis != null && m.vertVis !== '') codes.push('VV');
  if (!codes.length) {
    // No layers: clear only if the report says so (SKC, CLR, NSC, NCD or CAVOK in the text or cover field).
    const raw = String(m.rawOb || '');
    const said = String(m.cover || '').toUpperCase();
    return COVER[said] === 0 || /\b(SKC|CLR|NSC|NCD|CAVOK)\b/.test(raw) ? 0 : null;
  }
  const vals = codes.map((c) => COVER[c]).filter((v) => v !== undefined);
  return vals.length ? Math.max(...vals) : null;
}

async function fetchMetar(now) {
  const res = await fetch(`https://aviationweather.gov/api/data/metar?ids=${METAR_STATION}&format=json&hours=3`, {
    headers: { 'User-Agent': 'bright-planets (github.com/Cheesely/bright-planets)' },
  });
  if (!res.ok) throw new Error(`aviationweather.gov ${res.status}`);
  const list = await res.json();
  const newest = (Array.isArray(list) ? list : [])
    .map((m) => ({ m, at: new Date(m.reportTime || (m.obsTime ? m.obsTime * 1000 : NaN)) }))
    .filter((x) => !Number.isNaN(x.at.getTime()))
    .sort((a, b) => b.at - a.at)[0];
  if (!newest) throw new Error('no CYYJ report');
  const age = (now.getTime() - newest.at.getTime()) / 60e3;
  if (age > METAR_MAX_AGE_MIN) throw new Error(`CYYJ report is ${Math.round(age)} min old`);
  const cloud = metarCloud(newest.m);
  if (cloud === null) throw new Error(`no cloud cover in "${newest.m.rawOb || ''}"`);
  return { cloud, source: `${METAR_STATION} observation`, at: newest.at, raw: newest.m.rawOb };
}

async function fetchOpenMeteoNow() {
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${SITE.lat}&longitude=${SITE.lon}` +
    '&current=cloud_cover&timeformat=unixtime&timezone=UTC');
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  const c = (await res.json()).current || {};
  if (typeof c.cloud_cover !== 'number') throw new Error('Open-Meteo gave no current cloud cover');
  return { cloud: c.cloud_cover, source: 'Open-Meteo current', at: new Date(c.time * 1000) };
}

export async function fetchCloudNow(now = new Date(), forecast = null) {
  const why = [];
  for (const get of [() => fetchMetar(now), fetchOpenMeteoNow]) {
    try { return { ...(await get()), ...(why.length ? { fallback: why.join('; ') } : {}) }; } catch (e) { why.push(e.message); }
  }
  const f = forecast ? forecast(now) : null;
  if (f !== null && f !== undefined) return { cloud: f, source: 'Open-Meteo hourly forecast', at: now, fallback: why.join('; ') };
  return { cloud: null, source: 'none', at: now, fallback: why.join('; ') };
}

// The forecast function with the reading for now swapped in for times within 30 minutes of `now`, so
// "is it clear now" everywhere uses what the sky is doing, and later hours still use the forecast.
export function withCloudNow(forecast, reading, now) {
  if (!reading || reading.cloud === null || reading.cloud === undefined) return forecast;
  return (date) => (Math.abs(date.getTime() - now.getTime()) <= 30 * 60e3 ? reading.cloud : forecast(date));
}

// Returns [{ start: Date, end: Date, kp: number }] for the 3-hour forecast blocks.
export async function fetchKpForecast() {
  const res = await fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json');
  if (!res.ok) throw new Error(`NOAA SWPC ${res.status}`);
  const j = await res.json();
  const rows = Array.isArray(j[0]) ? j.slice(1).map((r) => ({ time_tag: r[0], kp: r[1], observed: r[2] })) : j;
  return rows.map((r) => {
    const start = new Date(String(r.time_tag).replace(' ', 'T') + (String(r.time_tag).endsWith('Z') ? '' : 'Z'));
    return { start, end: new Date(start.getTime() + 3 * HOUR), kp: Number(r.kp), observed: r.observed };
  });
}
