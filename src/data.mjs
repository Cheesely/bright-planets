// Free data sources: Open-Meteo for cloud cover, NOAA SWPC for the aurora (Kp) forecast.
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
