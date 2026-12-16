// Cloud cover right now. No forecasts.
// 1. The latest METAR from Victoria International (CYYJ), a real observation, if it is under 90 minutes old.
//    Its cover codes become percent at the middle of their okta range (FEW 1-2/8 = 19%, SCT 3-4/8 = 44%,
//    BKN 5-7/8 = 75%, OVC 100%), using the cloudiest layer. So with the 50% limit, up to scattered is clear.
// 2. Open-Meteo's current cloud cover (current conditions for this 15 minutes), if the METAR can't be used.
// If neither works the cloud is unknown (null) and the check leaves the lights alone.
import { SITE } from './sky.mjs';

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

// { cloud, source, at, raw?, fallback? }; cloud is null when nothing worked.
export async function fetchCloudNow(now = new Date()) {
  const why = [];
  for (const get of [() => fetchMetar(now), fetchOpenMeteoNow]) {
    try { return { ...(await get()), ...(why.length ? { fallback: why.join('; ') } : {}) }; } catch (e) { why.push(e.message); }
  }
  return { cloud: null, source: 'none', at: now, fallback: why.join('; ') };
}
